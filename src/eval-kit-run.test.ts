/**
 * Tests for `src/eval-kit-run.ts`: how a six-concept outcome reads as a run's,
 * the checks it counts, the line that says a cost cap was not held, and the
 * note that says its runs' context was not checked, and the caveat on runs
 * whose skill firing was inferred.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { omit } from "remeda";

import type { HarnessAdapter } from "./core/adapter.js";
import type { SkillFiringSignal } from "./core/live-driver.js";
import type { Notice } from "./core/notice.js";
import type { RequestCapture } from "./core/runtime.js";
import { EVAL_DEFINITION } from "./eval-define.js";
import { runDefinition } from "./eval-run.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { recording, testRunOptions } from "./eval.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

import { billOf } from "./core/eval-kit/bill.js";
import { cannotTell } from "./core/eval-kit/cannot-tell.js";
import type { KitOutcome, RunFacts } from "./core/eval-kit/engine.js";
import { fakeIo, paidUsage } from "./core/eval-kit/fake-run.test-support.js";
import { makeSamples, type ReduceInput } from "./core/eval-kit/samples.js";
import { stat } from "./core/eval-kit/stat-build.js";
import { seal } from "./core/future.js";
import { unreported } from "./core/reported.js";
import { detectBilling, KEY_VARS } from "./eval-cost.js";
import { evalProcessOf } from "./eval-process.js";
import {
  billLine,
  budgetWarning,
  inheritNote,
  kitVerdict,
  meteredWarning,
} from "./eval-kit-run.js";
import { exitCodeOf, INCOMPLETE_EXIT_CODE } from "./eval-outcome.js";

const passedWith = (run: RunFacts<unknown>) =>
  ({ kind: "passed", claims: 1, run }) as const;

test("a six-concept outcome counts each claim its gate judged as a check", () => {
  const bill = billOf([paidUsage(1)]);
  const none = { bill, report: undefined };
  const checks = [
    kitVerdict({ kind: "passed", claims: 2, run: { bill, report: {} } }, "x"),
    kitVerdict({ kind: "failed", why: "f", claims: 3, run: none }, "x"),
    kitVerdict({ kind: "measured", run: { bill, report: {} } }, "x"),
    kitVerdict({ kind: "incomplete", why: "lost", run: none }, "x"),
    kitVerdict(
      { kind: "inconclusive", why: "tie", run: { bill, report: {} } },
      "x",
    ),
  ].map((v) => v.checks);
  // Guards: a gated pass reads as checks made; no gate or no report makes none.
  assert.deepEqual(checks, [2, 3, 0, 0, 0]);
});

test("budgetWarning: a cap over runs that reported no cost says so, once", () => {
  const silent = billOf([
    { ...paidUsage(0), costUsd: unreported("h", "no cost") },
  ]);
  const ran = passedWith({ bill: silent, report: {} });
  // Guards: a cap the runner could not hold is loud, never silent.
  assert.equal(budgetWarning(1, ran).length, 1);
  assert.deepEqual(budgetWarning(undefined, ran), []);
  assert.deepEqual(
    budgetWarning(1, passedWith({ ...ran.run, replayed: true })),
    [],
  );
  const paid = passedWith({ bill: billOf([paidUsage(0.5)]), report: {} });
  assert.deepEqual(budgetWarning(1, paid), []);
});

test("billLine: the judge is in the total and named, and a missing cost is never a number", () => {
  const silent = { ...paidUsage(0), costUsd: unreported<number>("h", "no") };
  // Guards (#1366): the judge's calls were paid and left out of the line.
  assert.match(
    billLine(billOf([paidUsage(0.5)], [0.25])),
    /\$0\.7500.*\$0\.2500/,
  );
  const mixed = billLine(billOf([paidUsage(0.5), silent], [0.25]));
  assert.match(mixed, /\$0\.7500.*1 run\(s\) reported no cost/);
  // Guards (#1366): runs with no cost hid what the judge did report.
  const judged = billLine(billOf([silent], [0.25]));
  assert.match(judged, /\$0\.2500 for the judge.*not reported/);
  assert.doesNotMatch(billLine(billOf([silent])), /\$/);
});

test("meteredWarning: names the key and the whole spend, and stays silent when nothing was metered", () => {
  const bill = billOf([paidUsage(0.5)], [0.25]);
  const ran = passedWith({ bill, report: {} });
  const keyed = detectBilling({ ANTHROPIC_API_KEY: "k" });
  const keep = [...KEY_VARS];
  // Guards: the judge's calls are billed to the key too.
  const said = meteredWarning(keyed, keep, ran).join();
  assert.match(said, /ANTHROPIC_API_KEY.*\$0\.75/);
  const silent = billOf([{ ...paidUsage(0), costUsd: unreported("h", "no") }]);
  // Guards: an unreported cost never reads as $0 paid.
  const unpriced = meteredWarning(
    keyed,
    keep,
    passedWith({ bill: silent, report: {} }),
  ).join();
  assert.match(unpriced, /ANTHROPIC_API_KEY/);
  assert.doesNotMatch(unpriced, /\$0/);
  assert.deepEqual(meteredWarning(detectBilling({}), keep, ran), []);
  // Guards: a replay paid nothing, whatever this machine's environment holds (#647).
  const replay = passedWith({ ...ran.run, replayed: true });
  assert.deepEqual(meteredWarning(keyed, keep, replay), []);
});

test("inheritNote: only a run on the real HOME says so", () => {
  const bill = billOf([paidUsage(1)]);
  const ran = passedWith({ bill, report: {} });
  const own = {
    kind: "local",
    inherit: "all",
    reason: "needs my MCP",
  } as const;
  assert.deepEqual(inheritNote({}, ran), []);
  assert.deepEqual(
    inheritNote({ env: { kind: "local", inherit: "none" } }, ran),
    [],
  );
  // Guards: a replay touched no HOME.
  assert.deepEqual(
    inheritNote({ env: own }, passedWith({ ...ran.run, replayed: true })),
    [],
  );
});

test("an eval that judged no claim reads as its own outcome and exit code, never as a failed claim", () => {
  const bill = billOf([paidUsage(1)]);
  const run = { bill, report: {} };
  const failed = kitVerdict({ kind: "failed", why: "f", claims: 1, run }, "x");
  (["incomplete", "inconclusive"] as const).forEach((kind) => {
    const v = kitVerdict({ kind, why: "w", run }, "x");
    // Guards: "nothing was decided" and "the claim is false" stay apart for a
    // caller and for CI (#1268), and lost runs apart from no answer (#1389).
    assert.equal(v.outcome.kind, kind);
    assert.equal(exitCodeOf(v.outcome), INCOMPLETE_EXIT_CODE);
    assert.notEqual(exitCodeOf(v.outcome), exitCodeOf(failed.outcome));
    // Guards: a caller of paid_runEval reads the scores off the outcome.
    assert.equal("report" in v.outcome && v.outcome.report, run.report);
  });
  assert.notEqual(
    INCOMPLETE_EXIT_CODE,
    exitCodeOf({ kind: "passed", report: {} }),
  );
});

/** A one-statistic report over one run. */
const scored = (value: number): unknown => ({
  score: stat<number, number, null>({ id: "t:value" }, () => value)(
    makeSamples(
      [seal({ case: null, index: 0, trial: 0, usage: paidUsage(1), value })],
      [],
      {},
    ),
    seal<ReduceInput>({
      trials: 1,
      usage: billOf([]),
      io: fakeIo(),
      cannotTell,
    }),
  ),
});

test("every outcome that started runs prints its bill and its scores, whatever its kind", () => {
  const run = { bill: billOf([paidUsage(1)]), report: scored(7) };
  const outcomes: readonly KitOutcome<unknown>[] = [
    { kind: "passed", claims: 1, run },
    { kind: "failed", why: "f", claims: 1, run },
    { kind: "measured", run },
    { kind: "incomplete", why: "lost", run },
    { kind: "inconclusive", why: "tie", run },
  ];
  outcomes.forEach((o) => {
    const { lines } = kitVerdict(o, "x");
    // Guards (#1388): `testbud eval` printed a cost and no number it bought.
    assert.equal(lines[0], billLine(run.bill), o.kind);
    assert.match(lines[1] ?? "", /score 7/, o.kind);
  });
});

test("an eval that started no run prints neither", () => {
  const { lines } = kitVerdict({ kind: "refused", why: "no" }, "x");
  // Guards: silent on correct, before the lines above.
  assert.deepEqual(lines, []);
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

/**
 * `base` with every run a clean exit whose skills the parser observed, and
 * its firing signal set to `firing`.
 */
async function firingAs(
  base: HarnessAdapter,
  firing: SkillFiringSignal,
): Promise<HarnessAdapter> {
  const silent = await silentWith(base, undefined);
  if (!silent.harnessTesting) throw new Error("not a live adapter");
  const live = await silent.liveDriver();
  const parse: typeof live.evalDriver.parse = (out) => ({
    ...live.evalDriver.parse(out),
    skills: { observable: true, fired: [] },
  });
  return {
    ...silent,
    liveDriver: () =>
      Promise.resolve({
        ...live,
        firing,
        evalDriver: { ...live.evalDriver, parse },
      }),
  };
}

const INFERRED = "firing was read off a file read";

/** The caveat notices of one two-run eval on `adapter`. */
async function caveatsOf(adapter: HarnessAdapter): Promise<readonly Notice[]> {
  const heard = recording();
  await runDefinition(withInstructions(adapter), {
    label: "evals/firing.eval.mjs",
    ...testRunOptions(),
    print: { say: () => undefined, notify: heard.notify },
    adapter,
    machine: evalKitMachine,
  });
  return heard.seen.filter((n) => n.kind === "caveat");
}

sharedSuite("the six-concept eval's inferred-firing caveat", (base) => {
  test("printed once when the runs' firing was inferred", async () => {
    const seen = await caveatsOf(
      await firingAs(base, { kind: "inferred", caveat: INFERRED }),
    );
    // Guards: a number whose firing was deduced never prints bare, and two
    // runs carrying the same caveat say it once.
    assert.equal(seen.length, 1, JSON.stringify(seen));
    assert.ok(seen[0]?.text.includes(INFERRED), seen[0]?.text);
  });

  test("nothing when the runs' firing was an event", async () => {
    const seen = await caveatsOf(await firingAs(base, { kind: "event" }));
    // Guards: silent on correct, before the caveat above.
    assert.deepEqual(seen, []);
  });
});

/** The notices of one run of `adapter` started with `env`, naming a metered key. */
async function meteredNotices(
  adapter: HarnessAdapter,
  env: Readonly<Record<string, string>>,
): Promise<readonly string[]> {
  const heard = recording();
  const options = testRunOptions();
  await runDefinition(withInstructions(adapter), {
    label: "evals/metered.eval.mjs",
    ...options,
    proc: evalProcessOf({ ...options.proc, env }),
    print: { say: () => undefined, notify: heard.notify },
    adapter,
    machine: evalKitMachine,
  });
  return heard.seen.flatMap((n) =>
    n.text.includes("METERED") ? [n.text] : [],
  );
}

sharedSuite("the six-concept eval's metered-key warning", (base) => {
  test("printed exactly when the harness hands the key to its runs", async () => {
    const [key] = KEY_VARS;
    const adapter = await silentWith(base, undefined);
    const handed = base.runtime?.runEnv?.keep.includes(key) === true;
    // Guards: a paid eval is never silent about per-token billing, and a key
    // the harness never passes on is not blamed for a bill.
    const seen = await meteredNotices(adapter, { [key]: "k" });
    assert.equal(seen.length, handed ? 1 : 0, seen.join("\n"));
    assert.deepEqual(await meteredNotices(adapter, {}), []);
  });
});

sharedSuite("the six-concept eval's real-HOME note", (base) => {
  test("a run on the real HOME prints its reason", async () => {
    const heard = recording();
    const adapter = await silentWith(base, undefined);
    const def = omit(withInstructions(adapter), ["sandbox"]);
    const reason = "needs my own MCP server";
    await runDefinition(
      { ...def, env: { kind: "local", inherit: "all", reason } },
      {
        label: "evals/home.eval.mjs",
        ...testRunOptions(),
        print: { say: () => undefined, notify: heard.notify },
        adapter,
        machine: evalKitMachine,
      },
    );
    const said = heard.seen.map((n) => n.text).join("\n");
    // Guards: a number measured on one person's HOME never prints bare.
    assert.ok(said.includes(reason), said);
  });
});
