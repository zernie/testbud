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

const firstLine = (text: string): string => text.split(/\r?\n/, 1)[0] ?? "";

/** A line an author wrote as an entry, whether or not the release reads it as one. */
const ENTRY_LINE = /^[\s>*_#-]*BREAKING[ -]CHANGE/gm;

/**
 * The first line of an entry's paragraph that the changelog drops, or undefined.
 * The parser ends an entry at a line that names an issue, and drops that line
 * and the rest; a closing line (`Closes #12`) is meant to end it.
 */
function droppedLine(
  body: string,
  entries: readonly string[],
  parser: CommitParser,
): string | undefined {
  const kept = new Set(entries.flatMap((e) => e.split(/\r?\n/)));
  const closes = (line: string): boolean =>
    parser
      .parse(`chore: line\n\n${line}`)
      .references.some((r) => r.action !== null);
  return body
    .split(/\r?\n\s*\r?\n/)
    .filter((paragraph) => /^(\* )?BREAKING[ -]CHANGE/.test(paragraph.trim()))
    .flatMap((paragraph) => {
      const lines = paragraph.trim().split(/\r?\n/);
      const end = lines.findIndex((line, i) => i > 0 && closes(line));
      return lines.slice(1, end === -1 ? undefined : end);
    })
    .find((line) => !kept.has(line) && !/^\W*BREAKING[ -]CHANGE/.test(line));
}

/** Why the entries of a breaking description would not publish as written, or null. */
function listProblem(
  body: string,
  entries: readonly string[],
  parser: CommitParser,
): string | null {
  if (entries.length === 0)
    return `the title says "!" but the description has no entry the changelog can print; ${EXAMPLE}`;
  const swallowing = entries.find((e) => /\r?\n\s*\r?\n/.test(e));
  if (swallowing !== undefined)
    return `the entry "${firstLine(swallowing)}" would publish everything below it too; ${EXAMPLE}`;
  if ((body.match(ENTRY_LINE) ?? []).length > entries.length)
    return `the release reads ${String(entries.length)} of the BREAKING CHANGE lines, so the others would be lost; ${EXAMPLE}`;
  const dropped = droppedLine(body, entries, parser);
  if (dropped !== undefined)
    return `the changelog would end the entry before "${dropped}": a line that names an issue ends it. Move the issue number to the "Closes #N" line, or write its full link; ${EXAMPLE}`;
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
  const parser = new CommitParser((await createPreset()).parser);
  const { notes } = parser.parse(`chore: body\n\n${body}\n\nAdded later`);
  const reason = listProblem(
    body,
    notes.map((n) => n.text),
    parser,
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
