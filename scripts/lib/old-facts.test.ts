import { expect, it } from "vitest";

import { addedFacts } from "./old-facts.ts";

const before = { a: { dialect: ["one", "experimental_two"] } };

// Guards: a new fact put on the old list instead of being proven.
it("names a fact that joined the list, and the agent it is about", () => {
  const now = { a: { dialect: ["one", "three"] }, b: { layout: ["one"] } };
  expect(addedFacts(before, now)).toEqual(["a dialect.three", "b layout.one"]);
});

it("is silent when facts leave the list or become stable", () => {
  expect(addedFacts(before, { a: { dialect: ["two"] } })).toEqual([]);
});
