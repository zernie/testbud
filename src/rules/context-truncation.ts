/**
 * `context-truncation` — an instruction file the harness loads AFTER launch
 * (a folder's own `CLAUDE.md`, a folder `AGENTS.md` with no `CLAUDE.md`
 * beside it, a `paths:` rule, a rule in a folder's own rules dir) is longer
 * than the harness delivers: Claude Code cuts it past a per-file limit, so the
 * rules after the cut never reach the model.
 *
 * The files and their sizes are a fact of the repository, read off the
 * adapter's instruction chain (`src/core/on-demand-limits.ts`), which `audit`
 * reads too. `external-decidable` (the file's length against the
 * harness's own number), `error` by default because a cut file loses rules,
 * and no baseline, since recording a size would accept the loss.
 *
 * `limit` replaces the adapter's cut (150,000 characters on Claude Code, the
 * cut on the 1M window its default models run). A repository whose sessions
 * run on a 200K window sets 40000. A threshold, not a second rule: one rule
 * has one severity, and the number is the repository's to set, as ESLint's
 * `max-lines` takes `max`. See docs/rules/context-truncation.md.
 */
import { perFileCutOptions } from "../core/config-schema.js";
import { onDemandRemedy } from "../core/instruction-remedies.js";
import { formatOnDemandOver } from "../core/on-demand-limits.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Loaded = ReturnType<RepoFacts["loadedAfterLaunch"]>[number];
type Cut = NonNullable<Loaded["cut"]>;

/** Each file of one harness over its cut; `named` ends the line with whose cut it is. */
const overIn = ({ harness, files }: Loaded, cut: Cut, named: string): Answer =>
  files
    .filter(({ size }) => size > cut.limit)
    .map((file) => ({
      kind: "finding",
      path: file.path,
      subject: file.path,
      message: `${formatOnDemandOver(file, cut)}. ${onDemandRemedy(cut.excludeSetting)}${named}`,
      harnesses: [harness],
    }));

export const contextTruncation = defineRule({
  id: "context-truncation",
  runs: "once",
  printed: {
    heading: "Context truncation (files loaded after launch)",
    annotated: "no-file",
    summary: { what: "truncated instruction file(s) (split them)" },
  },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "An instruction file the harness loads after launch (a folder's CLAUDE.md, a path-scoped or folder rule) fits the harness's per-file cut.",
  detector: "checkOnDemandFiles",
  weights: "free",
  options: perFileCutOptions,
  findings: (
    repo: Pick<RepoFacts, "loadedAfterLaunch">,
    { limit }: { readonly limit?: number },
  ): Answer => {
    const loaded = repo.loadedAfterLaunch();
    const several = loaded.filter(({ cut }) => cut !== null).length > 1;
    return loaded.flatMap((one): Answer => {
      const { harness, cut } = one;
      // Loud, never a pass: the harness may cut, testbud does not know where.
      if (cut === null)
        return [
          {
            kind: "n/a",
            message: `n/a — ${harness} has no modelled per-file cut`,
          },
        ];
      const own = { ...cut, limit: limit ?? cut.limit };
      return overIn(one, own, several ? ` (${harness})` : "");
    });
  },
});
