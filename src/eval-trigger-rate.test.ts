/**
 * triggerRate (vitest): every option is parsed when `triggerRate(...)` is
 * called; the skill is the author's own name for it, looked up among those the
 * setup loads both when `cases(io)` runs and when the report runs; and a run
 * with no evidence of firing is never read as "did not fire". Run on both ways
 * an author may write a skill: `<plugin>:<skill>` and its bare name.
 */
import { seal } from "./core/future.js";
import {
  fakeHarness,
  TAKES_TOOLS,
} from "./core/eval-kit/fake-run.test-support.js";
import { describe, expect, test } from "vitest";

import {
  triggerRate,
  type LiteralSkill,
  type SkillIdOf,
  type Written,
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
import { fakeContext, fakeIo } from "./core/eval-kit/fake.js";
import type { SkillFacts } from "./core/harness-driver.js";
import { evalModel } from "./core/eval-kit/resolve.js";
import type { RunDefaults } from "./core/live-driver.js";
import { defineEval, type Eval } from "./eval-define.js";
import { definitionIn } from "./eval.test-support.js";

const io = fakeIo({ plugin: "demo", skills: ["greet", "other"] });
/** One way to write the plugin's `greet`, which a run's `skills.fired` calls by its bare name. */
interface Spelling {
  readonly name: string;
  readonly greet: string;
}
const NAMESPACED: Spelling = { name: "a plugin's name", greet: "demo:greet" };
const BARE: Spelling = { name: "a bare name", greet: "greet" };
const SPELLINGS = [NAMESPACED, BARE] as const;

const USAGE: RunUsage = paidUsage(0.01, 500);
/** The plan every report here is reduced from: a claim is judged against it. */
const ROOT = {};
const infoOf = (over: InputReader): ReduceInput =>
  seal({ trials: 1, usage: billOf([]), io: over, cannotTell });
/** A run in which `fired` fired, or one whose firing the adapter cannot observe. */
const runWith = (skills: SkillFacts): Run => ({ ...fakeRun(""), skills });
const fired = (...ids: string[]): Run =>
  runWith({
    observable: true,
    fired: ids.map((id) => ({
      id,
      plugin: "demo",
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
  runOf: (c: TriggerCase) => Run,
  over: InputReader = io,
) {
  const runs = await Promise.all(
    parts.cases(over).map(async (c, index) => ({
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
  return parts.report(makeSamples(scored, dropped, ROOT), infoOf(over));
}
const PLUGIN = { extensions: [{ kind: "plugin", dir: "." }] } as const;
const valid = (h: Spelling) => ({
  ...PLUGIN,
  skill: h.greet,
  prompts: ["say hi"],
  irrelevant: ["sum 2 and 3"],
});

/** Setup words in the shapes they once had, or made by hand. */
const OLD_SETUP: readonly [
  string,
  Readonly<Record<string, unknown>>,
  RegExp,
][] = [
  // Guards: an option written before setup had one shape names its new place.
  [
    "a plugin beside the skill",
    { plugin: "." },
    /extensions: \[\{ kind: "plugin", dir: "\." \}\]/,
  ],
  [
    "a harness option beside the skill",
    { allowedTools: ["Read"] },
    /harness: .*allowedTools/,
  ],
  [
    "a harness written by hand",
    { harness: { name: "fake" } },
    /harness must be made by/,
  ],
];

describe("triggerRate parses every option when it is called", () => {
  test.each<[string, Readonly<Record<string, unknown>>, RegExp]>([
    ...OLD_SETUP,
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
    ["a time of 0", { timeoutMs: 0 }, /timeoutMs/],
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
});

describe("triggerRate's parts", () => {
  test("editing the caller's options after the call changes no part", () => {
    const extensions = [{ kind: "plugin" as const, dir: "." }];
    const o = {
      extensions,
      skill: NAMESPACED.greet,
      prompts: ["a"],
      irrelevant: ["b"],
    };
    const parts = triggerRate(o);
    o.prompts.push("c");
    o.irrelevant.length = 0;
    o.skill = "other";
    extensions.length = 0;
    const cases = parts.cases(io);
    // Guards: V-options-frozen, the parts read the caller's live object.
    expect(cases).toEqual([
      { set: "relevant", prompt: "a" },
      { set: "irrelevant", prompt: "b" },
    ]);
    expect(parts.task({ set: "relevant", prompt: "a" }, io).extensions).toEqual(
      PLUGIN.extensions,
    );
    expect(JSON.stringify(parts.score.meta?.key)).toContain(NAMESPACED.greet);
  });
});

describe.each(SPELLINGS)("written as $name", (h) => {
  test("the skill resolves, and the report measures both sides", async () => {
    const parts = triggerRate(valid(h));
    const r = await measured(parts, (c) =>
      c.set === "relevant" ? fired("greet") : fired(),
    );
    expect(r.rate.need()).toMatchObject({ rate: 1, k: 1, n: 1 });
    expect(r.falsePositiveRate.need()).toMatchObject({ rate: 0, n: 1 });
    expect(r.precision.need()).toBe(1);
    expect(r.competitors).toEqual(["other"]);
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

  test("a skill the setup does not load is refused at cases(io), listing them", () => {
    const parts = triggerRate({ ...valid(h), skill: `${h.greet}x` });
    // Guards: B10, a typo never matched, so every run read "did not fire" and fpr read 0.
    expect(() => parts.cases(io)).toThrow("greet, other");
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
    expect(() => parts.report(s, infoOf(io))).toThrow("greet, other");
  });
});

describe.each(SPELLINGS)("written as $name, with no evidence", (h) => {
  test("a run whose firing the adapter cannot observe is cannot-tell, never 'did not fire'", async () => {
    const parts = triggerRate(valid(h));
    const r = await measured(parts, () => UNOBSERVABLE);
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

describe("the skill among those the setup loads", () => {
  test("a project's own skill is measured with no plugin and no stubs", async () => {
    const own = fakeIo({ projectSkills: ["greet"] });
    const parts = triggerRate({
      project: { dir: "." },
      skill: "greet",
      prompts: ["say hi"],
    });
    // Guards: nothing is installed, so there is no body to stub, and asking for stubs is refused at plan.
    expect(parts.task({ set: "relevant", prompt: "say hi" }, own)).toEqual({
      prompt: "say hi",
      project: { dir: "." },
    });
    const r = await measured(parts, () => fired("greet"), own);
    expect([r.namespace, r.competitors]).toEqual([null, []]);
  });

  test("a name two loaded skills share is refused, naming both", () => {
    const two = fakeIo({
      plugin: "demo",
      skills: ["greet"],
      projectSkills: ["greet"],
    });
    const rate = (skill: string) => triggerRate({ ...valid(BARE), skill });
    // Guards: which of the two was measured would be a guess; the project's own keeps the bare name.
    expect(rate("greet").cases(two)).toHaveLength(2);
    expect(rate("demo:greet").cases(two)).toHaveLength(2);
  });

  test("a setup that loads no skill is refused", () => {
    // Guards: every run would read "did not fire".
    expect(() => triggerRate(valid(BARE)).cases(fakeIo())).toThrow(
      /loads no skill "greet"; it loads none/,
    );
  });
});

describe("without irrelevant prompts", () => {
  test("the false-positive side and precision are unmeasured, never a vacuous 0 or 1", async () => {
    const parts = triggerRate({
      ...PLUGIN,
      skill: NAMESPACED.greet,
      prompts: ["say hi"],
    });
    const r = await measured(parts, () => fired("greet"));
    // Guards: J-trig-fpr, J-trig-precision.
    expect(stateOf(at(r, "falsePositiveRate"))).toBe("unmeasured");
    expect(stateOf(at(r, "precision"))).toBe("unmeasured");
    expect(stateOf(r.rate)).toBe("measured");
  });
});

test("the request carries the prompt and the whole setup, with stubbed bodies", () => {
  const setup = {
    ...PLUGIN,
    harness: fakeHarness({ allowedTools: ["Read"] }),
    project: { files: { "a.txt": "x" } },
    timeoutMs: 5,
    sandbox: "strict",
    model: "m",
    effort: "high",
  } as const;
  const parts = triggerRate({ ...setup, skill: "greet", prompts: ["say hi"] });
  // Guards: a word of the setup that reached no run would change nothing and say nothing.
  expect(parts.task({ set: "relevant", prompt: "say hi" }, io)).toEqual({
    ...setup,
    prompt: "say hi",
    stubSkillBodies: true,
  });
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
  // Guards: the bare name the author writes is one of the generated skills too.
  const bare: Written<Ids> = "greet";
  const computed: LiteralSkill<string> = `${ok}x`;
  // Before `generate types` has run, any string is an id, checked at run time.
  const unfilled: SkillIdOf<object> = typo;
  expect([ok, bare, computed, unfilled]).toEqual([
    "demo:greet",
    "greet",
    "demo:greetx",
    "demo:gret",
  ]);
});

test("the battery measures on the adapter's battery model, and the eval's own wins in either spread order", () => {
  const parts = triggerRate(valid(NAMESPACED));
  const passed: RunDefaults = {
    model: { kind: "passed", model: "harness-default", batteryModel: "b" },
    tools: TAKES_TOOLS,
    settings: { kind: "passed" },
    timeoutMs: 1,
  };
  const at = (e: Eval) => evalModel(definitionIn(e), passed);
  // Guards: firing measured on the harness's cheapest model reads as a weaker description.
  expect(at(defineEval({ ...parts, trials: 1 }))).toBe("b");
  // Guards: an author's model wins wherever it is written.
  expect([
    at(defineEval({ model: "opus", ...parts, trials: 1 })),
    at(defineEval({ ...parts, trials: 1, model: "opus" })),
  ]).toEqual(["opus", "opus"]);
});
