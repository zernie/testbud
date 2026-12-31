/**
 * Fetches the whole repositories of `test/real-repos/repos.json` into one
 * folder, each at its commit, several at once and each tried three times.
 *
 * By git, not as a tarball of the commit: GitHub leaves out of a tarball what
 * the repository marks `export-ignore`, and six of these repositories mark
 * their agent files or the folders around them. And git leaves the big files on
 * the server, where a tarball sends them.
 *
 * A file of 1 MB or more is there and empty: no agent reads one, and the
 * folder is kept in a cache.
 *
 * Nothing of a repository runs: a fresh git repository has no hook and no
 * filter, and the user's git config is off.
 */
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { filter, map, pipe } from "remeda";

import { failureText } from "../core/failure-text.js";
import { gitEnv } from "../host/git-env.io.js";

const AT_ONCE = 8;
const RETRIES = 2;
const TIMEOUT_MS = 90_000;
const EMPTIED_FROM = "1m";
const GITHUB = "https://github.com";
/** Where a run keeps them, unless `REAL_REPOS_DIR` says otherwise. CI caches this folder. */
const CACHE = join(".cache", "testbud-real-repos");
const HALF_DONE = ".half-";

/** A commit of a repository. */
export interface Pinned {
  readonly repo: string;
  readonly commit: string;
}

export type Download = Pinned &
  (
    | { readonly kind: "here"; readonly dir: string }
    | { readonly kind: "not-run"; readonly why: string }
  );

const lastLine = (text: string): string => text.trim().replace(/^.*\n/s, "");

/** Runs git in `cwd`; what it printed. */
type Git = (args: readonly string[], input?: string) => Promise<string>;

const gitIn =
  (cwd: string, signal: AbortSignal): Git =>
  (args, input = "") =>
    new Promise((done, fail) => {
      const options = { cwd, env: gitEnv(), signal, maxBuffer: 2 ** 28 };
      const child = execFile("git", [...args], options, (error, out, err) => {
        if (error) fail(new Error(lastLine(err) || error.message));
        else done(out);
      });
      // A git that ends before it reads its input says so by its exit code.
      child.stdin?.on("error", () => undefined).end(input);
    });

/** The files the server kept back for their size, as index lines that make each an empty one. */
async function emptied(git: Git): Promise<string> {
  const objects = await git([
    "rev-list",
    "--objects",
    "--missing=print",
    "FETCH_HEAD",
  ]);
  const missing = new Set(
    objects.split("\n").flatMap((l) => (l.startsWith("?") ? [l.slice(1)] : [])),
  );
  const index = await git(["ls-files", "--stage", "-z"]);
  const empty = await git(["hash-object", "-w", "--stdin"]);
  return pipe(
    index.split("\0"),
    filter((line) => missing.has(line.split(" ")[1] ?? "")),
    map((line) => line.replace(/ \w+ /, ` ${empty.trim()} `)),
    map((line) => `${line}\0`),
  ).join("");
}

const START = ["init", "--quiet", "--template="];

/** The files of the commit, in `dir`, which then is a repository with no commit of its own. */
async function checkOut(
  dir: string,
  { url, commit }: { readonly url: string; readonly commit: string },
  git: Git,
): Promise<void> {
  await git(START);
  const filter = `--filter=blob:limit=${EMPTIED_FROM}`;
  await git([
    "fetch",
    "--quiet",
    "--depth=1",
    "--no-tags",
    filter,
    url,
    commit,
  ]);
  await git(["read-tree", "FETCH_HEAD"]);
  await git(["update-index", "-z", "--index-info"], await emptied(git));
  await git(["checkout-index", "--all", "--force", "--quiet"]);
  // The audit asks git what is ignored; the objects would double the cache.
  rmSync(join(dir, ".git"), { recursive: true, force: true });
  await git(START);
}

/** The folder of the real home, so a test run's throwaway one does not fetch all of it again. */
export const cacheDir = (): string =>
  process.env["REAL_REPOS_DIR"] ??
  join(process.env["TESTBUD_REAL_HOME"] ?? homedir(), CACHE);

/** Where to fetch from and to. */
export interface Route {
  readonly into: string;
  readonly from?: string;
}

const dirName = ({ repo, commit }: Pinned): string =>
  `${repo.replace("/", "__")}@${commit}`;

/** One try. The folder gets its name when it is complete, so a half-done one is never taken for it. */
async function fetchOnce(
  pinned: Pinned,
  { into, from = GITHUB }: Route,
  signal: AbortSignal,
): Promise<string> {
  const dir = join(into, dirName(pinned));
  if (existsSync(dir)) return dir;
  const half = mkdtempSync(join(into, HALF_DONE));
  const url = `${from}/${pinned.repo}`;
  await checkOut(half, { url, commit: pinned.commit }, gitIn(half, signal));
  renameSync(half, dir);
  return dir;
}

const fetched = (
  { repo, commit }: Pinned,
  route: Route,
): Effect.Effect<Download> =>
  Effect.tryPromise({
    try: (signal) => fetchOnce({ repo, commit }, route, signal),
    catch: (e) => new Error(failureText(e)),
  }).pipe(
    Effect.timeout(TIMEOUT_MS),
    Effect.retry({
      times: RETRIES,
      schedule: Schedule.exponential("1 second"),
    }),
    Effect.match({
      onSuccess: (dir): Download => ({ repo, commit, kind: "here", dir }),
      onFailure: (e): Download => ({
        repo,
        commit,
        kind: "not-run",
        why: e.message,
      }),
    }),
  );

/** One repository, beside whatever the folder holds. */
export function downloadOne(pinned: Pinned, route: Route): Promise<Download> {
  mkdirSync(route.into, { recursive: true });
  return Effect.runPromise(fetched(pinned, route));
}

/** Drops what the list no longer names, so a cache restored from an older list does not grow. */
function dropOthers(into: string, wanted: readonly Pinned[]): void {
  const names = new Set(wanted.map(dirName));
  for (const name of readdirSync(into))
    if (!names.has(name)) rmSync(join(into, name), { recursive: true });
}

/** Every repository of `wanted`, each here or not, in the order given. */
export async function downloadAll(
  wanted: readonly Pinned[],
  route: Route,
): Promise<readonly Download[]> {
  mkdirSync(route.into, { recursive: true });
  dropOthers(route.into, wanted);
  const all = Effect.forEach(wanted, (pinned) => fetched(pinned, route), {
    concurrency: AT_ONCE,
  });
  const downloads = await Effect.runPromise(all);
  dropOthers(route.into, wanted);
  return downloads;
}

/** The one line that says too little ran for a verdict, or nothing. */
export function tooFew(downloads: readonly Download[]): readonly string[] {
  const missing = downloads.filter((d) => d.kind === "not-run").length;
  return missing * 4 > downloads.length
    ? [
        `${String(missing)} of ${String(downloads.length)} repositories could not be downloaded, more than a quarter: this run says nothing.`,
      ]
    : [];
}
