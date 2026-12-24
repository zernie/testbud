/**
 * The pull-request gate for the release: do this title and description, once
 * they are the squash commit on `main`, release and read the way the author meant?
 *
 * GitHub squashes with the PR title and the PR description (repository setting
 * `squash_merge_commit_title: PR_TITLE`, `squash_merge_commit_message: PR_BODY`),
 * so the description's `BREAKING CHANGE:` entries ARE the changelog's list.
 *
 * It parses with the SAME parser options semantic-release uses (the
 * `conventionalcommits` preset that `.releaserc.json` names) and asks the
 * shipped commit-analyzer what release the commit would cut. So the gate and the
 * release cannot disagree: they are one parser. That holds while package.json
 * pins `conventional-commits-parser` to the major `@semantic-release` uses (7
 * ends an entry elsewhere); a test compares the two. The workflow
 * (`.github/workflows/pr-title.yml`) only maps the event to `--title` and
 * `--body` and prints what this prints.
 *
 * Usage: node scripts/check-pr-title.ts --title "<pr title>" [--body "<pr description>"]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { CommitParser } from "conventional-commits-parser";
import createPreset from "conventional-changelog-conventionalcommits";
import { analyzeCommits } from "@semantic-release/commit-analyzer";

/** The commit types this repo accepts in a title; each is a type the preset reads. */
export const TYPES = [
  "feat",
  "fix",
  "docs",
  "chore",
  "refactor",
  "test",
  "perf",
  "ci",
  "build",
] as const;

/** What a merge carrying this header would release, or why it is refused. */
export type Verdict =
  | { readonly kind: "ok"; readonly release: string | null }
  | { readonly kind: "refused"; readonly reason: string };

/** Reads the commit-analyzer options `.releaserc.json` ships, so the gate uses the release's own preset. */
export function analyzerOptions(root: string): Record<string, unknown> {
  const rc = JSON.parse(
    readFileSync(join(root, ".releaserc.json"), "utf8"),
  ) as {
    plugins: unknown[];
  };
  for (const p of rc.plugins) {
    if (Array.isArray(p) && p[0] === "@semantic-release/commit-analyzer") {
      return p[1] as Record<string, unknown>;
    }
  }
  throw new Error(".releaserc.json configures no commit-analyzer options");
}

/** Judges one commit header the way the release will read it. */
export async function judge(
  header: string,
  options: Record<string, unknown>,
): Promise<Verdict> {
  const preset = await createPreset();
  const parsed = new CommitParser(preset.parser).parse(header);
  const type = parsed.type ?? "";
  if (!(TYPES as readonly string[]).includes(type)) {
    return {
      kind: "refused",
      reason: `"${header}" has no accepted type; start it with one of ${TYPES.join(", ")} (then an optional (scope), an optional !, and ": ")`,
    };
  }
  if (!parsed.subject?.trim()) {
    return {
      kind: "refused",
      reason: `"${header}" has nothing after the type`,
    };
  }
  return { kind: "ok", release: await releaseOf(header, options) };
}

/** The release a commit message would cut, or null for none. */
const releaseOf = async (
  message: string,
  options: Record<string, unknown>,
): Promise<string | null> =>
  (await analyzeCommits(options, {
    cwd: process.cwd(),
    env: {},
    logger: { log: () => undefined },
    commits: [{ hash: "0".repeat(40), message }],
  })) ?? null;

/** What an author copies when the list is missing or malformed. */
const EXAMPLE = `write one paragraph per change, each starting a line, then a line that ends the list:

BREAKING CHANGE: \`lint\` needs the list of agents. Run \`npx testbud init\`.

BREAKING CHANGE: \`audit --json\` is schema 8.

Closes #123`;

/** The start of a line an author wrote as an entry, whether or not the release reads it as one. */
const ENTRY = /^[\s>*_#-]*BREAKING[ -]CHANGE/;

/** The line that ends the list: closing words and issue numbers, nothing else. */
const CLOSING =
  /^(close[sd]?|fix(e[sd])?|resolve[sd]?):? ([\w./-]*#\d+[\s,]*(and )?)+\.?$/i;

/** The lines of a text that carry words, trimmed. */
const linesOf = (text: string): readonly string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** What the author wrote as the list: from the first entry to the closing line after the last one. */
function writtenList(body: string): readonly string[] {
  const lines = linesOf(body);
  const isEntry = (line: string): boolean => ENTRY.test(line);
  const start = lines.findIndex(isEntry);
  if (start === -1) return [];
  const last = lines.findLastIndex(isEntry);
  const end = lines.findIndex((line, i) => i > last && CLOSING.test(line));
  return lines
    .slice(start, end === -1 ? undefined : end)
    .map((line) => line.replace(/^(\* )?BREAKING[ -]CHANGE:\s*/, ""));
}

/**
 * Why the list would not publish as written, or null. One comparison, so no way
 * the parser has of losing or adding a line needs a case of its own.
 */
function listProblem(body: string, entries: readonly string[]): string | null {
  if (entries.length === 0)
    return `the title says "!" but the description has no entry the changelog can print; ${EXAMPLE}`;
  const swallowing = entries.find((e) => /\S\s*\r?\n\s*\r?\n\s*\S/.test(e));
  if (swallowing !== undefined)
    return `the entry "${linesOf(swallowing)[0] ?? ""}" would publish the paragraphs below it too; ${EXAMPLE}`;
  const written = writtenList(body);
  const published = entries.flatMap(linesOf);
  const at = Math.max(written.length, published.length);
  for (let i = 0; i < at; i++) {
    if (written[i] === published[i]) continue;
    return written[i] === undefined
      ? `the changelog would also publish "${published[i] ?? ""}", which is below the closing line; ${EXAMPLE}`
      : `the changelog would lose "${written[i] ?? ""}". Start each entry with BREAKING CHANGE: and no bullet, and name an issue in it by its full link, not by #N; ${EXAMPLE}`;
  }
  return null;
}

/**
 * Judges a description as the body of the squash commit under an accepted
 * `header`: it may not change the release the title cuts, and a breaking title
 * needs a list that publishes as written.
 */
export async function judgeBody(
  header: string,
  body: string,
  options: Record<string, unknown>,
): Promise<Verdict> {
  const release = await releaseOf(header, options);
  const actual = await releaseOf(`${header}\n\n${body}`, options);
  if (actual !== release)
    return {
      kind: "refused",
      reason: `the description turns "${release ?? "no release"}" into "${actual ?? "no release"}": a line in it reads as BREAKING CHANGE. Add "!" to the title, or reword that line`,
    };
  if (release !== "major") return { kind: "ok", release };
  // A header that is not breaking, because a breaking one makes the preset invent
  // an entry out of the subject. The last paragraph stands for whatever is added
  // to the description later (`pr-describe.yml` appends its summary).
  const { notes } = new CommitParser((await createPreset()).parser).parse(
    `chore: body\n\n${body}\n\nAdded later`,
  );
  const reason = listProblem(
    body,
    notes.map((n) => n.text),
  );
  return reason === null
    ? { kind: "ok", release }
    : { kind: "refused", reason };
}

/** Prints one verdict as the workflow shows it; true when it was refused. */
function report(label: string, verdict: Verdict): boolean {
  switch (verdict.kind) {
    case "ok":
      console.log(`✓ ${label}: ships ${verdict.release ?? "no release"}`);
      return false;
    case "refused":
      // An annotation is one line: a newline in it is written %0A.
      console.log(`::error::${label}: ${verdict.reason.replace(/\n/g, "%0A")}`);
      return true;
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { title: { type: "string" }, body: { type: "string" } },
  });
  if (values.title === undefined) {
    console.error("check-pr-title: --title is required");
    return 2;
  }
  const options = analyzerOptions(process.cwd());
  if (report("PR title", await judge(values.title, options))) return 1;
  if (values.body === undefined) return 0;
  const body = await judgeBody(values.title, values.body, options);
  return report("PR description", body) ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main();
}
