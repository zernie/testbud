/**
 * `context-creep` — what is loaded at session start, against the harness's own
 * limits and the size `.testbud/baseline.json` accepted. The comparison is a
 * fact the rule reads: recording a baseline is `--update-baseline`'s, never a
 * rule's. Its findings are about the repository, not a file.
 * See docs/rules/context-creep.md.
 */
import { loadLimitOptions } from "../core/config-schema.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";
import type { LoadLimits } from "../core/repo-facts.js";

type Loaded = ReturnType<RepoFacts["alwaysLoaded"]>[number];

const said = ({ is, text, harnesses }: Loaded): Answer[number] => {
  switch (is) {
    case "over":
      return {
        kind: "repository",
        message: text,
        ...(harnesses === undefined ? {} : { harnesses }),
      };
    case "fine":
      return { kind: "holds", message: text };
    case "note":
      return { kind: "info", message: text };
    case "remind":
      return { kind: "reminder", message: text };
  }
};

export const contextCreep = defineRule({
  id: "context-creep",
  runs: "once",
  printed: { heading: "Context creep (always-loaded context)" },
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction", "skill", "output-style"],
  defaultSeverity: "error",
  cure: "edit",
  summary:
    "What the harness loads at session start (instructions with the selected output style, the skill listing) is within the harness's own limits, or no larger than the size .testbud/baseline.json accepted.",
  detector: "checkAlwaysLoadedLimits",
  options: loadLimitOptions,
  weights: "free",
  findings: (
    repo: Pick<RepoFacts, "alwaysLoaded">,
    options: LoadLimits | undefined,
  ) => repo.alwaysLoaded(options ?? {}).map(said),
});
