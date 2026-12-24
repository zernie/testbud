/**
 * `paid_runEval(definition)` — the programmatic door — behaves as `testbud eval`
 * does: the same outcomes and the same exit codes (testbud#586).
 *
 * Every case runs in a CHILD process against `dist/`, because the door sets
 * `process.exitCode` and the exit code is the contract. The runs that finish
 * use a fake live driver, so no model is spawned; the one case that reaches a
 * real spawn door is the refusal, which stops before it.
 */
import { describe, it, test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ADAPTERS } from "../adapter-registry.js";
import { UNREAD_KEYS } from "../eval-migration.js";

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

/**
 * An eval of one run whose live driver is a fake one: the run answers "yes" and
 * `report` counts it, so no model is spawned.
 */
const EVAL =
  `import { getAdapter } from "${DIST}/adapter-registry.js";\n` +
  `import { scorer, aggregator, stat } from "${DIST}/entries/eval.js";\n` +
  `const base = getAdapter(process.env.TEST_HARNESS);\n` +
  `const live = await base.liveDriver();\n` +
  `const adapter = { ...base, liveDriver: async () => ({ ...live, evalDriver: { ...live.evalDriver,\n` +
  `  runner: async () => ({ code: 0, stdout: "yes" }),\n` +
  `  parse: (out) => ({ ...live.evalDriver.parse({ code: 0, stdout: "" }), output: out.stdout }) } }) };\n` +
  `const rate = stat({ id: "t:rate" }, (xs) => xs.filter((x) => x.value === 1).length / xs.length);\n` +
  `const pieces = { cases: () => [1], trials: 1,\n` +
  `  sandbox: { dangerouslyUnsandboxed: "a fake live driver" },\n` +
  `  task: () => ({ prompt: "say yes" }), score: (run) => (run.output === "yes" ? 1 : 0),\n` +
  `  report: (s, i) => ({ rate: rate(s, i) }) };\n`;

const printOutcome = `console.log("OUTCOME=" + outcome.kind);\n`;

describe.each(
  ADAPTERS.map(({ name }) => [name, { TEST_HARNESS: name }] as const),
)("paid_runEval on a fake live driver of %s: outcomes", (_name, env) => {
  it("a passing description returns `passed` and leaves the exit code 0", () => {
    // Guards: the quiet half — the door must not fail a correct run.
    const r = runScript(
      IMPORTS +
        EVAL +
        `const outcome = await paid_runEval(defineEval({ ...pieces,\n` +
        `  assert: (r) => r.rate.atLeast(1) }), { adapter });\n` +
        printOutcome,
      env,
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /OUTCOME=passed/);
  });

  it("a failing `assert` returns `failed` and exits 1 — a script that ignores the result still fails", () => {
    // Guards: the testbud#416 parity bug — the direct call used to exit 0 where
    // `testbud eval` exited 1.
    const r = runScript(
      IMPORTS +
        EVAL +
        `const outcome = await paid_runEval(defineEval({ ...pieces,\n` +
        `  assert: () => { throw new Error("planted failure"); } }), { adapter });\n` +
        printOutcome,
      env,
    );
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /OUTCOME=failed/);
    assert.match(r.stderr, /planted failure/);
  });
});

describe.each(
  ADAPTERS.map(({ name }) => [name, { TEST_HARNESS: name }] as const),
)("paid_runEval on a fake live driver of %s: no run", (_name, env) => {
  it("a skip returns `skipped`, prints SKIPPED and sets no exit code", () => {
    const r = runScript(
      IMPORTS +
        EVAL +
        `const outcome = await paid_runEval(defineEval({ ...pieces, skipIf: () => "no model here" }));\n` +
        printOutcome,
      env,
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /SKIPPED.*no model here/);
    assert.match(r.stdout, /OUTCOME=skipped/);
  });

  it("a throw inside the run is a `failed` outcome with exit 1, not a rejection", () => {
    // Guards: Codex P1 on #587 — a throwing `skipIf` (or a measurement that
    // rejects) escaped as a rejection, so a script that caught it exited 0.
    const r = runScript(
      IMPORTS +
        EVAL +
        `const outcome = await paid_runEval(defineEval({ ...pieces,\n` +
        `  skipIf: () => { throw new Error("planted skipIf throw"); } }));\n` +
        printOutcome,
      env,
    );
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /OUTCOME=failed/);
    assert.match(r.stderr, /planted skipIf throw/);
  });
});

describe("paid_runEval on an eval with targets", () => {
  const names = ADAPTERS.map((a) => a.name);
  const ON_TARGETS =
    IMPORTS +
    `import { getAdapter } from "${DIST}/adapter-registry.js";\n` +
    `import { harnessOf } from "${DIST}/core/harness-value.js";\n` +
    `const targets = Object.fromEntries(${JSON.stringify(names)}.map((n) =>\n` +
    `  [n, { harness: harnessOf(getAdapter(n), { options: {} })() }]));\n` +
    `const onTargets = defineEval({ cases: () => [1], trials: 1, targets,\n` +
    `  task: () => ({ prompt: "p" }), score: () => 1, report: () => ({}),\n` +
    `  skipIf: () => process.env.TEST_SKIP });\n`;

  it("returns how each target ended, under its name", () => {
    const r = runScript(
      ON_TARGETS +
        `const { targets: ended } = await paid_runEval(onTargets);\n` +
        `console.log("ENDED=" + JSON.stringify(Object.entries(ended).map(([n, o]) => [n, o.kind])));\n`,
      { TEST_SKIP: "no model here" },
    );
    const each = JSON.stringify(names.map((n) => [n, "skipped"]));
    assert.ok(r.stdout.includes(`ENDED=${each}`), r.stdout + r.stderr);
    // Guards: a skip on every target is the author's own decision, not a failure.
    assert.equal(r.status, 0);
  });

  it("refuses an adapter beside them, and fails the script", () => {
    const r = runScript(
      ON_TARGETS +
        `const { targets: ended } = await paid_runEval(onTargets,\n` +
        `  { adapter: getAdapter(${JSON.stringify(names[0])}) });\n` +
        `console.log("ENDED=" + Object.values(ended).map((o) => o.kind));\n`,
    );
    // Guards: an option that would change nothing is refused, never dropped.
    assert.match(r.stderr, /options\.adapter would change nothing/);
    assert.ok(r.stdout.includes(`ENDED=${names.map(() => "refused")}`));
    assert.equal(r.status, 1);
  });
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

/** The keys `defineEval` refuses that a text writes as an object key. */
function refusedKeysTaught(text: string): readonly string[] {
  return UNREAD_KEYS.filter((k) => new RegExp(`\\b${k}\\s*:`).test(text));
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
  // Guards: the migration teaches the shape that runs, never a refused key.
  assert.deepEqual(refusedKeysTaught(r.stderr), []);
});

test("a real-model runner called OUTSIDE any testbud runner refuses before spawning", () => {
  // Guards: the runner-only rule end to end, through the built package. The
  // internal runner is imported straight from dist because no door exports it
  // any more; reaching it is exactly the accident the rule stops.
  const r = runScript(
    `import { measureTriggerRate } from "${DIST}/eval.js";\n` +
      `import { evalProcessOf } from "${DIST}/eval-process.js";\n` +
      `import { processFacts } from "${DIST}/host/process-facts.io.js";\n` +
      `const wiring = { notify: () => {}, proc: evalProcessOf(processFacts()) };\n` +
      `try { await measureTriggerRate({ pluginDir: "/p", stubSkillBodies: false, prompts: ["t"], minPrompts: 1, minDistance: 0, fired: () => true, trials: 1 }, wiring); console.log("SPAWNED"); }\n` +
      `catch (e) { console.log(String(e.message).split("\\n")[0]); }\n`,
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /SPAWNED/);
  assert.match(
    r.stdout,
    /refused to spawn a model: .* outside a testbud runner/,
  );
});
