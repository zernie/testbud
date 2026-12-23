/**
 * The skills a Codex request listed for the model (`./offered-skills.ts`).
 * That the real binary still writes this shape is held by the extension runs
 * in `./harness-test.test.ts`.
 */
import { expect, it } from "vitest";
import { listedSkills } from "./offered-skills.js";

const body = (listing: string): string =>
  JSON.stringify({
    input: [
      { type: "reasoning" },
      {
        role: "developer",
        content: [{ text: "other" }, { type: "image" }, { text: listing }],
      },
    ],
  });
const block = (...entries: string[]): string =>
  body(
    [
      "<skills_instructions>",
      "### Skill roots",
      "- `r1` = `/p/.agents/skills`",
      "### Available skills",
      ...entries,
      "### How to use skills",
      "- Discovery: read it",
      "</skills_instructions>",
    ].join("\n"),
  );

it("reads each listed skill, with or without its description", () => {
  const facts = listedSkills(
    block(
      "- alpha: Does A: well (file: r1/alpha/SKILL.md)",
      "- beta: (file: r1/beta/SKILL.md)",
    ),
  );
  expect(facts).toEqual({ observable: true, items: ["alpha", "beta"] });
});

it.each([
  ["no request", undefined],
  ["a body that is not JSON", "{"],
  ["a request of another shape", "{}"],
  ["no listing", body("hello")],
  [
    "a listing with no skills section",
    body("<skills_instructions>\n</skills_instructions>"),
  ],
  ["an entry in another shape", block("* alpha")],
])("cannot tell from %s", (_, request) => {
  // Guards (P0): a listing testbud cannot read never says "no skill was loaded".
  expect(listedSkills(request).observable).toBe(false);
});
