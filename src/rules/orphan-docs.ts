/**
 * `orphan-docs` — a doc in a folder the config names that no other `.md`
 * references. Opt-in by the `orphans` block: without it the rule looks at
 * nothing and says so. One finding per doc, so an `overrides` entry grades each
 * on its own. See docs/rules/orphan-docs.md.
 */
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

const NOT_ENABLED = {
  kind: "n/a",
  message:
    "not enabled: add an `orphans` block to .testbudrc.json to opt in (scans docs/ by default)",
} as const;

type ReadDocs = Extract<ReturnType<RepoFacts["docs"]>, { kind: "read" }>;

const scanned = ({ total, include }: ReadDocs): string =>
  `${String(total)} scanned across ${include.join(", ") || "no include patterns"}`;

/** The ways out, said once under the docs they are about. */
const CURES: Answer = [
  "Fix: link each from another .md (README, an instruction file, or a doc).",
  "To silence: add `<!-- testbud-disable orphan-docs -->` to the doc, or turn `orphan-docs` off for its folder in .testbudrc.json → `overrides` (or narrow `orphans.include`).",
].map((message) => ({ kind: "plain", message, beside: "findings" }));

export const orphanDocs = defineRule({
  id: "orphan-docs",
  runs: "once",
  printed: {
    heading: "Orphan docs check",
    annotated: "never",
    summary: { what: "orphan docs" },
  },
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["docs"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "Opt-in: a doc in a configured dir (default docs/) that no other .md references.",
  detector: "findOrphanDocs",
  weights: "free",
  findings: (repo): Answer => {
    const docs = repo.docs();
    if (docs.kind === "off") return [NOT_ENABLED];
    if (docs.unreferenced.length === 0)
      return [{ kind: "holds", message: `no orphan docs (${scanned(docs)})` }];
    return [
      { kind: "plain", message: scanned(docs), beside: "findings" },
      ...docs.unreferenced.map((path) => ({
        kind: "finding" as const,
        path,
        subject: path,
        message: "orphan doc, referenced by no other .md",
      })),
      ...CURES,
    ];
  },
});
