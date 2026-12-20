/**
 * `paid_runEval(definition)` — the programmatic door — behaves as `testbud eval`
 * does: the same outcomes and the same exit codes (testbud#586).
 *
 * Every case runs in a CHILD process against `dist/`, because the door sets
 * `process.exitCode` and the exit code is the contract. The trigger-rate runs
 * use an injected driver, so no model is spawned; the one case that reaches a
 * real spawn door is the refusal, which stops before it.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EVAL_KINDS } from "../eval-define.js";

const DIST = resolve("dist");

/** Run an ES module script in a fresh node, outside every test runner, with `extra` over its env. */
function runScript(
  body: string,
  extra: Readonly<Record<string, string | undefined>> = {},
): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "testbud-door-"));
  const f = join(dir, "script.mjs");
  writeFileSync(f, body);
  // The child must look like a plain `node script.mjs`, not a vitest worker.
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...extra }).filter(
      ([k, v]) =>
        v !== undefined && !k.startsWith("VITEST") && k !== "NODE_TEST_CONTEXT",
    ),
  );
  return spawnSync("node", [f], { encoding: "utf8", env, cwd: dir });
}

const IMPORTS = `import { defineEval, paid_runEval } from "${DIST}/entries/eval.js";\n`;

/** A trigger-rate spec whose injected driver reports the skill firing every time. */
const TRIGGER =
  `const none = { state: "unreported", harness: "fake", why: "a fake run" };\n` +
  `const usage = { costUsd: none, tokens: none, cacheTokens: none };\n` +
  `const evalDriver = {\n` +
  `  runner: () => Promise.resolve({ code: 0, stdout: "OK" }),\n` +
  `  parse: (out) => ({ turns: { state: "reported", value: 1 }, output: out.stdout, toolCalls: [{ name: "Skill", input: {}, resultText: "", isError: false }], hooks: [], subagents: [], usage }),\n` +
  `};\n` +
  `const spec = { pluginDir: "/p", stubSkillBodies: false, prompts: ["x one", "x two", "x three"], minPrompts: 1, minDistance: 0,\n` +
  `  fired: (t) => t.toolCalls.some((c) => c.name === "Skill"), trials: 1, spacingSec: 0,\n` +
  `  sandbox: { dangerouslyUnsandboxed: "a fake evalDriver" } };\n`;

const printOutcome = `console.log("OUTCOME=" + outcome.kind);\n`;

test("a passing description returns `passed` and leaves the exit code 0", () => {
  // Guards: the quiet half — the door must not fail a correct run.
  const r = runScript(
    IMPORTS +
      TRIGGER +
      `const outcome = await paid_runEval(defineEval({ measureTriggerRate: spec, evalDriver,\n` +
      `  assert: (report) => { if (report.rate < 1) throw new Error("rate"); } }));\n` +
      printOutcome,
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OUTCOME=passed/);
});

test("a failing `assert` returns `failed` and exits 1 — a script that ignores the result still fails", () => {
  // Guards: the testbud#416 parity bug — the direct call used to exit 0 where
  // `testbud eval` exited 1.
  const r = runScript(
    IMPORTS +
      TRIGGER +
      `const outcome = await paid_runEval(defineEval({ measureTriggerRate: spec, evalDriver,\n` +
      `  assert: () => { throw new Error("planted failure"); } }));\n` +
      printOutcome,
  );
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /OUTCOME=failed/);
  assert.match(r.stderr, /assert failed/);
  assert.match(r.stderr, /planted failure/);
});

test("a skip returns `skipped`, prints SKIPPED and sets no exit code", () => {
  const r = runScript(
    IMPORTS +
      `const outcome = await paid_runEval(defineEval({ runEval: { task: "never runs", checks: [] }, skipIf: () => "no model here" }));\n` +
      printOutcome,
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /SKIPPED.*no model here/);
  assert.match(r.stdout, /OUTCOME=skipped/);
});

test("a throw inside the run is a `failed` outcome with exit 1, not a rejection", () => {
  // Guards: Codex P1 on #587 — a throwing `skipIf` (or a measurement that
  // rejects) escaped as a rejection, so a script that caught it exited 0.
  const r = runScript(
    IMPORTS +
      `const outcome = await paid_runEval(defineEval({ runEval: { task: "t", checks: [] },\n` +
      `  skipIf: () => { throw new Error("planted skipIf throw"); } }));\n` +
      printOutcome,
  );
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /OUTCOME=failed/);
  assert.match(r.stderr, /planted skipIf throw/);
});

test("`{ adapter }` picks the harness a cases/task/score/report eval runs on", () => {
  // The fake adapter's live driver throws a marker, so the run stops there and
  // nothing is spawned. TESTBUD_EVAL_LOCK=check keeps the default harness from
  // reaching a run if the option were dropped: the unnamed eval is refused first.
  const r = runScript(
    `import { defineEval, paid_runEval, scorer, aggregator } from "${DIST}/entries/eval.js";\n` +
      `process.env.TESTBUD_EVAL_LOCK = "check";\n` +
      `const adapter = { name: "fake-harness", harnessTesting: true,\n` +
      `  liveDriver: () => { throw new Error("FAKE_LIVE_DRIVER reached"); } };\n` +
      `const outcome = await paid_runEval(defineEval({ cases: () => [1], trials: 1,\n` +
      `  task: () => ({ prompt: "p" }), score: scorer({ id: "s" }, () => true),\n` +
      `  report: aggregator({ id: "r" }, () => 0) }), { adapter });\n` +
      printOutcome,
  );
  // Guards: the option reaches the run; without it the default harness ran.
  assert.match(r.stderr, /FAKE_LIVE_DRIVER reached/, r.stdout + r.stderr);
  assert.match(r.stdout, /OUTCOME=failed/);
});

/** The older shape's measurement keys a text writes as an object key. */
function olderKeysTaught(text: string): readonly string[] {
  return EVAL_KINDS.filter((k) => new RegExp(`\\b${k}\\s*:`).test(text));
}

test("a bare spec — the pre-#586 call — is refused with the migration, before any run", () => {
  const r = runScript(
    IMPORTS +
      `const outcome = await paid_runEval({ task: "t", checks: [] });\n` +
      printOutcome,
  );
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /OUTCOME=refused/);
  assert.match(r.stderr, /defineEval\(\{/);
  // Guards: the migration teaches the current shape, never a deprecated key.
  assert.deepEqual(olderKeysTaught(r.stderr), []);
});

test("a real-model runner called OUTSIDE any testbud runner refuses before spawning", () => {
  // Guards: the runner-only rule end to end, through the built package. The
  // internal runner is imported straight from dist because no door exports it
  // any more; reaching it is exactly the accident the rule stops.
  const r = runScript(
    `import { runEval } from "${DIST}/eval.js";\n` +
      `import { evalProcessOf } from "${DIST}/eval-process.js";\n` +
      `import { processFacts } from "${DIST}/host/process-facts.io.js";\n` +
      `import { check } from "${DIST}/entries/index.js";\n` +
      `const wiring = { notify: () => {}, proc: evalProcessOf(processFacts()) };\n` +
      `try { await runEval({ task: "t", env: { kind: "local", inherit: "none" }, checks: [check.tool("Bash")], trials: 1 }, wiring); console.log("SPAWNED"); }\n` +
      `catch (e) { console.log(String(e.message).split("\\n")[0]); }\n`,
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /SPAWNED/);
  assert.match(
    r.stdout,
    /refused to spawn a model: .* outside a testbud runner/,
  );
});

/** A script that gates a one-trial drop (underpowered) through the public door. */
const UNDERPOWERED =
  `import { assertNoRegression } from "${DIST}/entries/eval.js";\n` +
  `import { toBaselineFile } from "${DIST}/eval-baseline.js";\n` +
  `const usage = { totalCostUsd: 0, meanCostUsd: 0, meanDurationMs: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCacheCreationTokens: 0, totalCacheReadTokens: 0, costUnreportedRuns: 0, tokensUnreportedRuns: 0 };\n` +
  `const report = (k) => ({ name: "e", trials: 1, totalCostUsd: 0, aborted: false, arms: { on: { runs: 1, metrics: {}, unansweredStubCalls: [], usage,\n` +
  `  stats: { pass: { mean: k, std: 0, se: 0, n: 1, passK: k, successes: k } } } } });\n` +
  `assertNoRegression(report(0), { baseline: toBaselineFile([report(1)]) });\n` +
  `console.log("GATED");\n`;

test.each([["true"], [undefined]])(
  "assertNoRegression warns of an underpowered pair on stderr, GITHUB_ACTIONS=%s",
  (actions) => {
    const r = runScript(UNDERPOWERED, { GITHUB_ACTIONS: actions });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Guards: the public gate hands its notices to a terminal printer, so the warning still prints.
    assert.match(r.stderr, /underpowered: e\/on\/pass/);
    // Guards: a plain warning is never an annotation, on Actions or off.
    assert.doesNotMatch(r.stdout, /::warning::/);
    assert.match(r.stdout, /GATED/);
  },
);
