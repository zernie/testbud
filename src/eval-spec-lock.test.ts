/**
 * The spec declarations the eval lock hashes (`./eval-spec-lock.ts`): every
 * field a spec can hold is either encoded into `specHash` or named as left
 * out with its reason, and the runners use them so a changed spec VALUE goes
 * stale even when the inputs view never held it — a `fired` check's argument,
 * a value read from an env variable (#1238 class).
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Result from "effect/Result";

import type { PlannedRequest } from "./core/eval-kit/planned-request.js";
import { ARGV_REST } from "./core/stub-rules.js";
import { copiedDir, namedDir } from "./eval-copied-dir.js";
import {
  DISK_SPEC_IO,
  KIT_PLAN_LOCK_SPEC,
  kitLockValue,
  TRIGGER_RATE_LOCK_SPEC,
} from "./eval-spec-lock.js";
import { specHashOf, type SpecField } from "./core/spec-encode.js";
import { type AgentRunArgs } from "./eval.js";
import { measureTriggerRateWith } from "./eval.test-support.js";
import { readLock, LOCK_VERSION } from "./eval-lock.js";
import { skill } from "./check.js";

const MODEL = "claude-sonnet-4-6-20260101";
/** A copied directory by the path and the ignored paths its author gave. */
function copyHash(copied: unknown): string {
  const { dir = "", includeIgnored = [] } = namedDir(copiedDir(copied));
  return [`dir:${dir}`, ...includeIgnored].join();
}

const IO = {
  dirHash: (p: string) => `dir:${p}`,
  copyHash,
  workspaceHash: (ws: unknown) => `ws:${JSON.stringify(ws)}`,
};

/** The spec hash of `value` under `field`, or the refusal's path. */
function hashOf(field: SpecField, value: unknown): string {
  return Result.match(specHashOf(field, value, IO), {
    onSuccess: (h): string => h,
    onFailure: (r) => `refused at ${r.path}`,
  });
}

/** Each edit must move the hash (`moves`) or must not (`stays`). */
function expectEdits(
  field: SpecField,
  base: Readonly<Record<string, unknown>>,
  edits: Readonly<Record<string, readonly [unknown, "moves" | "stays"]>>,
): void {
  const before = hashOf(field, base);
  expect(before).toHaveLength(16);
  for (const [key, [value, effect]] of Object.entries(edits)) {
    const after = hashOf(field, { ...base, [key]: value });
    expect(after, key).toHaveLength(16);
    expect(after === before ? "stays" : "moves", key).toBe(effect);
  }
}

describe("trigger rate", () => {
  const base = {
    name: "t",
    pluginDir: "./plugin",
    prompts: ["a", "b"],
    fired: skill("x:a"),
    model: MODEL,
  };

  test("every value moves the hash, every knob leaves it", () => {
    expectEdits(TRIGGER_RATE_LOCK_SPEC, base, {
      prompts: [["a", "c"], "moves"],
      irrelevantPrompts: [["z"], "moves"],
      // Guards: the `fired` check's argument is an input (#1238 class).
      fired: [skill("x:b"), "moves"],
      model: ["claude-opus-4-1-20260101", "moves"],
      effort: ["low", "moves"],
      allowedTools: [["Read"], "moves"],
      fixture: [{ "a.txt": "x" }, "moves"],
      env: [
        { kind: "local", inherit: "none", home: { kind: "files", files: {} } },
        "moves",
      ],
      trials: [7, "stays"],
      spacingSec: [9, "stays"],
      timeoutMs: [1, "stays"],
      concurrency: [3, "stays"],
      minPrompts: [1, "stays"],
      minDistance: [0, "stays"],
      minModel: ["haiku", "stays"],
      name: ["other", "stays"],
      sandbox: ["strict", "stays"],
    });
  });

  test("the reason of an inherited env is prose, not an input", () => {
    const env = (reason: string) => ({
      ...base,
      env: { kind: "local", inherit: "all", reason },
    });
    expect(hashOf(TRIGGER_RATE_LOCK_SPEC, env("x"))).toBe(
      hashOf(TRIGGER_RATE_LOCK_SPEC, env("y")),
    );
  });
});

// --- through the runners ------------------------------------------------------

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-spec-lock-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A fake run that streams one `Skill` activation of `id`. */
function skillRunner(id: string) {
  const calls: AgentRunArgs[] = [];
  return {
    calls,
    run: (a: AgentRunArgs) => {
      calls.push(a);
      return Promise.resolve({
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
              content: [
                { type: "tool_result", tool_use_id: "t", content: "ok" },
              ],
            },
          }),
          JSON.stringify({ type: "result", result: "ok", num_turns: 1 }),
        ].join("\n"),
      });
    },
  };
}

function plugin(): string {
  const root = join(dir, "plugin");
  mkdirSync(join(root, "skills", "foo"), { recursive: true });
  writeFileSync(
    join(root, "skills", "foo", "SKILL.md"),
    "---\nname: foo\ndescription: foo skill\n---\nbody\n",
  );
  return root;
}

/** A trigger spec whose `fired` is built from an env variable, as an eval file may. */
function triggerSpec(mode: "check" | "update", env: NodeJS.ProcessEnv) {
  return {
    name: "env fired",
    pluginDir: join(dir, "plugin"),
    prompts: ["use foo", "please foo"],
    fired: skill(env["TB_SKILL"] ?? "demo:foo"),
    minPrompts: 1,
    minDistance: 0,
    model: MODEL,
    spacingSec: 0,
    sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
    lock: { mode, dir: join(dir, "locks") },
  } as const;
}

test("trigger rate: a `fired` read from the env goes stale when the env moves", async () => {
  plugin();
  await measureTriggerRateWith(
    triggerSpec("update", { TB_SKILL: "demo:foo" }),
    skillRunner("demo:foo").run,
  );
  expect(readLock(join(dir, "locks"), "env fired")?.version).toBe(LOCK_VERSION);
  const same = skillRunner("demo:foo");
  await measureTriggerRateWith(
    triggerSpec("check", { TB_SKILL: "demo:foo" }),
    same.run,
  );
  expect(same.calls).toEqual([]);
  const moved = skillRunner("demo:foo");
  // Guards: the file's bytes are the same; only the value the spec holds moved.
  await expect(
    measureTriggerRateWith(
      triggerSpec("check", { TB_SKILL: "demo:bar" }),
      moved.run,
    ),
  ).rejects.toThrow();
  expect(moved.calls).toEqual([]);
});

/** The plan hash of one request. */
const planHash = (request: PlannedRequest): string =>
  hashOf(
    KIT_PLAN_LOCK_SPEC,
    kitLockValue({
      plan: { cases: [{}], requests: [request], trials: 1 },
      missing: 0,
      pieces: {
        score: { id: null, key: null },
        report: { id: null, key: null },
      },
    }),
  );

/** A request that installs `dirs` as `kind`. */
const installing = (
  kind: "plugin" | "skills",
  ...dirs: readonly string[]
): PlannedRequest => ({
  prompt: "p",
  extensions: dirs.map((dir) => ({ kind, dir })),
});

describe("a six-concept request's extensions", () => {
  test("one plugin dir hashes as it did when a request spelled it `plugin`", () => {
    // Guards (P1): renaming the field moved no lock a user already recorded.
    // The literal is the hash of `{ prompt: "p", plugin: "./a" }` before
    // `extensions` existed; the hash IS the contract here (a lock file on disk).
    expect(planHash(installing("plugin", "./a"))).toBe("1f1eda2ab2a11f23");
  });

  test.each(["plugin", "skills"] as const)(
    "several %s dirs hash by each dir, in order",
    (kind) => {
      const two = planHash(installing(kind, "./a", "./b"));
      // Guards: a second dir moves the hash, and is never dropped as unhashable.
      expect(two).not.toMatch(/^refused/);
      expect([
        two === planHash(installing(kind, "./a")),
        two === planHash(installing(kind, "./b", "./a")),
      ]).toEqual([false, false]);
    },
  );

  test("a dir installed as a plugin and as loose skills are two hashes", () => {
    // Guards: what a dir is installed as changes the run, so it moves the lock.
    expect(planHash(installing("skills", "./a"))).not.toBe(
      planHash(installing("plugin", "./a")),
    );
  });
});

describe("a six-concept request's project", () => {
  const on = (project: PlannedRequest["project"]): string =>
    planHash({ prompt: "p", project });

  test("each thing that changes the copy moves the hash", () => {
    const hashes = [
      planHash({ prompt: "p" }),
      on({ dir: "." }),
      on({ dir: ".", ref: "v1" }),
      on({ dir: ".", includeIgnored: ["dist"] }),
      on({ dir: ".", overlay: { "a.txt": "1" } }),
      on({ dir: ".", overlay: { "a.txt": "2" } }),
      on({ files: { "a.txt": "1" } }),
    ];
    // Guards (P1): a run on another tree is never replayed from this one's lock.
    expect(hashes.filter((h) => h.startsWith("refused"))).toEqual([]);
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

test("a request that names its harness hashes as one that leaves it out", () => {
  // Guards: a lock is one harness's already, so naming it is no re-record.
  expect(planHash({ prompt: "p", harnessName: "h" })).toBe(
    planHash({ prompt: "p" }),
  );
});

test("a six-concept request's permission mode moves the hash, and who chose it does not", () => {
  const plain = planHash({ prompt: "p", permissionMode: "a" });
  // Guards (#1402): a lock recorded in one mode is never replayed for another.
  expect(planHash({ prompt: "p", permissionMode: "b" })).not.toBe(plain);
  // Guards: the same run hashes the same, and the marker is never an unhashable key.
  expect(
    planHash({ prompt: "p", permissionMode: "a", permissionModeBy: "harness" }),
  ).toBe(plain);
});

describe("a six-concept request's interceptTools", () => {
  const BASE: PlannedRequest = {
    prompt: "p",
    tools: ["Read"],
    settings: { a: 1 },
  };

  test("a request without it hashes as it did before the field existed", () => {
    // Guards (P1): adding the field moved no lock a user already recorded. The
    // literal is this request's hash before `interceptTools` was a field; the
    // hash IS the contract here (a lock file on disk).
    expect(planHash(BASE)).toBe("d024db00a609345f");
  });

  test("the intercepts are values: each one, and a pattern's flags, move the hash", () => {
    const push = (when: RegExp): PlannedRequest => ({
      ...BASE,
      interceptTools: [{ tool: "Bash", when: { command: when } }],
    });
    const hashes = [
      planHash(BASE),
      planHash(push(/git push/)),
      planHash(push(/git push/i)),
      planHash({ ...BASE, interceptTools: [{ tool: "Bash" }] }),
    ];
    // Guards: a changed intercept goes stale, and a RegExp is hashed, never refused.
    expect(hashes.filter((h) => h.startsWith("refused"))).toEqual([]);
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

describe("a six-concept request's experimental_stubs", () => {
  const planHash = (request: PlannedRequest): string =>
    hashOf(
      KIT_PLAN_LOCK_SPEC,
      kitLockValue({
        plan: { cases: [{}], requests: [request], trials: 1 },
        missing: 0,
        pieces: {
          score: { id: null, key: null },
          report: { id: null, key: null },
        },
      }),
    );
  const BASE: PlannedRequest = {
    prompt: "p",
    tools: ["Read"],
    settings: { a: 1 },
  };
  const gh = (pr: RegExp, stdout: string): PlannedRequest => ({
    ...BASE,
    experimental_stubs: [
      {
        name: "gh",
        rules: [{ argv: [pr, ARGV_REST], reply: { kind: "always", stdout } }],
      },
    ],
  });

  test("a request without it hashes as it did before the field existed", () => {
    // Guards (P1): adding the field moved no lock a user already recorded. The
    // literal is this request's hash before `experimental_stubs` was a field;
    // the hash IS the contract here (a lock file on disk).
    expect(planHash(BASE)).toBe("d024db00a609345f");
  });

  test("the stubs are values: a rule's pattern, its flags and its answer move the hash", () => {
    const hashes = [
      planHash(BASE),
      planHash(gh(/^pr$/u, "a")),
      planHash(gh(/^pr$/iu, "a")),
      planHash(gh(/^pr$/u, "b")),
    ];
    // Guards: a changed stub goes stale, and a RegExp is hashed, never refused.
    expect(hashes.filter((h) => h.startsWith("refused"))).toEqual([]);
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

const workspaceHash = (request: PlannedRequest): string =>
  hashOf(
    KIT_PLAN_LOCK_SPEC,
    kitLockValue({
      plan: { cases: [{}], requests: [request], trials: 1 },
      missing: 0,
      pieces: {
        score: { id: null, key: null },
        report: { id: null, key: null },
      },
    }),
  );
const WORKSPACE_BASE: PlannedRequest = {
  prompt: "p",
  tools: ["Read"],
  settings: { a: 1 },
};

describe("a six-concept request's experimental_workspace", () => {
  test("a request without it hashes as it did before the field existed", () => {
    // Guards (P1): adding the field moved no lock a user already recorded. The
    // literal is this request's hash before `experimental_workspace` was a
    // field; the hash IS the contract here (a lock file on disk).
    expect(workspaceHash(WORKSPACE_BASE)).toBe("d024db00a609345f");
  });

  test("the workspace is hashed by what the machine reads of it", () => {
    const hashes = [
      workspaceHash(WORKSPACE_BASE),
      workspaceHash({
        ...WORKSPACE_BASE,
        experimental_workspace: { dir: "." },
      }),
      workspaceHash({
        ...WORKSPACE_BASE,
        experimental_workspace: { dir: ".", ref: "v1" },
      }),
    ];
    // Guards: a workspace reaches the hash through the machine's reader (here a
    // stand-in that sees each value), never refused and never left out.
    expect(hashes.filter((h) => h.startsWith("refused"))).toEqual([]);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  test("a reader that cannot read it refuses the lock at the field", () => {
    const refused = Result.match(
      specHashOf(
        KIT_PLAN_LOCK_SPEC,
        kitLockValue({
          plan: {
            cases: [{}],
            requests: [
              { ...WORKSPACE_BASE, experimental_workspace: { dir: "." } },
            ],
            trials: 1,
          },
          missing: 0,
          pieces: {
            score: { id: null, key: null },
            report: { id: null, key: null },
          },
        }),
        DISK_SPEC_IO,
      ),
      { onSuccess: () => "", onFailure: (r) => r.path },
    );
    // Guards (P1): a lock never hashes a workspace it could not read.
    expect(refused).toContain("experimental_workspace");
  });
});
