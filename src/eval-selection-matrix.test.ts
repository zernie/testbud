/**
 * experimental_selectionMatrix (vitest): every option is parsed when the
 * battery is called; the skills are spelled as they fire on the eval's
 * harness and resolved against that spelling both when `cases(io)` runs and
 * when the report runs; a sibling that takes a skill's prompt shows as
 * collision; a run with no evidence of firing is never read as "did not
 * fire"; and the battery runs end to end through `defineEval`, the engine and
 * a recording lock with no model. Run on both spellings a harness uses: the
 * plugin-namespaced id (`<plugin>:<skill>`) and the bare skill name.
 */
import { seal } from "./core/future.js";
import { TAKES_TOOLS } from "./core/eval-kit/fake-run.test-support.js";
import { evalModel } from "./core/eval-kit/resolve.js";
import type { RunDefaults } from "./core/live-driver.js";
import { describe, expect, test } from "vitest";

import {
  experimental_selectionMatrix as selectionMatrix,
  type SelectionCase,
} from "./eval-selection-matrix.js";
import { defineEval } from "./eval-define.js";
import { billOf } from "./core/eval-kit/bill.js";
import { cannotTell } from "./core/eval-kit/cannot-tell.js";
import { runKitEval, type KitLock } from "./core/eval-kit/engine.js";
import {
  fakePort,
  fakeRun,
  paidUsage,
  onFake,
} from "./core/eval-kit/fake-run.test-support.js";
import { lockedPlan, type LockedPlan } from "./core/eval-kit/lock-port.js";
import type { EvalParts } from "./core/eval-kit/pieces.js";
import { plan } from "./core/eval-kit/plan.js";
import { recordOfEntry } from "./core/eval-kit/record.js";
import { untyped, verdict } from "./core/eval-kit/recorded.test-support.js";
import type { Run, RunRequest } from "./core/eval-kit/run.js";
import {
  makeSamples,
  type InputReader,
  type ReduceInput,
  type Sample,
} from "./core/eval-kit/samples.js";
import { fakeContext } from "./core/eval-kit/fake.js";
import type { SkillFacts } from "./core/harness-driver.js";

/** One harness's view of the same plugin: its skills as each fires there. */
interface Spelling {
  readonly name: string;
  readonly io: InputReader;
  readonly greet: string;
  readonly wave: string;
  readonly other: string;
}
const reader = (ids: readonly string[]): InputReader =>
  seal({
    skillNames: () => ["greet", "wave", "other"],
    pluginName: () => "demo",
    read: () => "",
    skillIds: () => ids,
  });
// A harness that namespaces a plugin's skill as `<plugin>:<skill>`.
const NAMESPACED: Spelling = {
  name: "a namespaced spelling",
  io: reader(["demo:greet", "demo:wave", "demo:other"]),
  greet: "demo:greet",
  wave: "demo:wave",
  other: "demo:other",
};
// A harness that fires a skill under its directory name.
const BARE: Spelling = {
  name: "a bare spelling",
  io: reader(["greet", "wave", "other"]),
  greet: "greet",
  wave: "wave",
  other: "other",
};
const SPELLINGS = [NAMESPACED, BARE] as const;

/** The plan every report here is reduced from: a claim is judged against it. */
const ROOT = {};
const infoOf = (io: InputReader): ReduceInput =>
  seal({
    trials: 1,
    usage: billOf([]),
    io,
    cannotTell,
  });
const runWith = (skills: SkillFacts): Run => ({ ...fakeRun(""), skills });
/** A run on which `ids` fired, each resolved. */
const fired = (...ids: string[]): Run =>
  runWith({
    observable: true,
    fired: ids.map((id) => ({
      id,
      outcome: { state: "succeeded" },
      resultText: "",
    })),
  });
/** A run on which `id` fired and errored. */
const erroredFire = (id: string): Run =>
  runWith({
    observable: true,
    fired: [{ id, outcome: { state: "failed" }, resultText: "boom" }],
  });
/** `x`, which the test expects to be there. */
function must<T>(x: T | undefined): T {
  if (x === undefined) throw new Error("expected a value");
  return x;
}
const UNOBSERVABLE = runWith({
  observable: false,
  harness: "h",
  why: "the run was not streamed",
});
const stateOf = (s: unknown): unknown => {
  const json: unknown = JSON.parse(JSON.stringify(s) ?? "null");
  return typeof json === "object" && json !== null && "state" in json
    ? json.state
    : undefined;
};

/** Score every case with the battery's own scorer over `runOf`, then reduce. */
async function measured<R>(
  parts: EvalParts<SelectionCase, readonly string[], R>,
  io: InputReader,
  runOf: (c: SelectionCase) => Run,
) {
  const runs = await Promise.all(
    parts.cases(io).map(async (c, index) => ({
      c,
      index,
      value: await parts.score(runOf(c), fakeContext(c)),
    })),
  );
  const usage = paidUsage(0.01, 500);
  const scored = runs.flatMap(({ c, index, value }) =>
    Array.isArray(value)
      ? [
          seal<Sample<SelectionCase, readonly string[]>>({
            case: c,
            index,
            trial: 0,
            value,
            usage,
          }),
        ]
      : [],
  );
  const dropped = runs.flatMap(({ c, index, value }) =>
    Array.isArray(value)
      ? []
      : [
          {
            case: c,
            index,
            trial: 0,
            reason: "cannot-tell" as const,
            why: "why" in value ? value.why : "?",
          },
        ],
  );
  return parts.report(makeSamples(scored, dropped, ROOT), infoOf(io));
}

const valid = (h: Spelling) => ({
  plugin: ".",
  prompts: {
    [h.greet]: ["say hi to the team", "greet the new hire"],
    [h.wave]: ["wave at the camera"],
  },
});

describe("experimental_selectionMatrix parses every option when it is called", () => {
  test.each<[string, Readonly<Record<string, unknown>>, RegExp]>([
    // Guards: a plan that holds no case.
    ["no skill", { prompts: {} }, /prompts/],
    // Guards: a row that measures nothing.
    ["a skill with no prompt", { prompts: { "demo:greet": [] } }, /prompts/],
    // Guards: one prompt counted for two skills, so one row's recall is another's collision.
    [
      "a prompt under two skills",
      { prompts: { "demo:greet": ["hi"], "demo:wave": ["hi"] } },
      /"hi"/,
    ],
    ["a blank prompt", { prompts: { "demo:greet": [" "] } }, /demo:greet/],
    // Guards: a key the gate's view refuses only after every run was paid for.
    ["a skill named every", { prompts: { every: ["hi"] } }, /every/],
    // Guards: a typo for an option silently ignored.
    ["an option it does not know", { tool: ["Read"] }, /tool/],
    ["no plugin", { plugin: undefined }, /plugin/],
    [
      "a function in the options",
      { allowedTools: [() => "Read"] },
      /^experimental/,
    ],
  ])("%s is refused", (_, over, message) => {
    // As a JavaScript caller calls it: `over` may hold anything.
    const call = (): unknown =>
      Reflect.apply(selectionMatrix, undefined, [
        { ...valid(NAMESPACED), ...over },
      ]);
    // Guards: the battery's own parse refuses it, not a piece built later.
    expect(call).toThrow(/^experimental_selectionMatrix: /);
    expect(call).toThrow(message);
  });

  test("editing the caller's options after the call changes no part", () => {
    const prompts = { "demo:greet": ["a"], "demo:wave": ["b"] };
    const o = { plugin: ".", prompts, allowedTools: ["Read"] };
    const parts = selectionMatrix(o);
    prompts["demo:greet"].push("c");
    o.allowedTools.length = 0;
    o.plugin = "elsewhere";
    // Guards: the parts read the caller's live object.
    expect(parts.cases(NAMESPACED.io).map((c) => c.prompt)).toEqual(["a", "b"]);
    const c = parts.cases(NAMESPACED.io)[0];
    expect(c && parts.task(c, NAMESPACED.io)).toMatchObject({
      plugin: ".",
      allowedTools: ["Read"],
    });
  });
});

describe.each(SPELLINGS)("on $name", (h) => {
  test("each prompt is a case of its skill, competing with every skill of the plugin", () => {
    const cases = selectionMatrix(valid(h)).cases(h.io);
    // Guards: a matrix whose columns miss a sibling cannot see it take a prompt.
    expect(cases).toEqual([
      {
        skill: h.greet,
        prompt: "say hi to the team",
        pool: [h.greet, h.wave, h.other],
      },
      {
        skill: h.greet,
        prompt: "greet the new hire",
        pool: [h.greet, h.wave, h.other],
      },
      {
        skill: h.wave,
        prompt: "wave at the camera",
        pool: [h.greet, h.wave, h.other],
      },
    ]);
  });

  test("a plugin whose skills keep to their prompts has full recall and no collision", async () => {
    const r = await measured(selectionMatrix(valid(h)), h.io, (c) =>
      fired(c.skill),
    );
    expect(must(r.recall[h.greet]).need()).toMatchObject({
      rate: 1,
      k: 2,
      n: 2,
    });
    expect(must(r.collision[h.wave]).need()).toMatchObject({ rate: 0, n: 1 });
    expect(r.collisionRate.need()).toMatchObject({ rate: 0, n: 3 });
    expect(r.skills).toEqual([h.greet, h.wave, h.other]);
    // Guards: a gate over a clean matrix passes, through the claims the engine judges.
    expect(
      [
        r.collisionRate.atMost(0, (v) => v.rate),
        must(r.recall[h.greet]).atLeast(1, (v) => v.rate),
      ].map((c) => verdict(c, ROOT)),
    ).toEqual(["true", "true"]);
  });
});

describe.each(SPELLINGS)("on $name, a hijack", (h) => {
  test("a sibling that takes a skill's prompt is collision, in its row and its cell (planted)", async () => {
    // The defect: `other` takes the first greet prompt, alone; `wave` keeps its own.
    const r = await measured(selectionMatrix(valid(h)), h.io, (c) =>
      c.prompt === "say hi to the team" ? fired(h.other) : fired(c.skill),
    );
    expect(must(r.recall[h.greet]).need()).toMatchObject({ rate: 0.5, k: 1 });
    expect(must(r.collision[h.greet]).need()).toMatchObject({
      rate: 0.5,
      k: 1,
    });
    expect(must(must(r.matrix[h.greet])[h.other]).need()).toMatchObject({
      k: 1,
      n: 2,
    });
    expect(must(must(r.matrix[h.wave])[h.other]).need()).toMatchObject({
      k: 0,
      n: 1,
    });
    expect(r.collisionRate.need()).toMatchObject({ k: 1, n: 3 });
    // Guards: the no-collision claim: the hijack fails it.
    expect(
      verdict(
        must(r.collision[h.greet]).atMost(0, (v) => v.rate),
        ROOT,
      ),
    ).toBe("false");
  });
});

describe.each(SPELLINGS)("on $name, an errored fire", (h) => {
  test("a skill that fired and errored is not recall", async () => {
    const r = await measured(selectionMatrix(valid(h)), h.io, (c) =>
      erroredFire(c.skill),
    );
    // Guards: an errored skill counted as having taken its prompt (check.skill's "resolved").
    expect(must(r.recall[h.greet]).need()).toMatchObject({ rate: 0 });
  });
});

describe.each(SPELLINGS)(
  "on $name, refusals and fires that do not count",
  (h) => {
    test("a skill the plugin does not have is refused at cases(io), listing its skills", () => {
      const parts = selectionMatrix({
        plugin: ".",
        prompts: { [`${h.greet}x`]: ["hi"] },
      });
      // Guards: a typo never matched, so its row read "never fired".
      expect(() => parts.cases(h.io)).toThrow(h.other);
    });

    test("the report resolves the skills again, so a replaced cases() cannot skip it", () => {
      const parts = selectionMatrix({
        plugin: ".",
        prompts: { [`${h.greet}x`]: ["hi"] },
      });
      const s = makeSamples<SelectionCase, readonly string[]>([], [], ROOT);
      // Guards: a definition that replaced `cases` reaching a report over a typo.
      expect(() => parts.report(s, infoOf(h.io))).toThrow(h.other);
    });
  },
);

test("a run whose firing the adapter cannot observe is cannot-tell in every cell", async () => {
  const r = await measured(
    selectionMatrix(valid(NAMESPACED)),
    NAMESPACED.io,
    () => UNOBSERVABLE,
  );
  expect(stateOf(r.recall["demo:greet"])).toBe("unmeasured");
  expect(stateOf(must(r.matrix["demo:greet"])["demo:other"])).toBe(
    "unmeasured",
  );
  // Guards (P0): a no-collision gate over runs with no evidence is UNKNOWN, never a pass.
  expect(
    verdict(
      r.collisionRate.atMost(0, (v) => v.rate),
      ROOT,
    ),
  ).toBe("unknown");
});

test("a score that is not a list of skills is cannot-tell, never a run where nothing fired", () => {
  const parts = selectionMatrix(valid(NAMESPACED));
  const s = makeSamples<SelectionCase, readonly string[]>(
    [
      seal({
        case: { skill: "demo:greet", prompt: "x", pool: [] },
        index: 0,
        trial: 0,
        // A replaced score, as a JavaScript one can return.
        value: untyped(null),
        usage: paidUsage(0.01),
      }),
    ],
    [],
    ROOT,
  );
  const r = parts.report(s, infoOf(NAMESPACED.io));
  // Guards: `null` read as an empty list, a run where no sibling fired.
  expect(stateOf(r.collisionRate)).toBe("unmeasured");
});

test("a plugin with one skill is refused: nothing could take its prompts", () => {
  const io = reader(["demo:greet"]);
  const parts = selectionMatrix({
    plugin: ".",
    prompts: { "demo:greet": ["hi"] },
  });
  // Guards: a zero collision rate over a plugin that has no sibling.
  expect(() => parts.cases(io)).toThrow(TypeError);
});

test("the request installs the plugin with stubbed bodies, and tools only when given", () => {
  const c: SelectionCase = { skill: "demo:greet", prompt: "hi", pool: [] };
  expect(selectionMatrix(valid(NAMESPACED)).task(c, NAMESPACED.io)).toEqual({
    prompt: "hi",
    plugin: ".",
    stubSkillBodies: true,
  });
  const tooled = selectionMatrix({
    ...valid(NAMESPACED),
    allowedTools: ["Skill"],
  });
  expect(tooled.task(c, NAMESPACED.io).allowedTools).toEqual(["Skill"]);
});

test("the battery runs on Sonnet, and the eval's own model wins in either spread order", () => {
  const parts = selectionMatrix(valid(NAMESPACED));
  const passed: RunDefaults = {
    model: { kind: "passed", model: "harness-default" },
    tools: TAKES_TOOLS,
    settings: { kind: "passed" },
    timeoutMs: 1,
  };
  // Guards: the matrix silently measured on the harness's weaker default model.
  expect(evalModel(defineEval({ ...parts, trials: 1 }), passed)).toBe("sonnet");
  // Guards: an author's model loses to the battery's when written before the spread.
  const before = defineEval({ model: "opus", ...parts, trials: 1 });
  const after = defineEval({ ...parts, trials: 1, model: "opus" });
  expect([evalModel(before, passed), evalModel(after, passed)]).toEqual([
    "opus",
    "opus",
  ]);
});

test("the score declares that it needs skill firing", () => {
  // Guards: an adapter that cannot observe firing running the eval anyway.
  expect(selectionMatrix(valid(NAMESPACED)).score.meta?.requires).toContain(
    "skillFiring",
  );
});

/** A lock that records the first run it is handed and replays it after, as JSON. */
function recordingLock() {
  const state: { record: unknown; seen: LockedPlan[] } = {
    record: undefined,
    seen: [],
  };
  const lock: KitLock = async (planned, go) => {
    state.seen.push(planned);
    if (state.record !== undefined)
      return { kind: "replayed", record: recordOfEntry(state.record) };
    const ran = await go();
    state.record = JSON.parse(JSON.stringify(ran.entry));
    return { kind: "ran", outcome: ran.outcome };
  };
  return { lock, state };
}

/** The fake harness: the prompt's own skill fires, except on `stolen`, which `other` takes. */
const answer =
  (stolen: string | undefined) =>
  (r: RunRequest): Run => {
    if (r.prompt === stolen) return fired("demo:other");
    return fired(r.prompt.includes("wave") ? "demo:wave" : "demo:greet");
  };

const gated = () =>
  defineEval({
    ...selectionMatrix({
      plugin: ".",
      prompts: {
        "demo:greet": ["say hi to the team", "greet the new hire"],
        "demo:wave": ["wave at the camera"],
      },
    }),
    trials: 2,
    // The report is typed: a row the prompts name, with no cast.
    assert: (r) => [
      r.collision.every((c) => c.atMost(0, (v) => v.rate)),
      r.recall["demo:greet"].atLeast(1, (v) => v.rate),
    ],
  });

describe("through defineEval, the engine and the eval lock", () => {
  test("a clean plugin passes, a hijacked one fails, and no model is called", async () => {
    const port = fakePort(answer(undefined));
    const clean = await runKitEval(gated(), { port, io: NAMESPACED.io });
    expect(clean.kind).toBe("passed");
    expect(port.ran).toHaveLength(6);
    // Guards (P0): the gate catches a sibling taking one prompt on every trial.
    const hijacked = await runKitEval(gated(), {
      port: fakePort(answer("greet the new hire")),
      io: NAMESPACED.io,
    });
    expect(hijacked.kind).toBe("failed");
  });

  test("a recorded run replays without a run, and the report survives the lock", async () => {
    const { lock } = recordingLock();
    const first = await runKitEval(gated(), {
      port: fakePort(answer(undefined)),
      io: NAMESPACED.io,
      lock,
    });
    const port = fakePort(answer("greet the new hire"));
    const again = await runKitEval(gated(), { port, io: NAMESPACED.io, lock });
    // Guards (#644): `--check` replays a selection matrix and never starts the harness.
    expect(port.ran).toHaveLength(0);
    expect(first.kind).toBe("passed");
    expect(again.kind === "passed" && again.run.replayed).toBe(true);
  });

  test("what the lock hashes moves with the prompts and the tools", () => {
    const hashed = (o: Parameters<typeof selectionMatrix>[0]) => {
      const def = defineEval({ ...selectionMatrix(o), trials: 2 });
      const p = plan(def, NAMESPACED.io, onFake());
      if (!("plan" in p)) throw new Error(p.why);
      return JSON.stringify(lockedPlan(def, p.plan));
    };
    const base = hashed(valid(NAMESPACED));
    expect(hashed(valid(NAMESPACED))).toBe(base);
    // Guards: an edited prompt set replaying the old matrix instead of going stale.
    expect(
      hashed({
        plugin: ".",
        prompts: { "demo:greet": ["say hi"], "demo:wave": ["wave"] },
      }),
    ).not.toBe(base);
    expect(hashed({ ...valid(NAMESPACED), allowedTools: ["Skill"] })).not.toBe(
      base,
    );
  });
});

test("a row the prompts do not name is a type error on the report", () => {
  const parts = selectionMatrix({
    plugin: ".",
    prompts: { "demo:greet": ["hi"], "demo:wave": ["wave"] },
  });
  type Rows = keyof ReturnType<typeof parts.report>["recall"];
  const row: Rows = "demo:greet";
  // Guards: a gate on a misspelled row compiles, then fails only at run time.
  // @ts-expect-error -- "demo:nope" is not a skill the prompts name
  const typo: Rows = "demo:nope";
  const def = defineEval({
    ...parts,
    trials: 1,
    assert: (r) => r.recall[row].atLeast(1, (v) => v.rate),
  });
  expect([typeof def.assert, typo]).toEqual(["function", "demo:nope"]);
});
