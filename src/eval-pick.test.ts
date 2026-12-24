/** Which evals a command's targets name (`./eval-pick.ts`). */
import { expect, test } from "vitest";

import { pickEvals, picksOf } from "./eval-pick.js";

const FILES = ["a.eval.ts", "b.eval.ts", "odd::name.eval.ts"];
const pick = (...targets: string[]) =>
  pickEvals(targets, (p) => FILES.includes(p));

test("files and globs pass through; file::name picks one eval of a file", () => {
  expect(pick("evals/*.ts", "a.eval.ts::tdd", "a.eval.ts::fires")).toEqual({
    kind: "targets",
    targets: ["evals/*.ts", "a.eval.ts"],
    picks: { "a.eval.ts": [{ name: "tdd" }, { name: "fires" }] },
  });
});

test("file::name::target picks one target of an eval, once", () => {
  expect(
    pick("a.eval.ts::tdd::beta", "a.eval.ts::tdd::beta", "a.eval.ts::fires"),
  ).toMatchObject({
    picks: {
      "a.eval.ts": [{ name: "tdd", target: "beta" }, { name: "fires" }],
    },
  });
});

test("a file named whole runs whole, whatever is also picked from it", () => {
  // Guards: a pick never narrows a file the same command names whole.
  expect(pick("a.eval.ts::tdd", "a.eval.ts")).toEqual({
    kind: "targets",
    targets: ["a.eval.ts"],
    picks: {},
  });
});

test("a file whose own name holds :: is that file", () => {
  expect(pick("odd::name.eval.ts")).toMatchObject({
    targets: ["odd::name.eval.ts"],
    picks: {},
  });
});

test.each([
  ["a.eval.ts::", /write a name after each `::`/u],
  ["a.eval.ts::tdd::", /write a name after each `::`/u],
  ["a.eval.ts::tdd::x::y", /`file::name::target`, with nothing after it/u],
  ["gone.eval.ts::tdd", /"gone\.eval\.ts" is not a file/u],
  ["*.eval.ts::tdd", /picks from one file, and "\*\.eval\.ts" is not/u],
])("%s is refused with the fix", (target, why) => {
  const picked = pick(target);
  expect(picked.kind === "refused" ? picked.why : "").toMatch(why);
});

test("a file's process reads its own picks", () => {
  const raw = JSON.stringify({
    "a.eval.ts": [{ name: "tdd", target: "beta" }],
  });
  expect(picksOf(raw, "a.eval.ts")).toEqual([{ name: "tdd", target: "beta" }]);
  expect(picksOf(raw, "b.eval.ts")).toBeUndefined();
  expect(picksOf(undefined, "a.eval.ts")).toBeUndefined();
  // Guards: picks nobody can read never widen into the whole, paid, file.
  expect(() => picksOf("tdd", "a.eval.ts")).toThrow();
  expect(() => picksOf('{"a.eval.ts":["tdd"]}', "a.eval.ts")).toThrow();
});
