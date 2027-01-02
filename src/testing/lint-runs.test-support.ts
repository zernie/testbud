/**
 * Lays down the repositories of `lint-cases.test-support.ts` and asks two builds
 * the same questions in each. Every build gets a copy of its own, so nothing one
 * writes is there for the other.
 */
import {
  execFile,
  fork,
  spawnSync,
  type ChildProcess,
} from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import * as Schema from "effect/Schema";
import { range } from "remeda";

import { cleanupTmpDir, makeTmpDir } from "../core/tmp-root.js";
import {
  saidIn,
  type Answer,
  type Asked,
  type Printed,
  type Repo,
  type Said,
} from "./compare-lint.test-support.js";
import { pathsOf, type Ask, type Trial } from "./lint-cases.test-support.js";
import type { Job } from "./lint-worker.test-support.js";

const exec = promisify(execFile);

const WORKER = join(import.meta.dirname, "lint-worker.test-support.ts");

/** One build, loaded: it answers one command at a time. */
interface Build {
  readonly cli: string;
  readonly env: Readonly<Record<string, string>>;
  readonly child: ChildProcess;
  /** Never resolves; rejects when the build's process ends by itself. */
  readonly death: Promise<never>;
}

const readPrinted = Schema.decodeUnknownSync(
  Schema.Struct({ exit: Schema.Number, out: Schema.String }),
);

/** The next message of a build, or the error that it is gone. */
async function heard({ child, death }: Build): Promise<unknown> {
  const said: readonly unknown[] = await Promise.race([
    once(child, "message"),
    death,
  ]);
  return said[0];
}

/** Load the build whose `dist/cli.js` is given. Nothing of the caller's reaches it. */
async function load(cli: string, home: string): Promise<Build> {
  const main = join(dirname(cli), "cli-main.js");
  if (!existsSync(main)) throw new Error(`no built testbud there: ${main}`);
  const env = { PATH: process.env.PATH ?? "", HOME: home, NO_COLOR: "1" };
  const child = fork(WORKER, [main], {
    env,
    execArgv: ["--experimental-strip-types", "--no-warnings"],
  });
  const death = once(child, "exit").then(([code]: readonly unknown[]) => {
    throw new Error(`${main} stopped with ${String(code)}`);
  });
  const build = { cli, env, child, death };
  await heard(build);
  return build;
}

async function printed(build: Build, job: Job): Promise<Printed> {
  build.child.send(job);
  return readPrinted(await heard(build));
}

async function layDown(at: string, { of, config }: Trial): Promise<void> {
  const files = {
    ...of.files,
    ".testbudrc.json": JSON.stringify(config, null, 2),
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(at, path)), { recursive: true });
    await writeFile(join(at, path), text);
  }
  for (const [path, target] of Object.entries(of.links ?? {})) {
    await mkdir(dirname(join(at, path)), { recursive: true });
    await symlink(target, join(at, path));
  }
  await exec("git", ["init", "-q"], { cwd: at });
  await exec("git", ["add", "-A"], { cwd: at });
}

const ON_GITHUB = { GITHUB_ACTIONS: "true" };

async function lintIn(
  build: Build,
  cwd: string,
  args: readonly string[],
): Promise<Answer> {
  const argv = ["lint", ...args];
  const report = await printed(build, {
    cwd,
    argv: [...argv, "--json"],
    env: {},
  });
  return {
    by: "lint",
    report,
    annotated: await printed(build, { cwd, argv, env: ON_GITHUB }),
  };
}

/** The edit hook ends its own process, so it gets one. */
function edited({ cli, env }: Build, at: string, file: string): Printed {
  const input = { cwd: at, tool_input: { file_path: join(at, file) } };
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [cli, "hook-runtime", "refs"],
    { cwd: at, env, input: JSON.stringify(input), encoding: "utf8" },
  );
  return { exit: status ?? -1, out: stdout + stderr };
}

/** Every way the question names its file; one for a question that names none. */
const waysOf = (ask: Ask, folder: string): readonly string[] =>
  ask.by === "lint-named"
    ? [ask.file, `./${ask.file}`, join(folder, ask.file)]
    : [""];

/** One build's answers to one question, a fact list per way to name the file. */
async function answersOf(
  build: Build,
  repo: Repo,
  { ask, cwd }: { readonly ask: Ask; readonly cwd: string },
): Promise<readonly Said[]> {
  const { at } = repo;
  const folder = join(at, cwd);
  if (ask.by === "edit-hook")
    return [
      saidIn(
        { by: ask.by, said: ask.files.map((f) => edited(build, at, f)) },
        repo,
      ),
    ];
  const said: Said[] = [];
  for (const way of waysOf(ask, folder)) {
    const args = ask.by === "lint" ? ask.args : [way];
    said.push(saidIn(await lintIn(build, folder, args), repo));
  }
  return said;
}

/** Two builds, each loaded once, and a folder to work in. */
interface Lane {
  readonly old: Build;
  readonly new: Build;
  readonly tmp: string;
}

async function asked(
  lane: Lane,
  trial: Trial,
  name: string,
): Promise<readonly Asked[]> {
  const [a, b] = [join(lane.tmp, `${name}-old`), join(lane.tmp, `${name}-new`)];
  await layDown(a, trial);
  await cp(a, b, { recursive: true, verbatimSymlinks: true });
  const cwd = trial.of.cwd ?? "";
  const files = pathsOf(trial.of);
  const all: Asked[] = [];
  for (const ask of trial.asks) {
    const [before, after] = await Promise.all([
      answersOf(lane.old, { at: a, files }, { ask, cwd }),
      answersOf(lane.new, { at: b, files }, { ask, cwd }),
    ]);
    const answers = waysOf(ask, "<repo>").flatMap((as, n) => {
      const [old, now] = [before[n], after[n]];
      return old && now ? [{ as, old, new: now }] : [];
    });
    all.push({ trial, ask, answers });
  }
  await rm(a, { recursive: true });
  await rm(b, { recursive: true });
  return all;
}

/** How many pairs of builds work side by side: each pair is two programs. */
const LANES = 2;

/** Ask the builds `old` and `now` (each a `dist/cli.js`) every question of `trials`. */
export async function askBoth(
  trials: readonly Trial[],
  { old, now }: { readonly old: string; readonly now: string },
): Promise<readonly Asked[]> {
  const tmp = makeTmpDir("compare-lint");
  const builds: Build[] = [];
  const loaded = async (cli: string): Promise<Build> => {
    const build = await load(resolve(cli), tmp);
    builds.push(build);
    return build;
  };
  const lane = async (of: number): Promise<readonly Asked[]> => {
    const own: Lane = { old: await loaded(old), new: await loaded(now), tmp };
    const all: Asked[] = [];
    for (const [n, trial] of trials.entries())
      if (n % LANES === of) all.push(...(await asked(own, trial, String(n))));
    return all;
  };
  try {
    return (await Promise.all(range(0, LANES).map(lane))).flat();
  } finally {
    builds.forEach(({ child, death }) => {
      death.catch(() => undefined);
      child.kill();
    });
    cleanupTmpDir(tmp);
  }
}
