/**
 * Tests for the trigger-rate measurement and its report (deterministic, no
 * model): an injected runner answers with canned stream-json, so the loop, the
 * `fired` predicate and the aggregation run here without the real `claude`.
 */
import { seal } from "./core/future.js";
import type { ToolCall } from "./core/harness-driver.js";
import { test } from "vitest";
import assert from "node:assert/strict";
import { readModelRun, reportedModelRun } from "./core/parsed-model-run.js";

import {
  writeFileSync,
  mkdirSync,
  existsSync,
  readFileSync,
  symlinkSync,
  cpSync as cpSyncForTest,
} from "node:fs";
import { ContainerRefusalError } from "./eval-container.js";
import { claudeCodeLiveDriver } from "./eval.js";
import { measureTriggerRateWith, testContext } from "./eval.test-support.js";
import { startLossOf } from "./core/start-failure.js";
import type { RunUsage, Trace } from "./core/eval-driver.js";
import { join } from "node:path";

import {
  parseUsage,
  runPool,
  runPoolUntil,
  measureTriggerRate,
  runSkillSelectionTrial,
  type AgentRunArgs,
  type TriggerRateSpec,
  type AgentRunner,
  type RunOut,
  type ParsedModelRun,
  type ModelOutputParser,
  claudeRunError,
  claudeEvalDriver,
  parseClaudeRun,
  parseClaudeRunPlain,
} from "./eval.js";
import {
  spawnAgent,
  startFailure,
  withStartGuard,
} from "./eval-agent-spawn.js";
import { aggregateUsage } from "./core/eval-aggregate.js";
import { stubSkillBody } from "./core/eval-skill-files.js";
import {
  promptDistance,
  checkPromptDiversity,
  assertPromptDiversity,
} from "./core/prompt-diversity.js";
import { check } from "./check.js";

// The removed predicates, as the checks that replaced them.
const usedTool = (t: Trace, name: string): boolean =>
  check.tool(name).eval(t).verdict === "pass";
const skillResolved = (t: Trace, id: string): boolean =>
  check.skill(id).eval(t).verdict === "pass";
import { erroredInReport } from "./core/eval-report-failures.js";
import { noWatch, servedWatch } from "./core/served-model.js";
import { NOTHING_ASKED } from "./core/started-with.js";
import { makeTmpDir, cleanupTmpDir } from "./core/test-utils.js";

/**
 * The trigger core on a fake runner. testbud cannot confine a runner passed
 * in, so it runs only on the spec's opt-out; each test here is about what the
 * measurement does with the runs, not where they run.
 */
const fakeTrigger = (
  ...[spec, ...rest]: Parameters<typeof measureTriggerRateWith>
): ReturnType<typeof measureTriggerRateWith> =>
  measureTriggerRateWith(
    {
      sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
      ...spec,
    },
    ...rest,
  );

/** The `on` arm's canned stream: a Skill tool_use, a hook firing, a result with turns + answer. */
const ON_STREAM = [
  JSON.stringify({
    type: "assistant",
    message: {
      content: [{ type: "tool_use", id: "t1", name: "Skill", input: {} }],
    },
  }),
  JSON.stringify({
    type: "system",
    subtype: "hook_response",
    hook_name: "Stop",
    hook_event: "Stop",
    exit_code: 0,
    outcome: "success",
    output: "",
  }),
  JSON.stringify({ type: "result", result: "answer is on", num_turns: 2 }),
].join("\n");

test("the plain parse's result decodes through the parser port, as a wrapping adapter returns it", () => {
  const plain = parseClaudeRunPlain({ code: 0, stdout: ON_STREAM });
  // Guards (P0): an adapter that wraps the built-in parser never loses its runs as parse-failed.
  const run = reportedModelRun({ ...plain }, "the harness");
  assert.deepEqual(run.toolCalls, plain.toolCalls);
  assert.deepEqual(run.hooks, plain.hooks);
  assert.equal(run.toolCalls.length, 1);
});

test("both Claude Code parses carry the served model, so a wrapping adapter keeps it", () => {
  const stdout = JSON.stringify({
    type: "assistant",
    parent_tool_use_id: null,
    message: { model: "m-1", content: [] },
  });
  const served = { state: "reported", value: { answered: [{ model: "m-1" }] } };
  assert.deepEqual(
    parseClaudeRun({ code: 0, stdout }).experimental_servedModel,
    served,
  );
  // Guards (P0): the plain parse an adapter wraps does not drop the served model.
  assert.deepEqual(
    parseClaudeRunPlain({ code: 0, stdout }).experimental_servedModel,
    served,
  );
});

test("measureTriggerRateWith accepts a custom ModelOutputParser (non-Claude trace)", async () => {
  // Prove the trace-parser seam: a runner emitting a NON-Claude format + a custom
  // parser that understands it → firing is detected without any Claude stream-json.
  // This is the seam a Codex `codex exec --json` parser plugs into.
  const runner = (a: AgentRunArgs): Promise<{ code: number; stdout: string }> =>
    // a deliberately un-Claude-like line protocol
    Promise.resolve({
      code: 0,
      stdout: a.task.includes("fire") ? "CALLED:Skill:demo:test\n" : "NOOP\n",
    });
  const codexLikeParser = (out: {
    code: number;
    stdout: string;
  }): ParsedModelRun => {
    const calls = [...out.stdout.matchAll(/^CALLED:Skill:(\S+)$/gm)].map(
      (m) => ({
        name: "Skill",
        input: { skill: m[1] },
        resultText: "",
        outcome: { state: "succeeded" as const },
      }),
    );
    return {
      turns: { state: "reported", value: calls.length },
      output: out.stdout,
      replies: { observable: true, items: [] },
      toolCalls: calls,
      hooks: { observable: true, declared: [], fired: [] },
      subagents: [],
      usage: NO_USAGE_RUN,
    };
  };
  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["fire one", "ignore this", "fire two"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => skillResolved(t, "demo:test"),
      trials: 1,
      spacingSec: 0,
    },
    runner,
    { reader: { parse: codexLikeParser } },
  );
  assert.ok(Math.abs(report.rate - 2 / 3) < 1e-9); // 2 of 3 fired, via the custom parser
});

test("measureTriggerRateWith reads a parser in the earlier spelling as it meant", async () => {
  // A parser written before `turns` and `usage` could say "not reported":
  // plain numbers, and `costObserved: false` for a run whose cost was not
  // written. Every "fire" run reports 4 turns and $0.1; every other run
  // reports no cost.
  const runner = (a: AgentRunArgs): Promise<RunOut> =>
    Promise.resolve({ code: 0, stdout: a.task });
  const earlier = (out: RunOut): ParsedModelRun => {
    const fire = out.stdout.includes("fire");
    return {
      turns: fire ? 4 : 1,
      output: out.stdout,
      replies: { observable: true, items: [] },
      toolCalls: [],
      hooks: { observable: true, declared: [], fired: [] },
      subagents: [],
      usage: {
        costUsd: fire ? 0.1 : 0,
        durationMs: 0,
        inputTokens: 5,
        outputTokens: 7,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
      },
      ...(fire ? {} : { costObserved: false }),
    };
  };
  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["fire one", "ignore this", "fire two"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => t.turns === 4,
      trials: 1,
      spacingSec: 0,
    },
    runner,
    { reader: { parse: earlier } },
  );
  // Guards: a plain-number turn count is a reported one, read by the check.
  assert.ok(Math.abs(report.rate - 2 / 3) < 1e-9);
  // Guards (P0): `costObserved: false` is an unreported cost, never a $0 run;
  // an absent `costObserved` is a reported cost, as it always was.
  assert.ok(Math.abs(report.usage.totalCostUsd - 0.2) < 1e-9);
  assert.equal(report.usage.costUnreportedRuns, 1);
  assert.equal(report.usage.totalInputTokens, 15);
  assert.equal(report.usage.tokensUnreportedRuns, 0);
});

test("measureTriggerRateWith: a `fired` that reads a fact the run lacks leaves the run out", async () => {
  const runner = (a: AgentRunArgs): Promise<RunOut> =>
    Promise.resolve({ code: 0, stdout: a.task });
  // Every run lacks its turn count and its subagents.
  const parse: ModelOutputParser = (out) => ({
    turns: { state: "unreported", harness: "some-harness", why: "killed" },
    output: out.stdout,
    replies: { observable: true, items: [] },
    toolCalls: [],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    ...(out.stdout.includes("no gap")
      ? {}
      : { subagentsNotCaptured: { why: "it prints none" } }),
    usage: NO_USAGE_RUN,
  });
  const erroredWith = async (
    fired: TriggerRateSpec["fired"],
    prompt = "fire a",
  ): Promise<number> => {
    const report = await fakeTrigger(
      {
        pluginDir: "/p",
        stubSkillBodies: false,
        prompts: [prompt],
        minPrompts: 1,
        minDistance: 0,
        fired,
        trials: 1,
        spacingSec: 0,
      },
      runner,
      { reader: { parse } },
    );
    return report.errored ?? 0;
  };
  // Guards (P0): 0 turns, no subagent and no request were read as facts, so
  // each of these said "did not fire" about a run nobody could judge.
  assert.equal(await erroredWith((t) => t.turns > 1), 1);
  assert.equal(await erroredWith((t) => t.subagents?.length === 1), 1);
  assert.equal(await erroredWith((t) => t.modelRequests.length > 0), 1);
  // Guards: a parser that reads subagents has its empty list read as "none ran".
  const noSubagent: TriggerRateSpec["fired"] = (t) => t.subagents?.length === 1;
  assert.equal(await erroredWith(noSubagent, "no gap"), 0);
  // Guards: a predicate that says it cannot tell is not read as "did not fire".
  assert.equal(await erroredWith(() => "unknown"), 1);
  // Guards: a predicate's own bug is not a gap in the run.
  await assert.rejects(
    erroredWith(() => {
      throw new Error("a bug in the predicate");
    }),
    /a bug in the predicate/,
  );
});

test("measureTriggerRateWith excludes errored/rate-limited runs (not misses)", async () => {
  // A "boom" prompt errors; runError flags it. It must be dropped from n, not
  // scored as a recall-0 miss — the Codex usage-limit class of bug.
  const runner = (a: AgentRunArgs): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({
      code: 0,
      stdout: a.task.includes("boom") ? "RUN_ERROR" : "FIRED",
    });
  const parse: ModelOutputParser = (out) => ({
    turns: { state: "reported", value: 1 },
    output: out.stdout,
    replies: { observable: true, items: [] },
    toolCalls: out.stdout.includes("FIRED")
      ? [
          {
            name: "Skill",
            input: {},
            resultText: "",
            outcome: { state: "succeeded" },
          },
        ]
      : [],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    usage: NO_USAGE_RUN,
  });
  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["fire a", "boom b", "fire c"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => t.toolCalls.some((c) => c.name === "Skill"),
      trials: 1,
      spacingSec: 0,
    },
    runner,
    {
      reader: {
        parse,
        runError: (out) =>
          out.stdout.includes("RUN_ERROR") ? "errored" : null,
      },
    },
  );
  assert.equal(report.n, 2); // boom excluded
  assert.equal(report.errored, 1); // and surfaced
  assert.equal(report.rate, 1); // the 2 valid runs both fired
});

test("measureTriggerRateWith: a run the check cannot tell about is excluded, not a miss", async () => {
  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["fire a", "unsure b", "fire c"],
      minPrompts: 1,
      minDistance: 0,
      fired: {
        kind: "unsure-aware",
        eval: (t) =>
          t.output.includes("unsure")
            ? {
                verdict: "unknown",
                message: "cannot tell",
                harness: "h",
                why: "no trace",
              }
            : { verdict: "pass", score: 1, message: "fired" },
        toJSON: () => ({ kind: "unsure-aware" }),
      },
      trials: 1,
      spacingSec: 0,
    },
    (a) => Promise.resolve({ code: 0, stdout: a.task }),
    {
      reader: {
        parse: (out) => ({
          turns: { state: "reported", value: 1 },
          output: out.stdout,
          replies: { observable: true, items: [] },
          toolCalls: [],
          hooks: { observable: true, declared: [], fired: [] },
          subagents: [],
          usage: NO_USAGE_RUN,
        }),
      },
    },
  );
  // Guards: "cannot tell" never reads as recall 0.
  assert.equal(report.n, 2);
  assert.equal(report.errored, 1);
  assert.equal(report.rate, 1);
});

// #780: every irrelevant run errored, so no false-positive rate was measured.
// Reading that as 0% (and precision as 100%) let a precision gate pass blind.
test("measureTriggerRateWith: irrelevant prompts that all errored measure no false-positive rate", async () => {
  const runner = (a: AgentRunArgs): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({
      code: 0,
      stdout: a.task.includes("boom") ? "RUN_ERROR" : "FIRED",
    });
  const parse: ModelOutputParser = (out) => ({
    turns: { state: "reported", value: 1 },
    output: out.stdout,
    replies: { observable: true, items: [] },
    toolCalls: out.stdout.includes("FIRED")
      ? [
          {
            name: "Skill",
            input: {},
            resultText: "",
            outcome: { state: "succeeded" },
          },
        ]
      : [],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    usage: NO_USAGE_RUN,
  });
  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["fire a", "fire c"],
      irrelevantPrompts: ["boom x", "boom y"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => t.toolCalls.some((c) => c.name === "Skill"),
      trials: 1,
      spacingSec: 0,
    },
    runner,
    {
      reader: {
        parse,
        runError: (out) =>
          out.stdout.includes("RUN_ERROR") ? "errored" : null,
      },
    },
  );
  assert.equal(report.errored, 2);
  assert.equal(report.falsePositiveRate, undefined);
  assert.equal(report.precision, undefined);
});

test("measureTriggerRate dispatches a custom { evalDriver } (the codex seam)", async () => {
  // The public entry must route runner+parse+runError from the driver.
  const report = await measureTriggerRate(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["x one", "x two", "x three"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => t.toolCalls.some((c) => c.name === "Skill"),
      trials: 1,
      spacingSec: 0,
      sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
    },
    {
      live: {
        evalDriver: {
          runner: () => Promise.resolve({ code: 0, stdout: "OK" }),
          parse: (out) => ({
            turns: { state: "reported", value: 1 },
            output: out.stdout,
            replies: { observable: true, items: [] },
            toolCalls: [
              {
                name: "Skill",
                input: {},
                resultText: "",
                outcome: { state: "succeeded" },
              },
            ],
            hooks: { observable: true, declared: [], fired: [] },
            subagents: [],
            usage: NO_USAGE_RUN,
          }),
        },
      },
      ...testContext(),
    },
  );
  assert.equal(report.rate, 1); // the injected driver drove every run
  assert.equal(report.n, 3);
});

test("measureTriggerRate refuses a docker env before any run starts", async () => {
  let runs = 0;
  await assert.rejects(
    measureTriggerRate(
      {
        pluginDir: "/p",
        stubSkillBodies: false,
        prompts: ["x one"],
        minPrompts: 1,
        minDistance: 0,
        fired: () => true,
        trials: 1,
        spacingSec: 0,
        // @ts-expect-error -- the type forbids it; a JavaScript caller can still pass it
        env: { kind: "docker" },
      },
      {
        evalDriver: {
          runner: () => {
            runs++;
            return Promise.resolve({ code: 0, stdout: "" });
          },
          parse: () => {
            throw new Error("never parsed");
          },
        },
        ...testContext(),
      },
    ),
    (e: unknown) =>
      // Guards: the refusal names the measurement API, not the eval runner's advice.
      e instanceof ContainerRefusalError &&
      e.message.startsWith("measureTriggerRate: "),
  );
  // Guards: a measurement has no container place, so it refuses up front, not mid-run.
  assert.equal(runs, 0);
});

test("measureTriggerRateWith seeds `fixture` files into each run's cwd", async () => {
  const skillStream =
    JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", id: "t1", name: "Skill", input: {} }],
      },
    }) +
    "\n" +
    JSON.stringify({ type: "result", num_turns: 1 });
  const plain = JSON.stringify({ type: "result", num_turns: 1 });
  // The skill "fires" iff the fixture file is on disk in the run cwd — proving
  // the context was seeded BEFORE the agent ran.
  const runner = (a: AgentRunArgs): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({
      code: 0,
      stdout: existsSync(join(a.cwd, "package.json")) ? skillStream : plain,
    });

  const withFixture = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["a", "b", "c"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => usedTool(t, "Skill"),
      trials: 1,
      spacingSec: 0,
      fixture: { "package.json": "{}", "src/index.js": "x" },
    },
    runner,
  );
  assert.equal(withFixture.rate, 1); // fixture present → every run fires

  const without = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["a", "b", "c"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => usedTool(t, "Skill"),
      trials: 1,
      spacingSec: 0,
    },
    runner,
  );
  assert.equal(without.rate, 0); // empty cwd → never fires
});

test("measureTriggerRateWith runs the grid in parallel when concurrency > 1", async () => {
  let active = 0;
  let maxActive = 0;
  const runner = async (): Promise<{ code: number; stdout: string }> => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return {
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    };
  };

  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["a", "b", "c", "d"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => false,
      trials: 2,
      spacingSec: 0,
      concurrency: 4,
    },
    runner,
  );

  assert.equal(report.n, 8); // 4 prompts × 2 trials all executed
  assert.deepEqual(
    report.perPrompt.map((p) => p.prompt),
    ["a", "b", "c", "d"], // aggregation preserves input order despite parallelism
  );
  assert.ok(
    maxActive > 1,
    `expected parallel runs, max concurrent was ${maxActive}`,
  );
});

test("promptDistance (NCD) is 0 for identical, larger for different, normalized", () => {
  assert.equal(promptDistance("same text", "same text"), 0);
  assert.equal(promptDistance("SAME  text", "same text"), 0); // normalized
  // a one-word-swap template is closer than two unrelated sentences
  const near = promptDistance(
    "Update the architecture section of CLAUDE.md.",
    "Update the testing section of CLAUDE.md.",
  );
  const far = promptDistance(
    "Add a dark-mode toggle to the settings page.",
    "Why is this regex throwing an exception?",
  );
  assert.ok(near < far);
  assert.ok(near < 0.3, `template pair should be < 0.3, got ${String(near)}`);
});

test("checkPromptDiversity flags too-few and too-similar sets", () => {
  // Too few (default min 10)
  const few = checkPromptDiversity(["a", "b", "c"]);
  assert.ok(few.some((i) => i.kind === "too-few"));

  // Near-duplicate pair (override min so only the NCD distance is tested)
  const dup = checkPromptDiversity(
    [
      "Write a test for my hook.",
      "Write a test for my hook!",
      "Totally different prompt here.",
    ],
    { minPrompts: 1 },
  );
  assert.ok(dup.some((i) => i.kind === "too-similar"));

  // A genuinely varied set of 10 distinct prompts passes clean.
  const varied = [
    "Add a dark-mode toggle to the settings page.",
    "Why is this regex throwing an exception?",
    "Rename the chargeCard function across the billing module.",
    "Write a unit test for the pagination helper.",
    "Refactor the auth middleware to use async/await.",
    "Document the public API in the README.",
    "Investigate the memory leak in the worker pool.",
    "Set up a GitHub Action that runs the linter on push.",
    "Convert these CommonJS modules to ESM.",
    "Optimize the SQL query behind the dashboard.",
  ];
  assert.deepEqual(checkPromptDiversity(varied), []);
});

test("assertPromptDiversity throws with an actionable message", () => {
  assert.throws(() => {
    assertPromptDiversity(["one", "two"]);
  }, /at least 10/);
});

test("measureTriggerRateWith rejects a too-small prompt set by default (no model run)", async () => {
  let calls = 0;
  const runner = (): Promise<{ code: number; stdout: string }> => {
    calls++;
    return Promise.resolve({ code: 0, stdout: "" });
  };
  await assert.rejects(
    fakeTrigger(
      { pluginDir: "/p", prompts: ["just one"], fired: () => true },
      runner,
    ),
    /not eval-ready|at least 10/,
  );
  assert.equal(calls, 0, "must reject before any model run");
});

test("claudeEvalDriver.parse returns the plain numbers a wrapping adapter reads", () => {
  const stream = JSON.stringify({
    type: "result",
    result: "ok",
    num_turns: 1,
    total_cost_usd: 0.02,
    duration_ms: 1000,
    modelUsage: {
      "model-a": {
        inputTokens: 100,
        outputTokens: 50,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 10,
      },
    },
  });
  const out = { code: 0, stdout: stream };
  const plain = claudeEvalDriver.parse(out);
  // Guards: the public read keeps the shape it had before `Reported`, so an
  // adapter doing arithmetic on it gets numbers, never NaN.
  assert.equal(plain.turns, 1);
  assert.deepEqual(plain.usage, {
    costUsd: 0.02,
    durationMs: 1000,
    inputTokens: 100,
    outputTokens: 50,
    cacheCreationTokens: 0,
    cacheReadTokens: 10,
  });
  assert.equal(plain.costObserved, true);
  // Guards: the engine still reads the run through the parser that says what
  // was not reported.
  assert.deepEqual(
    readModelRun(claudeEvalDriver.parse, out, "h"),
    parseClaudeRun(out),
  );
});

test("measureTriggerRateWith refuses an unknown TriggerRateSpec field", async () => {
  const runner: AgentRunner = () => {
    throw new Error("runner should not run");
  };
  const bad = {
    pluginDir: "/p",
    prompts: ["x"],
    fired: () => true,
    minPrompts: 1,
    checks: [],
  } as unknown as Parameters<typeof measureTriggerRateWith>[0];
  await assert.rejects(
    fakeTrigger(bad, runner),
    /measureTriggerRate: unknown TriggerRateSpec field "checks"/,
  );
});

test("measureTriggerRateWith stubs a real pluginDir's bodies (pluginDir + stub)", async () => {
  const dir = makeTmpDir("trigger-plugindir-stub");
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
  mkdirSync(join(dir, "skills", "foo"), { recursive: true });
  writeFileSync(
    join(dir, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "myplug", version: "0.0.0" }),
  );
  writeFileSync(
    join(dir, "skills", "foo", "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\n\n# Procedure\nrun the expensive thing\n",
  );

  let seenBody = "";
  let usedDir = "";
  const runner = (
    a: AgentRunArgs,
  ): Promise<{ code: number; stdout: string }> => {
    const pd = a.pluginDirs?.[0];
    if (pd !== undefined) {
      usedDir = pd;
      seenBody = readFileSync(join(pd, "skills", "foo", "SKILL.md"), "utf-8");
    }
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  };

  await fakeTrigger(
    {
      pluginDir: dir,
      stubSkillBodies: true,
      prompts: ["do foo"],
      minPrompts: 1,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  assert.ok(seenBody.includes("description: does foo"), "frontmatter kept");
  assert.ok(!seenBody.includes("run the expensive thing"), "body stubbed");
  assert.ok(usedDir && usedDir !== dir, "a packaged throwaway was used");
  assert.ok(!existsSync(usedDir), "throwaway removed afterward");
  cleanupTmpDir(dir);
});

test("stubSkillBody keeps frontmatter, drops the body", () => {
  const out = stubSkillBody(
    "---\nname: foo\ndescription: does foo\ndisable-model-invocation: false\n---\n\n# Big procedure\nStep 1: read files\nStep 2: run commands\n",
  );
  // Frontmatter (the trigger surface) survives verbatim.
  assert.ok(/^---\nname: foo\ndescription: does foo/.test(out));
  // The expensive body is gone.
  assert.ok(!out.includes("Step 1: read files"));
  assert.ok(out.includes("trigger-test stub"));
  // No frontmatter → still produces a stub (no crash).
  assert.ok(stubSkillBody("just a body, no frontmatter").includes("stub"));
});

test("measureTriggerRateWith accepts skillsDir, packaging it into a plugin dir", async () => {
  const dir = makeTmpDir("trigger-skillsdir");
  const skills = join(dir, ".claude", "skills");
  mkdirSync(join(skills, "foo"), { recursive: true });
  writeFileSync(
    join(skills, "foo", "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\nbody\n",
  );

  const seen: AgentRunArgs[] = [];
  const runner = (
    a: AgentRunArgs,
  ): Promise<{ code: number; stdout: string }> => {
    seen.push(a);
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  };

  const report = await fakeTrigger(
    {
      skillsDir: skills,
      prompts: ["do foo"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  assert.equal(report.n, 1);
  // The runner saw a real packaged plugin dir (not the loose skills dir), and
  // it was cleaned up after the run.
  const used = seen[0]?.pluginDirs?.[0];
  assert.ok(used && used !== skills, "a packaged plugin dir was used");
  assert.ok(!existsSync(used), "the throwaway plugin dir is removed afterward");
  cleanupTmpDir(dir);
});

test("a SYMLINKED skill counts as a competitor in a real pluginDir", async () => {
  // The third site of the same defect, and the only one the installSet path cannot
  // reach: with `pluginDir` (no stub) the pool is counted on the USER'S OWN directory,
  // not on a merged temp copy, so a linked skill there is invisible to countSkills and
  // `competitors` comes back short. That number is what tells an author whether a run
  // had real selection pressure — understating it makes an isolated-looking run out of
  // a crowded one.
  const store = makeTmpDir("plugindir-store");
  for (const n of ["realOne", "linkedTwo"]) {
    mkdirSync(join(store, n), { recursive: true });
    writeFileSync(
      join(store, n, "SKILL.md"),
      `---\nname: ${n}\ndescription: does ${n}\n---\nbody\n`,
    );
  }
  const plug = makeTmpDir("plugindir-linked");
  mkdirSync(join(plug, ".claude-plugin"), { recursive: true });
  writeFileSync(
    join(plug, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "myplug", version: "0.0.0" }),
  );
  const skills = join(plug, "skills");
  mkdirSync(skills, { recursive: true });
  cpSyncForTest(join(store, "realOne"), join(skills, "realOne"), {
    recursive: true,
  });
  symlinkSync(join(store, "linkedTwo"), join(skills, "linkedTwo"));

  const runner = (): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  const report = await fakeTrigger(
    {
      pluginDir: plug,
      // 🔴 LOAD-BEARING: with the default `stubSkillBodies: true` the pool is counted
      // on a temp COPY (real directories), so the symlink never reaches countSkills.
      // Only the un-stubbed path counts the user's own directory as it lies on disk.
      stubSkillBodies: false,
      prompts: ["do it"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  // Two skills in the pool, one of them under test → exactly one competitor.
  assert.equal(
    report.competitors,
    1,
    "countSkills skipped the SYMLINKED skill — the competitor pool was understated",
  );
  cleanupTmpDir(plug);
  cleanupTmpDir(store);
});

test("installSet + the competitor count follow SYMLINKED skills too", async () => {
  // Sibling of the packageSkillsDir case: the same `Dirent.isDirectory()` defect sat
  // in copySkillsInto (the installSet merge) and in countSkills (the pool behind
  // `competitors`). Linked skills were dropped from BOTH — so a run under real
  // selection pressure reported a competitor count short by however many were linked,
  // and the missing ones could not be selected at all. Driven through the public
  // measureTriggerRateWith with a FAKE runner: no model, no key, no cost.
  const store = makeTmpDir("linked-store"); // where the package really lives
  for (const n of ["linkedFoo", "linkedBar"]) {
    mkdirSync(join(store, n), { recursive: true });
    writeFileSync(
      join(store, n, "SKILL.md"),
      `---\nname: ${n}\ndescription: does ${n}\n---\nbody\n`,
    );
  }
  const ut = makeTmpDir("ut-linked");
  symlinkSync(join(store, "linkedFoo"), join(ut, "linkedFoo"));
  const others = makeTmpDir("others-linked");
  symlinkSync(join(store, "linkedBar"), join(others, "linkedBar"));
  // A dangling link in the competitor set must be skipped, not thrown on.
  symlinkSync(join(store, "vanished"), join(others, "ghost"));

  let pluginDirSeen: string | undefined;
  const runner = (
    a: AgentRunArgs,
  ): Promise<{ code: number; stdout: string }> => {
    pluginDirSeen ??= a.pluginDirs?.[0];
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  };
  const report = await fakeTrigger(
    {
      skillsDir: ut,
      installSet: [others],
      prompts: ["do foo"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  // Both halves in one number: the under-test skill had to survive packaging AND the
  // linked competitor had to survive the merge, or this is 0.
  assert.equal(
    report.competitors,
    1,
    "a SYMLINKED skill was dropped from the competitor pool",
  );
  assert.ok(pluginDirSeen, "the runner never saw a plugin dir");
  cleanupTmpDir(others);
  cleanupTmpDir(ut);
  cleanupTmpDir(store);
});

test("measureTriggerRateWith installSet works from a pluginDir under-test source", async () => {
  const plugin = makeTmpDir("ut-plugin"); // a real plugin (manifest + skills/)
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
  writeFileSync(
    join(plugin, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "vig", version: "0.0.0" }),
  );
  mkdirSync(join(plugin, "skills", "foo"), { recursive: true });
  writeFileSync(
    join(plugin, "skills", "foo", "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\nbody\n",
  );
  const others = makeTmpDir("others-p");
  mkdirSync(join(others, "bar"), { recursive: true });
  writeFileSync(
    join(others, "bar", "SKILL.md"),
    "---\nname: bar\ndescription: does bar\n---\nbody\n",
  );
  const runner = (): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  const report = await fakeTrigger(
    {
      pluginDir: plugin,
      installSet: [others],
      prompts: ["do foo"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  assert.equal(report.competitors, 1);
  cleanupTmpDir(plugin);
  cleanupTmpDir(others);
});

test("measureTriggerRateWith installSet still requires a skill-under-test source", async () => {
  const others = makeTmpDir("others-only");
  mkdirSync(join(others, "bar"), { recursive: true });
  writeFileSync(
    join(others, "bar", "SKILL.md"),
    "---\nname: bar\ndescription: does bar\n---\nbody\n",
  );
  const runner = (): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({ code: 0, stdout: "" });
  await assert.rejects(
    () =>
      fakeTrigger(
        {
          installSet: [others], // no pluginDir / skillsDir under test
          prompts: ["a", "b"],
          minPrompts: 1,
          minDistance: 0,
          fired: () => true,
          spacingSec: 0,
        },
        runner,
      ),
    /pluginDir.*skillsDir|provide `pluginDir`/,
  );
  cleanupTmpDir(others);
});

test("measureTriggerRateWith FAILS when the model is below the floor (default sonnet)", async () => {
  const runner = (): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({ code: 0, stdout: "" });
  const base = {
    pluginDir: "/x",
    stubSkillBodies: false, // fake dir + fake runner — passthrough, no FS
    prompts: ["a", "b"],
    minPrompts: 1,
    minDistance: 0,
    fired: () => true,
    spacingSec: 0,
  };
  // haiku < default sonnet floor → throws before any run
  await assert.rejects(
    () => fakeTrigger({ ...base, model: "haiku" }, runner),
    /below the minimum "sonnet"/,
  );
  // explicitly lowering the floor lets a deliberate cheap run through
  const ok = await fakeTrigger(
    { ...base, model: "haiku", minModel: "haiku" },
    runner,
  );
  assert.equal(ok.n, 2); // ran (2 prompts), not blocked by the floor

  // raising the floor catches an otherwise-fine model
  await assert.rejects(
    () => fakeTrigger({ ...base, model: "sonnet", minModel: "opus" }, runner),
    /below the minimum "opus"/,
  );
});

test("measureTriggerRateWith stubSkillBodies strips the body in the packaged plugin", async () => {
  const dir = makeTmpDir("trigger-stub");
  const skills = join(dir, ".claude", "skills");
  mkdirSync(join(skills, "foo"), { recursive: true });
  writeFileSync(
    join(skills, "foo", "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\n\n# Procedure\nrun the expensive thing\n",
  );

  let seenBody = "";
  const runner = (
    a: AgentRunArgs,
  ): Promise<{ code: number; stdout: string }> => {
    // Read the packaged skill DURING the run (before cleanup).
    const pd = a.pluginDirs?.[0];
    if (pd !== undefined)
      seenBody = readFileSync(join(pd, "skills", "foo", "SKILL.md"), "utf-8");
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  };

  await fakeTrigger(
    {
      skillsDir: skills,
      stubSkillBodies: true,
      prompts: ["do foo"],
      minPrompts: 1,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  assert.ok(seenBody.includes("description: does foo"), "frontmatter kept");
  assert.ok(!seenBody.includes("run the expensive thing"), "body stubbed");
  cleanupTmpDir(dir);
});

test("measureTriggerRateWith rejects both/neither pluginDir and skillsDir", async () => {
  const runner = (): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({ code: 0, stdout: "" });
  await assert.rejects(
    fakeTrigger(
      {
        pluginDir: "/p",
        skillsDir: "/s",
        prompts: ["x"],
        fired: () => true,
        minPrompts: 1,
        minDistance: 0,
      },
      runner,
    ),
    /not both/,
  );
  await assert.rejects(
    fakeTrigger({ prompts: ["x"], fired: () => true, minPrompts: 1 }, runner),
    /provide `pluginDir` or `skillsDir`/,
  );
});

const RESULT_EVENT = {
  type: "result",
  num_turns: 3,
  result: "ok",
  total_cost_usd: 0.02,
  duration_ms: 900,
  modelUsage: {
    "model-a": {
      inputTokens: 120,
      outputTokens: 30,
      cacheCreationInputTokens: 250,
      cacheReadInputTokens: 400,
    },
  },
};

test("parseUsage reads cost and both token classes from the result event", () => {
  const u = parseUsage(JSON.stringify(RESULT_EVENT));
  assert.deepEqual(u.costUsd, { state: "reported", value: 0.02 });
  assert.deepEqual(u.tokens, {
    state: "reported",
    value: { input: 120, output: 30 },
  });
  assert.deepEqual(u.cacheTokens, {
    state: "reported",
    value: { creation: 250, read: 400 },
  });
});

test("parseUsage reports nothing as unreported, never 0, when there is no result event", () => {
  // Guards (P0): a run the timeout killed wrote no `result`; its cost is not $0.
  const u = parseUsage("");
  for (const field of [u.costUsd, u.tokens, u.cacheTokens]) {
    assert.equal(field.state, "unreported");
    assert.ok(field.state === "unreported" && field.why.length > 0);
  }
});

test("parseUsage leaves a field the result event lacks unreported", () => {
  // Guards (P0): an absent cost is not $0, and hides no count beside it.
  const u = parseUsage(
    JSON.stringify({ ...RESULT_EVENT, total_cost_usd: undefined }),
  );
  assert.equal(u.costUsd.state, "unreported");
  assert.equal(u.tokens.state, "reported");
});

test("parseClaudeRun reports turns only when the result event names them", () => {
  const out = (stdout: string): { code: number; stdout: string } => ({
    code: 0,
    stdout,
  });
  assert.deepEqual(parseClaudeRun(out(JSON.stringify(RESULT_EVENT))).turns, {
    state: "reported",
    value: 3,
  });
  // Guards (P0): a killed run's turn count is unknown, not 0.
  assert.equal(parseClaudeRun(out("")).turns.state, "unreported");
});

const usageOf = (
  cost: number | undefined,
  durationMs: number,
  tokens?: { input: number; output: number },
): RunUsage => ({
  costUsd:
    cost === undefined
      ? { state: "unreported", harness: "h", why: "none" }
      : { state: "reported", value: cost },
  durationMs,
  tokens:
    tokens === undefined
      ? { state: "unreported", harness: "h", why: "none" }
      : { state: "reported", value: tokens },
  cacheTokens: { state: "reported", value: { creation: 1, read: 2 } },
});

test("aggregateUsage totals what was reported and counts what was not", () => {
  const u = aggregateUsage([
    usageOf(0.01, 1000, { input: 100, output: 50 }),
    usageOf(0.03, 2000, { input: 200, output: 150 }),
    usageOf(undefined, 3000),
  ]);
  assert.ok(Math.abs(u.totalCostUsd - 0.04) < 1e-9);
  // Guards (P0): the mean is over the runs that reported a cost, not over 3.
  assert.ok(Math.abs(u.meanCostUsd - 0.02) < 1e-9);
  assert.equal(u.costUnreportedRuns, 1);
  assert.equal(u.meanDurationMs, 2000);
  assert.equal(u.totalInputTokens, 300);
  assert.equal(u.totalOutputTokens, 200);
  assert.equal(u.tokensUnreportedRuns, 1);
  assert.equal(u.totalCacheCreationTokens, 3);
  assert.equal(u.totalCacheReadTokens, 6);
});

test("aggregateUsage keeps the arm report's shape where no run reported", () => {
  // Guards (P0-2): meanCostUsd and meanDurationMs are numbers, as they always
  // were; the unreported count says the 0 is no measurement.
  const none = aggregateUsage([usageOf(undefined, 500)]);
  assert.equal(none.meanCostUsd, 0);
  assert.equal(none.costUnreportedRuns, 1);
  const empty = aggregateUsage([]);
  assert.equal(empty.meanCostUsd, 0);
  assert.equal(empty.meanDurationMs, 0);
  assert.equal(empty.totalCostUsd, 0);
});

test("runPool maps with bounded concurrency, preserving order", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const worker = async (n: number): Promise<number> => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    return n * 2;
  };
  const out = await runPool([1, 2, 3, 4, 5], 2, worker);
  assert.deepEqual(out, [2, 4, 6, 8, 10]); // order preserved
  assert.equal(maxInFlight, 2); // never exceeded, did reach the limit
});

test("runPoolUntil signals the runs in flight to stop when one throws", async () => {
  let stopped = false;
  const worker = (n: number, signal: Readonly<AbortSignal>) =>
    n === 1
      ? Promise.reject(new Error("worker failed"))
      : new Promise<never>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            stopped = true;
            reject(new Error("stopped"));
          });
        });
  await assert.rejects(runPoolUntil({ items: [2, 1], concurrency: 2 }, worker));
  // Guards (#527): a paid run is not left going after the eval has failed.
  assert.equal(stopped, true);
});

test("runPoolUntil rejects with a worker's own error", async () => {
  const boom = new Error("worker failed");
  const worker = (n: number) =>
    n === 2
      ? Promise.reject(boom)
      : Promise.resolve({ kind: "go" as const, value: n });
  // Guards: a worker that throws fails the pool with that error, not Effect's
  // wrapper, so a caller matching on it still sees what went wrong.
  await assert.rejects(
    runPoolUntil({ items: [1, 2, 3], concurrency: 1 }, worker),
    (error) => error === boom,
  );
});

test("parseClaudeRun: with no result event, cost and tokens are unreported, never 0", () => {
  // Guards (P0): a run the timeout killed is not a free run.
  const stdout = JSON.stringify({
    type: "assistant",
    message: { id: "a", content: [], usage: { input_tokens: 10 } },
  });
  const run = parseClaudeRun({ code: -1, stdout });
  assert.equal(run.usage.costUsd.state, "unreported");
  assert.equal(run.usage.tokens.state, "unreported");
  assert.equal(run.turns.state, "unreported");
  const done = parseClaudeRun({
    code: 0,
    stdout: JSON.stringify({ type: "result", total_cost_usd: 0.2 }),
  });
  assert.deepEqual(done.usage.costUsd, { state: "reported", value: 0.2 });
});

// Codex on #479: a run the timeout killed before its first response is a
// scored, charged outcome, not a command that never started.
test("startFailure lets a timed-out run through, and still stops one that never started", () => {
  const silent = { code: -1, stdout: "", stderr: "" };
  assert.equal(startFailure({ ...silent, timedOut: true }), null);
  // Guards: a runner may report the timeout's kill with an exit code of its
  // own; the timeout, not the code, decides it was a run.
  assert.equal(startFailure({ ...silent, code: 2, timedOut: true }), null);
  assert.notEqual(startFailure({ ...silent, code: 2 }), null);
});

// testbud#645: the `result` event of a logged-out run, verbatim from Claude Code.
const resultLine = (fields: Record<string, unknown>): string =>
  JSON.stringify({ type: "result", subtype: "success", ...fields });
const LOGGED_OUT = {
  is_error: true,
  terminal_reason: "api_error",
  result: "Not logged in · Please run /login",
  num_turns: 1,
  duration_ms: 109,
  duration_api_ms: 0,
  total_cost_usd: 0,
  usage: { input_tokens: 0, output_tokens: 0 },
};

test("claudeRunError: an errored Claude Code run is lost, a clean one is evidence", () => {
  const init = JSON.stringify({ type: "system", subtype: "init" });
  const limited = `${init}\n${resultLine({
    is_error: true,
    api_error_status: 429,
    result: "API Error: 429 rate_limit_error",
  })}`;
  // Guards (P0): the driver every Claude Code measurement reads carries the rule.
  assert.equal(claudeEvalDriver.runError, claudeRunError);
  // Guards (P0): a 429, a 5xx and a timeout kill each read "did not fire, $0" if scored.
  assert.match(claudeRunError({ code: 1, stdout: limited }) ?? "", /429/);
  const overloaded = resultLine({ is_error: true, api_error_status: 529 });
  assert.match(claudeRunError({ code: 0, stdout: overloaded }) ?? "", /529/);
  const killed = { code: -1, stdout: init, timedOut: true };
  assert.match(claudeRunError(killed) ?? "", /timeout/);
  // Guards (P0): a non-zero exit with no result is lost, whatever it printed before.
  assert.match(claudeRunError({ code: 2, stdout: init }) ?? "", /exited 2/);
  // Guards: a clean turn, and one that printed nothing and exited 0, stay evidence.
  const clean = resultLine({ is_error: false, result: "hi" });
  assert.equal(claudeRunError({ code: 0, stdout: clean }), null);
  assert.equal(claudeRunError({ code: 0, stdout: "" }), null);
});

test("startFailure stops a run whose result is an error made before any model call", () => {
  const failure = startFailure({ code: 0, stdout: resultLine(LOGGED_OUT) });
  // Guards: a logged-out run is never scored, and the harness's own words say why.
  assert.ok(failure?.includes(LOGGED_OUT.result));
  // Measured on 2.1.332 against a local server: a rejected key, and a refused
  // connection after the harness's own retries. Both repeat on every trial.
  const deterministic = [
    {
      ...LOGGED_OUT,
      api_error_status: 401,
      api_error_type: "authentication_error",
    },
  ];
  for (const fields of deterministic) {
    // Guards: a cause that repeats on every trial stops the eval, whatever the exit code.
    assert.notEqual(
      startFailure({ code: 1, stdout: resultLine(fields) }),
      null,
    );
  }
  // Guards: a refused run with no message text still stops the eval.
  const silent = resultLine({ ...LOGGED_OUT, result: undefined });
  assert.notEqual(startFailure({ code: 0, stdout: silent }), null);
});

test("startFailure lets a result through when the run reached the model or did not err", () => {
  const scored = [
    // a model-made error mid-run is a measured outcome
    { ...LOGGED_OUT, duration_api_ms: 1738 },
    { ...LOGGED_OUT, usage: { input_tokens: 2, output_tokens: 14 } },
    // a prompt a UserPromptSubmit hook blocked: no model call, but no error either
    { ...LOGGED_OUT, is_error: false, num_turns: 0 },
    // a harness that reports no API time cannot show it never called the model
    { is_error: true, result: "boom", usage: {} },
    // a rate limit is the retry loop's to handle, not a run that never started
    { ...LOGGED_OUT, api_error_status: 429 },
    // a 5xx (measured on 2.1.332, same 0 ms / 0 tokens) is transient: one trial, not the eval
    { ...LOGGED_OUT, api_error_status: 500, api_error_type: "api_error" },
    // "API Error: Connection error." after the harness's own retries: a
    // blip, measured with the same 0 ms / 0 tokens; one run, not the eval
    {
      ...LOGGED_OUT,
      api_error_status: null,
      result: "API Error: Connection error.",
    },
  ];
  for (const fields of scored) {
    // Guards: only an error with no API time and no tokens is refused.
    assert.equal(startFailure({ code: 0, stdout: resultLine(fields) }), null);
  }
  // Guards: a clean exit with no result event is not a start failure (as on main).
  assert.equal(startFailure({ code: 0, stdout: "" }), null);
});

test("startFailure lets a run a signal ended before its first event through", () => {
  // Guards (P0): SIGKILL before any output (the OOM killer, a user's ^C) may
  // not repeat; it loses one run as a signal, never stops the eval.
  assert.equal(
    startFailure({ code: -1, signal: "SIGKILL", stdout: "", stderr: "" }),
    null,
  );
  assert.equal(startFailure({ code: 1, signal: "SIGKILL", stdout: "" }), null);
});

test("the start guard's refusal is typed setup-failed, with the harness's own words", async () => {
  const guarded = withStartGuard(() =>
    Promise.resolve({ code: 0, stdout: resultLine(LOGGED_OUT) }),
  );
  const thrown = await guarded({
    task: "t",
    cwd: ".",
    model: "m",
    allowedTools: [],
    timeoutMs: 1000,
  }).then(
    () => undefined,
    (e: unknown) => e,
  );
  // Guards: the six-concept eval reads the cause off the throw, so a refused
  // login stops the eval there too, and the message is unchanged.
  assert.deepEqual(startLossOf(thrown), { kind: "setup-failed" });
  assert.ok(
    thrown instanceof Error && thrown.message.includes(LOGGED_OUT.result),
  );
});

// runSkillSelectionTrial — the per-run primitive behind the selection-collision
// matrix (added in adeec45). It calls whichSkillsFired internally, so these two
// fake-runner trials cover both: the success path with a deliberate tool-call mix
// (dedup + exclude errored/no-id/non-Skill) and the errored-run exclusion.
const NOT_REPORTED = {
  state: "unreported",
  harness: "fake",
  why: "a fake parser reports no usage",
} as const;
const NO_USAGE_RUN = {
  costUsd: NOT_REPORTED,
  tokens: NOT_REPORTED,
  cacheTokens: NOT_REPORTED,
} as const;

/** A trial that tells its harness nothing of its tools. */
const NOTHING_SAID = { args: {}, asked: NOTHING_ASKED } as const;

/** A call that ran. */
const ranCall = (name: string, input: unknown): ToolCall => ({
  name,
  input,
  resultText: "",
  outcome: { state: "succeeded" },
});

test("runSkillSelectionTrial reports which skills fired — deduped, excluding errored/no-id/non-Skill", async () => {
  const runner = (a: AgentRunArgs): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({ code: 0, stdout: a.task });
  const parse: ModelOutputParser = (): ParsedModelRun => ({
    turns: { state: "reported", value: 1 },
    output: "",
    replies: { observable: true, items: [] },
    toolCalls: [
      ranCall("Skill", { skill: "p:a" }),
      ranCall("Skill", { skill: "p:a" }), // dup
      {
        ...ranCall("Skill", { skill: "p:b" }),
        outcome: { state: "failed" },
      }, // errored → excluded
      ranCall("Read", {}), // non-Skill → skip
      ranCall("Skill", {}), // no id → skip
    ],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    usage: NO_USAGE_RUN,
  });
  const r = await runSkillSelectionTrial({
    prompt: "go",
    pluginDir: "/p",
    runner,
    reader: { parse },
    model: "sonnet",
    fixture: { "seed.txt": "x" }, // also exercises the fixture-seeding branch
    served: noWatch("one trial, in no measurement"),
    start: NOTHING_SAID,
  });
  assert.equal(r.errored, false);
  assert.deepEqual([...r.fired].sort(), ["p:a"]);
});

test("runSkillSelectionTrial leaves out a run that does not say what became of an activation", async () => {
  const parse: ModelOutputParser = (): ParsedModelRun => ({
    turns: { state: "reported", value: 1 },
    output: "",
    replies: { observable: true, items: [] },
    toolCalls: [
      {
        name: "Skill",
        input: { skill: "p:a" },
        resultText: "",
        outcome: { state: "unknown", why: "the run was cut" },
      },
    ],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    usage: NO_USAGE_RUN,
  });
  const r = await runSkillSelectionTrial({
    prompt: "x",
    pluginDir: "/p",
    runner: () => Promise.resolve({ code: 0, stdout: "" }),
    reader: { parse },
    model: "sonnet",
    served: noWatch("one trial, in no measurement"),
    start: NOTHING_SAID,
  });
  // Guards (P0): "cannot tell" is excluded, never counted as "no skill fired".
  assert.deepEqual(r, { fired: [], errored: true });
});

test("runSkillSelectionTrial flags an errored run (excluded, not a clean miss)", async () => {
  const r = await runSkillSelectionTrial({
    prompt: "x",
    pluginDir: "/p",
    runner: () => Promise.resolve({ code: 0, stdout: "BOOM" }),
    reader: {
      parse: (): ParsedModelRun => ({
        turns: { state: "reported", value: 0 },
        output: "",
        replies: { observable: true, items: [] },
        toolCalls: [],
        hooks: { observable: true, declared: [], fired: [] },
        subagents: [],
        usage: NO_USAGE_RUN,
      }),
      runError: (o) => (o.stdout.includes("BOOM") ? "rate limited" : null),
    },
    model: "sonnet",
    served: noWatch("one trial, in no measurement"),
    start: NOTHING_SAID,
  });
  assert.deepEqual(r, { fired: [], errored: true });
});

test("runSkillSelectionTrial and measureTriggerRateWith error a run another model answered", async () => {
  const runner = (a: AgentRunArgs): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({ code: 0, stdout: a.task });
  // Each run's prompt names the model that served it.
  const parse: ModelOutputParser = (out): ParsedModelRun => ({
    turns: { state: "reported", value: 1 },
    output: "",
    replies: { observable: true, items: [] },
    toolCalls: [],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    usage: NO_USAGE_RUN,
    experimental_servedModel: {
      state: "reported",
      value: { answered: [{ model: out.stdout.split(" ")[0] ?? "m" }] },
    },
  });
  const served = servedWatch();
  const trial = (prompt: string) =>
    runSkillSelectionTrial({
      prompt,
      pluginDir: "/p",
      runner,
      reader: { parse },
      model: "sonnet",
      served,
      start: NOTHING_SAID,
    });
  assert.equal((await trial("m-1 go")).errored, false);
  // Guards (P0): a selection run answered by another model is never counted.
  assert.equal((await trial("m-2 go")).errored, true);
  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["m-1 a", "m-1 b", "m-2 c"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => false,
      trials: 1,
      spacingSec: 0,
    },
    runner,
    { reader: { parse } },
  );
  // Guards (P0): a trigger run answered by another model is excluded, not a miss.
  assert.equal(report.errored, 1);
});

/** A parser whose run's served model is its stdout, or unreported when empty. */
const servedByStdout: ModelOutputParser = (out): ParsedModelRun => ({
  turns: { state: "reported", value: 1 },
  output: "",
  replies: { observable: true, items: [] },
  toolCalls: [],
  hooks: { observable: true, declared: [], fired: [] },
  subagents: [],
  usage: NO_USAGE_RUN,
  experimental_servedModel:
    out.stdout === ""
      ? { state: "unreported", harness: "fake", why: "a fake parser" }
      : { state: "reported", value: { answered: [{ model: out.stdout }] } },
});

/** A runner whose first `k` runs `m-1` serves and later ones `m-2`; counts its runs. */
function fallbackAfter(k: number, report = true) {
  const started: string[] = [];
  const runner = (
    a: AgentRunArgs,
  ): Promise<{ code: number; stdout: string }> => {
    started.push(a.task);
    const model = started.length <= k ? "m-1" : "m-2";
    return Promise.resolve({ code: 0, stdout: report ? model : "" });
  };
  return { runner, started };
}

const fallbackSpec = {
  pluginDir: "/p",
  stubSkillBodies: false,
  prompts: ["r1", "r2", "r3", "r4", "r5"],
  irrelevantPrompts: ["i1", "i2", "i3"],
  minPrompts: 1,
  minDistance: 0,
  fired: () => false,
  trials: 1,
  spacingSec: 0,
} as const;

test("a model substitution stops a trigger-rate measurement, irrelevant set included", async () => {
  const { runner, started } = fallbackAfter(2);
  const report = await fakeTrigger(fallbackSpec, runner, {
    reader: {
      parse: servedByStdout,
    },
  });
  // Guards (P0): no run starts after the one another model answered, and the
  // irrelevant set never starts: the user pays for no unusable run.
  assert.deepEqual(started, ["r1", "r2", "r3"]);
  assert.equal(
    report.perIrrelevant?.every((p) => p.trials === 0),
    true,
  );
  assert.equal(report.falsePositiveRate, undefined);
  // Guards (P0): the report says it stopped and why, so it is incomplete,
  // never a lower rate.
  assert.equal(report.experimental_stopped?.notRun, 5);
  assert.match(report.experimental_stopped?.why ?? "", /m-2 answered this run/);
  assert.match(erroredInReport(report) ?? "", /5 run\(s\) never started.*m-2/s);
});

test("an unreported served model never stops a trigger-rate measurement", async () => {
  const { runner, started } = fallbackAfter(2, false);
  const report = await fakeTrigger(fallbackSpec, runner, {
    reader: {
      parse: servedByStdout,
    },
  });
  // Guards: a harness that reports no served model (Codex) runs every job.
  assert.equal(started.length, 8);
  assert.equal(report.experimental_stopped, undefined);
  assert.equal(erroredInReport(report), undefined);
});

test("spawnAgent refuses to spend model calls when a foreign test runner owns the process", () => {
  // 🔴 THIS TEST WORKS BECAUSE OF WHERE IT RUNS. Under vitest, `process.argv[1]`
  // is `…/node_modules/vitest/dist/workers/forks.js` — so the guard fires here by
  // construction, and asserting the throw costs nothing and spawns nothing. The
  // same property is the whole point of the guard: a skill test that a foreign
  // runner collects can no longer reach the model.
  //
  // Covering it through the real `spawnAgent` rather than the pure helper is
  // deliberate. `foreignRunner`/`foreignRunnerRefusal` are unit-tested next door;
  // what is NOT provable there is that the composition root actually calls them.
  // Wiring is the half that silently rots.
  assert.throws(
    () =>
      spawnAgent({
        task: "anything",
        cwd: ".",
      } as unknown as AgentRunArgs),
    /running under vitest/,
    "the paid tier started under a foreign runner — a collected eval would bill on every push",
  );
});

// claudeCodeLiveDriver — the EXECUTING tiers' port for this harness (#263). The
// adapter contract asserts the object is coherent (its firing signal agrees with
// `EvalDriver.experimental`, `access` lands inside the union); what it cannot
// assert is the PREDICATE, because that needs a trace. These two cover it.
test("claudeCodeLiveDriver.firedFor NAMESPACES the skill when the plugin has a manifest name", () => {
  // Claude Code records a plugin's skill as `<plugin>:<skill>`, so the bare name
  // must NOT match — a false negative here reads as a skill that never fired,
  // which is the measurement the whole trigger tier reports.
  const trace = (id: string): Trace =>
    seal<Trace>({
      turns: 1,
      output: "",
      hooks: { observable: true, declared: [], fired: [] },
      modelRequests: [],
      file: () => null,
      replies: { observable: true, items: [] },
      toolCalls: [
        {
          name: "Skill",
          input: { skill: id },
          outcome: { state: "succeeded" },
          resultText: "",
        },
      ],
    });
  const fired = claudeCodeLiveDriver.firedFor("foo", { name: "myplugin" });
  assert.equal(fired(trace("myplugin:foo")), true);
  assert.equal(fired(trace("foo")), false);
  assert.equal(fired(trace("myplugin:bar")), false);
});

test("claudeCodeLiveDriver.firedFor uses the BARE name when there is no manifest name", () => {
  // A standalone skill directory has no plugin manifest to namespace it. The
  // manifest name is handed in by the DOMAIN precisely so this method reads no
  // disk, so `null` is a value it must handle rather than go looking for.
  const trace = (id: string): Trace =>
    seal<Trace>({
      turns: 1,
      output: "",
      hooks: { observable: true, declared: [], fired: [] },
      modelRequests: [],
      file: () => null,
      replies: { observable: true, items: [] },
      toolCalls: [
        {
          name: "Skill",
          input: { skill: id },
          outcome: { state: "succeeded" },
          resultText: "",
        },
      ],
    });
  const fired = claudeCodeLiveDriver.firedFor("foo", { name: null });
  assert.equal(fired(trace("foo")), true);
  const [call] = trace("foo").toolCalls;
  const cut: Trace = {
    ...trace("foo"),
    toolCalls: [{ ...call, outcome: { state: "unknown", why: "cut" } }],
  };
  // Guards (P0): a run that does not say is unscored, never a miss.
  assert.equal(fired(cut), "unknown");
  assert.equal(fired(trace("myplugin:foo")), false);
});

test("a trigger run is placed like a local eval's trial: a throwaway HOME and a scrubbed env, removed after", async () => {
  const seen: AgentRunArgs[] = [];
  const runner: AgentRunner = (a) => {
    seen.push(a);
    return Promise.resolve({ code: 0, stdout: "" });
  };
  await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["x one"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => false,
      trials: 1,
      spacingSec: 0,
    },
    runner,
  );
  const home = seen[0]?.env?.["HOME"] ?? "";
  // Guards: the default env is `inherit: "none"`, as a local eval's.
  assert.equal(seen[0]?.replaceEnv, true);
  assert.notEqual(home, process.env["HOME"]);
  // Guards: the throwaway HOME does not outlive the run.
  assert.equal(existsSync(home), false);
});

test("a trigger run's `fired` reads a file the agent wrote, and null for one it did not", async () => {
  const read: (string | null)[] = [];
  await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["x one"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => {
        read.push(t.file("out.txt"), t.file("missing.txt"));
        return true;
      },
      trials: 1,
      spacingSec: 0,
    },
    (a) => {
      writeFileSync(join(a.cwd, "out.txt"), "written");
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ type: "result", num_turns: 1 }),
      });
    },
  );
  // Guards: the predicate reads the run's own folder before it is removed.
  assert.deepEqual(read, ["written", null]);
});

test("measureTriggerRate refuses a runner passed in before its first run, unless the spec opts out", async () => {
  let calls = 0;
  const runner: AgentRunner = () => {
    calls += 1;
    return Promise.resolve({ code: 0, stdout: "" });
  };
  const spec = {
    pluginDir: "/p",
    stubSkillBodies: false,
    prompts: ["x one"],
    minPrompts: 1,
    minDistance: 0,
    fired: () => false,
    trials: 1,
    spacingSec: 0,
  };
  // Guards: "auto" refuses it, and the refusal names the opt-out.
  await assert.rejects(
    measureTriggerRateWith(spec, runner),
    /runner was passed in[\s\S]*sandbox: \{ dangerouslyUnsandboxed: "<why>" \}/,
  );
  assert.equal(calls, 0);
  // Guards: `inherit: "all"` is an opt-out too.
  const all = { kind: "local", inherit: "all", reason: "a mock" } as const;
  await measureTriggerRateWith({ ...spec, env: all }, runner);
  assert.equal(calls, 1);
});

test("measureTriggerRateWith aggregates per-prompt and overall trigger rate", async () => {
  const skillStream =
    JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", id: "t1", name: "Skill", input: {} }],
      },
    }) +
    "\n" +
    JSON.stringify({ type: "result", num_turns: 1 });
  const plainStream = JSON.stringify({ type: "result", num_turns: 1 });

  const seen: AgentRunArgs[] = [];
  const runner = (
    a: AgentRunArgs,
  ): Promise<{ code: number; stdout: string }> => {
    seen.push(a);
    // prompts containing "fire" trigger the Skill; the rest don't
    return Promise.resolve({
      code: 0,
      stdout: a.task.includes("fire") ? skillStream : plainStream,
    });
  };

  const report = await fakeTrigger(
    {
      pluginDir: "/some/plugin",
      stubSkillBodies: false, // fake dir + fake runner — use the passthrough, no FS
      prompts: ["fire one", "ignore this", "fire two"],
      minPrompts: 1,
      minDistance: 0,
      fired: (t) => usedTool(t, "Skill"),
      trials: 2,
      spacingSec: 0,
    },
    runner,
  );

  assert.equal(report.n, 6); // 3 prompts × 2 trials
  assert.equal(seen.length, 6);
  // Guards: the trigger runner forwards its plugin dir.
  assert.deepEqual(seen[0]?.pluginDirs, ["/some/plugin"]);
  assert.ok(Math.abs(report.rate - 4 / 6) < 1e-9); // 2 firing prompts × 2 trials
  const fireOne = report.perPrompt.find((p) => p.prompt === "fire one");
  assert.equal(fireOne?.fired, 2);
  assert.equal(fireOne?.rate, 1);
  const ignore = report.perPrompt.find((p) => p.prompt === "ignore this");
  assert.equal(ignore?.fired, 0);
  assert.equal(ignore?.rate, 0);
});

test("measureTriggerRateWith installSet measures the whole-harness tier", async () => {
  const ut = makeTmpDir("ut-skills");
  mkdirSync(join(ut, "foo"), { recursive: true });
  writeFileSync(
    join(ut, "foo", "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\nbody\n",
  );
  const others = makeTmpDir("others");
  mkdirSync(join(others, "bar"), { recursive: true });
  writeFileSync(
    join(others, "bar", "SKILL.md"),
    "---\nname: bar\ndescription: does bar\n---\nbody\n",
  );

  const seen: AgentRunArgs[] = [];
  const runner = (
    a: AgentRunArgs,
  ): Promise<{ code: number; stdout: string }> => {
    seen.push(a);
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  };
  const report = await fakeTrigger(
    {
      skillsDir: ut,
      installSet: [others],
      prompts: ["do foo"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  assert.equal(report.competitors, 1); // 'bar' co-installed as a competitor
  const used = seen[0]?.pluginDirs?.[0];
  assert.ok(used && !existsSync(used), "combined plugin dir cleaned up after");
  cleanupTmpDir(ut);
  cleanupTmpDir(others);
});

test("measureTriggerRateWith counts SIBLING skills as competitors (not just installSet)", async () => {
  // A multi-skill plugin with NO installSet: the under-test skill still competes
  // against its siblings, so the run must NOT be mislabeled "isolated" (the bug
  // the dogfood surfaced — competitors used to count only installSet additions).
  const dir = makeTmpDir("multi");
  const skills = join(dir, ".claude", "skills");
  for (const name of ["foo", "bar", "baz"]) {
    mkdirSync(join(skills, name), { recursive: true });
    writeFileSync(
      join(skills, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: does ${name}\n---\nbody\n`,
    );
  }
  const runner = (): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ type: "result", num_turns: 1 }),
    });
  const report = await fakeTrigger(
    {
      skillsDir: skills,
      prompts: ["do foo"],
      minPrompts: 1,
      minDistance: 0,
      fired: () => true,
      spacingSec: 0,
    },
    runner,
  );
  assert.equal(report.competitors, 2); // 3 skills installed − the one under test
  cleanupTmpDir(dir);
});

test("measureTriggerRateWith adds precision when irrelevant prompts are given", async () => {
  const skillStream =
    JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", id: "t1", name: "Skill", input: {} }],
      },
    }) +
    "\n" +
    JSON.stringify({ type: "result", num_turns: 1 });
  const plain = JSON.stringify({ type: "result", num_turns: 1 });
  // fires whenever the task mentions "fire"
  const runner = (a: AgentRunArgs): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({
      code: 0,
      stdout: a.task.includes("fire") ? skillStream : plain,
    });

  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["fire one", "fire two"], // both should fire → recall 1.0
      minPrompts: 1,
      minDistance: 0,
      irrelevantPrompts: ["calm down", "fire wrongly"], // one wrongly fires
      fired: (t) => usedTool(t, "Skill"),
      spacingSec: 0,
    },
    runner,
  );

  assert.equal(report.rate, 1); // recall: both relevant fired
  assert.equal(report.n, 2);
  assert.equal(report.falsePositiveRate, 0.5); // 1 of 2 irrelevant fired
  assert.ok(Math.abs((report.precision ?? 0) - 2 / 3) < 1e-9); // 2 right / 3 fired
  assert.equal(report.perIrrelevant?.length, 2);
});

test("measureTriggerRateWith: precision is undefined when nothing fires at all", async () => {
  const plain = JSON.stringify({ type: "result", num_turns: 1 });
  const runner = (): Promise<{ code: number; stdout: string }> =>
    Promise.resolve({ code: 0, stdout: plain });

  const report = await fakeTrigger(
    {
      pluginDir: "/p",
      stubSkillBodies: false,
      prompts: ["quiet"],
      minPrompts: 1,
      minDistance: 0,
      irrelevantPrompts: ["silent"],
      fired: (t) => usedTool(t, "Skill"),
      spacingSec: 0,
    },
    runner,
  );
  assert.equal(report.rate, 0);
  assert.equal(report.falsePositiveRate, 0);
  assert.equal(report.precision, undefined);
});
