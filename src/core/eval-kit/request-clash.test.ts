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
  it("refuses tools with no allowedTools beside it, naming the field to rename it to", () => {
    // Guards (P1, #1401): an eval written when `tools` approved would run with its tools limited and none approved.
    expect(requestClash({ tools: ["Bash"] })).toMatch(/^tools .*allowedTools/);
    expect(decodes({ prompt: "p", tools: ["Bash"] })).toBe(false);
    expect(decodes({ prompt: "p", tools: [] })).toBe(false);
  });

  it.each([
    ["tools beside allowedTools", { tools: ["Bash"], allowedTools: ["Bash"] }],
    ["tools with nothing approved", { tools: ["Bash"], allowedTools: [] }],
    ["allowedTools alone", { allowedTools: ["Bash(git *)"] }],
    ["neither", {}],
  ])("takes %s", (_what, fields) => {
    // Guards: silent on correct, an empty approval list included.
    expect(requestClash(fields)).toBeUndefined();
    expect(decodes({ prompt: "p", ...fields })).toBe(true);
  });

  it.each([
    ["two skill sources", { plugin: "p", skillsDir: "s" }, /skillsDir/],
    ["stubs with no skills", { stubSkillBodies: true }, /stubSkillBodies/],
  ])("refuses %s", (_what, fields, why) => {
    // Guards: one of the two would be dropped without a word.
    expect(requestClash(fields)).toMatch(why);
  });
});
