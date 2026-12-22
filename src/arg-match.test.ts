/** The argument matcher (`./arg-match.ts`) a check and an intercept share. */
import { expect, it } from "vitest";

import { getPath, matchesArgs, stringifyValue } from "./arg-match.js";

it("a pattern reads any value as text, one JSON cannot write included", () => {
  const loop: Record<string, unknown> = {};
  loop["self"] = loop;
  // Guards: a check over an odd input answers instead of throwing.
  expect(stringifyValue(loop)).toBe("[object]");
  expect(stringifyValue({ toJSON: () => undefined })).toBe("[object]");
  expect(stringifyValue({ a: 1 })).toBe('{"a":1}');
  expect(matchesArgs({ n: 12 }, { n: /^1/ })).toBe(true);
});

it("a path through something that is not an object finds nothing", () => {
  expect(getPath({ a: "text" }, "a.b")).toBeUndefined();
  expect(getPath(null, "a")).toBeUndefined();
});
