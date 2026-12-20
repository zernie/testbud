/**
 * The exit codes `src/eval-run.ts` answers with, and what its preflight
 * refuses before `skipIf`, and that `--check` starts no harness run for any
 * measurement (testbud#1239). The run itself is exercised through child
 * processes in `entries/eval.test.ts` and `eval-entry.test.ts`.
 */
import { it, test } from "vitest";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { EXIT, exitCodeFor } from "./core/exit-code.js";

import {
  UNANSWERED_STUB_EXIT_CODE,
  UNANSWERED_STUB_VERB_EXIT,
} from "./eval-entry.js";
import { EVAL_DEFINITION } from "./eval-define.js";
import { diskView } from "./host/disk-view.io.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type {
  AgentRunArgs,
  ParsedModelRun,
  RunOut,
} from "./core/eval-driver.js";
import type { GateView } from "./core/eval-kit/gate-types.js";
import type { Run } from "./core/eval-kit/run.js";
import type { Samples, ReduceInput } from "./core/eval-kit/samples.js";
import { billOf } from "./core/eval-kit/bill.js";
import { paidUsage } from "./core/eval-kit/fake-run.test-support.js";
import { scorer } from "./core/eval-kit/def.js";
import { billLine, kitVerdict } from "./eval-kit-run.js";
import { stat } from "./core/eval-kit/stat-build.js";
import * as Schema from "effect/Schema";
import type { Stat } from "./core/eval-kit/stat.js";
import {
  exitCodeOf,
  publicExitCodeOf,
  runDefinition,
  type EvalOutcome,
} from "./eval-run.js";
import { measureSelectionMatrixLocked } from "./eval-selection-lock.js";
import { DEFAULT_LOCK_DIR, lockPath } from "./eval-lock.js";
import { testContext, testRunOptions } from "./eval.test-support.js";

/** Run `def` as `testbud eval <label>` would, with `more` options on top. */
const runAs = (
  def: object,
  label = "t.eval.mjs",
  more: Partial<Parameters<typeof runDefinition>[1]> = {},
) =>
  runDefinition(def, {
    label,
    ...testRunOptions(),
    ...more,
  });

const failedWith = (code: number): EvalOutcome => ({
  kind: "failed",
  code,
  message: "m",
  report: undefined,
});

test("publicExitCodeOf gives the code `testbud eval` exits with, not the child's sentinel", () => {
  // Guards: Codex finding on #587 — `paid_runEval` exited 78 on an unanswered
  // stub where `testbud eval` exits 2 for the same eval.
  assert.equal(
    exitCodeOf(failedWith(UNANSWERED_STUB_EXIT_CODE)),
    UNANSWERED_STUB_EXIT_CODE,
  );
  assert.equal(
    publicExitCodeOf(failedWith(UNANSWERED_STUB_EXIT_CODE)),
    UNANSWERED_STUB_VERB_EXIT,
  );
  // Guards: `testbud eval` stops with EXIT.cannotRun and prints this constant as its code.
  assert.equal(UNANSWERED_STUB_VERB_EXIT, exitCodeFor(EXIT.cannotRun));
  // The quiet half: every other code passes through unchanged.
  assert.equal(publicExitCodeOf(failedWith(1)), 1);
  assert.equal(publicExitCodeOf({ kind: "refused", message: "m" }), 1);
  assert.equal(publicExitCodeOf({ kind: "skipped", reason: "r" }), 77);
});

test("a malformed case list is refused before skipIf runs", async () => {
  const skips: string[] = [];
  const definition = {
    [EVAL_DEFINITION]: true,
    runEval: {
      env: { kind: "local", inherit: "all", reason: "unit test" },
      experimental_regressionCases: [{ id: "no-repo" }],
    },
    skipIf: () => {
      skips.push("asked");
      return "no agent binary here";
    },
  };
  const outcome = await runAs(definition, "cases.eval.mjs");
  // Guards: a file that skips on this machine still shows its broken case list.
  assert.equal(outcome.kind, "refused");
  assert.deepEqual(skips, []);
});

/** A finished fake run: one turn, nothing fired, no usage reported. */
const FAKE_RUN = {
  turns: { state: "reported", value: 1 },
  output: "",
  replies: { observable: true, items: [] },
  toolCalls: [],
  hooks: { observable: true, declared: [], fired: [] },
  subagents: [],
  usage: {
    costUsd: { state: "unreported", harness: "fake", why: "a fake run" },
    tokens: { state: "unreported", harness: "fake", why: "a fake run" },
    cacheTokens: { state: "unreported", harness: "fake", why: "a fake run" },
  },
} as const;

/** A trigger-rate description on a fake runner whose runs exit with `code()`. */
const triggerDefinition = (
  o: { trials: number; code: () => number },
  assert?: () => void,
) => ({
  [EVAL_DEFINITION]: true,
  measureTriggerRate: {
    pluginDir: "/p",
    stubSkillBodies: false,
    prompts: ["x one"],
    minPrompts: 1,
    minDistance: 0,
    fired: () => false,
    trials: o.trials,
    spacingSec: 0,
    sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
  },
  evalDriver: {
    runner: () => Promise.resolve({ code: o.code(), stdout: "" }),
    parse: () => FAKE_RUN,
  },
  ...(assert === undefined ? {} : { assert }),
});

test("a description with no `assert` ends `measured`, not `passed`, exit 0", async () => {
  const definition = (assert?: () => void) =>
    triggerDefinition({ trials: 1, code: () => 0 }, assert);
  // Guards: #422 — an eval that cannot fail is not reported as one that passed.
  const ungated = await runAs(definition());
  assert.equal(ungated.kind, "measured");
  assert.equal(exitCodeOf(ungated), 0);
  // The quiet half: with an `assert` that holds, it passed.
  assert.equal((await runAs(definition(() => undefined))).kind, "passed");
});

test("a trigger-rate run with lost runs ends incomplete, exit 3, never passed", async () => {
  let call = 0;
  // Every other run is lost: it exited non-zero.
  const lossy = { trials: 4, code: () => call++ % 2 };
  const outcome = await runAs(triggerDefinition(lossy, () => undefined));
  // Guards (P0): a rate over the half that finished is never judged: exit 3.
  assert.equal(outcome.kind, "incomplete");
  assert.equal(exitCodeOf(outcome), 3);
});

/** `base`, its live runner and parser replaced: every run says `reply`. */
async function fakeHarness(
  base: HarnessAdapter,
  reply: string,
  seen: AgentRunArgs[] = [],
): Promise<HarnessAdapter> {
  if (!base.harnessTesting) throw new Error("not a live adapter");
  const live = await base.liveDriver();
  const runner = (a: AgentRunArgs) => {
    seen.push(a);
    return Promise.resolve({ code: 0, stdout: reply });
  };
  const parse = (out: RunOut): ParsedModelRun => ({
    ...live.evalDriver.parse({ code: 0, stdout: "" }),
    output: out.stdout,
  });
  return {
    ...base,
    liveDriver: () =>
      Promise.resolve({
        ...live,
        // A cap is planned on every adapter: its refusal where runs report no cost is plan.test.ts's.
        costUsd: { kind: "reported" },
        evalDriver: { ...live.evalDriver, runner, parse },
      }),
  };
}

const kitRate = stat<number, number, { readonly n: number }>(
  { id: "t:rate" },
  (xs) => xs.filter((x) => x.value === 1).length / xs.length,
);

/** A six-concept description whose score is 1 when the agent said "yes". */
const kitDefinition = (patch: object = {}) => ({
  [EVAL_DEFINITION]: true,
  cases: () => [{ n: 0 }],
  trials: 2,
  sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
  task: () => ({ prompt: "say yes" }),
  score: (run: Run) => (run.output === "yes" ? 1 : 0),
  report: (s: Samples<{ readonly n: number }, number>, i: ReduceInput) => ({
    rate: kitRate(s, i),
  }),
  assert: (r: GateView<{ readonly rate: Stat<number> }>) => r.rate.atLeast(0.9),
  ...patch,
});

/** Run `definition` on `adapter`, every agent run answering `reply`. */
const kitRunner =
  (adapter: HarnessAdapter) =>
  async (
    definition: object,
    reply: string,
    o: { readonly trials?: number; readonly seen?: AgentRunArgs[] } = {},
  ) =>
    runAs(definition, "kit.eval.mjs", {
      trials: o.trials,
      adapter: await fakeHarness(adapter, reply, o.seen),
      machine: evalKitMachine,
    });

const kitVerdictCases = (adapter: HarnessAdapter): void => {
  const runKit = kitRunner(adapter);

  it("a six-concept description runs on the harness, and its claim decides the exit code", async () => {
    const pass = await runKit(kitDefinition(), "yes");
    // Guards: a TRUE claim over measured runs passes (exit 0).
    assert.equal(pass.kind, "passed");
    assert.equal(exitCodeOf(pass), 0);
    const fail = await runKit(kitDefinition(), "no");
    // Guards (P0): a FALSE claim fails the run, never exit 0.
    assert.equal(fail.kind, "failed");
    assert.notEqual(exitCodeOf(fail), 0);
  });

  it("a six-concept run that left no evidence never passes", async () => {
    const lost = await runKit(
      kitDefinition({
        score: (_run: Run, ctx: { cannotTell: (why: string) => unknown }) =>
          ctx.cannotTell("no field"),
      }),
      "yes",
    );
    // Guards (P0): unknown evidence never passes, whatever the claim would say, and reads as incomplete, not as a false claim (#1268).
    assert.equal(lost.kind, "incomplete");
    assert.notEqual(exitCodeOf(lost), 0);
  });
};

test("a replayed six-concept outcome prints no bill: nothing ran", () => {
  const bill = billOf([paidUsage(1)]);
  const ran = kitVerdict({ kind: "passed", bill, claims: 1, report: {} }, "x");
  const replayed = kitVerdict(
    { kind: "passed", bill, claims: 1, report: {}, replayed: true },
    "x",
  );
  // Guards: --check never reports the recorded spend as if it had just run.
  assert.deepEqual(ran.lines, [billLine(bill)]);
  assert.equal(replayed.lines.includes(billLine(bill)), false);
  assert.equal(replayed.outcome.kind, "passed");
});

const kitRunCases = (adapter: HarnessAdapter): void => {
  const runKit = kitRunner(adapter);
  it("a six-concept description takes the runner's trial override and is measured without assert", async () => {
    const seen: AgentRunArgs[] = [];
    const measured = await runKit(kitDefinition({ assert: undefined }), "yes", {
      trials: 3,
      seen,
    });
    // Guards: `--trials` reaches the new form too, and no gate is never a pass.
    assert.equal(measured.kind, "measured");
    assert.equal(seen.length, 3);
  });

  it("a six-concept description that does not parse is refused, and none of its pieces runs", async () => {
    const called: string[] = [];
    const piece = (name: string) => () => {
      called.push(name);
      throw new Error(`${name} ran`);
    };
    const outcome = await runKit(
      {
        [EVAL_DEFINITION]: true,
        cases: piece("cases"),
        trials: 0,
        task: piece("task"),
        score: piece("score"),
        report: piece("report"),
        skipIf: piece("skipIf"),
      },
      "yes",
    );
    // Guards: a malformed new-form eval is refused before anything runs.
    assert.equal(outcome.kind, "refused");
    assert.deepEqual(called, []);
  });
};

const kitBudgetCases = (adapter: HarnessAdapter): void => {
  const runKit = kitRunner(adapter);
  it("a six-concept run gets the budget not yet charged as its own cap", async () => {
    const seen: AgentRunArgs[] = [];
    await runKit(kitDefinition({ maxCostUsd: 1 }), "yes", { seen });
    // Guards: maxCostUsd reaches each run as runEval's does (--max-budget-usd).
    assert.equal(seen[0]?.maxBudgetUsd, 1);
    const free: AgentRunArgs[] = [];
    await runKit(kitDefinition(), "yes", { seen: free });
    assert.equal(free[0]?.maxBudgetUsd, undefined);
  });
};

const MinKey = Schema.Struct({ min: Schema.Number });

/** Run `definition` under the lock as `testbud eval evals/kit.eval.mjs` would. */
const kitLocked =
  (adapter: HarnessAdapter) =>
  async (definition: object, seen: AgentRunArgs[]) =>
    runAs(definition, "evals/kit.eval.mjs", {
      lockName: "evals/kit.eval.mjs",
      adapter: await fakeHarness(adapter, "yes", seen),
      machine: evalKitMachine,
    });

const setLockMode = (mode: "check" | "update"): void => {
  process.env["TESTBUD_EVAL_LOCK"] = mode;
};

const kitLockCases = (adapter: HarnessAdapter): void => {
  const run = kitLocked(adapter);

  it("--check with no lock fails a six-concept eval without starting a run", async () => {
    await inScratchRepo("check", async () => {
      const seen: AgentRunArgs[] = [];
      const outcome = await run(kitDefinition(), seen);
      assert.notEqual(outcome.kind, "passed");
      assert.notEqual(outcome.kind, "measured");
      // Guards (P0): a CI `--check` never spends a run, whatever the eval's form (#1239).
      assert.equal(seen.length, 0);
    });
  });

  it("--update records a six-concept eval, and --check replays it without a run", async () => {
    await inScratchRepo("update", async ({ dir }) => {
      const recorded = await run(kitDefinition(), []);
      assert.equal(recorded.kind, "passed");
      // Guards: `--update` writes the lock `--check` replays.
      assert.equal(
        existsSync(lockPath(join(dir, DEFAULT_LOCK_DIR), "evals/kit.eval.mjs")),
        true,
      );
      setLockMode("check");
      const seen: AgentRunArgs[] = [];
      const replayed = await run(kitDefinition(), seen);
      // Guards (P0): the replay says what was recorded, and starts nothing.
      assert.equal(replayed.kind, "passed");
      assert.equal(seen.length, 0);
    });
  });

  it.each([
    ["a looser bar passes", { assert: undefined }, "measured"],
    [
      "a bar the recorded rate misses fails",
      {
        assert: (r: GateView<{ readonly rate: Stat<number> }>) =>
          r.rate.atMost(0.5),
      },
      "failed",
    ],
  ])(
    "--check judges a changed assert over the recorded statistics without a run: %s",
    async (_what, patch, kind) => {
      await inScratchRepo("update", async () => {
        await run(kitDefinition(), []);
        setLockMode("check");
        const seen: AgentRunArgs[] = [];
        const outcome = await run(kitDefinition(patch), seen);
        // Guards (P0): `assert` is not a lock input, so --check judges the bar
        // as it reads NOW; replaying the recorded verdict would pass a tightened bar.
        assert.equal(outcome.kind, kind);
        assert.equal(seen.length, 0);
      });
    },
  );
};

const kitStaleCases = (adapter: HarnessAdapter): void => {
  const run = kitLocked(adapter);

  it("--check fails stale when a piece's key changed since --update, without a run", async () => {
    const keyed = (min: number) => ({
      score: scorer(
        {
          id: "t:yes",
          key: { min },
          schema: Schema.toStandardSchemaV1(MinKey),
        },
        (r: Run) => (r.output === "yes" ? 1 : 0),
      ),
    });
    await inScratchRepo("update", async () => {
      await run(kitDefinition(keyed(1)), []);
      setLockMode("check");
      const seen: AgentRunArgs[] = [];
      const outcome = await run(kitDefinition(keyed(2)), seen);
      // Guards (P0): a piece's options reach the lock through its key, so a
      // moved option is stale, never a replay of the old numbers.
      assert.equal(outcome.kind, "failed");
      assert.match(outcome.kind === "failed" ? outcome.message : "", /STALE/);
      assert.equal(seen.length, 0);
    });
  });

  it.each([
    ["a case value", { cases: () => [{ n: 1 }] }],
    ["the trial count", { trials: 3 }],
  ])(
    "--check fails stale when %s changed since --update, without a run",
    async (_what, patch) => {
      await inScratchRepo("update", async () => {
        await run(kitDefinition(), []);
        setLockMode("check");
        const seen: AgentRunArgs[] = [];
        const outcome = await run(kitDefinition(patch), seen);
        // Guards (P0): a moved plan never replays an old result as fresh.
        assert.equal(outcome.kind, "failed");
        assert.match(outcome.kind === "failed" ? outcome.message : "", /STALE/);
        assert.equal(seen.length, 0);
      });
    },
  );
};

sharedSuite("a six-concept description through runDefinition", (adapter) => {
  kitVerdictCases(adapter);
  kitRunCases(adapter);
  kitBudgetCases(adapter);
  kitLockCases(adapter);
  kitStaleCases(adapter);
});

// --- `--check` never starts the harness (testbud#1239) ------------------------

const MODEL = "claude-sonnet-4-6-20260101";

/**
 * A scratch repo with a two-skill plugin, and a fake `claude` first on PATH
 * that leaves a marker when anything starts it. Runs `body` with the lock
 * mode set and the repo as the working folder, then puts both back.
 */
async function inScratchRepo(
  mode: "check" | "update",
  body: (repo: {
    dir: string;
    started: () => boolean;
    forget: () => void;
  }) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "tb-eval-run-"));
  const bin = join(dir, "bin");
  const marker = join(dir, "started");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\ntouch "${marker}"\nexit 0\n`);
  chmodSync(join(bin, "claude"), 0o755);
  for (const name of ["a", "b"]) {
    mkdirSync(join(dir, "plugin", "skills", name), { recursive: true });
    writeFileSync(
      join(dir, "plugin", "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: does ${name}\n---\nbody\n`,
    );
  }
  const saved = { cwd: process.cwd(), env: { ...process.env } };
  process.chdir(dir);
  process.env["PATH"] = `${bin}${delimiter}${saved.env["PATH"] ?? ""}`;
  process.env["TESTBUD_EVAL_LOCK"] = mode;
  try {
    await body({
      dir,
      started: () => existsSync(marker),
      forget: () => {
        rmSync(marker, { force: true });
      },
    });
  } finally {
    process.chdir(saved.cwd);
    process.env = saved.env;
    rmSync(dir, { recursive: true, force: true });
  }
}

const SELECTION = {
  pluginDir: "plugin",
  model: MODEL,
  prompts: { a: { prompts: ["do a"] }, b: { prompts: ["do b"] } },
};

const DECLARED = {
  runEval: {
    name: "outcome",
    env: { kind: "local", inherit: "all", reason: "unit test" },
    task: "do it",
    model: MODEL,
    measure: () => ({ ok: 1 }),
  },
  measureTriggerRate: {
    name: "trigger",
    pluginDir: "plugin",
    prompts: ["do a", "please do a"],
    fired: () => true,
    minPrompts: 1,
    minDistance: 0,
    model: MODEL,
    sandbox: { dangerouslyUnsandboxed: "unit test: no run may start" },
  },
  measureSelectionMatrix: SELECTION,
} as const;

const runIn = (kind: keyof typeof DECLARED, lockName?: string) =>
  runAs(
    { [EVAL_DEFINITION]: true, [kind]: DECLARED[kind] },
    `${kind}.eval.mjs`,
    {
      lockName,
    },
  );

test.each(["runEval", "measureTriggerRate", "measureSelectionMatrix"] as const)(
  "--check with no lock fails %s without starting the harness",
  async (kind) => {
    await inScratchRepo("check", async ({ started }) => {
      const outcome = await runIn(kind, "evals/x.eval.mjs");
      assert.notEqual(outcome.kind, "passed");
      assert.notEqual(outcome.kind, "measured");
      // Guards: a CI `--check` never spends a run, whatever the measurement (#1239).
      assert.equal(started(), false);
    });
  },
);

test("--check replays a recorded selection matrix without starting the harness", async () => {
  const recorded = {
    available: true,
    skills: ["a", "b"],
    matrix: [
      [1, 0],
      [0, 1],
    ],
    perSkill: [],
    collisionRate: 0,
    n: 2,
  };
  await inScratchRepo("check", async ({ dir, started, forget }) => {
    await measureSelectionMatrixLocked(SELECTION, {
      lockName: "evals/sel.eval.mjs",
      viewOf: diskView,
      ...testContext(),
      measure: () => Promise.resolve(recorded),
      lock: { mode: "update", dir: join(dir, DEFAULT_LOCK_DIR) },
    });
    // Recording asks the harness for its version; only the check is watched.
    forget();
    const outcome = await runIn("measureSelectionMatrix", "evals/sel.eval.mjs");
    assert.equal(outcome.kind, "measured");
    assert.deepEqual(
      outcome.kind === "measured" ? outcome.report : undefined,
      recorded,
    );
    assert.equal(started(), false);
  });
});
