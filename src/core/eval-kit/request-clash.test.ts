/**
 * A request whose fields contradict each other is refused as it is decoded,
 * and each refusal names the fields to change.
 */
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import { requestClash } from "./request-clash.js";
import { RunRequestSchema } from "./run.js";

const decodes = Schema.is(RunRequestSchema);

describe("requestClash", () => {
  it.each([
    [
      "stubs beside skills to stub",
      { stubSkillBodies: true, extensions: [{ kind: "skills", dir: "s" }] },
    ],
    ["stubs switched off with none", { stubSkillBodies: false }],
    ["neither", {}],
  ])("takes %s", (_what, fields) => {
    // Guards: silent on correct.
    expect(requestClash(fields)).toBeUndefined();
    expect(decodes({ prompt: "p", ...fields })).toBe(true);
  });

  it.each([
    [
      "stubs beside an empty list of extensions",
      { stubSkillBodies: true, extensions: [] },
      /stubSkillBodies/,
    ],
    ["stubs with no skills", { stubSkillBodies: true }, /stubSkillBodies/],
  ])("refuses %s", (_what, fields, why) => {
    // Guards: one of the two would be dropped without a word.
    expect(requestClash(fields)).toMatch(why);
    expect(decodes({ prompt: "p", ...fields })).toBe(false);
  });
});
