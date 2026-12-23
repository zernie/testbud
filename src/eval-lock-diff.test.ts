/** What `--update` says moved between two recorded reports (`./eval-lock-diff.ts`). */
import { test } from "vitest";
import assert from "node:assert/strict";

import { diffReportNumbers, formatLockUpdate } from "./eval-lock-diff.js";

test("diffReportNumbers walks numeric leaves by path (works across report shapes)", () => {
  const before = {
    rate: 0.9,
    n: 20,
    perPrompt: [{ rate: 1 }, { rate: 0.5 }],
    precision: 1,
  };
  const after = {
    rate: 0.65,
    n: 20,
    perPrompt: [{ rate: 1 }, { rate: 0.25 }],
    precision: 1,
  };
  const deltas = diffReportNumbers(before, after);
  // rate + perPrompt[1].rate moved; n + precision + perPrompt[0].rate did not.
  assert.deepEqual(
    [...deltas].sort((a, b) => a.path.localeCompare(b.path)),
    [
      { path: "perPrompt[1].rate", before: 0.5, after: 0.25 },
      { path: "rate", before: 0.9, after: 0.65 },
    ],
  );
});

test("a value the new report lacks is not a move, and a rise is marked as one", () => {
  const deltas = diffReportNumbers({ rate: 0.5, dropped: 1 }, { rate: 0.75 });
  // Guards: a metric that was removed is never printed as moved to nothing.
  assert.deepEqual(deltas, [{ path: "rate", before: 0.5, after: 0.75 }]);
  // Guards: the reviewer reads the direction of a move off the mark.
  assert.match(formatLockUpdate("e", deltas, false), /▲ rate/);
});

test("diffReportNumbers: identical reports yield no deltas", () => {
  const r = { rate: 0.9, arms: { run: { metrics: { ok: 1 } } } };
  assert.deepEqual(diffReportNumbers(r, structuredClone(r)), []);
});

test("formatLockUpdate: new vs unchanged vs moved", () => {
  assert.match(formatLockUpdate("e", [], true), /recorded NEW lock/);
  assert.match(formatLockUpdate("e", [], false), /no numeric change/);
  const moved = formatLockUpdate(
    "e",
    [{ path: "rate", before: 0.9, after: 0.65 }],
    false,
  );
  assert.match(moved, /▼ rate: 0\.900 → 0\.650/);
  assert.match(moved, /quality gate/);
});
