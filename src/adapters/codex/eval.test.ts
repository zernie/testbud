/**
 * Codex eval-parser test suite. Fixtures are REAL `codex exec --json` output
 * captured from codex-cli 0.139.0 (ChatGPT auth) — a plain turn, a tool-calling
 * turn, and a skill-activating turn. They ground the parser in the confirmed
 * thread/item schema (assistant = item.completed/agent_message/text; tool =
 * command_execution/command; usage on turn.completed; item.started deduped).
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  parseCodexEvalRun,
  codexSkillFired,
  codexRunError,
  codexEvalDriver,
  CODEX_TRIGGER_RATE_EXPERIMENTAL,
  codexLiveDriver,
  codexEvalRunner,
  CODEX_NO_TOOLS,
} from "./eval.js";
import { installCodexSkills } from "./install-skills.io.js";
import { readModelRun, reportedModelRun } from "../../core/parsed-model-run.js";
import {
  triggerRateEvalRemedy,
  triggerRateRoute,
} from "../../core/trigger-rate-route.js";
import type { AgentRunArgs, RunOut } from "../../core/eval-driver.js";
import { readFrontmatter } from "../../core/frontmatter-read.js";
import { servedLedger } from "../../core/served-model.js";
import { triggerRate } from "../../eval-trigger-rate.js";
import { codexAdapter } from "./adapter.js";
import { codexRuntime } from "./runtime.js";
import { kitInputReader } from "../../eval-kit-inputs.js";
import { foundSkills, pluginSkillsAt } from "../../eval-kit-skills.js";
import { liveRunPort } from "../../eval-kit-live.js";
import { testProc } from "../../eval.test-support.js";
import { evalKitMachine } from "../../host/eval-kit-machine.io.js";
import { uncancelled } from "../../core/eval-kit/fake-run.test-support.js";

// Real plain turn.
const PLAIN = [
  `{"type":"thread.started","thread_id":"019ede3d-5bcd-7731-80c2-3678a1b86f24"}`,
  `{"type":"turn.started"}`,
  `{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"HELLO_CODEX"}}`,
  `{"type":"turn.completed","usage":{"input_tokens":11625,"cached_input_tokens":4992,"output_tokens":8,"reasoning_output_tokens":0}}`,
].join("\n");

// Real tool-calling turn (note item.started + item.completed for the same id).
const TOOL = [
  `{"type":"thread.started","thread_id":"019ede3d-cd48-7bc3-ae50-1b670a261d2b"}`,
  `{"type":"turn.started"}`,
  `{"type":"item.started","item":{"id":"item_0","type":"command_execution","command":"/bin/bash -lc 'echo TESTBUD_TOOL_TEST'","aggregated_output":"","exit_code":null,"status":"in_progress"}}`,
  `{"type":"item.completed","item":{"id":"item_0","type":"command_execution","command":"/bin/bash -lc 'echo TESTBUD_TOOL_TEST'","aggregated_output":"TESTBUD_TOOL_TEST\\n","exit_code":0,"status":"completed"}}`,
  `{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"It printed TESTBUD_TOOL_TEST"}}`,
  `{"type":"turn.completed","usage":{"input_tokens":23349,"cached_input_tokens":16128,"output_tokens":54,"reasoning_output_tokens":0}}`,
].join("\n");

// Real skill-activating turn — the model READS the SKILL.md via a command_execution.
const SKILL = [
  `{"type":"thread.started","thread_id":"019ede3e-b5e3-7090-abb8-5a34ad2eeef2"}`,
  `{"type":"turn.started"}`,
  `{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"I’m using the testbud-marker skill because you invoked its trigger word."}}`,
  `{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"/bin/bash -lc \\"sed -n '1,220p' /tmp/cxreal/.codex/skills/testbud-marker/SKILL.md\\"","status":"in_progress"}}`,
  `{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"/bin/bash -lc \\"sed -n '1,220p' /tmp/cxreal/.codex/skills/testbud-marker/SKILL.md\\"","aggregated_output":"---\\nname: testbud-marker\\n---\\n","exit_code":0,"status":"completed"}}`,
  `{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"SKILL_FIRED_XYZZY"}}`,
  `{"type":"turn.completed","usage":{"input_tokens":23704,"cached_input_tokens":16640,"output_tokens":110,"reasoning_output_tokens":0}}`,
].join("\n");

test("a Codex run reports no served model, in both parses, naming Codex", () => {
  for (const stdout of [PLAIN, TOOL, SKILL, ""]) {
    const out = { code: 0, stdout };
    const plain = codexEvalDriver.parse(out).experimental_servedModel;
    // Guards (P0): Codex prints no model id, so its runs are unreported, never "served what was asked".
    assert.equal(plain?.state, "unreported");
    assert.deepEqual(
      readModelRun(codexEvalDriver.parse, out, "codex")
        .experimental_servedModel,
      plain,
    );
    assert.ok(plain?.state === "unreported" && plain.harness === "codex");
  }
});

test("the plain parse's result decodes through the parser port, as a wrapping adapter returns it", () => {
  for (const stdout of [PLAIN, TOOL, SKILL]) {
    const plain = codexEvalDriver.parse({ code: 0, stdout });
    // Guards (P0): an adapter that wraps the built-in parser never loses its runs as parse-failed.
    const run = reportedModelRun({ ...plain }, "codex");
    assert.deepEqual(run.toolCalls, plain.toolCalls);
    assert.deepEqual(run.hooks, plain.hooks);
  }
});

test("parseCodexEvalRun reads a plain turn (agent_message + usage)", () => {
  const r = parseCodexEvalRun({ stdout: PLAIN });
  assert.equal(r.output, "HELLO_CODEX");
  // Guards (P0): `turn.completed` is printed once per run, whatever the agent
  // did in it, so it is not the count of model turns `turns` names.
  assert.equal(r.turns.state, "unreported");
  assert.deepEqual(r.toolCalls, []);
  // Guards (P0): `input` is the fresh tokens; Codex's 11625 holds 4992 cached.
  assert.deepEqual(r.usage.tokens, {
    state: "reported",
    value: { input: 6633, output: 8 },
  });
  // Guards (P0): Codex reports cached reads but never cache writes, so the
  // cache pair is unreported rather than a write count of 0.
  assert.equal(r.usage.cacheTokens.state, "unreported");
});

test("parseCodexEvalRun reads a tool turn, deduping item.started/completed", () => {
  const r = parseCodexEvalRun({ stdout: TOOL });
  // exactly ONE command_execution (item.started for the same id is not counted)
  assert.equal(r.toolCalls.length, 1);
  assert.equal(r.toolCalls[0].name, "/bin/bash -lc 'echo TESTBUD_TOOL_TEST'");
  assert.equal(r.toolCalls[0].resultText, "TESTBUD_TOOL_TEST\n");
  assert.deepEqual(r.toolCalls[0].outcome, { state: "succeeded" });
  assert.equal(r.output, "It printed TESTBUD_TOOL_TEST");
});

test("parseCodexEvalRun's output is the last message, not what the agent said on the way", () => {
  // Guards (P0): narration before a tool call never reads as part of the answer.
  assert.equal(
    parseCodexEvalRun({ stdout: SKILL }).output,
    "SKILL_FIRED_XYZZY",
  );
});

test("parseCodexEvalRun: a run whose agent said nothing has no answer, never its own event lines", () => {
  const silent = JSON.stringify({ type: "turn.started" });
  // Guards (P0): a scorer that reads `output` never grades the transport.
  assert.equal(parseCodexEvalRun({ stdout: silent }).output, "");
});

/** A turn's usage block, and the same run with a subagent in it. */
const turnOf = (usage: object) => ({ type: "turn.completed", usage });
const SPAWN = {
  type: "item.completed",
  item: {
    id: "item_0",
    type: "collab_tool_call",
    tool: "spawn_agent",
    receiver_thread_ids: ["t2"],
    status: "completed",
  },
};

test.each([
  ["no cached count", [turnOf({ input_tokens: 10, output_tokens: 2 })]],
  [
    "more cached than input",
    [turnOf({ input_tokens: 10, cached_input_tokens: 11, output_tokens: 2 })],
  ],
  [
    "a subagent, whose tokens Codex leaves out",
    [
      SPAWN,
      turnOf({ input_tokens: 10, cached_input_tokens: 0, output_tokens: 2 }),
    ],
  ],
])(
  "parseCodexEvalRun: %s: tokens are unreported, with the reason",
  (_name, events) => {
    const { tokens } = parseCodexEvalRun({
      stdout: events.map((e) => JSON.stringify(e)).join("\n"),
    }).usage;
    // Guards (P0): a count of part of the run is never printed as the run's.
    assert.ok(tokens.state === "unreported" && tokens.why.length > 0);
  },
);

test("codexSkillFired detects a skill via its SKILL.md read", () => {
  const r = parseCodexEvalRun({ stdout: SKILL });
  // the trigger surfaced as the model reading testbud-marker/SKILL.md
  assert.equal(codexSkillFired(r, "testbud-marker"), true);
  assert.equal(codexSkillFired(r, "some-other-skill"), false);
  // and on a turn with no skill read:
  assert.equal(
    codexSkillFired(parseCodexEvalRun({ stdout: PLAIN }), "x"),
    false,
  );
});

test("codexLiveDriver.skillId is the bare skill name, as its fire carries it", () => {
  // Firing is the SKILL.md read, which names the skill's directory only.
  assert.equal(codexLiveDriver.skillId?.("foo", { name: "myplugin" }), "foo");
});

test("codexRunError detects a rate-limit / errored turn (not a clean miss)", () => {
  // Real usage-limit capture — must be distinguished from "skill didn't fire".
  const RATE_LIMITED = [
    `{"type":"thread.started","thread_id":"x"}`,
    `{"type":"turn.started"}`,
    `{"type":"error","message":"You've hit your usage limit. … try again at 8:37 AM."}`,
    `{"type":"turn.failed","error":{"message":"You've hit your usage limit."}}`,
  ].join("\n");
  assert.match(codexRunError({ stdout: RATE_LIMITED }) ?? "", /usage limit/);
  // a clean turn has no error
  assert.equal(codexRunError({ stdout: PLAIN }), null);
  // and the errored turn must NOT look like a fired skill
  assert.equal(
    codexSkillFired(parseCodexEvalRun({ stdout: RATE_LIMITED }), "x"),
    false,
  );
});

test("codexEvalDriver wires the codex parser + rate-limit detector", () => {
  assert.equal(codexEvalDriver.runError, codexRunError);
  assert.equal(typeof codexEvalDriver.runner, "function");
  const out = { code: 0, stdout: SKILL };
  // Guards: the engine reads the driver's run through the parser that says
  // what Codex did not report.
  assert.deepEqual(
    readModelRun(codexEvalDriver.parse, out, "codex"),
    parseCodexEvalRun(out),
  );
});

test("codexEvalDriver.parse returns the plain numbers a wrapping adapter reads", () => {
  const plain = codexEvalDriver.parse({ code: 0, stdout: SKILL });
  // Guards: the public read keeps the shape it had before `Reported`, so an
  // adapter doing arithmetic on it gets numbers, never NaN.
  assert.equal(plain.turns, 2);
  assert.deepEqual(plain.usage, {
    costUsd: 0,
    durationMs: 0,
    // Guards: fresh input, as the field's own doc says: 23704 less 16640 cached.
    inputTokens: 7064,
    outputTokens: 110,
    cacheCreationTokens: 0,
    cacheReadTokens: 16640,
  });
  assert.equal(plain.costObserved, false);
  assert.equal(
    codexEvalDriver.parse({ code: 0, stdout: "" }).usage.inputTokens,
    0,
  );
});

test("codexEvalDriver flags trigger-rate EXPERIMENTAL (Codex-only, not supported)", () => {
  assert.equal(codexEvalDriver.harness, "codex");
  // The caveat is present and explains the no-skill-event heuristic (both failure
  // directions), so the number never reads as a validated measurement.
  assert.equal(codexEvalDriver.experimental, CODEX_TRIGGER_RATE_EXPERIMENTAL);
  assert.match(codexEvalDriver.experimental ?? "", /experimental/i);
  assert.match(codexEvalDriver.experimental ?? "", /SKILL\.md|skill-selection/);
});

test("parseCodexEvalRun is tolerant + returns the Claude-shaped contract", () => {
  const r = parseCodexEvalRun({ stdout: "not json\n{ broken \nplain reply  " });
  assert.equal(r.output, "not json\n{ broken \nplain reply"); // fallback to trimmed stdout
  // Guards (P0): a stream with no `turn.completed` reports no turn count.
  assert.equal(r.turns.state, "unreported");
  assert.equal(r.usage.tokens.state, "unreported");
  assert.deepEqual(Object.keys(r).sort(), [
    "experimental_servedModel",
    "hooks",
    "output",
    "replies",
    "skills",
    "subagents",
    "subagentsNotCaptured",
    "toolCalls",
    "toolCallsNotCaptured",
    "turns",
    "usage",
  ]);
  // Guards: subagents are "cannot tell" here, never an empty list read as none ran.
  assert.deepEqual(r.subagents, []);
  assert.equal(typeof r.subagentsNotCaptured?.why, "string");
});

// testbud#416: codex reports tokens and never USD, so a cost ceiling must not
// read its run as a free one.
test("parseCodexEvalRun says the run reported no cost", () => {
  const done = parseCodexEvalRun({
    stdout: JSON.stringify({
      type: "turn.completed",
      usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 2 },
    }),
  });
  // Guards (P0): no USD from Codex is unreported, never $0.
  assert.equal(done.usage.costUsd.state, "unreported");
  assert.deepEqual(done.usage.tokens, {
    state: "reported",
    value: { input: 10, output: 2 },
  });
});

test("Codex model access is the user's own subscription, whatever the environment says", () => {
  for (const env of [{}, { OPENAI_API_KEY: "sk-test" }]) {
    // Guards: the codex CLI carries its own login (a ChatGPT plan or an API
    // key) and nothing outside a run can tell which, so access is never read
    // off the environment: an OPENAI_API_KEY must not turn the audit's
    // consent prompt into a metered bill, and an empty env stays reachable.
    assert.deepEqual(codexLiveDriver.access(env), { kind: "subscription" });
  }
});

test("codexLiveDriver: the trigger-rate route is the current battery", () => {
  const route = triggerRateRoute(codexLiveDriver, "codex");
  // Guards: Codex installs stub skill bodies, so `triggerRate` runs here.
  assert.equal(route.kind, "current");
  const text = triggerRateEvalRemedy(route);
  // Guards: the remedy names `triggerRate`, never the deprecated key.
  assert.ok(text.includes("triggerRate("));
  assert.ok(!text.includes("measureTriggerRate"));
});

/**
 * The Codex runner's install step, then no model: a free run that keeps the
 * `greet` SKILL.md it installed into the run's `.agents/skills`.
 */
const installOnlyRunner =
  (installed: string[]) =>
  (a: AgentRunArgs): Promise<RunOut> => {
    const sources = (a.pluginDirs ?? []).map((dir) => ({
      kind: "plugin",
      dir,
    }));
    installCodexSkills(sources, a.cwd);
    const at = join(a.cwd, ".agents", "skills", "greet", "SKILL.md");
    installed.push(readFileSync(at, "utf-8"));
    return Promise.resolve({ code: 0, stdout: "" });
  };

/** The inputs a Codex eval's battery reads, over this machine's disk. */
function codexIo() {
  const at = {
    live: codexLiveDriver,
    layout: codexAdapter.layout,
    port: {
      harness: "codex",
      proc: testProc(),
      defaults: {},
      machine: evalKitMachine,
    },
  };
  return kitInputReader(evalKitMachine, {
    name: "codex",
    instructionFile: codexAdapter.layout.instructionFile,
    skills: (setup) => foundSkills(setup, at),
    plugin: (dir) => pluginSkillsAt(dir, at),
  });
}

test("a triggerRate request on Codex reaches the port and installs the stub into the run's .agents/skills", async () => {
  // A Codex repo keeps its skills at `.agents/skills/<name>/SKILL.md`, so the
  // plugin a Codex eval names is the `.agents` dir.
  const repo = mkdtempSync(join(tmpdir(), "codex-trigger-"));
  const skill = join(repo, ".agents", "skills", "greet", "SKILL.md");
  mkdirSync(join(skill, ".."), { recursive: true });
  writeFileSync(
    skill,
    "---\nname: greet\ndescription: Greets the user.\n---\n\nStep 1: run the expensive thing\n",
  );
  const plugin = join(repo, ".agents");
  const extensions = [{ kind: "plugin" as const, dir: plugin }];
  const io = codexIo();
  // Guards: a `.agents` dir as a plugin resolves the repo's skills, named as their author did.
  assert.deepEqual(
    io.skills({ extensions }).map((s) => s.id),
    ["greet"],
  );
  const parts = triggerRate({
    extensions,
    skill: "greet",
    prompts: ["say hi"],
  });
  const request = parts.task({ set: "relevant", prompt: "say hi" }, io);
  const installed: string[] = [];
  const port = liveRunPort({
    runtime: codexRuntime,
    live: {
      ...codexLiveDriver,
      evalDriver: {
        ...codexLiveDriver.evalDriver,
        runner: installOnlyRunner(installed),
      },
    },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
  });
  await port.begin?.(1, []);
  await port.run(request, () => Promise.resolve(undefined), uncancelled());
  // Guards: the stubbed request runs on Codex instead of being refused.
  assert.equal(installed.length, 1);
  const [stub] = installed;
  // Guards: the run lists the skill from the same frontmatter, and its body is the stub.
  assert.deepEqual(
    readFrontmatter(stub).data,
    readFrontmatter(readFileSync(skill, "utf-8")).data,
  );
  assert.ok(stub.includes("trigger-test stub"));
  assert.ok(!stub.includes("Step 1"));
  rmSync(repo, { recursive: true, force: true });
});

test("the codex eval runner refuses a run with no tool before it spawns anything", () => {
  // Guards (P0): `codex exec` picks its own tools with the sandbox bypassed, so
  // a judge turn (experimental_noTools) run there would have every tool.
  assert.throws(
    () =>
      codexEvalRunner({
        task: "t",
        cwd: "/nonexistent",
        timeoutMs: 1,
        experimental_noTools: true,
      }),
    { message: CODEX_NO_TOOLS },
  );
});

test("the runner refuses an effort, settings or skills codex cannot take before it starts codex", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-refuse-"));
  try {
    const args = { task: "t", cwd: join(dir, "run"), timeoutMs: 1000 };
    const settingsFile = join(dir, "settings.json");
    writeFileSync(settingsFile, JSON.stringify({ sandbox_mode: "read-only" }));
    // Guards (P0): each reaches the run or stops it, never a run that dropped it.
    assert.throws(() => codexEvalDriver.runner({ ...args, effort: 9 }), {
      message: /effort 9/,
    });
    assert.throws(() => codexEvalDriver.runner({ ...args, settingsFile }), {
      message: /settings\.sandbox_mode/,
    });
    writeFileSync(settingsFile, "[]");
    assert.throws(() => codexEvalDriver.runner({ ...args, settingsFile }), {
      message: /record of settings/,
    });
    assert.throws(
      () => codexEvalDriver.runner({ ...args, pluginDirs: [dir] }),
      {
        message: /holds no skill Codex can load/,
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  ["allowedTools", { allowedTools: [] }],
  ["allowedTools", { allowedTools: ["Read"] }],
  ["availableTools", { availableTools: ["Read"] }],
  ["permissionMode", { permissionMode: "plan" }],
])("the runner refuses %s before it starts codex: %o", (field, said) => {
  const args = { task: "t", cwd: "/tmp/x", model: "m", timeoutMs: 1000 };
  // Guards (#1401): the runner took the list and ran every tool, so a result described another run.
  assert.throws(
    () => codexEvalDriver.runner({ ...args, ...said }),
    new RegExp(field),
  );
});
