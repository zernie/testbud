/**
 * Tests for `src/eval-kit-run.ts`: how a six-concept outcome reads as a run's,
 * the checks it counts, the line that says a cost cap was not held, and the
 * note that says its runs' context was not checked.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { omit } from "remeda";

import type { HarnessAdapter } from "./core/adapter.js";
import type { RequestCapture } from "./core/runtime.js";
import { EVAL_DEFINITION } from "./eval-define.js";
import { runDefinition } from "./eval-run.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { recording, testRunOptions } from "./eval.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

import { billOf } from "./core/eval-kit/bill.js";
import { paidUsage } from "./core/eval-kit/fake-run.test-support.js";
import { unreported } from "./core/reported.js";
import { budgetWarning, kitVerdict } from "./eval-kit-run.js";
import { exitCodeOf, INCOMPLETE_EXIT_CODE } from "./eval-outcome.js";

test("a six-concept outcome counts each claim its gate judged as a check", () => {
  const bill = billOf([paidUsage(1)]);
  const checks = [
    kitVerdict({ kind: "passed", bill, claims: 2, report: {} }, "x"),
    kitVerdict({ kind: "failed", why: "f", bill, claims: 3 }, "x"),
    kitVerdict({ kind: "measured", bill, report: {} }, "x"),
    kitVerdict({ kind: "incomplete", why: "lost", bill }, "x"),
  ].map((v) => v.checks);
  // Guards: a gated pass reads as checks made; no gate or no report makes none.
  assert.deepEqual(checks, [2, 3, 0, 0]);
});

test("budgetWarning: a cap over runs that reported no cost says so, once", () => {
  const silent = billOf([
    { ...paidUsage(0), costUsd: unreported("h", "no cost") },
  ]);
  const ran = { kind: "passed", bill: silent, claims: 1, report: {} } as const;
  // Guards: a cap the runner could not hold is loud, never silent.
  assert.equal(budgetWarning(1, ran).length, 1);
  assert.deepEqual(budgetWarning(undefined, ran), []);
  assert.deepEqual(budgetWarning(1, { ...ran, replayed: true }), []);
  const paid = { ...ran, bill: billOf([paidUsage(0.5)]) };
  assert.deepEqual(budgetWarning(1, paid), []);
});

test("an incomplete eval reads as its own outcome and exit code, never as a failed claim", () => {
  const bill = billOf([paidUsage(1)]);
  const lost = kitVerdict({ kind: "incomplete", why: "lost", bill }, "x");
  const failed = kitVerdict({ kind: "failed", why: "f", bill, claims: 1 }, "x");
  // Guards: "the evidence is missing" and "the claim is false" stay apart for a caller and for CI (#1268).
  assert.equal(lost.outcome.kind, "incomplete");
  assert.equal(exitCodeOf(lost.outcome), INCOMPLETE_EXIT_CODE);
  assert.notEqual(exitCodeOf(lost.outcome), exitCodeOf(failed.outcome));
  assert.notEqual(
    INCOMPLETE_EXIT_CODE,
    exitCodeOf({ kind: "passed", report: {} }),
  );
});

/** `base` with every run a clean, silent exit and its channel set to `capture`. */
async function silentWith(
  base: HarnessAdapter,
  capture: RequestCapture | undefined,
): Promise<HarnessAdapter> {
  if (!base.harnessTesting) throw new Error("not a live adapter");
  const live = await base.liveDriver();
  const runner = () => Promise.resolve({ code: 0, stdout: "" });
  // The adapter's own channel is replaced by `capture`, or dropped.
  const runtime = omit(base.runtime, ["requestCapture"]);
  return {
    ...base,
    runtime:
      capture === undefined ? runtime : { ...runtime, requestCapture: capture },
    liveDriver: () =>
      Promise.resolve({ ...live, evalDriver: { ...live.evalDriver, runner } }),
  };
}

/** A channel whose every run's first request reads `sent`. */
const channelSending = (
  base: HarnessAdapter,
  sent: string | undefined,
): RequestCapture => ({
  layout: base.layout,
  open: () => ({
    env: {},
    reset: () => undefined,
    firstRequest: () => sent,
    close: () => undefined,
  }),
});

const RULE = "Prefix every commit with APP-1.";

/** An ungated eval of `trials` runs in a project holding `base`'s instruction file. */
const withInstructions = (base: HarnessAdapter) => ({
  [EVAL_DEFINITION]: true,
  cases: () => [{ n: 0 }],
  trials: 2,
  sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
  task: () => ({
    prompt: "go",
    project: { files: { [base.layout.instructionFile]: RULE } },
  }),
  score: () => 1,
  report: () => ({}),
});

/** The `⚠ context not checked` notices of one run of `adapter`. */
async function contextNotes(
  adapter: HarnessAdapter,
): Promise<readonly string[]> {
  const heard = recording();
  await runDefinition(withInstructions(adapter), {
    label: "evals/context.eval.mjs",
    ...testRunOptions(),
    print: { say: () => undefined, notify: heard.notify },
    adapter,
    machine: evalKitMachine,
  });
  return heard.seen.flatMap((n) =>
    n.text.includes("context not checked") ? [n.text] : [],
  );
}

sharedSuite("the six-concept eval's context note", (base) => {
  test("one note when no run's context could be checked", async () => {
    const blind = await contextNotes(await silentWith(base, undefined));
    const bodiless = await contextNotes(
      await silentWith(base, channelSending(base, undefined)),
    );
    // Guards: a harness with no channel, or runs that wrote no request body,
    // say so once, never pass as checked.
    assert.equal(blind.length, 1, blind.join("\n"));
    assert.equal(bodiless.length, 1, bodiless.join("\n"));
  });

  test("no note when every run carried its instructions", async () => {
    const seen = await contextNotes(
      await silentWith(base, channelSending(base, RULE)),
    );
    // Guards: silent on correct, before the note above.
    assert.deepEqual(seen, []);
  });
});
