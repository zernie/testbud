/**
 * The six-concept eval's lock (`./eval-kit-lock.ts`) at the seam where a run
 * ends: a run that did not complete never becomes a recorded result, and the
 * definition's `lock.env` reaches the lock's tracking, and each definition
 * value that steers a run is in the lock's hash. Driven through
 * `runDefinition`, as `testbud eval` runs a file, on every built-in adapter.
 */
import { it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EVAL_DEFINITION } from "./eval-define.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDriver, RunOut } from "./core/eval-driver.js";
import type { RequestCapture } from "./core/runtime.js";
import type { GateView } from "./core/eval-kit/gate-types.js";
import type { Run } from "./core/eval-kit/run.js";
import type { Samples, ReduceInput } from "./core/eval-kit/samples.js";
import type { Stat } from "./core/eval-kit/stat.js";
import { stat } from "./core/eval-kit/stat-build.js";
import { exitCodeOf, runDefinition } from "./eval-run.js";
import type { EvalOutcome } from "./eval-outcome.js";
import { runDefaultsOf } from "./core/live-driver.js";
import { DEFAULT_LOCK_DIR, lockPath } from "./eval-lock.js";
import {
  withLockTracking,
  type LockTracking,
  type TrackedInputs,
} from "./core/eval-tracked.js";
import type { Printer } from "./core/notice.js";
import { recording, testRunOptions } from "./eval.test-support.js";

const NAME = "evals/kit.eval.mjs";

const fired = stat<number, number, { readonly n: number }>(
  { id: "t:fired" },
  (xs) => xs.filter((x) => x.value === 1).length / xs.length,
);

/** A should-not eval: it passes while the skill fires on at most 10% of runs. */
const shouldNot = (patch: object = {}) => ({
  [EVAL_DEFINITION]: true,
  cases: () => [{ n: 0 }],
  trials: 2,
  sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
  task: () => ({ prompt: "do not fire" }),
  score: (run: Run) => (run.output.includes("fired") ? 1 : 0),
  report: (s: Samples<{ readonly n: number }, number>, i: ReduceInput) => ({
    fired: fired(s, i),
  }),
  assert: (r: GateView<{ readonly fired: Stat<number> }>) =>
    r.fired.atMost(0.1),
  ...patch,
});

/** `base` with every live run returning `out`, its driver's `runError` kept or dropped. */
async function harnessReturning(
  base: HarnessAdapter,
  out: RunOut,
  o: { readonly driver: "own" | "third-party"; readonly runs?: RunOut[] },
): Promise<HarnessAdapter> {
  if (!base.harnessTesting) throw new Error("not a live adapter");
  const live = await base.liveDriver();
  const { runError, ...rest } = live.evalDriver;
  const evalDriver: EvalDriver = {
    ...(o.driver === "own" && runError !== undefined ? { runError } : {}),
    ...rest,
    runner: () => {
      o.runs?.push(out);
      return Promise.resolve(out);
    },
  };
  return {
    ...base,
    liveDriver: () => Promise.resolve({ ...live, evalDriver }),
  };
}

/** Run `body` in a scratch folder with the lock in `mode`, then put both back. */
async function inScratch(
  mode: "check" | "update",
  body: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "tb-kit-lock-"));
  const saved = { cwd: process.cwd(), mode: process.env["TESTBUD_EVAL_LOCK"] };
  process.chdir(dir);
  process.env["TESTBUD_EVAL_LOCK"] = mode;
  try {
    await body(dir);
  } finally {
    process.chdir(saved.cwd);
    if (saved.mode === undefined) delete process.env["TESTBUD_EVAL_LOCK"];
    else process.env["TESTBUD_EVAL_LOCK"] = saved.mode;
    rmSync(dir, { recursive: true, force: true });
  }
}

const locked = (
  definition: object,
  adapter: HarnessAdapter,
  print: Printer = testRunOptions().print,
) =>
  runDefinition(definition, {
    label: NAME,
    ...testRunOptions(),
    print,
    lockName: NAME,
    adapter,
    machine: evalKitMachine,
  });

/** A run that never completed, as a stand-in runner returns it. */
const UNFINISHED: readonly (readonly [string, RunOut])[] = [
  ["a crash (exit 101, no error event)", { code: 101, stdout: "" }],
  ["a hang the timeout killed", { code: -1, stdout: "", timedOut: true }],
];

const lostRunCases = (adapter: HarnessAdapter): void => {
  it.each(
    UNFINISHED.flatMap(([what, out]) =>
      (["own", "third-party"] as const).map(
        (driver) => [what, driver, out] as const,
      ),
    ),
  )(
    "--update of a should-not eval over %s (%s driver) fails and writes no lock",
    async (_what, driver, out) => {
      await inScratch("update", async (dir) => {
        const outcome = await locked(
          shouldNot(),
          await harnessReturning(adapter, out, { driver }),
        );
        // Guards (P0): a run that did not complete is lost, never a "did not
        // fire" that passes a should-not gate, whatever the driver's runError
        // says or whether it has one.
        assert.notEqual(outcome.kind, "passed");
        assert.notEqual(exitCodeOf(outcome), 0);
        assert.equal(
          existsSync(lockPath(join(dir, DEFAULT_LOCK_DIR), NAME)),
          false,
        );
      });
    },
  );
};

const defStaleCases = (adapter: HarnessAdapter): void => {
  it("--check fails stale when the spend cap changed since --update, where runs report a cost", async () => {
    const clean = { code: 0, stdout: "" };
    const live = await harnessReturning(adapter, clean, { driver: "own" });
    const { costUsd } = await (live.harnessTesting
      ? live.liveDriver()
      : Promise.reject(new Error("not a live adapter")));
    await inScratch("update", async () => {
      assert.equal((await locked(shouldNot(), live)).kind, "passed");
      process.env["TESTBUD_EVAL_LOCK"] = "check";
      const outcome = await locked(shouldNot({ maxCostUsd: 2 }), live);
      const message = "message" in outcome ? outcome.message : "";
      // Guards (P0): a moved cap is stale, never a replay of the old result;
      // on a harness whose runs report no cost the cap is refused before any run.
      assert.match(
        message,
        costUsd?.kind === "unreported"
          ? /maxCostUsd: .*reports no USD cost/
          : /STALE/,
      );
    });
  });

  it.each([
    ["where the agent runs", { env: { kind: "local", inherit: "none" } }],
    ["the sandbox", { sandbox: { dangerouslyUnsandboxed: "another reason" } }],
    ["the host-run permission", { unconfinedSh: { reason: "a script" } }],
    [
      "a run's time limit",
      { task: () => ({ prompt: "do not fire", timeoutMs: 5000 }) },
    ],
  ])(
    "--check fails stale when %s changed since --update, without a run",
    async (_what, patch) => {
      const runs: RunOut[] = [];
      const clean = { code: 0, stdout: "" };
      const live = await harnessReturning(adapter, clean, {
        driver: "own",
        runs,
      });
      await inScratch("update", async () => {
        assert.equal((await locked(shouldNot(), live)).kind, "passed");
        process.env["TESTBUD_EVAL_LOCK"] = "check";
        runs.length = 0;
        const outcome = await locked(shouldNot(patch), live);
        // Guards (P0): a definition value that steers a run is hashed, so a
        // moved one is stale, never a replay of the old result.
        assert.equal(outcome.kind, "failed");
        assert.match(outcome.kind === "failed" ? outcome.message : "", /STALE/);
        assert.equal(runs.length, 0);
      });
    },
  );
};

/**
 * `adapter` with its request-body channel flipped: a harness that can read
 * what reached the model loses the channel, one that cannot gains a stand-in
 * that reads nothing. The lock was recorded under the other policy.
 */
function flippedCapture(adapter: HarnessAdapter): HarnessAdapter {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const { requestCapture, ...runtime } = adapter.runtime;
  const standIn: RequestCapture = {
    layout: adapter.layout,
    open: () => ({
      env: {},
      reset: () => undefined,
      firstRequest: () => undefined,
      close: () => undefined,
    }),
  };
  return {
    ...adapter,
    runtime:
      requestCapture === undefined
        ? { ...runtime, requestCapture: standIn }
        : runtime,
  };
}

const contextCheckCases = (adapter: HarnessAdapter): void => {
  it("--check fails stale when the harness's context check differs from the recorded one, without a run", async () => {
    const runs: RunOut[] = [];
    const clean = { code: 0, stdout: "" };
    const live = await harnessReturning(adapter, clean, {
      driver: "own",
      runs,
    });
    await inScratch("update", async () => {
      assert.equal((await locked(shouldNot(), live)).kind, "passed");
      process.env["TESTBUD_EVAL_LOCK"] = "check";
      runs.length = 0;
      const outcome = await locked(shouldNot(), flippedCapture(live));
      // Guards (P1): runs recorded without the context check never replay
      // as checked ones, and the reverse: the policy is in the lock's hash.
      assert.equal(outcome.kind, "failed");
      assert.match(outcome.kind === "failed" ? outcome.message : "", /STALE/);
      assert.equal(runs.length, 0);
    });
  });
};

/** A tracking record with nothing in it: the fake tracking's every answer. */
const UNTOUCHED: TrackedInputs = {
  code: {},
  imports: [],
  unresolved: [],
  reads: {},
  absent: [],
  env: {},
  envUnlocked: [],
  envEnumerated: false,
};

const lockEnvCases = (adapter: HarnessAdapter): void => {
  it("a six-concept eval's lock.env reaches the lock's tracking at --update and --check", async () => {
    const declared: (readonly string[])[] = [];
    const tracking: LockTracking = {
      readiness: () => ({ kind: "ready" }),
      record: (env) => {
        declared.push(env);
        return { tracked: UNTOUCHED, notes: [] };
      },
      drift: (_recorded, env) => {
        declared.push(env);
        return [];
      },
    };
    const clean = { code: 0, stdout: "" };
    const live = await harnessReturning(adapter, clean, { driver: "own" });
    const def = shouldNot({ lock: { env: ["KIT_KNOB"] } });
    await inScratch("update", async () => {
      await withLockTracking(tracking, () => locked(def, live));
      process.env["TESTBUD_EVAL_LOCK"] = "check";
      await withLockTracking(tracking, () => locked(def, live));
    });
    // Guards: the kit form declares the env its result reads in `lock.env`,
    // the key the lock's warning names, so a declared variable is tracked.
    assert.deepEqual(declared, [["KIT_KNOB"], ["KIT_KNOB"]]);
  });
};

const noteCases = (adapter: HarnessAdapter): void => {
  it("--update of a six-concept eval notes the lock it wrote, as a notice", async () => {
    const live = await harnessReturning(
      adapter,
      { code: 0, stdout: "" },
      { driver: "own" },
    );
    const heard = recording();
    const said: string[] = [];
    const print: Printer = {
      say: (t) => said.push(t) && undefined,
      notify: heard.notify,
    };
    await inScratch("update", async () => {
      assert.equal((await locked(shouldNot(), live, print)).kind, "passed");
    });
    // Guards: the kit path hands its lock note to the root's notify, notice-level, naming the eval.
    const notes = heard.seen.filter(
      (n) => n.kind === "annotated" && n.level === "notice",
    );
    assert.equal(notes.length, 1);
    assert.ok(notes[0]?.text.includes(NAME), notes[0]?.text);
    // Guards: the report itself is the run's own output, never a notice.
    assert.ok(said.length > 0);
  });
};

/** Record `shouldNot()` with `--update`, then `--check` it with `patch` applied. */
async function recheck(
  adapter: HarnessAdapter,
  patch: object,
): Promise<{ readonly outcome: EvalOutcome<unknown>; readonly runs: number }> {
  const runs: RunOut[] = [];
  const live = await harnessReturning(
    adapter,
    { code: 0, stdout: "" },
    { driver: "own", runs },
  );
  let outcome: EvalOutcome<unknown> = { kind: "skipped", reason: "not run" };
  await inScratch("update", async () => {
    assert.equal((await locked(shouldNot(), live)).kind, "passed");
    process.env["TESTBUD_EVAL_LOCK"] = "check";
    runs.length = 0;
    outcome = await locked(shouldNot(patch), live);
  });
  return { outcome, runs: runs.length };
}

const modelCases = (adapter: HarnessAdapter): void => {
  it("--check replays when the eval now names the model its runs already used", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const d = runDefaultsOf(await adapter.liveDriver());
    // The same run spelled differently: the harness default named outright,
    // or, where the harness picks its own, a battery preference it ignores.
    const patch =
      d.model.kind === "passed"
        ? { model: d.model.model }
        : { defaultModel: "a-battery-preference" };
    const { outcome, runs } = await recheck(adapter, patch);
    // Guards (P1): the lock hashes each request as resolved, so naming the
    // model a run already used is a replay, never a false stale.
    assert.equal(outcome.kind, "passed");
    assert.equal(runs, 0);
  });

  it("--check of a moved model fails stale naming both models, or is refused where the harness picks", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const d = runDefaultsOf(await adapter.liveDriver());
    const { outcome, runs } = await recheck(adapter, {
      model: "another-model",
    });
    const message =
      outcome.kind === "failed" || outcome.kind === "refused"
        ? outcome.message
        : "";
    assert.equal(runs, 0);
    if (d.model.kind === "passed") {
      // Guards: the stale line names the recorded model and the new one.
      assert.equal(outcome.kind, "failed");
      assert.ok(message.includes(`"${d.model.model}"`), message);
      assert.ok(message.includes(`"another-model"`), message);
    } else if (d.model.kind === "harness-picks") {
      // Guards: a model that would change nothing is refused before any run.
      assert.equal(outcome.kind, "refused");
      assert.ok(message.includes(d.model.why), message);
    }
  });
};

const pickedCases = (adapter: HarnessAdapter): void => {
  it.each([
    ["tools", { tools: ["Read"] }],
    ["settings", { settings: { a: 1 } }],
  ] as const)(
    "a request's %s run where the harness takes them, and are refused before any run where it picks",
    async (field, named) => {
      if (!adapter.harnessTesting) throw new Error("not a live adapter");
      const runs: RunOut[] = [];
      const live = await harnessReturning(
        adapter,
        { code: 0, stdout: "" },
        { driver: "own", runs },
      );
      const d = runDefaultsOf(await adapter.liveDriver());
      const task = () => ({ prompt: "do not fire", ...named });
      let outcome: EvalOutcome<unknown> = { kind: "skipped", reason: "" };
      await inScratch("update", async () => {
        outcome = await locked(shouldNot({ task }), live);
      });
      const by = d[field];
      // Guards (P1): a value a harness ignores passed silently, and the lock recorded it as used.
      if (by.kind === "harness-picks") {
        assert.equal(outcome.kind, "refused");
        assert.equal(runs.length, 0);
      } else assert.equal(outcome.kind, "passed");
    },
  );
};

sharedSuite("the six-concept eval lock", (adapter) => {
  pickedCases(adapter);
  lostRunCases(adapter);
  lockEnvCases(adapter);
  noteCases(adapter);
  defStaleCases(adapter);
  modelCases(adapter);
  contextCheckCases(adapter);
});
