/**
 * Tests for the trigger-test stub (src/core/eval-skill-files.ts): a stubbed
 * SKILL.md keeps the frontmatter the shared reader sees in the original, for
 * every shape that reader accepts, and loses the body.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import { frontmatterBody, readFrontmatter } from "./frontmatter-read.js";
import { stubSkillBody } from "./eval-skill-files.js";

const FIELDS = "name: foo\ndescription: does foo when asked\n";
const BODY = "# Big procedure\nStep 1: run the expensive thing\n";

const SHAPES: readonly (readonly [string, string])[] = [
  ["LF", `---\n${FIELDS}---\n\n${BODY}`],
  ["CRLF", `---\r\n${FIELDS.replaceAll("\n", "\r\n")}---\r\n\r\n${BODY}`],
  ["a byte-order mark", `\uFEFF---\n${FIELDS}---\n\n${BODY}`],
  [
    "a testbud stamp comment before the fence",
    `<!-- testbud:sha256:${"a".repeat(64)} -->\n---\n${FIELDS}---\n\n${BODY}`,
  ],
];

for (const [shape, original] of SHAPES) {
  test(`stubSkillBody keeps the frontmatter of a SKILL.md with ${shape}`, () => {
    const before = readFrontmatter(original);
    assert.ok(before.data !== null, "the fixture itself has frontmatter");
    const stubbed = stubSkillBody(original);
    // Guards: the stubbed listing is built from the same fields as the real one.
    assert.deepEqual(readFrontmatter(stubbed).data, before.data);
    // Guards: the body is the stub, never the original procedure.
    const body = frontmatterBody(stubbed);
    assert.ok(body.includes("trigger-test stub"));
    assert.ok(!body.includes("Step 1"));
  });
}

test("stubSkillBody leaves the LF output byte-for-byte as before", () => {
  // Guards: the common shape's stub file does not move under the fix.
  assert.equal(
    stubSkillBody(`---\n${FIELDS}---\n\n${BODY}`),
    `---\n${FIELDS}---\n\nThis skill was selected (trigger-test stub). Acknowledge and stop — do not perform any actions.\n`,
  );
});

test("stubSkillBody stubs a file with no frontmatter", () => {
  const stubbed = stubSkillBody(BODY);
  // Guards: no frontmatter is invented, and the body is still replaced.
  assert.equal(readFrontmatter(stubbed).block, null);
  assert.ok(stubbed.includes("trigger-test stub"));
  assert.ok(!stubbed.includes("Step 1"));
});
