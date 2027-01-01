/** The log of a run is one value, and every output is read off it. */
import { test } from "vitest";
import assert from "node:assert/strict";

import { EXIT } from "./core/exit-code.js";
import { frameFor } from "./core/frame.js";
import {
  countOf,
  fatalIn,
  findingsIn,
  findingTotals,
  lintExit,
  logLines,
  plain,
  refusalLines,
  remindersIn,
  summaryLine,
  type LogEntry,
  type PrintedFinding,
} from "./lint-findings.js";

const repo = (path: string) => frameFor("/r", "/r").repo(`/r/${path}`);

const found = (rule: string, kind: PrintedFinding["kind"]): PrintedFinding => ({
  rule,
  kind,
  message: `[${rule}] ${kind}`,
  count: 1,
});

test("the totals count the findings by kind; unchecked is not a finding", () => {
  const t = findingTotals([
    found("r", "error"),
    found("r", "warning"),
    found("r", "warning"),
    found("r", "unchecked"),
  ]);
  assert.deepEqual(t, {
    findings: 3,
    errors: 1,
    warnings: 2,
    unchecked: 1,
    fatal: 0,
  });
});

test("the summary shows the unchecked bucket only when there is one", () => {
  const none = { findings: 0, errors: 0, warnings: 0, unchecked: 0, fatal: 0 };
  assert.doesNotMatch(summaryLine(none, 0), /not checked/);
  assert.match(summaryLine({ ...none, unchecked: 2 }, 0), /2 not checked/);
});

const error = (rule: string) =>
  ({ ...found(rule, "error"), kind: "error" }) as const;
const warning = (rule: string) =>
  ({ ...found(rule, "warning"), kind: "warning" }) as const;
const unchecked = { ...found("a", "unchecked"), kind: "unchecked" } as const;
const github = { message: "one", file: repo("a.md"), line: 2 };

/** One entry of every kind. */
const LOG: readonly LogEntry[] = [
  plain("heading"),
  { kind: "finding", finding: error("a"), github },
  { kind: "unchecked", finding: unchecked },
  {
    kind: "note",
    message: "by the way",
    github: { ...github, level: "notice" },
  },
  { kind: "note", message: "said here only" },
  {
    kind: "more",
    left: [
      { kind: "finding", finding: warning("b"), github },
      { kind: "finding", finding: warning("b") },
    ],
  },
  { kind: "together", findings: [warning("b"), warning("b")], what: "to fix" },
  { kind: "together", findings: [warning("b"), error("a")], what: "in all" },
  { kind: "fatal", message: "tampered", github: { message: "t" } },
  { kind: "fatal", message: "gone", indent: "\n" },
  { kind: "refusal", finding: error("c") },
  { kind: "reminder", message: "run this" },
];

test("each output is read off the one log", () => {
  assert.deepEqual(
    findingsIn(LOG).map((f) => [f.rule, f.kind]),
    [
      ["a", "error"],
      ["a", "unchecked"],
      ["b", "warning"],
      ["b", "warning"],
      ["c", "error"],
    ],
  );
  assert.deepEqual(
    fatalIn(LOG).map((f) => f.message),
    ["tampered", "gone"],
  );
  assert.deepEqual(remindersIn(LOG), ["run this"]);
  // Guards: a refusal must reach the reader under --json too, so it is stderr's.
  assert.deepEqual(refusalLines(LOG), ["✗ [c] error"]);
});

test("the human log marks a line by its kind, and holds annotations only on GitHub", () => {
  const words = [
    "heading",
    "  ✗ [a] error",
    "  ? [a] unchecked",
    "  ℹ by the way",
    "  ℹ said here only",
    "  … and 2 more",
    "  ✗ tampered",
    "\n✗ gone",
  ];
  assert.deepEqual(logLines(LOG, { github: false }), words);
  // Guards: an annotation has the level of what it is about, and no other.
  assert.deepEqual(
    logLines(LOG, { github: true }).filter((l) => !words.includes(l)),
    [
      "::error file=a.md,line=2::one",
      "::notice file=a.md,line=2::one",
      "::warning file=a.md,line=2::one",
      "::warning::2 to fix",
      "::error::2 in all",
      "::error::t",
      "::error::[c] error",
      "::notice::run this",
    ],
  );
});

test("words that count as nothing cannot carry the mark of a finding", () => {
  // @ts-expect-error a `✗` is printed for a finding alone
  plain("  ✗ broken");
  const name: string = repo("a.md");
  // @ts-expect-error nor beside a name known only at run time
  plain(`  ⚠ ${name} is long`);
  assert.deepEqual(plain(`  ✓ ${name}`), { kind: "text", text: "  ✓ a.md" });
});

test("a rule's count is its findings, never what could not be checked", () => {
  const all = findingsIn(LOG);
  assert.equal(countOf(all, ["a", "b"]), 3);
  assert.equal(countOf(all, ["a", "b"], ["error"]), 1);
});

test("the run ends by its totals: an error or a fatal result, nothing else", () => {
  const ends = (errors: number, fatal: number) => lintExit({ errors, fatal });
  assert.equal(ends(0, 0), EXIT.ok);
  assert.equal(ends(1, 0), EXIT.lintError);
  assert.equal(ends(0, 1), EXIT.lintError);
  // Guards: a fatal result has no rule and no level, and the summary shows it.
  const totals = findingTotals([], fatalIn(LOG));
  assert.equal(totals.findings, 0);
  assert.match(summaryLine(totals, 2), /2 fatal/);
});
