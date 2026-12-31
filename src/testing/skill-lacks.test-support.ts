/**
 * Skill files that lack a header or a description, and files that only look so:
 * what testbud says of each, held to the real program by
 * `../skill-load.real-agent.test.ts`.
 */
import type { SkillLack } from "../core/skill-load.js";

/** One skill file, by the name of its folder. */
export interface SkillFile {
  readonly text: string;
  /**
   * What the file lacks. `null`: nothing. `not-judged`: a program may leave it
   * out, and testbud does not say so (testbud#1615).
   */
  readonly lacks: SkillLack | "not-judged" | null;
}

const under = (header: string): string => `---\n${header}\n---\n\nDo the work.`;
const FIELDS = "name: kept\ndescription: Checks a release before it ships";

export const SKILL_FILES = {
  whole: {
    text: under("description: Checks a release before it ships"),
    lacks: null,
  },
  brief: { text: under("description: Helps."), lacks: null },
  "no-opening": {
    text: `${FIELDS}\n---\n\nDo the work.`,
    lacks: "opening-line",
  },
  "no-lines": { text: `${FIELDS}\n\nDo the work.`, lacks: "opening-line" },
  "no-header": { text: "# A page\n\nDo the work.", lacks: "no-header" },
  "no-description": { text: under("license: MIT"), lacks: "no-description" },
  "null-description": {
    text: under("description:"),
    lacks: "null-description",
  },
  "empty-description": {
    text: under('description: ""'),
    lacks: "empty-description",
  },
  "blank-description": {
    text: under('description: "  "'),
    lacks: "blank-description",
  },
  "number-description": {
    text: under("description: 12345"),
    lacks: "non-text-description",
  },
  "date-description": {
    text: under("description: 2026-01-01"),
    lacks: "date-description",
  },
  "boolean-description": {
    text: under("description: true"),
    lacks: "non-text-description",
  },
  "windows-lines": {
    text: under("description: Checks a release").replaceAll("\n", "\r\n"),
    lacks: null,
  },
  // An opening some program reads and another does not.
  "spaces-after-opening": {
    text: under("description: Checks a release").replace("---", "---  "),
    lacks: "not-judged",
  },
  "byte-order-mark": {
    text: `\uFEFF${under("description: Checks a release")}`,
    lacks: "not-judged",
  },
  "comment-above": {
    text: `<!-- made by a tool -->\n${under("description: Checks a release")}`,
    lacks: "not-judged",
  },
  "blank-line-above": {
    text: `\n${under("description: Checks a release")}`,
    lacks: "not-judged",
  },
  "no-closing": {
    text: "---\ndescription: Checks a release\n\nDo the work.",
    lacks: "not-judged",
  },
  "list-description": {
    text: under("description: [a, b]"),
    lacks: "not-judged",
  },
  "bad-yaml": { text: under("description: [a"), lacks: "not-judged" },
} as const satisfies Readonly<Record<string, SkillFile>>;
