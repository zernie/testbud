/**
 * `servedOf` (`./served-model.ts`): a parser's served model passes through as
 * it reported it, and a parser that left the field out reads as `unreported`
 * naming the harness, never as a match.
 */
import { expect, test } from "vitest";

import { reported, unreported } from "./reported.js";
import { NO_SERVED_FIELD, servedOf } from "./served-model.js";

test("a reported served model passes through as the parser wrote it", () => {
  const served = reported({ asked: "a", answered: ["a-1"] as const });
  // Guards: the served ids reach the reader unchanged.
  expect(servedOf({ experimental_servedModel: served }, "h")).toBe(served);
});

test("an unreported served model keeps the parser's own reason", () => {
  const served = unreported<never>("h", "prints no model id");
  expect(servedOf({ experimental_servedModel: served }, "other")).toBe(served);
});

test("a parser that left the field out reads as unreported for this harness", () => {
  // Guards (P0): silence from a parser is never read as "served what it asked".
  expect(servedOf({}, "h")).toEqual(unreported("h", NO_SERVED_FIELD));
});
