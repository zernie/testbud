/**
 * Wiring tests for the eval LOCK through the trigger-rate runner with an INJECTED runner
 * (no model) — proves the seam end to end: `update` records a committed lock,
 * `check` REPLAYS it without ever calling the runner (the CI-binary-free promise),
 * and a missing/stale lock fails. The lock module's pure units live in
 * `eval-lock.test.ts`; this is the integration over the real entry point.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mkdirSync, writeFileSync } from "node:fs";

import { type AgentRunArgs, type TriggerRateSpec } from "./eval.js";
import { measureTriggerRateWith } from "./eval.test-support.js";
import {
  FAKE_MODES,
  TAKES_ALL,
} from "./core/eval-kit/fake-run.test-support.js";
import { readLock } from "./eval-lock.js";
import { skill } from "./check.js";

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

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "vig-lockwire-"));
}

/** A committed lock round-trips through JSON, which drops `undefined`-valued keys
 *  (e.g. `errored: undefined`). The replayed report is the JSON-normalized form —
 *  identical for any consumer (a missing key reads as `undefined`). */
function jnorm<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** A minimal on-disk plugin dir with one skill (so `hashDir` has content). */
function makeSkillPlugin(
  root: string,
  opts: { body?: string; description?: string } = {},
): string {
  const skill = join(root, "skills", "foo");
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, "SKILL.md"),
    `---\nname: foo\ndescription: ${opts.description ?? "foo skill"}\n---\n${opts.body ?? "do the thing"}\n`,
  );
  return root;
}

// A dated model id → no floating-alias warning noise in the test output.
const MODEL = "claude-sonnet-4-6-20260101";

/** A counting fake runner returning a fixed result (deterministic report). */
function countingRunner(stream = false): {
  run: (a: AgentRunArgs) => Promise<{ code: number; stdout: string }>;
  calls: () => number;
} {
  let calls = 0;
  const result = JSON.stringify({ type: "result", result: "ok", num_turns: 1 });
  return {
    run: (_a) => {
      calls++;
      return Promise.resolve({
        code: 0,
        // A streamed run carries its tool calls, so a skill check can tell.
        stdout: stream
          ? `${JSON.stringify({ type: "system" })}\n${result}`
          : result,
      });
    },
    calls: () => calls,
  };
}

test("trigger-rate seam: update records, check replays the skill's report (no model)", async () => {
  const dir = tmp();
  try {
    const pluginDir = makeSkillPlugin(join(dir, "plugin"));
    const lockDir = join(dir, "locks");
    const triggerSpec = {
      name: "foo trigger",
      pluginDir,
      prompts: ["use the foo skill", "please foo this"],
      fired: () => true, // deterministic firing without a model
      minPrompts: 1,
      minDistance: 0,
      trials: 1,
      model: "claude-sonnet-4-6-20260101",
      spacingSec: 0,
      lock: { mode: "update" as const, dir: lockDir, evalApiVersion: 1 },
    };
    const rec = countingRunner();
    const recorded = await fakeTrigger(triggerSpec, rec.run);
    assert.ok(rec.calls() > 0, "update drives the model");
    assert.equal(recorded.rate, 1); // fired on every relevant run
    const lock = readLock(lockDir, "foo trigger");
    assert.deepEqual(lock?.report, jnorm(recorded));

    // check: same skill + prompts → replay, runner never called.
    const chk = countingRunner();
    const replayed = await fakeTrigger(
      { ...triggerSpec, lock: { ...triggerSpec.lock, mode: "check" as const } },
      chk.run,
    );
    assert.equal(chk.calls(), 0, "check must not drive the model");
    assert.deepEqual(replayed, jnorm(recorded));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A fake runner whose every run streams one `Skill` activation of `id`. */
function skillRunner(id: string): (a: AgentRunArgs) => Promise<{
  code: number;
  stdout: string;
}> {
  return () =>
    Promise.resolve({
      code: 0,
      stdout: [
        JSON.stringify({ type: "system", subtype: "init" }),
        JSON.stringify({
          type: "assistant",
          message: {
            id: "m",
            content: [
              {
                type: "tool_use",
                id: "t",
                name: "Skill",
                input: { skill: id },
              },
            ],
          },
        }),
        JSON.stringify({
          type: "user",
          message: {
            content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }],
          },
        }),
        JSON.stringify({ type: "result", result: "ok", num_turns: 1 }),
      ].join("\n"),
    });
}

test("trigger-rate: `fired` takes a check, and scores a trial like the predicate does", async () => {
  const dir = tmp();
  try {
    const pluginDir = makeSkillPlugin(join(dir, "plugin"));
    const base = {
      pluginDir,
      prompts: ["use the foo skill", "please foo this"],
      minPrompts: 1,
      minDistance: 0,
      trials: 1,
      model: MODEL,
      spacingSec: 0,
    };
    const hit = await fakeTrigger(
      { ...base, fired: skill("demo:foo") },
      skillRunner("demo:foo"),
    );
    assert.equal(hit.rate, 1);
    const miss = await fakeTrigger(
      { ...base, fired: skill("demo:other") },
      skillRunner("demo:foo"),
    );
    assert.equal(miss.rate, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("trigger-rate lock: `fired` is in the spec hash, not the inputs hash", async () => {
  const dir = tmp();
  try {
    const pluginDir = makeSkillPlugin(join(dir, "plugin"));
    const lockDir = join(dir, "locks");
    const base = {
      name: "foo trigger",
      pluginDir,
      prompts: ["use the foo skill", "please foo this"],
      minPrompts: 1,
      minDistance: 0,
      trials: 1,
      model: MODEL,
      spacingSec: 0,
    };
    const record = (fired: TriggerRateSpec["fired"]) =>
      fakeTrigger(
        { ...base, fired, lock: { mode: "update" as const, dir: lockDir } },
        skillRunner("demo:foo"),
      );
    await record(() => true);
    const before = readLock(lockDir, "foo trigger");

    // A predicate and a check score differently, so a switch is stale.
    const chk = countingRunner();
    await assert.rejects(() =>
      fakeTrigger(
        {
          ...base,
          fired: skill("demo:foo"),
          lock: { mode: "check" as const, dir: lockDir },
        },
        chk.run,
      ),
    );
    assert.equal(chk.calls(), 0, "a stale check never reaches the model");

    // Re-recorded with the check: the inputs view is the same, the spec moved.
    await record(skill("demo:foo"));
    const after = readLock(lockDir, "foo trigger");
    assert.equal(after?.inputsHash, before?.inputsHash);
    assert.notEqual(after?.specHash, before?.specHash);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("trigger-rate seam: the lock hashes the TRIGGER SURFACE (description stale, body not)", async () => {
  const dir = tmp();
  try {
    const pluginDir = makeSkillPlugin(join(dir, "plugin"), {
      body: "original body",
      description: "foo skill",
    });
    const lockDir = join(dir, "locks");
    const base = {
      name: "foo trigger",
      pluginDir,
      prompts: ["use the foo skill", "please foo this"],
      fired: () => true,
      minPrompts: 1,
      minDistance: 0,
      trials: 1,
      model: "claude-sonnet-4-6-20260101",
      spacingSec: 0,
    };
    await fakeTrigger(
      { ...base, lock: { mode: "update" as const, dir: lockDir } },
      countingRunner().run,
    );

    // Edit only the BODY — trigger-rate stubs bodies (selection is by frontmatter),
    // so the measured surface is unchanged → a valid replay, NOT stale.
    makeSkillPlugin(join(dir, "plugin"), {
      body: "COMPLETELY different body",
      description: "foo skill",
    });
    const bodyChk = countingRunner();
    await fakeTrigger(
      { ...base, lock: { mode: "check" as const, dir: lockDir } },
      bodyChk.run,
    );
    assert.equal(
      bodyChk.calls(),
      0,
      "a body-only edit is not measured → replay",
    );

    // Edit the DESCRIPTION — that IS the trigger surface → stale.
    makeSkillPlugin(join(dir, "plugin"), {
      body: "COMPLETELY different body",
      description: "an entirely different trigger description",
    });
    const descChk = countingRunner();
    await assert.rejects(
      () =>
        fakeTrigger(
          { ...base, lock: { mode: "check" as const, dir: lockDir } },
          descChk.run,
        ),
      /STALE|changed/,
    );
    assert.equal(descChk.calls(), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("trigger-rate lock check after a HARNESS switch: fails 'stale' (driver is an input)", async () => {
  const dir = tmp();
  try {
    const pluginDir = makeSkillPlugin(join(dir, "plugin"));
    const lockDir = join(dir, "locks");
    const base = {
      name: "foo trigger",
      pluginDir,
      prompts: ["use the foo skill", "please foo this"],
      fired: () => true,
      minPrompts: 1,
      minDistance: 0,
      trials: 1,
      model: "claude-sonnet-4-6-20260101",
      spacingSec: 0,
    };
    // Record on the default harness (claude-code)…
    await fakeTrigger(
      {
        ...base,
        lock: { mode: "update" as const, dir: lockDir, evalApiVersion: 1 },
      },
      countingRunner().run,
    );
    // …then check as if driven by Codex (same prompts/model/plugin) → stale.
    const chk = countingRunner();
    await assert.rejects(
      () =>
        fakeTrigger(
          {
            ...base,
            lock: { mode: "check" as const, dir: lockDir, evalApiVersion: 1 },
          },
          chk.run,
          { harness: "codex" },
        ),
      /STALE|changed/,
    );
    assert.equal(chk.calls(), 0, "a stale check never reaches the model");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// COMPLETENESS GUARD — the structural test for the bug class the review kept
// finding: a model-facing input omitted from the lock hash, so `--check` replays
// stale results. Each row below mutates ONE input that steers the run and asserts
// the inputsHash CHANGES. ADD A ROW whenever you add an input to
// TriggerRateSpec that affects the model-facing run — a new input that isn't
// hashed makes a row fail here (in CI), instead of a reviewer finding it later.
// (Plugin/pluginDir CONTENT changes are covered by their own dir-hash tests.)
// ─────────────────────────────────────────────────────────────────────────────

const ALT_MODEL = "claude-opus-4-8-20260101";

/** Where a trigger measurement runs, beside its spec. */
type TriggerAt = Parameters<typeof measureTriggerRateWith>[2];

const STARTS_ELSEWHERE = {
  ...TAKES_ALL,
  permissionMode: { ...FAKE_MODES, default: "look" },
};

type SpecFields = Readonly<Record<string, unknown>>;

/** One change of one input that steers the run, and where it runs when that moved. */
const CHANGES: Readonly<
  Record<
    string,
    readonly [change: (spec: SpecFields) => SpecFields, at?: TriggerAt]
  >
> = {
  prompts: [(s) => ({ ...s, prompts: ["totally different ask here"] })],
  irrelevantPrompts: [
    (s) => ({ ...s, irrelevantPrompts: ["a brand new irrelevant prompt"] }),
  ],
  model: [(s) => ({ ...s, model: ALT_MODEL })],
  allowedTools: [(s) => ({ ...s, allowedTools: ["Read"] })],
  harness: [(s) => s, { harness: "codex" }], // the driver/harness identity
  // A run starts in its harness's default mode, so another default is another run.
  permissionMode: [(s) => s, { defaults: STARTS_ELSEWHERE }],
};

test("COMPLETENESS: every model-facing trigger-rate input changes the lock hash", async () => {
  const root = tmp();
  const pluginDir = makeSkillPlugin(join(root, "plugin"));
  const baseSpec = (dir: string) => ({
    name: "ctrigger",
    pluginDir,
    prompts: ["use the foo skill", "please foo this"],
    irrelevantPrompts: ["what's the weather", "tell me a joke"],
    fired: () => true,
    minPrompts: 1,
    minDistance: 0,
    trials: 1,
    model: MODEL,
    spacingSec: 0,
    lock: { mode: "update" as const, dir, evalApiVersion: 1 },
  });
  const hashOf = async (
    mut: (s: SpecFields) => SpecFields,
    at?: TriggerAt,
  ): Promise<string> => {
    const dir = mkdtempSync(join(root, "ht-"));
    const s = mut(baseSpec(dir));
    await fakeTrigger(s as never, countingRunner().run, at);
    return readLock(dir, "ctrigger")?.inputsHash ?? "";
  };
  try {
    const baseHash = await hashOf((s) => s);
    for (const [field, [mut, at]] of Object.entries(CHANGES)) {
      const h = await hashOf(mut, at);
      assert.notEqual(
        h,
        baseHash,
        `changing \`${field}\` must change the trigger lock inputsHash`,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
