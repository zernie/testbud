/**
 * The testbud version a shipped skill downloads, and how far it has fallen
 * behind the newest release.
 *
 * A skill that runs `npx testbud@…` names one exact version. A marketplace pins
 * the plugin to a commit it reviewed, and a moving tag such as `@latest` would
 * run code nobody reviewed. A test holds that on every pull request.
 *
 * An exact version ages, and the release cannot move it: it commits nothing to
 * `main`. So the nightly runs this file, which exits 1 once a pin is a major
 * version behind, and the nightly's own issue reports it. A minor behind is
 * fine: the audit still works and its report has the same shape.
 *
 * Usage: node scripts/check-skill-pin.ts --newest "$(npm view testbud version)"
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import semver from "semver";

/** One `testbud@<spec>` in a skill's code. */
export interface Pin {
  readonly file: string;
  readonly spec: string;
}

const PREFIX = "testbud@";

/** The text of every code span and code block. */
const codeIn = (node: Nodes): readonly string[] =>
  node.type === "code" || node.type === "inlineCode"
    ? [node.value]
    : "children" in node
      ? node.children.flatMap(codeIn)
      : [];

/**
 * The words of one command line, or none for a plugin command: in
 * `/plugin install testbud@testbud` the part after `@` names a marketplace.
 */
const wordsOf = (line: string): readonly string[] => {
  const words = line.split(/\s+/);
  return words.includes("/plugin") || words.includes("plugin") ? [] : words;
};

/** Every `testbud@<spec>` word in the code of one markdown text. */
export const pinsIn = (markdown: string, file: string): readonly Pin[] =>
  codeIn(fromMarkdown(markdown))
    .flatMap((code) => code.split("\n"))
    .flatMap(wordsOf)
    .filter((word) => word.startsWith(PREFIX))
    .map((word) => ({ file, spec: word.slice(PREFIX.length) }));

/** The pins of every markdown file under `root`'s `skills/`. */
export const shippedPins = (root: string): readonly Pin[] =>
  readdirSync(join(root, "skills"), { recursive: true, encoding: "utf-8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => join("skills", path))
    .flatMap((file) => pinsIn(readFileSync(join(root, file), "utf-8"), file));

/** What is wrong with `pin` when `newest` is the newest release, or null. */
export function problemWith(
  { file, spec }: Pin,
  newest: string,
): string | null {
  if (semver.valid(spec) !== spec)
    return `${file}: \`${PREFIX}${spec}\` is not one exact version`;
  return semver.major(spec) < semver.major(newest)
    ? `${file}: \`${PREFIX}${spec}\` is a major version behind ${newest}. Write \`${PREFIX}${newest}\` there`
    : null;
}

function main(): void {
  const { newest } = parseArgs({
    options: { newest: { type: "string" } },
  }).values;
  // A failed `npm view` must not read as "nothing is behind".
  if (newest === undefined || semver.valid(newest) === null)
    throw new Error(`--newest needs a version, got "${newest ?? ""}"`);
  const pins = shippedPins(join(import.meta.dirname, ".."));
  if (pins.length === 0) throw new Error("no skill names a testbud version");
  const problems = pins.flatMap((pin) => problemWith(pin, newest) ?? []);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else
    console.log(`${String(pins.length)} pinned, none a major behind ${newest}`);
}

if (import.meta.main) main();
