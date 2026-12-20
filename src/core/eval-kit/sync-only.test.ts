/**
 * A promise where a definition wants data is named for what it is.
 */
import { expect, it } from "vitest";
import { asyncRefusal, refusingAsync, syncOnly } from "./sync-only.js";

it("passes data through and names a promise", () => {
  const cases = [{ n: 1 }];
  // Guards: synchronous data is handed on untouched.
  expect(syncOnly(cases, "cases")).toBe(cases);
  // Guards: an async task inside a battery read as "not a RunRequest".
  expect(
    refusingAsync<unknown>(
      () => syncOnly(Promise.resolve({}), "task"),
      (why) => why,
    ),
  ).toBe(asyncRefusal("task"));
});

it("leaves any other throw as thrown", () => {
  // Guards: a bug in a user's cases is not dressed up as an async refusal.
  expect(() =>
    refusingAsync(
      () => {
        throw new Error("boom");
      },
      (why) => why,
    ),
  ).toThrow("boom");
});
