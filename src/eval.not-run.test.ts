/**
 * `runEvalSpec` (`./eval.ts`) when a stop leaves trials unrun: a budget cap
 * that ends the eval early leaves its arms short, so the report is
 * incomplete in every mode and `--update` writes no lock; a case's stratum
 * counts its own unrun trials.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { lostEvidenceIn } from "./core/eval-report-failures.js";
import { runEvalSpec } from "./eval.js";
import { recording, testContext } from "./eval.test-support.js";
import { readLock } from "./eval-lock.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-not-run-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A run that finished and reported spending ten cents. */
const DIME = JSON.stringify({
  type: "result",
  num_turns: 1,
  result: "ok",
  total_cost_usd: 0.1,
});

test("a budget stop leaves the arms short: incomplete, and no lock is written", async () => {
  const heard = recording();
  const report = await runEvalSpec(
    {
      name: "short eval",
      env: {
        kind: "local",
        inherit: "all",
        reason: "unit test: a fake runner",
      },
      arms: { a: {}, b: {} },
      task: "t",
      trials: 2,
      spacingSec: 0,
      maxCostUsd: 0.15,
      measure: () => ({ ok: true }),
      lock: { mode: "update", dir, evalApiVersion: 1 },
    },
    () => Promise.resolve({ code: 0, stdout: DIME }),
    testContext(heard.notify),
  );
  const notRun = Object.values(report.arms).reduce(
    (n, a) => n + (a.notRun ?? 0),
    0,
  );
  // Guards (P0): every trial the cap left unrun is counted on its arm.
  expect(notRun).toBe(2);
  // Guards (P0): a short arm is lost evidence, so the eval is incomplete.
  expect(lostEvidenceIn(report)).toMatch(/never started[\s\S]*incomplete/);
  // Guards (P0): the lock is refused, so no short measurement is committed.
  expect(readLock(dir, "short eval")).toBeNull();
  // Guards: the refusal is a warning-level notice, never a silent skip.
  expect(
    heard.seen
      .filter((n) => n.kind === "annotated" && n.level === "warning")
      .map((n) => n.text)
      .join("\n"),
  ).toMatch(/was NOT written/);
});
