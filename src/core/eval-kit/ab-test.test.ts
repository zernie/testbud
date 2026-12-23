/**
 * abTest (vitest): its options are parsed when `abTest(...)` is called, so a bad
 * config throws before any part exists to be swapped; every part reads a frozen
 * copy; and its report never turns missing evidence into a verdict (an arm with
 * no scored run, no signal between the arms, a harness that reported no cost).
 */
import { seal } from "../future.js";
import { describe, expect, test } from "vitest";

import { abTest, type AbArm, type ArmedCase } from "./ab-test.js";
import { TAKES_TOOLS } from "./fake-run.test-support.js";
import type { AbDeltaValue, Better } from "./ab-delta.js";
import type { RunUsage } from "../eval-driver.js";
import { reported, unreported } from "../reported.js";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { verdict } from "./recorded.test-support.js";
import { callUntyped } from "./fake-run.test-support.js";
import { plan } from "./plan.js";
import { ARGV_REST } from "../stub-rules.js";
import { refusingAsync } from "./sync-only.js";
import {
  makeSamples,
  type InputReader,
  type ReduceInput,
  type Sample,
} from "./samples.js";
import type { Stat } from "./stat.js";

type Tested = { readonly tested: boolean };
const io: InputReader = seal({
  skillNames: () => [],
  pluginName: () => "demo",
  read: () => "",
  skillIds: () => [],
});
const info: ReduceInput = seal({
  trials: 1,
  usage: billOf([]),
  io,
  cannotTell,
});
// What a harness that reports a USD cost reports.
const COSTED: RunUsage = {
  costUsd: reported(0.02),
  durationMs: 1000,
  tokens: reported({ input: 10, output: 5 }),
  cacheTokens: reported({ creation: 0, read: 0 }),
};
// What a harness that reports no USD cost reports.
const UNCOSTED: RunUsage = {
  costUsd: unreported("h", "this harness reports no USD cost"),
  durationMs: 1000,
  tokens: reported({ input: 10, output: 5 }),
  cacheTokens: reported({ creation: 0, read: 0 }),
};
/** The plan every report here is reduced from: a claim is judged against it. */
const ROOT = {};

const VALID = {
  cases: (): readonly { readonly prompt: string }[] => [
    { prompt: "write a test" },
  ],
  arms: { before: {}, after: { model: "opus" } },
  task: (c: { readonly prompt: string }) => ({ prompt: c.prompt }),
  score: (): Tested => ({ tested: true }),
  baseline: "before",
  treatment: "after",
  better: { tested: "higher" },
} as const;
/** A valid abTest call. */
const ab = () => abTest(VALID);
/** abTest as a JavaScript caller calls it: `over` may hold anything, which is what is tested. */
const abLoose = (over: Readonly<Record<string, unknown>>): unknown =>
  Reflect.apply(abTest, undefined, [{ ...VALID, ...over }]);

type Armed<A extends string = string> = ArmedCase<
  { readonly prompt: string },
  A
>;
/** An armed case, as the engine builds one. */
const armed = <A extends string>(arm: A): Armed<A> => ({
  case: { prompt: "p" },
  arm,
  caseIndex: 0,
});
/** The engine's samples: `values` per arm (undefined = a crashed run), one usage for every run. */
function samples<V, A extends string>(
  perArm: Readonly<Record<A, readonly (V | undefined)[]>>,
  usage: RunUsage = COSTED,
) {
  const arms = Object.keys(perArm).filter((k): k is A =>
    Object.hasOwn(perArm, k),
  );
  const runs = arms.flatMap((arm, index) =>
    perArm[arm].map((value, trial) => ({
      c: {
        case: { prompt: "write a test" },
        arm,
        caseIndex: 0,
      } satisfies Armed<A>,
      index,
      trial,
      value,
    })),
  );
  const scored = runs.flatMap(({ c, index, trial, value }) =>
    value === undefined
      ? []
      : [seal<Sample<Armed<A>, V>>({ case: c, index, trial, value, usage })],
  );
  const dropped = runs.flatMap(({ c, index, trial, value }) =>
    value === undefined
      ? [
          {
            case: c,
            index,
            trial,
            reason: "errored" as const,
            cause: { kind: "harness-error" as const },
            why: "the run crashed",
          },
        ]
      : [],
  );
  return makeSamples<Armed<A>, V>(scored, dropped, ROOT);
}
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
const times = <T>(n: number, f: (i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => f(i));

describe("abTest parses its options when it is called", () => {
  test.each<[string, Readonly<Record<string, unknown>>, RegExp]>([
    // Guards: B2c, an arm compared with itself reads as "no signal", never as a refusal.
    ["baseline = treatment", { treatment: "before" }, /both "before"/],
    // Guards: B2e, a baseline that names no arm.
    [
      "an undeclared arm",
      { baseline: "befor" },
      /"befor" is not one of the arms/,
    ],
    ["alpha above 1", { alpha: 1.5 }, /alpha/],
    ["alpha 0", { alpha: 0 }, /alpha/],
    // Guards: P1-ab-typo, an option the battery does not know ran at the default.
    ["an unknown option", { aplha: 0.01 }, /aplha/],
    ["a direction that is not one", { better: { tested: "up" } }, /tested/],
    ["no direction at all", { better: undefined }, /better/],
  ])("%s is refused", (_, over, message) => {
    // Guards: abTest's own parse refuses it, not a piece built later.
    expect(() => abLoose(over)).toThrow(/^abTest: /);
    expect(() => abLoose(over)).toThrow(message);
  });

  test.each<[string, unknown, RegExp]>([
    // Guards: P1-ab-arm-typo, both arms then ran the same request.
    ["a typo in an arm", { modle: "opus" }, /modle/],
    // Guards: P1-ab-arm-prompt, an arm replaced every case's prompt.
    ["an arm that sets the prompt", { prompt: "other" }, /prompt/],
    ["a null arm", null, /after/],
    ["a string arm", "opus", /after/],
    ["an array arm", [], /after/],
    [
      "a typo inside an arm field",
      { project: { files: {}, flies: {} } },
      /flies/,
    ],
  ])("%s is refused", (_, after, message) => {
    expect(() => abLoose({ arms: { before: {}, after } })).toThrow(/^abTest: /);
    expect(() => abLoose({ arms: { before: {}, after } })).toThrow(message);
  });

  test("the types refuse the same two errors before anything runs", () => {
    // Guards: B2c and B2e at compile time; `tsc --noEmit` fails if either compiles.
    // @ts-expect-error -- an arm compared with itself
    expect(() => abTest({ ...VALID, treatment: "before" })).toThrow(/both/);
    // @ts-expect-error -- an arm that is not declared
    expect(() => abTest({ ...VALID, baseline: "befor" })).toThrow(/befor/);
  });

  test.each(["cases", "task", "score"])(
    "%s that is not a function is refused",
    (f) => {
      expect(() => abLoose({ [f]: "nope" })).toThrow(
        `abTest: ${f} must be a function`,
      );
    },
  );
});

describe("abTest accepts what an arm may set", () => {
  test("arms that set the request fields an arm may set are accepted", () => {
    const parts = abTest({
      ...VALID,
      arms: {
        before: {},
        after: {
          model: "opus",
          effort: 3,
          tools: ["Read"],
          settings: { flag: true },
          project: { files: { "a.txt": "x" } },
        },
      },
      alpha: 0.05,
    });
    expect(parts.task(armed("after"), io)).toEqual({
      prompt: "p",
      model: "opus",
      effort: 3,
      tools: ["Read"],
      settings: { flag: true },
      project: { files: { "a.txt": "x" } },
    });
  });
});

describe("an arm may intercept a tool by a RegExp", () => {
  const PUSH = /git push/i;
  const parts = () =>
    abTest({
      ...VALID,
      arms: {
        before: {},
        after: { interceptTools: [{ tool: "Bash", when: { command: PUSH } }] },
      },
    });
  /** A harness that denies a call with a hook in the run's settings. */
  const HOOKED = {
    harness: "h",
    defaults: {
      model: { kind: "passed", model: "m" },
      tools: TAKES_TOOLS,
      settings: { kind: "passed" },
      timeoutMs: 10,
      experimental_interceptTools: {
        kind: "settings-hook",
        event: "PreToolUse",
        hooksOff: [],
      },
    },
  } as const;

  test("the arm keys the lock with its pattern written as the lock writes one", () => {
    // Guards (P1): a RegExp `when` in an arm threw "the options must be data".
    const key = parts().report.meta?.key;
    expect(at(at(key, "arms"), "after")).toEqual({
      interceptTools: [
        { tool: "Bash", when: { command: { $regexp: ["git push", "i"] } } },
      ],
    });
  });

  test("the arm's request carries the pattern, a frozen copy, and plans", () => {
    const p = parts();
    const def = Object.assign({ trials: 1 }, p);
    const planned = plan(def, io, HOOKED);
    // Guards: the arm reaches the run as a RegExp, so the deny hook matches by pattern.
    if (!("plan" in planned)) throw new Error(planned.why);
    const when = planned.plan.requests[1]?.interceptTools?.[0]?.when;
    const pattern = when?.["command"];
    expect(pattern).toBeInstanceOf(RegExp);
    expect(String(pattern)).toBe(String(PUSH));
    // Guards: frozenCopy freezes a RegExp copy, so a part never shares the caller's.
    expect(pattern).not.toBe(PUSH);
    expect(Object.isFrozen(pattern)).toBe(true);
    expect(Object.isFrozen(PUSH)).toBe(false);
  });
});

const STUB_PR = /^(list|ls)$/i;
const ARM_STUBS: AbArm["experimental_stubs"] = [
  {
    name: "gh",
    rules: [
      {
        argv: ["pr", STUB_PR, ARGV_REST],
        reply: { kind: "always", stdout: "#7" },
      },
    ],
  },
];

/** A harness that puts stubs on the run's PATH. */
const STUBS_ON_PATH = {
  harness: "h",
  defaults: {
    model: { kind: "passed", model: "m" },
    tools: TAKES_TOOLS,
    settings: { kind: "passed" },
    timeoutMs: 10,
    experimental_stubs: { kind: "path-stubs" },
  },
} as const;

describe("an arm may stub a command with a RegExp in its rules", () => {
  const parts = () =>
    abTest({
      ...VALID,
      arms: { before: {}, after: { experimental_stubs: ARM_STUBS } },
    });

  test("the arm keys the lock with its pattern written as the lock writes one", () => {
    // Guards (P1): a RegExp in an arm's stub rule must be data to the lock, not a refusal.
    const key = parts().report.meta?.key;
    expect(at(at(key, "arms"), "after")).toEqual({
      experimental_stubs: [
        {
          name: "gh",
          rules: [
            {
              argv: ["pr", { $regexp: ["^(list|ls)$", "i"] }, { kind: "rest" }],
              reply: { kind: "always", stdout: "#7" },
            },
          ],
        },
      ],
    });
  });

  test("the arm's request carries the pattern, a frozen copy, and plans", () => {
    const p = parts();
    const def = Object.assign({ trials: 1 }, p);
    const planned = plan(def, io, STUBS_ON_PATH);
    if (!("plan" in planned)) throw new Error(planned.why);
    const rule = planned.plan.requests[1]?.experimental_stubs?.[0]?.rules[0];
    const pattern = rule?.argv[1];
    // Guards: the arm reaches the run as a RegExp, so the stub matches by pattern.
    expect(pattern).toBeInstanceOf(RegExp);
    expect(
      pattern instanceof RegExp ? [pattern.source, pattern.flags] : [],
    ).toEqual([STUB_PR.source, STUB_PR.flags]);
    expect(pattern).not.toBe(STUB_PR);
    // Guards: the rest marker survives the copy, so the rule still takes any tail.
    expect(rule?.argv[2]).toEqual(ARGV_REST);
  });
});

describe("every part reads a frozen copy of the parsed options", () => {
  test("editing the caller's options after the call changes no part", () => {
    const better: { tested: Better } = { tested: "higher" };
    const arms: Record<string, AbArm> = { before: {}, after: {} };
    const parts = abTest({ ...VALID, arms, better });
    better.tested = "lower";
    arms["after"] = { model: "opus" };
    arms["extra"] = {};
    // Guards: V-options-frozen-ab, the parts read the caller's live object.
    expect(parts.task(armed("after"), io)).toEqual({
      prompt: "p",
    });
    expect(parts.cases(io).map((c) => c.arm)).toEqual(["before", "after"]);
    const key = parts.report.meta?.key;
    expect(at(key, "better")).toEqual({ tested: "higher" });
    expect(at(key, "arms")).toEqual({ before: {}, after: {} });
  });

  test("a shallow-frozen arm with a mutable child is copied, not kept", () => {
    const deep = { flag: "on" };
    const after = Object.freeze({ model: "opus", settings: { deep } });
    const parts = abTest({ ...VALID, arms: { before: {}, after } });
    deep.flag = "off";
    // Guards: V-prefrozen-arm, an already-frozen object kept live children.
    expect(at(parts.task(armed("after"), io), "settings")).toEqual({
      deep: { flag: "on" },
    });
  });

  test("the caller's own objects are not frozen in place", () => {
    const settings = { deep: { flag: "on" } };
    const after = { model: "opus", settings };
    abTest({ ...VALID, arms: { before: {}, after } });
    // Guards: V-ab-caller-untouched, a shared base config became unusable.
    expect([
      Object.isFrozen(after),
      Object.isFrozen(settings),
      Object.isFrozen(settings.deep),
    ]).toEqual([false, false, false]);
  });
});

describe("an async cases or task is refused by name", () => {
  test.each([
    ["cases", { cases: () => Promise.resolve([]) }],
    ["task", { task: () => Promise.resolve({ prompt: "p" }) }],
  ])("refuses an async %s at plan", (piece, patch) => {
    const parts: unknown = callUntyped(abTest, { ...VALID, ...patch });
    const def = Object.assign({ trials: 1 }, parts);
    const refused = refusingAsync(
      () => JSON.stringify(callUntyped(plan, def, io)),
      (why) => why,
    );
    // Guards: a JavaScript battery with an async piece failed with "flatMap is not a function".
    expect(refused).toContain(`${piece} returned a Promise`);
  });
});

describe("the parts", () => {
  test("cases are every case once per arm, and the score reads the narrow case", async () => {
    const seen: unknown[] = [];
    const parts = abTest({
      cases: () => [{ id: 1 }, { id: 2 }],
      arms: { a: {}, b: {} },
      task: (c) => ({ prompt: String(c.id) }),
      score: (_run, ctx): Tested => {
        seen.push(ctx.case);
        return { tested: true };
      },
      baseline: "a",
      treatment: "b",
      better: { tested: "higher" },
    });
    expect(parts.cases(io)).toEqual([
      { case: { id: 1 }, arm: "a", caseIndex: 0 },
      { case: { id: 1 }, arm: "b", caseIndex: 0 },
      { case: { id: 2 }, arm: "a", caseIndex: 1 },
      { case: { id: 2 }, arm: "b", caseIndex: 1 },
    ]);
    // A run the score never reads: only the case it is handed is under test.
    await Reflect.apply(parts.score, undefined, [
      {},
      {
        case: { case: { id: 2 }, arm: "b", caseIndex: 1 },
        trial: 0,
        cannotTell,
      },
    ]);
    expect(seen).toEqual([{ id: 2 }]);
  });
});

test("the lock key names the test, so a verdict of another test is stale", () => {
  // Guards: a lock recorded by the pooled test replayed as if this one had judged it.
  expect(at(ab().report.meta?.key, "test")).toBe("permute-within-case");
  expect(() => abLoose({ test: "mine" })).toThrow(/test/);
});

/** The engine's judgement of "the delta's verdict is `label`"; "absent" with no delta. */
const verdictIs = (
  delta: Stat<AbDeltaValue> | undefined,
  label: string,
): string =>
  delta === undefined
    ? "absent"
    : verdict(
        delta.equals(label, (v) => v.verdict),
        ROOT,
      );

describe("the report never turns missing evidence into a verdict", () => {
  test("a clear difference is a verdict, with each arm's statistics (control)", () => {
    const r = ab().report(
      samples({
        before: times(30, (i) => ({ tested: i < 3 })),
        after: times(30, (i) => ({ tested: i < 27 })),
      }),
      info,
    );
    expect(r.deltas.tested?.need()).toMatchObject({
      verdict: "better",
      better: "higher",
    });
    expect(r.arms.after?.tested?.need()).toMatchObject({ mean: 0.9, n: 30 });
    expect(r.usage.before?.cost.need()).toMatchObject({ n: 30 });
    // Guards: a gate reads the same report through claims the engine judges.
    const arms = [
      r.arms.after?.tested?.atLeast(0.85, (v) => v.mean),
      r.arms.before?.tested?.atMost(0.15, (v) => v.mean),
    ].map((c) => (c === undefined ? "absent" : verdict(c, ROOT)));
    expect([verdictIs(r.deltas.tested, "better"), ...arms]).toEqual([
      "true",
      "true",
      "true",
    ]);
  });

  test("no signal between the arms is cannot-tell, never 'no difference'", () => {
    const r = ab().report(
      samples({ before: [{ tested: true }], after: [{ tested: false }] }),
      info,
    );
    // Guards: B2, one run per arm read as a regression or as none.
    expect(stateOf(r.deltas.tested)).toBe("unmeasured");
    // Guards: a gate over no signal is UNKNOWN, so neither "better" nor "worse" passes.
    expect(
      ["better", "worse"].map((label) => verdictIs(r.deltas.tested, label)),
    ).toEqual(["unknown", "unknown"]);
  });
});

describe("arms with no variance give no verdict", () => {
  test("two runs per arm that each repeat one count (3,3 against 4,4) do not pass 'better'", () => {
    const turns = abTest({
      ...VALID,
      score: () => ({ turns: 0 }),
      better: { turns: "lower" },
    });
    const r = turns.report(
      samples({
        before: [{ turns: 4 }, { turns: 4 }],
        after: [{ turns: 3 }, { turns: 3 }],
      }),
      info,
    );
    // Guards: zero variance read as p = 0, so "better" passed on two runs.
    expect(stateOf(r.deltas.turns)).toBe("unmeasured");
    expect(
      ["better", "worse"].map((label) => verdictIs(r.deltas.turns, label)),
    ).toEqual(["unknown", "unknown"]);
  });
});

describe("a lost arm stays unmeasured", () => {
  test("an arm whose every run was lost leaves the delta and that arm unmeasured", () => {
    const r = ab().report(
      samples({
        before: times(30, () => ({ tested: false })),
        after: times(30, () => undefined),
      }),
      info,
    );
    // Guards: an errored arm averaging in as a mean of 0, then a "better" over it.
    expect(stateOf(r.arms.after?.tested)).toBe("unmeasured");
    expect(stateOf(r.deltas.tested)).toBe("unmeasured");
    // Guards: a lost arm's claim is UNKNOWN, even one that a 0 would satisfy.
    const lost = r.arms.after?.tested?.atMost(1, (v) => v.mean);
    expect(lost === undefined ? "absent" : verdict(lost, ROOT)).toBe("unknown");
  });
});

describe("the report keeps lost evidence apart from a measured value", () => {
  test("a field the score never returned is lost evidence, not a 0", () => {
    // A score whose record may leave a field out, as a JavaScript score can.
    const parts = abTest({
      ...VALID,
      score: (): Readonly<Record<string, boolean>> => ({ tested: true }),
      better: { tested: "higher", fast: "higher" },
    });
    const r = parts.report(
      samples<Readonly<Record<string, boolean>>, "before" | "after">({
        before: times(5, () => ({ tested: true })),
        after: times(5, () => ({ tested: true })),
      }),
      info,
    );
    expect(stateOf(r.arms.after?.["fast"])).toBe("unmeasured");
  });

  test("a harness that reports no cost leaves cost unmeasured and the delta measured", () => {
    const r = ab().report(
      samples(
        {
          before: times(10, (i) => ({ tested: i < 3 })),
          after: times(10, () => ({ tested: true })),
        },
        UNCOSTED,
      ),
      info,
    );
    // Guards: C-ab-codex, an A/B on Codex lost its verdict to the missing USD.
    expect(r.deltas.tested?.need()).toMatchObject({ verdict: "better" });
    expect(stateOf(r.usage.after?.cost)).toBe("unmeasured");
    expect(r.usage.after?.duration.need()).toMatchObject({ mean: 1000 });
  });
});
