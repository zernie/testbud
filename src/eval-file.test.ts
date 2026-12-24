/**
 * What an eval file holds (`./eval-file.ts`): one eval or named ones, and the
 * one line each other default export gets.
 */
import { describe, expect, test } from "vitest";

import { defineEval } from "./eval-define.js";
import { evalFileOf, type DeclaredEval } from "./eval-file.js";
import { stat } from "./core/eval-kit/stat-build.js";

const one = (more: object = {}) =>
  defineEval({
    cases: () => [1],
    trials: 1,
    task: () => ({ prompt: "x" }),
    score: () => 1,
    report: (s, i) => ({ n: stat({ id: "t:n" }, () => 1)(s, i) }),
    ...more,
  });

const why = (
  module: object,
  declared: readonly DeclaredEval[] = [],
): string => {
  const file = evalFileOf(module, declared);
  if (file.kind !== "refused") throw new Error(`not refused: ${file.kind}`);
  expect(file.why).not.toContain("\n");
  return file.why;
};

describe("what a file may hold", () => {
  test("a definition is one eval", () => {
    const def = one();
    expect(evalFileOf({ default: def })).toEqual({ kind: "lone", def });
  });

  test("an object of definitions is named evals, in the order written", () => {
    const [a, b] = [one(), one()];
    expect(evalFileOf({ default: { b, a } })).toEqual({
      kind: "named",
      evals: [
        { key: "b", def: b },
        { key: "a", def: a },
      ],
    });
  });

  test("both read the same through a TypeScript file transpiled to CommonJS", () => {
    const def = one();
    const cjs = (main: unknown) => ({
      default: { __esModule: true, default: main },
      "module.exports": { __esModule: true, default: main },
    });
    expect(evalFileOf(cjs(def))).toEqual({ kind: "lone", def });
    expect(evalFileOf(cjs({ x: def })).kind).toBe("named");
  });

  test("a CommonJS file's `module.exports` holds them too", () => {
    const a = one();
    const named = evalFileOf({ default: { a }, "module.exports": { a }, a });
    expect(named).toEqual({ kind: "named", evals: [{ key: "a", def: a }] });
  });

  test("a definition with a field named `default` is read as the definition it is", () => {
    const def = { ...one(), default: "x" };
    expect(evalFileOf({ default: def }).kind).toBe("lone");
  });

  test("other named exports are the author's own", () => {
    const a = one();
    const module = { default: { a }, a, THRESHOLD: 0.8, helper: () => 1 };
    expect(evalFileOf(module).kind).toBe("named");
  });

  test.each([[undefined], [42], ["x"], [null], [{ cases: () => [1] }]])(
    "a default export that is no description is none: %j",
    (main) => {
      expect(evalFileOf({ default: main })).toEqual({ kind: "none" });
    },
  );
});

describe("what a file may not hold", () => {
  test.each([
    ["a list", () => [one()], /is a list.*write `export default \{ name:/u],
    ["a promise", () => Promise.resolve(one()), /is a promise: await it/u],
    [
      "a function",
      () => () => one(),
      /is a function, and testbud never calls/u,
    ],
    ["an empty object", () => ({}), /is an empty object: add an eval/u],
  ])("%s", (_name, main, line) => {
    expect(why({ default: main() })).toMatch(line);
  });

  test.each([
    ["a list", () => [one()], /"x".*is a list, not an eval/u],
    ["a promise", () => Promise.resolve(one()), /"x".*is a promise, not/u],
    ["a function", () => () => one(), /"x".*is a function, not an eval/u],
    ["nested evals", () => ({ y: one() }), /"x".*evals go one level deep/u],
    ["a plain object", () => ({ y: 1 }), /"x".*is an object, not an eval/u],
    ["a number", () => 3, /"x".*is a number, not an eval: build it with/u],
    ["nothing", () => undefined, /"x".*is undefined, not an eval/u],
  ])("under a key: %s", (_name, value, line) => {
    expect(why({ default: { ok: one(), x: value() } })).toMatch(line);
  });

  test("one eval under two keys would be paid for twice", () => {
    const a = one();
    expect(why({ default: { a, b: a } })).toMatch(
      /"a" and "b" are the same eval.*keep one key/u,
    );
  });

  test("a keyed eval that names itself has two names", () => {
    expect(why({ default: { a: one({ name: "b" }) } })).toMatch(
      /"a" also sets `name`.*remove `name`/u,
    );
  });

  test("a key that cannot name a lock", () => {
    expect(why({ default: { "a/b": one() } })).toMatch(/cannot name a lock/u);
  });

  test("the export `config`, whatever it holds", () => {
    expect(why({ default: one(), config: {} })).toBe(
      "the export `config` is reserved for testbud: rename it",
    );
  });
});

describe("an eval that would never run", () => {
  test("a named export outside the default one", () => {
    // Guards (P0): an eval nobody runs never reads as a file that passed.
    expect(why({ default: { a: one() }, b: one() })).toMatch(
      /`export const b` is an eval outside the default export.*export default \{ b \}/u,
    );
    expect(why({ default: one(), b: one() })).toMatch(/`export const b`/u);
  });

  test("a declared one, on its line", () => {
    const [a, b] = [one(), one()];
    const declared = [
      { def: a, line: 3 },
      { def: b, line: 9 },
    ];
    expect(why({ default: { a } }, declared)).toBe(
      "an eval declared on line 9 is not exported, so it would never run: add it to the default export, or delete it",
    );
    expect(why({ default: { a } }, [{ def: b }])).toMatch(
      /an eval declared is not exported/u,
    );
    expect(evalFileOf({ default: { a, b } }, declared).kind).toBe("named");
  });
});
