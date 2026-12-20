/**
 * Every request field declares what it means on another harness, so a field
 * added later arrives with its meaning, not as Claude Code's by default.
 */
import { expect, it } from "vitest";
import { REQUEST_FIELD_MEANING } from "./request-meaning.js";
import { RunRequestSchema } from "./run.js";

it("names exactly the fields a request decodes", () => {
  // Guards: a field the schema accepts with no meaning on another harness, or a row for a field it dropped.
  const sorted = (keys: readonly string[]) =>
    [...keys].sort((a, b) => a.localeCompare(b));
  expect(sorted(Object.keys(REQUEST_FIELD_MEANING))).toEqual(
    sorted(Object.keys(RunRequestSchema.fields)),
  );
});
