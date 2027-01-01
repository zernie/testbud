/**
 * `doc-refs` — a testbud builder call quoted in a fenced block of some markdown
 * file that does not resolve. Off by default: a fence in prose is usually a
 * drawing of config. At `warn` its lines are notes (`ℹ`), not counted; they
 * count only at `error`. See docs/rules/doc-refs.md.
 */
import { defineRule } from "../core/rule.js";

export const docRefs = defineRule({
  id: "doc-refs",
  runs: "once",
  printed: { heading: "Markdown code block refs" },
  atWarn: "note",
  // OFF for a measured reason, not a rollout one: 0 true positives over
  // 2 582 markdown files.
  group: "nudge",
  bucket: "external-decidable",
  surface: ["docs"],
  defaultSeverity: "off",
  cure: "edit",
  summary:
    "Builder calls quoted in markdown ```ts fences resolve for real (opt-in: a fence is usually a drawing of config, not config).",
  detector: "findDocRefs",
  weights: "free",
  findings: (repo) =>
    repo.quotedCalls().map(({ path, line, call, value, why }) => ({
      kind: "finding" as const,
      path,
      ...(line === undefined ? {} : { line }),
      subject: path,
      message: `${call}("${value}") — ${why}`,
      harnesses: repo.harnesses(),
    })),
});
