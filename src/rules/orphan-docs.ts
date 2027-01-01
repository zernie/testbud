/**
 * `orphan-docs` — a doc in a folder the config names that no other `.md`
 * references. Opt-in by the `orphans` block: without it the rule looks at
 * nothing and says so. One finding per doc, so an `overrides` entry grades each
 * on its own. See docs/rules/orphan-docs.md.
 */
import { defineRule, type RepoFacts } from "../core/rule.js";

const NOT_ENABLED = {
  kind: "n/a",
  message:
    "not enabled: add an `orphans` block to .testbudrc.json to opt in (scans docs/ by default)",
} as const;

type ReadDocs = Extract<ReturnType<RepoFacts["docs"]>, { kind: "read" }>;

function allReferenced({ total, include }: ReadDocs) {
  const across = include.join(", ") || "no include patterns";
  return {
    kind: "holds" as const,
    message: `no orphan docs (${String(total)} scanned across ${across})`,
  };
}

export const orphanDocs = defineRule({
  id: "orphan-docs",
  runs: "once",
  printed: { heading: "Orphan docs check" },
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["docs"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "Opt-in: a doc in a configured dir (default docs/) that no other .md references.",
  detector: "findOrphanDocs",
  weights: "free",
  findings: (repo) => {
    const docs = repo.docs();
    if (docs.kind === "off") return [NOT_ENABLED];
    if (docs.unreferenced.length === 0) return [allReferenced(docs)];
    return docs.unreferenced.map((path) => ({
      kind: "finding" as const,
      path,
      subject: path,
      message: "orphan doc, referenced by no other .md",
      harnesses: repo.harnesses(),
    }));
  },
});
