/**
 * `fakeJudgeResult` (`./judge-result.ts`): the verdict a user builds in a unit
 * test, since `JudgeResult` is sealed and no literal of it compiles.
 */
import { expect, it } from "vitest";
import { fakeJudgeResult } from "./judge-result.js";

it("holds the given verdict, with an empty reason unless one is given", () => {
  // Guards: the fake carries exactly what the test gave, and a reason defaults to "", never undefined.
  expect(fakeJudgeResult({ score: 0.8, pass: true })).toEqual({
    score: 0.8,
    pass: true,
    reason: "",
  });
  expect(fakeJudgeResult({ score: 0, pass: false, reason: "r" }).reason).toBe(
    "r",
  );
});
