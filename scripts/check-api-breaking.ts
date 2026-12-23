/**
 * The add-only gate on the public API: a pull request that removes or changes a
 * STABLE declaration in `api-surface/*.api.md` fails unless its title is a
 * breaking Conventional Commit (`feat!:`, `fix(scope)!:`). The classifier is
 * `scripts/lib/api-breaking.ts`; this file only reads git and prints.
 *
 * The base is the merge-base of HEAD and `--base`, like `check-budget-shrink.mjs`:
 * the reports cannot vouch for themselves. CI runs it in the `PR Title` workflow
 * (`.github/workflows/pr-title.yml`), which re-runs when the title is edited, so
 * adding a `!` needs no push. Whether a title is breaking is
 * asked of the release's own parser (`judge` in `check-pr-title.ts`), so the gate
 * and semantic-release cannot disagree about a `!`.
 *
 * It also guards `api-surface/lock-inputs.json`: a value testbud hashes into
 * every eval lock that moved is breaking too (`lockInputChanges`). And it
 * refuses (exit 2) an output testbud only hands out that is not sealed and not
 * listed in `api-surface/unsealed.json` (`sealProblems`): a sealed output may
 * gain a required member in a minor release. The same exit refuses an inline
 * object type in a member a user writes, unless it is one of the leftovers in
 * `api-surface/inline-inputs.json`, which only shrinks (`inlineProblems`), and
 * a closed list of words added to an output, unless the `closed` part of
 * `unsealed.json` names it (`closedProblems`).
 *
 * Usage: node scripts/check-api-breaking.ts --base <ref> [--title "<pr title>"]
 * Exit: 0 no breaking change (or a breaking title), 1 a breaking change, 2 usage or git.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Schema } from "effect";
import {
  breakingChanges,
  formatFinding,
  LOCK_INPUTS,
  lockInputChanges,
  openRegistryProblems,
} from "./lib/api-breaking.ts";
import type { OpenRegistry } from "./lib/api-open.ts";
import { closedProblems } from "./lib/api-closed.ts";
import { inlineProblems, type InlineList } from "./lib/api-inline.ts";
import { sealProblems, type UnsealedList } from "./lib/api-sealed.ts";
import { analyzerOptions, judge } from "./check-pr-title.ts";

const DIR = "api-surface";

const git = (...args: string[]): string =>
  execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** The `*.api.md` reports at a commit, by file name. */
function reportsAt(commit: string): Map<string, string> {
  const names = git("ls-tree", "--name-only", `${commit}:${DIR}`)
    .split("\n")
    .filter((n) => n.endsWith(".api.md"));
  return new Map(names.map((n) => [n, git("show", `${commit}:${DIR}/${n}`)]));
}

/** The `*.api.md` reports in the working tree, by file name. */
function reportsOnDisk(root: string): Map<string, string> {
  const names = readdirSync(join(root, DIR)).filter((n) =>
    n.endsWith(".api.md"),
  );
  return new Map(
    names.map((n) => [n, readFileSync(join(root, DIR, n), "utf8")]),
  );
}

/**
 * `api-surface/open.json`: the stable unions that may gain arms in a minor
 * release, by report file (`scripts/lib/api-open.ts`). An absent file lists
 * none.
 */
const OpenFile = Schema.Struct({
  $comment: Schema.String,
  open: Schema.Record(Schema.String, Schema.Array(Schema.String)),
});

const OPEN = `${DIR}/open.json`;

const parseOpen = (text: string): OpenRegistry =>
  Schema.decodeUnknownSync(OpenFile)(JSON.parse(text)).open;

function openOnDisk(root: string): OpenRegistry {
  const path = join(root, OPEN);
  return existsSync(path) ? parseOpen(readFileSync(path, "utf8")) : {};
}

/** The list at a commit: what a pull request is judged against, never its own copy. */
function openAt(commit: string): OpenRegistry {
  const names = git("ls-tree", "--name-only", `${commit}:${DIR}`).split("\n");
  return names.includes("open.json")
    ? parseOpen(git("show", `${commit}:${OPEN}`))
    : {};
}

/**
 * `api-surface/unsealed.json`: the outputs left unsealed, each with why
 * (`scripts/lib/api-sealed.ts`). Read from the working tree: it is exact, so
 * an entry is a reviewed line in the diff, never a way past the gate.
 */
const Reasons = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.String),
);

const UnsealedFile = Schema.Struct({
  $comment: Schema.String,
  /** New closed lists of words left closed on purpose (`scripts/lib/api-closed.ts`). */
  closed: Reasons,
  unsealed: Reasons,
});

function unsealedOnDisk(
  root: string,
): Readonly<Record<"closed" | "unsealed", UnsealedList>> {
  const path = join(root, DIR, "unsealed.json");
  return existsSync(path)
    ? Schema.decodeUnknownSync(UnsealedFile)(
        JSON.parse(readFileSync(path, "utf8")),
      )
    : { closed: {}, unsealed: {} };
}

/**
 * `api-surface/inline-inputs.json`: the inline input objects left, each with
 * why (`scripts/lib/api-inline.ts`).
 */
const InlineFile = Schema.Struct({
  $comment: Schema.String,
  inline: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.String),
  ),
});

const INLINE = "inline-inputs.json";

const parseInline = (text: string): InlineList =>
  Schema.decodeUnknownSync(InlineFile)(JSON.parse(text)).inline;

function inlineOnDisk(root: string): InlineList {
  const path = join(root, DIR, INLINE);
  return existsSync(path) ? parseInline(readFileSync(path, "utf8")) : {};
}

/** The list at a commit, which the working tree's may only shrink from; undefined where it has none. */
function inlineAt(commit: string): InlineList | undefined {
  const names = git("ls-tree", "--name-only", `${commit}:${DIR}`).split("\n");
  return names.includes(INLINE)
    ? parseInline(git("show", `${commit}:${DIR}/${INLINE}`))
    : undefined;
}

/** `api-surface/lock-inputs.json` at a commit, parsed, or undefined where it has none. */
function lockInputsAt(commit: string): unknown {
  const names = git("ls-tree", "--name-only", `${commit}:${DIR}`).split("\n");
  return names.includes(LOCK_INPUTS)
    ? JSON.parse(git("show", `${commit}:${DIR}/${LOCK_INPUTS}`))
    : undefined;
}

/** `api-surface/lock-inputs.json` in the working tree, parsed, or undefined. */
function lockInputsOnDisk(root: string): unknown {
  const path = join(root, DIR, LOCK_INPUTS);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
}

/**
 * Does this title cut a major when it lands on main? An empty title is no pull
 * request (a push to main). The release options are this repository's own.
 */
export async function titleIsBreaking(title: string): Promise<boolean> {
  if (title.trim() === "") return false;
  const options = analyzerOptions(join(import.meta.dirname, ".."));
  const verdict = await judge(title, options);
  return verdict.kind === "ok" && verdict.release === "major";
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { base: { type: "string" }, title: { type: "string" } },
  });
  if (values.base === undefined) {
    console.error("api-breaking: --base <ref> is required");
    return 2;
  }
  let mergeBase: string;
  try {
    mergeBase = git("merge-base", "HEAD", values.base).trim();
  } catch (error) {
    console.error(
      `✗ api-breaking: cannot find the merge-base of HEAD and ${values.base} (${String(error).split("\n")[0]}). ` +
        "Fetch the base branch (CI: actions/checkout with fetch-depth: 0).",
    );
    return 2;
  }
  const head = reportsOnDisk(process.cwd());
  const base = reportsAt(mergeBase);
  const left = unsealedOnDisk(process.cwd());
  const open = { base: openAt(mergeBase), head: openOnDisk(process.cwd()) };
  const problems = [
    ...openRegistryProblems(head, open.head),
    ...sealProblems(head, left.unsealed),
    ...closedProblems(head, left.closed, base),
    ...inlineProblems(head, inlineOnDisk(process.cwd()), inlineAt(mergeBase)),
  ];
  for (const p of problems) console.error(`✗ api-breaking: ${p}`);
  if (problems.length > 0) return 2;
  const findings = [
    ...breakingChanges(base, head, open),
    ...lockInputChanges(
      lockInputsAt(mergeBase),
      lockInputsOnDisk(process.cwd()),
    ),
  ];
  const at = `${values.base} (${mergeBase.slice(0, 7)})`;
  if (findings.length === 0) {
    console.log(
      `✓ api-breaking: no stable export removed or changed against ${at}`,
    );
    return 0;
  }
  if (await titleIsBreaking(values.title ?? "")) {
    console.log(
      `✓ api-breaking: ${String(findings.length)} breaking change(s) against ${at}, declared by the title's "!"`,
    );
    return 0;
  }
  for (const f of findings) console.error(`✗ ${formatFinding(f)}`);
  console.error(
    `api-breaking: ${String(findings.length)} stable declaration(s) removed or changed against ${at}. ` +
      "Make it additive (a new optional field or parameter, a new export, deprecate instead of remove), " +
      'or mark the pull request breaking with a "!" title (feat!: …): editing the title re-runs this check; see STABILITY.md.',
  );
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main();
}
