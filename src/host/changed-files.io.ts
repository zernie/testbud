/**
 * The machine side of `testbud test --changed=<ref>`: what git says changed,
 * and the file reads the import closure needs. The decision is pure and lives
 * in `src/core/test-selection.ts`.
 */
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { chunk, sortBy, uniqueBy } from "remeda";
import { ts } from "../core/typescript-lazy.js";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ChangedPath } from "../core/changed-path.js";
import type { ChangedResult } from "../core/test-selection.js";
import {
  everythingRuns,
  prBaseFromEvent,
  type BaseDecision,
  type BaseFacts,
  type CiFacts,
} from "../core/changed-base.js";
import { posixRelative, type SourceHost } from "../core/test-reach.js";

/** Reads for the import closure, from disk. */
export const nodeSourceHost: SourceHost = {
  read: (path) => {
    try {
      return readFileSync(path, "utf-8");
    } catch {
      return null;
    }
  },
  // Total: tsc's resolver probes `<main>/index.ts`, a path THROUGH a file when
  // `main` is a file. Node 20 throws ENOTDIR there despite `throwIfNoEntry`
  // (newer Node swallows it), and a throw here killed `test --changed`.
  isFile: (path) => {
    try {
      return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
    } catch {
      return false;
    }
  },
  realpath: (path) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  },
  // tsc's own walk, so a tsconfig's `include`/`exclude` mean what tsc means.
  readDirectory: (...args: Readonly<Parameters<typeof ts.sys.readDirectory>>) =>
    ts.sys.readDirectory(...args),
};

/** Room for any path list; Node's default of 1 MiB is a diff of ~7,000 files. */
const MAX_BUFFER = 1024 * 1024 * 1024;

const GitError = Schema.Struct({
  code: Schema.optional(Schema.String),
  signal: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.NullOr(Schema.Number)),
  stderr: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Why a git call threw: how it ended, and git's own `fatal:` or first line. */
function gitFailure(error: unknown): string {
  const read = Schema.decodeUnknownOption(GitError)(error);
  if (Option.isNone(read)) return String(error);
  const { code, signal, status, stderr } = read.value;
  const lines = (stderr ?? "").split("\n").filter((l) => l.trim() !== "");
  const said = lines.find((l) => l.startsWith("fatal:")) ?? lines.at(0);
  const ended = code ?? signal ?? `exit ${String(status)}`;
  return said === undefined ? ended : `${ended}: ${said}`;
}

function runGit(
  cwd: string,
  args: readonly string[],
): Readonly<Result.Result<string, string>> {
  return Result.try({
    try: () =>
      execFileSync("git", args, {
        cwd,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: MAX_BUFFER,
      }),
    catch: gitFailure,
  });
}

/** For a probe, where failing is an answer ("no such commit"). */
const git = (cwd: string, args: readonly string[]): string | undefined =>
  Result.getOrUndefined(runGit(cwd, args));

/** `ref` as a commit, its merge-base with HEAD when the clone has one. */
function baseOf(
  cwd: string,
  ref: string,
): { readonly base: string; readonly via: "merge-base" | "ref" } | undefined {
  const commit = git(cwd, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${ref}^{commit}`,
  ])?.trim();
  if (commit === undefined) return undefined;
  const mergeBase = git(cwd, ["merge-base", commit, "HEAD"])?.trim();
  return mergeBase === undefined
    ? { base: commit, via: "ref" }
    : { base: mergeBase, via: "merge-base" };
}

const nulList = (out: string): readonly string[] =>
  out.split("\0").filter((p) => p !== "");

/** The mode git gives a commit held in a tree: a submodule. */
const GITLINK = "160000";

/**
 * `git diff --raw -z` as paths: each change is `:<old mode> <new mode> …`, then
 * the path (one, with `--no-renames`). Unreadable output is a failure, not an
 * empty list.
 */
export function parseRaw(
  out: string,
): Readonly<Result.Result<readonly ChangedPath[], string>> {
  return Result.all(
    chunk(nulList(out), 2).map(([meta, path = ""]) =>
      meta.startsWith(":") && path !== ""
        ? Result.succeed({ kind: kindOf(meta.slice(1).split(" ")), path })
        : Result.fail(`unexpected output at "${meta}"`),
    ),
  );
}

/** A tree when either mode is a submodule's: added, bumped, removed or replaced. */
const kindOf = (fields: readonly string[]): ChangedPath["kind"] =>
  fields.slice(0, 2).includes(GITLINK) ? "tree" : "file";

/** `ls-files --others` lists a nested repository as `nested/`, never its files. */
const untrackedPath = (p: string): ChangedPath =>
  p.endsWith("/")
    ? { kind: "tree", path: p.slice(0, -1) }
    : { kind: "file", path: p };

/** `--ignore-submodules=none` overrules the user's config, which can hide them. */
const DIFF = [
  "diff",
  "--raw",
  "--no-renames",
  "--ignore-submodules=none",
  "-z",
];

/**
 * Root-relative paths: the diff to the working tree, plus untracked files. Both
 * listings must succeed: a dropped one would skip tests that should run.
 */
const changedPaths = (
  root: string,
  base: string,
): Readonly<Result.Result<readonly ChangedPath[], string>> =>
  Result.gen(function* () {
    const diff = yield* Result.mapError(
      Result.flatMap(runGit(root, [...DIFF, base]), parseRaw),
      (why) => `git diff against ${base} failed: ${why}`,
    );
    const untracked = yield* Result.mapError(
      runGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]),
      (why) => `git ls-files --others failed: ${why}`,
    );
    return uniqueBy(
      [...diff, ...nulList(untracked).map(untrackedPath)],
      ({ kind, path }) => `${kind} ${path}`,
    );
  });

/** Every path through `rel`; a folder above the cwd (`..`) is `""`. */
const relativeTo = (
  paths: readonly ChangedPath[],
  rel: (p: string) => string,
): readonly ChangedPath[] =>
  paths.map(({ kind, path }) => {
    const p = rel(path);
    const above = p.split("/").every((part) => part === "..");
    return { kind, path: above ? "" : p };
  });

/**
 * Files changed between `ref`'s merge-base with HEAD and the WORKING TREE:
 * committed, staged, unstaged, and untracked (not ignored). Renames count as
 * both paths. With no merge-base (a shallow clone, such as a CI checkout of a
 * pull request's merge commit), the ref itself is the base — for a merge commit
 * that is exactly the pull request's change, and elsewhere it can only add
 * files, never drop one. Paths come back relative to the REAL cwd.
 */
export function changedSince(
  cwd: string,
  ref: string,
): Readonly<ChangedResult> {
  const found = Result.gen(function* () {
    const top = yield* Result.mapError(
      runGit(cwd, ["rev-parse", "--show-toplevel"]),
      (why) => `no git repository to read at ${cwd}: ${why}`,
    );
    const root = top.trim();
    const base = baseOf(cwd, ref);
    if (base === undefined) {
      const hint = `In a shallow clone, fetch it first (git fetch origin ${ref}).`;
      return yield* Result.fail(`unknown ref. ${hint}`);
    }
    const paths = yield* changedPaths(root, base.base);
    const real = realpathSync(cwd);
    const rel = (p: string): string => posixRelative(real, join(root, p));
    return {
      ...base,
      changed: sortBy(relativeTo(paths, rel), (c) => c.path),
      workflowsGlob: `${rel(".github/workflows")}/**`,
    };
  });
  return Result.mapError(found, (why) => `--changed=${ref}: ${why}`);
}

// ---------------------------------------------------------------------------
// Bare `--changed`: the facts `decideBase` needs, and the fetch it may ask for
// ---------------------------------------------------------------------------

function readEvent(path: string | undefined): unknown {
  if (path === undefined) return undefined;
  try {
    const payload: unknown = JSON.parse(readFileSync(path, "utf-8"));
    return payload;
  } catch {
    return undefined;
  }
}

function ciFacts(env: Readonly<NodeJS.ProcessEnv>): CiFacts {
  if (env["GITHUB_ACTIONS"] === "true") {
    return {
      provider: "github",
      event: env["GITHUB_EVENT_NAME"],
      prBase: prBaseFromEvent(readEvent(env["GITHUB_EVENT_PATH"])),
      baseRef: env["GITHUB_BASE_REF"],
    };
  }
  const ci = env["CI"];
  const onCi = ci !== undefined && ci !== "" && ci !== "false" && ci !== "0";
  return onCi ? { provider: "other" } : { provider: "none" };
}

function hasCommit(cwd: string, ref: string): boolean {
  return (
    git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !==
    undefined
  );
}

const DEFAULT_BRANCHES = ["origin/HEAD", "origin/main", "origin/master"];

/** Where this run is: the CI provider and event, and the local default branch. */
export function readBaseFacts(
  cwd: string,
  env: Readonly<NodeJS.ProcessEnv>,
): BaseFacts {
  return {
    ci: ciFacts(env),
    defaultBranch: DEFAULT_BRANCHES.find((b) => hasCommit(cwd, b)),
  };
}

/**
 * Make a decided base present: a shallow CI checkout does not carry the pull
 * request's base commit, so it is fetched from origin. A base that is still
 * missing turns the decision into "everything runs", with the reason.
 */
export function ensureBase(cwd: string, d: BaseDecision): BaseDecision {
  if (d.kind === "all" || hasCommit(cwd, d.ref)) return d;
  if (d.fetch !== undefined)
    git(cwd, ["fetch", "--no-tags", "--depth=1", "origin", d.fetch]);
  return hasCommit(cwd, d.ref)
    ? d
    : everythingRuns(`${d.why}: not in this clone and could not be fetched`);
}
