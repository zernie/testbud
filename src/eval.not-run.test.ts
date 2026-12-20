/**
 * `runEvalWith` (`./eval.ts`) when a stop leaves trials unrun: a budget cap
 * that ends the eval early leaves its arms short, so the report is
 * incomplete in every mode and `--update` writes no lock; a case's stratum
 * counts its own unrun trials.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { lostEvidenceIn } from "./core/eval-report-failures.js";
import { runEvalWith } from "./eval.js";
import { readLock } from "./eval-lock.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-not-run-"));
  // Lock messages go to stderr here, not to the GitHub annotations CI turns on.
  vi.stubEnv("GITHUB_ACTIONS", "");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A run that finished and reported spending ten cents. */
const DIME = JSON.stringify({
  type: "result",
  num_turns: 1,
  result: "ok",
  total_cost_usd: 0.1,
});

test("a budget stop leaves the arms short: incomplete, and no lock is written", async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const report = await runEvalWith(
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
  expect(warn.mock.calls.flat().join("\n")).toMatch(/was NOT written/);
});
