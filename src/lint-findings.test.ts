/** The log of a run is one value, and every output is read off it. */
import { test } from "vitest";
import assert from "node:assert/strict";

import { EXIT } from "./core/exit-code.js";
import { frameFor } from "./core/frame.js";
import {
  annotationLine,
  countOf,
  countsByKind,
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
} from "./lint-findings.js";

const repo = (path: string) => frameFor("/r", "/r").repo(`/r/${path}`);

test("totals fold the lines' counts by kind; unchecked is not a finding", () => {
  const t = findingTotals([
    { rule: "r", kind: "error", message: "a", count: 1 },
    { rule: "r", kind: "warning", message: "b", count: 3 },
    { rule: "r", kind: "unchecked", message: "c", count: 2 },
  ]);
  // Guards: a line carrying a count adds that count.
  assert.deepEqual(t, {
    findings: 4,
    errors: 1,
    warnings: 3,
    unchecked: 2,
    fatal: 0,
  });
});

test("the summary shows the unchecked bucket only when there is one", () => {
  const none = { findings: 0, errors: 0, warnings: 0, unchecked: 0, fatal: 0 };
  assert.doesNotMatch(summaryLine(none, 0), /not checked/);
  assert.match(summaryLine({ ...none, unchecked: 2 }, 0), /2 not checked/);
});

/** One entry of every kind, each with an annotation. */
const note = (message: string) =>
  [{ level: "notice", message, file: repo("a.md"), line: 2 }] as const;
const found = (
  rule: string,
  kind: "error" | "warning" | "unchecked",
  count = 1,
) => ({ rule, kind, message: `[${rule}] ${kind}`, count });
const LOG: readonly LogEntry[] = [
  plain("heading"),
  { kind: "finding", finding: found("a", "error"), annotations: note("one") },
  { kind: "finding", finding: found("a", "unchecked"), indent: "" },
  { kind: "block", text: "a table", findings: [found("b", "warning", 4)] },
  { kind: "fatal", message: "tampered" },
  { kind: "fatal", message: "gone", indent: "\n" },
  { kind: "refusal", finding: found("c", "error") },
  { kind: "reminder", message: "run this", annotations: note("run this") },
];

test("each output is read off the one log", () => {
  assert.deepEqual(
    findingsIn(LOG).map((f) => [f.rule, f.kind, f.count]),
    [
      ["a", "error", 1],
      ["a", "unchecked", 1],
      ["b", "warning", 4],
      ["c", "error", 1],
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
    "? [a] unchecked",
    "a table",
    "  ✗ tampered",
    "\n✗ gone",
  ];
  assert.deepEqual(logLines(LOG, { github: false }), words);
  assert.deepEqual(
    logLines(LOG, { github: true }).filter((l) => !words.includes(l)),
    ["::notice file=a.md,line=2::one", "::notice file=a.md,line=2::run this"],
  );
});

test("an annotation at no file names none", () => {
  assert.equal(annotationLine({ level: "error", message: "m" }), "::error::m");
});

test("a rule's count is its findings, never what could not be checked", () => {
  const all = findingsIn(LOG);
  assert.equal(countOf(all, ["a", "b"]), 5);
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

test("a grouped line keeps each item's own severity: one count per kind present", () => {
  // Guards: an override that sets one surface to error and another to warn
  // counts one error and one warning, not two errors.
  assert.deepEqual(countsByKind([{ sev: "error" }, { sev: "warn" }]), [
    { kind: "error", count: 1 },
    { kind: "warning", count: 1 },
  ]);
  assert.deepEqual(countsByKind([{ sev: "warn" }, { sev: "warn" }]), [
    { kind: "warning", count: 2 },
  ]);
  assert.deepEqual(countsByKind([]), []);
});
