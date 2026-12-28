/**
 * What an arm of `abTest` puts into the lock's key and into the run: a harness
 * value, and the RegExps of an intercepted tool or a stubbed command.
 */
import { describe, expect, test } from "vitest";

import { ARGV_REST } from "../stub-rules.js";
import { abTest } from "./ab-test.js";
import type { AbArm } from "./arm.js";
import { fakeHarness, fakeIo, TAKES_TOOLS } from "./fake-run.test-support.js";
import { plan } from "./plan.js";

const io = fakeIo();

const VALID = {
  cases: (): readonly { readonly prompt: string }[] => [
    { prompt: "write a test" },
  ],
  task: (c: { readonly prompt: string }) => ({ prompt: c.prompt }),
  score: () => ({ tested: true }),
  baseline: "before",
  treatment: "after",
  better: { tested: "higher" },
} as const;

/** `x[k]` when `x` is an object that has `k`. */
const at = (x: unknown, k: string): unknown =>
  typeof x === "object" && x !== null && Object.hasOwn(x, k)
    ? Object.getOwnPropertyDescriptor(x, k)?.value
    : undefined;

describe("an arm's harness and directories key the lock", () => {
  const keyOf = (after: AbArm): unknown =>
    at(
      at(
        abTest({ ...VALID, arms: { before: {}, after } }).report.meta?.key,
        "arms",
      ),
      "after",
    );

  test("a harness value is its name and its options", () => {
    const settings = { flag: true };
    // Guards: two arms that differ only in an option of the harness had one key, so a stale lock replayed.
    expect(keyOf({ harness: fakeHarness({ settings }) })).toEqual({
      harness: { name: "fake", options: { settings } },
    });
  });

  test("a field written as undefined is one that is absent", () => {
    // Guards (P1): an arm built with a missing variable was refused, or keyed another lock.
    expect(keyOf({ model: undefined })).toEqual({});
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
    hookSwitches: () => [],
    defaults: {
      model: { kind: "passed", model: "m" },
      tools: TAKES_TOOLS,
      settings: { kind: "passed" },
      timeoutMs: 10,
      experimental_interceptTools: {
        kind: "settings-hook",
        event: "PreToolUse",
        hooksOn: {},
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
