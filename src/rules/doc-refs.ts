/**
 * `doc-refs` — a testbud builder call quoted in a fenced block of some markdown
 * file that does not resolve. Off by default: a fence in prose is usually a
 * drawing of config. At `warn` its lines are notes (`ℹ`), not counted; they
 * count only at `error`. See docs/rules/doc-refs.md.
 */
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Quoted = ReturnType<RepoFacts["quotedCalls"]>;

/** What was read, and what of it was left out. */
function scanned(q: Quoted): string {
  const left = [
    [q.filesIgnored, "via testbud:ignore-file"],
    [q.blocksIgnored, "blocks via testbud:ignore"],
    [q.placeholders, "placeholders skipped"],
    [q.unverified, "unverified (no tool or package.json to check against)"],
  ].flatMap(([n, what]) => (n === 0 ? [] : [`${String(n)} ${String(what)}`]));
  const aside = left.length === 0 ? "" : ` (${left.join(", ")})`;
  return `scanned ${String(q.filesScanned)} files${aside}`;
}

const words = ({ refs, errors }: Quoted): string =>
  `${String(refs.length)} testbud refs in code blocks${errors.length === 0 ? " — all valid" : ""}`;

export const docRefs = defineRule({
  id: "doc-refs",
  runs: "once",
  printed: {
    heading: "Markdown code block refs",
    atMost: 12,
    longest: 120,
    summary: { what: "broken doc refs", only: "errors" },
  },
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
  findings: (repo): Answer => {
    const quoted = repo.quotedCalls();
    return [
      { kind: "plain", message: scanned(quoted) },
      { kind: "plain", message: words(quoted) },
      ...quoted.errors.map(({ file, line, kind, value, message }) => ({
        kind: "finding" as const,
        path: file,
        line,
        subject: file,
        message: `${kind}("${value}") — ${message}`,
      })),
    ];
  },
});
