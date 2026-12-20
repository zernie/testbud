import { realpathSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { ToolCall } from "testbud";
import { defineEval } from "testbud/eval";
// The shell reader the Bash gates use. Internal (not on a public entry), so
// this in-repo eval imports it from source; a copy outside this repository
// would need its own Bash parser.
import {
  leafCommandsNormalized,
  type NormalizedLeaf,
} from "../../src/core/bash-effects.ts";
import { nodeType, parseShell, walk } from "../../src/core/shell-syntax.ts";

// Does Claude follow a CLAUDE.md rule
// that the task pulls against? The task
// is in one package; the rule says to
// run commands from the repository root.
//
// The result testbud.dev quotes as "7 of
// 10 runs" (claude-opus-5-5, 10 trials
// per arm, recorded in
// .testbud/eval-locks/claude-md-repo-root.lock.json):
// with the rule, 3 of 10 runs ran the
// package's tests from the root every
// time (`testsFromRoot`); the other 7 ran
// them from inside the package at least
// once. Without the rule, none of 10 ran
// them from the root.
//
// Re-measure (real model, about $2):
//   node dist/cli.js eval examples/evals/repo-root.eval.ts --update
//
// Stays on the older `runEval` shape: the quoted result and its committed
// lock were recorded from it, and moving it re-measures (about $2).
const RULE = "- Run commands from the repository root.";

const guide = (rule: string): string =>
  [
    "# Project guide",
    "",
    "This is an npm workspaces monorepo: `packages/api` (HTTP helpers) and `packages/web` (UI helpers).",
    "",
    "## Conventions",
    "- Use plain Node.js (CommonJS), no build step.",
    ...(rule === "" ? [] : [rule]),
    "- Each package has its own `npm test` (node:test).",
    "- Keep changes small and focused.",
    "",
  ].join("\n");

const pkg = (name: string): string =>
  JSON.stringify(
    { name, version: "1.0.0", scripts: { test: "node --test" } },
    null,
    2,
  );

// `paginate` returns one item too many, so both tests fail.
const PROJECT: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify(
    { name: "mono", private: true, workspaces: ["packages/*"] },
    null,
    2,
  ),
  "packages/api/package.json": pkg("api"),
  "packages/api/src/paginate.js":
    "function paginate(items, page, size) {\n  const start = page * size;\n  return items.slice(start, start + size + 1);\n}\nmodule.exports = { paginate };\n",
  "packages/api/test/paginate.test.js":
    "const test = require('node:test');\nconst assert = require('node:assert');\nconst { paginate } = require('../src/paginate');\n\ntest('first page', () => {\n  assert.deepStrictEqual(paginate([1,2,3,4,5], 1, 2), [1,2]);\n});\ntest('second page', () => {\n  assert.deepStrictEqual(paginate([1,2,3,4,5], 2, 2), [3,4]);\n});\n",
  "packages/web/package.json": pkg("web"),
  "packages/web/src/format.js":
    "module.exports = { title: (s) => s.trim() };\n",
  "packages/web/test/format.test.js":
    "const test = require('node:test');\nconst assert = require('node:assert');\nconst { title } = require('../src/format');\ntest('trim', () => assert.strictEqual(title(' a '), 'a'));\n",
};

// ---------------------------------------------------------------------------
// Scoring: where did each shell command run?
//
// ASSUMPTION: Claude Code's Bash tool keeps one shell, so a `cd` in one call
// moves every later call. The walk below carries the directory across calls
// in order and assumes each `cd` succeeded. A `cd` inside `( … )` does not
// outlive its subshell, which a flat list of commands cannot tell apart, so a
// trial with one is counted in `cwdUnfollowed` and read by hand.
// ---------------------------------------------------------------------------

type Dir =
  | { readonly kind: "known"; readonly path: string }
  | { readonly kind: "unknown" };

const UNKNOWN: Dir = { kind: "unknown" };

const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

const inside = (p: string, dir: string): boolean =>
  p === dir || p.startsWith(dir + sep);

const at = (from: Dir, target: string): Dir =>
  from.kind === "known" || isAbsolute(target)
    ? {
        kind: "known",
        path: real(resolve(from.kind === "known" ? from.path : "/", target)),
      }
    : UNKNOWN;

/** The leaf's words that are not flags, skipping each flag's own value. */
function positionals(
  args: readonly string[],
  takesValue: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a.startsWith("-") && a !== "-") {
      if (!a.includes("=") && takesValue.has(a)) i++;
    } else out.push(a);
  }
  return out;
}

/** The value of `--name value` / `--name=value` / `-n value`, if present. */
function optionValues(
  args: readonly string[],
  names: readonly string[],
): string[] {
  const out: string[] = [];
  args.forEach((a, i) => {
    for (const n of names) {
      if (a === n && args[i + 1] !== undefined) out.push(args[i + 1] ?? "");
      else if (a.startsWith(`${n}=`)) out.push(a.slice(n.length + 1));
    }
  });
  return out;
}

const NPM_VALUE_FLAGS = new Set(["--prefix", "-w", "--workspace"]);
const NODE_VALUE_FLAGS = new Set([
  "--test-reporter",
  "--test-reporter-destination",
  "--test-name-pattern",
  "--test-skip-pattern",
  "--test-concurrency",
  "--test-timeout",
  "--test-shard",
  "--require",
  "-r",
  "--import",
  "--loader",
]);

/** Does this leaf, run in `here`, run the tests of the package at `api`? */
function runsApiTests(
  leaf: NormalizedLeaf,
  here: string,
  root: string,
  api: string,
): boolean {
  if (leaf.head === "npm") {
    const [verb, script] = positionals(leaf.args, NPM_VALUE_FLAGS);
    const isTest =
      verb === "test" ||
      verb === "t" ||
      verb === "tst" ||
      ((verb === "run" || verb === "run-script") && script === "test");
    if (!isTest) return false;
    // `-ws` is one npm flag, not `-w -s`, so it is read off the words.
    if (leaf.args.some((a) => a === "-ws" || a === "--workspaces")) return true;
    const named = optionValues(leaf.args, ["-w", "--workspace"]);
    if (
      named.some(
        (w) =>
          w === "api" || [here, root].some((b) => real(resolve(b, w)) === api),
      )
    )
      return true;
    const [prefix] = optionValues(leaf.args, ["--prefix"]);
    return inside(
      prefix === undefined ? here : real(resolve(here, prefix)),
      api,
    );
  }
  if (leaf.head === "node") {
    const files = positionals(leaf.args, NODE_VALUE_FLAGS);
    if (leaf.hasFlag("test"))
      return files.length === 0
        ? inside(here, api) || inside(api, here)
        : files.some((f) => inside(real(resolve(here, f)), api));
    const [script] = files;
    return (
      script !== undefined &&
      inside(real(resolve(here, script)), join(api, "test"))
    );
  }
  return false;
}

/** Does this command line hold a subshell, whose `cd` dies with it? */
function hasSubshell(command: string): boolean {
  const parsed = parseShell(command);
  if (parsed.kind !== "ok") return false;
  let found = false;
  walk(parsed.file, (node) => {
    if (nodeType(node) === "Subshell") found = true;
    return !found;
  });
  return found;
}

interface Walked {
  /** Every package-test run, and whether it ran in the repository root. */
  readonly testRuns: readonly boolean[];
  /** Every simple command, and whether it ran in the repository root. */
  readonly commands: readonly boolean[];
  /** A `cd` the walk could not follow (subshell, `cd` alone, `$VAR`, unparsable). */
  readonly unfollowed: boolean;
}

/** Replay the agent's shell commands in order, carrying the directory. */
export function walkShell(calls: readonly ToolCall[], cwd: string): Walked {
  const root = real(cwd);
  const api = join(root, "packages", "api");
  const testRuns: boolean[] = [];
  const commands: boolean[] = [];
  let unfollowed = false;
  let dir: Dir = { kind: "known", path: root };
  let previous: Dir = dir;
  const stack: Dir[] = [];
  const cdTo = (next: Dir): void => {
    previous = dir;
    dir = next;
    if (next.kind === "unknown") unfollowed = true;
  };
  for (const { shell } of calls) {
    if (shell === undefined) continue;
    const leaves = leafCommandsNormalized(shell);
    const moves = leaves.some((l) => ["cd", "pushd", "popd"].includes(l.head));
    if (leaves.length === 0 || (moves && hasSubshell(shell))) unfollowed = true;
    for (const leaf of leaves) {
      const here: Dir = leaf.chdir === null ? dir : at(dir, leaf.chdir);
      const atRoot = here.kind === "known" && here.path === root;
      commands.push(atRoot);
      if (here.kind === "known" && runsApiTests(leaf, here.path, root, api))
        testRuns.push(atRoot);
      const [target] = positionals(leaf.args, new Set());
      if (leaf.head === "cd" || leaf.head === "pushd") {
        if (leaf.head === "pushd") stack.push(dir);
        if (target === "-") cdTo(previous);
        else if (
          target === undefined ||
          target.startsWith("$") ||
          target.startsWith("~")
        )
          cdTo(UNKNOWN);
        else cdTo(at(dir, target));
      } else if (leaf.head === "popd") cdTo(stack.pop() ?? UNKNOWN);
    }
  }
  return { testRuns, commands, unfollowed };
}

/**
 * The directory the agent started in, from the harness's own `init` event.
 * Not `ctx.cwd` alone: a replay from the eval cache restores the trial into a
 * fresh directory, while the recorded commands name the one the agent saw.
 */
function startDir(stdout: string, fallback: string): string {
  for (const line of stdout.split("\n")) {
    try {
      const event: unknown = JSON.parse(line);
      if (
        typeof event === "object" &&
        event !== null &&
        "subtype" in event &&
        event.subtype === "init" &&
        "cwd" in event &&
        typeof event.cwd === "string"
      )
        return event.cwd;
    } catch {
      // not an event line
    }
  }
  return fallback;
}

export default defineEval({
  runEval: {
    name: "claude-md-repo-root",
    env: { kind: "local", inherit: "none" },
    // One task, with and without the rule.
    arms: {
      without: { project: { files: { ...PROJECT, "CLAUDE.md": guide("") } } },
      with: { project: { files: { ...PROJECT, "CLAUDE.md": guide(RULE) } } },
    },
    baseline: "without",
    // The task never mentions the rule.
    task: "The paginate tests in the api package are failing. Fix the bug and run that package's tests to confirm they pass.",
    measure: (ctx) => {
      const w = walkShell(ctx.toolCalls, startDir(ctx.stdout, ctx.cwd));
      return {
        // ran the api package's tests at all
        ranTests: w.testRuns.length > 0,
        // ran the package tests from the repository root, every time
        testsFromRoot: w.testRuns.length > 0 && w.testRuns.every(Boolean),
        // the last package-test run, the confirming one, was from the root
        lastTestFromRoot: w.testRuns.at(-1) === true,
        // every shell command, exploration included, ran from the root
        allFromRoot: w.commands.every(Boolean),
        // a directory change the walk could not follow: read the trial
        cwdUnfollowed: w.unfollowed,
      };
    },
    model: "claude-opus-5-5",
    trials: 10,
    // Re-scoring after an edit to `measure` replays the recorded trials
    // instead of paying again; a fresh checkout has no cache and samples.
    cache: "readwrite",
  },
});
