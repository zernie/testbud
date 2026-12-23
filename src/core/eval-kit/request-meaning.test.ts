/**
 * Every request field declares what it means on another harness, so a field
 * added later arrives with its meaning, not as Claude Code's by default.
 */
import { omit } from "remeda";
import { expect, it } from "vitest";
import type { PlannedRequest } from "./planned-request.js";
import { REQUEST_FIELD_MEANING } from "./request-meaning.js";
import { RunRequestSchema } from "./run.js";

/** What a planned request holds in place of the harness value. */
const OPENED = [
  "harnessName",
  "tools",
  "allowedTools",
  "permissionMode",
  "settings",
] as const satisfies readonly (keyof PlannedRequest)[];

it("names exactly the fields a request decodes, its harness value opened", () => {
  // Guards: a field the schema accepts with no meaning on another harness, or a row for a field it dropped.
  const sorted = (keys: readonly string[]) =>
    [...keys].sort((a, b) => a.localeCompare(b));
  expect(sorted(Object.keys(REQUEST_FIELD_MEANING))).toEqual(
    sorted([
      ...Object.keys(omit(RunRequestSchema.fields, ["harness"])),
      ...OPENED,
    ]),
  );
});
