/**
 * triggerRate (vitest): every option is parsed when `triggerRate(...)` is
 * called; the skill is spelled as it fires on the eval's harness and is
 * resolved against that harness's spelling both when `cases(io)` runs and when
 * the report runs; and a run with no evidence of firing is never read as
 * "did not fire". Run on both spellings a harness uses: the plugin-namespaced
 * id (`<plugin>:<skill>`) and the bare skill name.
 */
import { seal } from "./core/future.js";
import { TAKES_TOOLS } from "./core/eval-kit/fake-run.test-support.js";
import { describe, expect, test } from "vitest";

import {
  triggerRate,
  type LiteralSkill,
  type SkillIdOf,
  type TriggerCase,
} from "./eval-trigger-rate.js";
import type { RunUsage } from "./core/eval-driver.js";
import { billOf } from "./core/eval-kit/bill.js";
import { cannotTell } from "./core/eval-kit/cannot-tell.js";
import { fakeRun, paidUsage } from "./core/eval-kit/fake-run.test-support.js";
import type { EvalParts } from "./core/eval-kit/pieces.js";
import { verdict } from "./core/eval-kit/recorded.test-support.js";
import type { Run } from "./core/eval-kit/run.js";
import {
  makeSamples,
  type InputReader,
  type ReduceInput,
  type Sample,
} from "./core/eval-kit/samples.js";
import type { ScoreContext } from "./core/eval-kit/def.js";
import { fakeContext } from "./core/eval-kit/fake.js";
import type { SkillFacts } from "./core/harness-driver.js";
import { evalModel, type DefFallbacks } from "./core/eval-kit/resolve.js";
import type { RunDefaults } from "./core/live-driver.js";

/** One harness's view of the same plugin: its skills as each fires there. */
interface Spelling {
  readonly name: string;
  readonly io: InputReader;
  readonly greet: string;
  readonly other: string;
}
const reader = (ids: readonly string[]): InputReader =>
  seal({
    skillNames: () => ["greet", "other"],
    pluginName: () => "demo",
    read: () => "",
    skillIds: () => ids,
  });
// A harness that namespaces a plugin's skill as `<plugin>:<skill>`.
const NAMESPACED: Spelling = {
  name: "a namespaced spelling",
  io: reader(["demo:greet", "demo:other"]),
  greet: "demo:greet",
  other: "demo:other",
};
// A harness that fires a skill under its directory name.
const BARE: Spelling = {
  name: "a bare spelling",
  io: reader(["greet", "other"]),
  greet: "greet",
  other: "other",
};
const SPELLINGS = [NAMESPACED, BARE] as const;

const USAGE: RunUsage = paidUsage(0.01, 500);
/** The plan every report here is reduced from: a claim is judged against it. */
const ROOT = {};
const infoOf = (io: InputReader): ReduceInput =>
  seal({
    trials: 1,
    usage: billOf([]),
    io,
    cannotTell,
  });
/** A run in which `fired` fired, or one whose firing the adapter cannot observe. */
const runWith = (skills: SkillFacts): Run => ({ ...fakeRun(""), skills });
const fired = (...ids: string[]): Run =>
  runWith({
    observable: true,
    fired: ids.map((id) => ({
      id,
      outcome: { state: "succeeded" },
      resultText: "",
    })),
  });
const UNOBSERVABLE = runWith({
  observable: false,
  harness: "h",
  why: "the run was not streamed",
});
const ctx = (c: TriggerCase): ScoreContext<TriggerCase> => fakeContext(c);
/** A statistic's state as its JSON form reports it: measured, partial or unmeasured. */
const stateOf = (s: unknown): unknown => {
  const json: unknown = JSON.parse(JSON.stringify(s) ?? "null");
  return typeof json === "object" && json !== null && "state" in json
    ? json.state
    : undefined;
};
/** `x[k]` when `x` is an object that has `k`. */
const at = (x: unknown, k: string): unknown =>
  typeof x === "object" && x !== null && Object.hasOwn(x, k)
    ? Object.getOwnPropertyDescriptor(x, k)?.value
    : undefined;

/** Score every case with the battery's own scorer over the run `runOf` gives it, then reduce. */
async function measured<R>(
  parts: EvalParts<TriggerCase, boolean, R>,
  io: InputReader,
  runOf: (c: TriggerCase) => Run,
) {
  const runs = await Promise.all(
    parts.cases(io).map(async (c, index) => ({
      c,
      index,
      value: await parts.score(runOf(c), ctx(c)),
    })),
  );
  const scored = runs.flatMap(({ c, index, value }) =>
    typeof value === "boolean"
      ? [
          seal<Sample<TriggerCase, boolean>>({
            case: c,
            index,
            trial: 0,
            value,
            usage: USAGE,
          }),
        ]
      : [],
  );
  const dropped = runs.flatMap(({ c, index, value }) =>
    typeof value === "boolean"
      ? []
      : [
          {
            case: c,
            index,
            trial: 0,
            reason: "cannot-tell" as const,
            why: value.why,
          },
        ],
  );
  return parts.report(makeSamples(scored, dropped, ROOT), infoOf(io));
}
const valid = (h: Spelling) => ({
  plugin: ".",
  skill: h.greet,
  prompts: ["say hi"],
  irrelevant: ["sum 2 and 3"],
});

describe("triggerRate parses every option when it is called", () => {
  test.each<[string, Readonly<Record<string, unknown>>, RegExp]>([
    // Guards: J-empty-prompts, a plan that holds no case.
    ["no prompt", { prompts: [] }, /prompts/],
    // Guards: J-empty-irrelevant and P0-trig-*, an empty should-not-fire side.
    ["an empty irrelevant side", { irrelevant: [] }, /irrelevant/],
    // Guards: P1-trig-irrelevant-typo, the should-not-fire side silently absent.
    [
      "a typo for irrelevant",
      { irrelevant: undefined, irelevant: ["sum"] },
      /irelevant/,
    ],
    ["an option it does not know", { tool: ["Read"] }, /tool/],
    // Guards: P2-trig-proto-key, a key named like a prototype member.
    ["an own key named constructor", { constructor: 1 }, /constructor/],
    ["an own key named toString", { toString: ["x"] }, /toString/],
    // Guards: P2-trig-same-prompt, a prompt that must fire and must not.
    ["a prompt on both sides", { irrelevant: ["say hi"] }, /say hi/],
    ["a prompt twice", { prompts: ["say hi", "say hi"] }, /say hi/],
    ["a blank prompt", { prompts: [" "] }, /prompts/],
    ["no plugin", { plugin: undefined }, /plugin/],
    ["a skill that is not a string", { skill: 3 }, /skill/],
  ])("%s is refused", (_, over, message) => {
    // As a JavaScript caller calls it: `over` may hold anything.
    const call = (): unknown =>
      Reflect.apply(triggerRate, undefined, [
        { ...valid(NAMESPACED), ...over },
      ]);
    // Guards: the battery's own parse refuses it, not a piece built later.
    expect(call).toThrow(/^triggerRate: /);
    expect(call).toThrow(message);
  });

  test("editing the caller's options after the call changes no part", () => {
    const o = {
      plugin: ".",
      skill: NAMESPACED.greet,
      prompts: ["a"],
      irrelevant: ["b"],
    };
    const parts = triggerRate(o);
    o.prompts.push("c");
    o.irrelevant.length = 0;
    o.skill = NAMESPACED.other;
    o.plugin = "elsewhere";
    const cases = parts.cases(NAMESPACED.io);
    // Guards: V-options-frozen, the parts read the caller's live object.
    expect(cases).toEqual([
      { set: "relevant", prompt: "a" },
      { set: "irrelevant", prompt: "b" },
    ]);
    expect(
      parts.task({ set: "relevant", prompt: "a" }, NAMESPACED.io).plugin,
    ).toBe(".");
    expect(JSON.stringify(parts.score.meta?.key)).toContain(NAMESPACED.greet);
  });
});

describe.each(SPELLINGS)("on $name", (h) => {
  test("the skill as it fires resolves, and the report measures both sides", async () => {
    const parts = triggerRate(valid(h));
    const r = await measured(parts, h.io, (c) =>
      c.set === "relevant" ? fired(h.greet) : fired(),
    );
    expect(r.rate.need()).toMatchObject({ rate: 1, k: 1, n: 1 });
    expect(r.falsePositiveRate.need()).toMatchObject({ rate: 0, n: 1 });
    expect(r.precision.need()).toBe(1);
    expect(r.competitors).toEqual([h.other]);
    expect(r.namespace).toBe("demo");
    // Guards: a gate reads the same report through claims the engine judges.
    expect(
      [
        r.rate.atLeast(1, (v) => v.rate),
        r.falsePositiveRate.atMost(0, (v) => v.rate),
        r.precision.atLeast(1),
      ].map((c) => verdict(c, ROOT)),
    ).toEqual(["true", "true", "true"]);
  });

  test("a skill that names none of the plugin's is refused at cases(io), listing them", () => {
    const parts = triggerRate({ ...valid(h), skill: `${h.greet}x` });
    // Guards: B10, a typo never matched, so every run read "did not fire" and fpr read 0.
    expect(() => parts.cases(h.io)).toThrow(h.other);
  });

  test("the report resolves the skill again, so a replaced cases() cannot skip it", () => {
    const parts = triggerRate({ ...valid(h), skill: `${h.greet}x` });
    const s = makeSamples<TriggerCase, boolean>(
      [
        seal({
          case: { set: "irrelevant", prompt: "y" },
          index: 0,
          trial: 0,
          value: false,
          usage: USAGE,
        }),
      ],
      [],
      ROOT,
    );
    // Guards: V-trig-report, B16b.
    expect(() => parts.report(s, infoOf(h.io))).toThrow(h.other);
  });
});

describe.each(SPELLINGS)("on $name, with no evidence", (h) => {
  test("a run whose firing the adapter cannot observe is cannot-tell, never 'did not fire'", async () => {
    const parts = triggerRate(valid(h));
    const r = await measured(parts, h.io, () => UNOBSERVABLE);
    // Guards: a should-not-fire gate passing over runs with no evidence.
    expect(stateOf(r.rate)).toBe("unmeasured");
    expect(stateOf(r.falsePositiveRate)).toBe("unmeasured");
    expect(stateOf(r.precision)).toBe("unmeasured");
    // Guards: a should-not-fire gate over no evidence is UNKNOWN, never a pass.
    expect(
      [
        r.falsePositiveRate.atMost(0, (v) => v.rate),
        r.rate.atLeast(0, (v) => v.rate),
      ].map((c) => verdict(c, ROOT)),
    ).toEqual(["unknown", "unknown"]);
  });
});

test("the other harness's spelling is refused: it would never match a fire", () => {
  // The namespaced spelling on a bare-name harness, and the bare name on a namespacing one (B18b).
  expect(() => triggerRate(valid(NAMESPACED)).cases(BARE.io)).toThrow(
    BARE.greet,
  );
  expect(() => triggerRate(valid(BARE)).cases(NAMESPACED.io)).toThrow(
    NAMESPACED.greet,
  );
});

describe("without irrelevant prompts", () => {
  test("the false-positive side and precision are unmeasured, never a vacuous 0 or 1", async () => {
    const parts = triggerRate({
      plugin: ".",
      skill: NAMESPACED.greet,
      prompts: ["say hi"],
    });
    const r = await measured(parts, NAMESPACED.io, () =>
      fired(NAMESPACED.greet),
    );
    // Guards: J-trig-fpr, J-trig-precision.
    expect(stateOf(at(r, "falsePositiveRate"))).toBe("unmeasured");
    expect(stateOf(at(r, "precision"))).toBe("unmeasured");
    expect(stateOf(r.rate)).toBe("measured");
  });
});

test("the request carries the prompt and the plugin, and tools only when given", () => {
  const plain = triggerRate(valid(NAMESPACED));
  const c: TriggerCase = { set: "relevant", prompt: "say hi" };
  expect(plain.task(c, NAMESPACED.io)).toEqual({
    prompt: "say hi",
    plugin: ".",
    stubSkillBodies: true,
  });
  const tooled = triggerRate({
    ...valid(NAMESPACED),
    allowedTools: ["Read", "Skill"],
  });
  expect(tooled.task(c, NAMESPACED.io).allowedTools).toEqual(["Read", "Skill"]);
});

test("the score needs a firing the harness can at least infer, nothing more", () => {
  // Guards: V-meta, an adapter that cannot observe firing running the eval anyway,
  // and a trigger rate refused where firing is inferred, which it can measure.
  expect(triggerRate(valid(NAMESPACED)).score.meta?.requires).toEqual([
    "skillFiringInferred",
  ]);
});

test("a generated skill list types the skill; a computed one is left to run time", () => {
  type Ids = SkillIdOf<{ readonly skills: "demo:greet" | "demo:other" }>;
  const ok: Ids = "demo:greet";
  // Guards: the generated union admits a typo; `tsc --noEmit` fails if this compiles.
  // @ts-expect-error -- not a skill of the project
  const typo: Ids = "demo:gret";
  const computed: LiteralSkill<string> = `${ok}x`;
  // Before `generate types` has run, any string is an id, checked at run time.
  const unfilled: SkillIdOf<object> = typo;
  expect([ok, computed, unfilled]).toEqual([
    "demo:greet",
    "demo:greetx",
    "demo:gret",
  ]);
});

test("the battery measures on Sonnet, and the eval's own model wins in either spread order", () => {
  const parts = triggerRate(valid(NAMESPACED));
  const passed: RunDefaults = {
    model: { kind: "passed", model: "harness-default" },
    tools: TAKES_TOOLS,
    settings: { kind: "passed" },
    timeoutMs: 1,
  };
  const at = (def: DefFallbacks) => evalModel(def, passed);
  // Guards: firing measured on the harness's cheapest model reads as a weaker description.
  expect(at({ ...parts })).toBe("sonnet");
  // Guards: an author's model wins wherever it is written.
  expect([
    at({ model: "opus", ...parts }),
    at({ ...parts, model: "opus" }),
  ]).toEqual(["opus", "opus"]);
});
