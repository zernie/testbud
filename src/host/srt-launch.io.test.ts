/**
 * Who stops a confined run, through the REAL srt CLI: testbud's timeout, a
 * terminal Ctrl-C to the caller's group, a signal to the caller alone, the
 * in-sandbox deadline after the caller is SIGKILLed, and what happens to a
 * background child once the command has exited. Each hook leaves `sleep`
 * processes with a duration no other test uses, and the test counts how many
 * are still alive.
 *
 * The job-group launcher (the macOS one) is also run under plain bash, so
 * its own mechanics are held on Linux too.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { closeSync, constants, existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, test } from "vitest";

import { launchArgv } from "../core/srt-launch.js";
import { makeTmpDir } from "../core/tmp-root.js";
import { locateSrt, runSrt, runSrtSync, type SrtRun } from "./srt.io.js";

const where = locateSrt();
const cli = where.kind === "found" ? where.cli : "";
const SRT_IO = join(import.meta.dirname, "srt.io.ts");

let sleeps = 0;

/** A duration no other test's `sleep` has, so a count sees only this test's. */
function uniqueSleep(): number {
  sleeps += 1;
  return 40_000 + (process.pid % 1000) * 50 + sleeps;
}

/** How many `sleep <secs>` processes are alive. */
function alive(secs: number): number {
  const r = spawnSync("pgrep", ["-f", `^sleep ${String(secs)}$`], {
    encoding: "utf-8",
  });
  return r.stdout.split("\n").filter((l) => l.trim() !== "").length;
}

/** The processes of `sleep <secs>` with their parents and groups, for a failure message. */
function survivors(secs: number): string {
  const r = spawnSync("ps", ["-axo", "pid,ppid,pgid,etime,command"], {
    encoding: "utf-8",
  });
  const left = r.stdout
    .split("\n")
    .filter((l) => l.includes(`sleep ${String(secs)}`));
  return ["still running:", ...left].join("\n");
}

/** Kill what a test left (a documented survivor), so the next run starts clean. */
function reap(secs: number): void {
  spawnSync("pkill", ["-KILL", "-f", `^sleep ${String(secs)}$`]);
}

async function until(pred: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return true;
    await delay(50);
  }
  return pred();
}

function runOf(command: string, timeoutMs: number): SrtRun {
  const root = makeTmpDir("srt-stop");
  const work = join(root, "work");
  mkdirSync(work);
  return {
    cli,
    command,
    stdin: "",
    startDir: work,
    writable: [work],
    denyWrite: [],
    ioDir: join(root, "io"),
    env: {},
    path: process.env.PATH ?? "",
    secretHomes: [join(root, "home")],
    harnessSecrets: [],
    timeoutMs,
  };
}

/** A hook that forks a background sleeper, says it is ready, then sleeps. */
function hangingHook(secs: number): string {
  return `sleep ${String(secs)} & touch ready; sleep ${String(secs)}`;
}

describe.skipIf(where.kind !== "found")(
  "a timeout is testbud's own fact",
  () => {
    test("sync: timed out, and nothing is left once it returns", async () => {
      const secs = uniqueSleep();
      const r = runSrtSync(runOf(hangingHook(secs), 1500));
      // Guards: srt exits 0 on SIGTERM; only testbud's timer can say "timed out".
      expect(r.timedOut).toBe(true);
      expect(await until(() => alive(secs) === 0, 1000)).toBe(true);
    });

    test("async: timed out, and nothing is left once it returns", async () => {
      const secs = uniqueSleep();
      const r = await runSrt(runOf(hangingHook(secs), 1500));
      expect(r.timedOut).toBe(true);
      expect(await until(() => alive(secs) === 0, 1000)).toBe(true);
    });

    test("aborting a running sandbox stops its tree without a timeout", async () => {
      const secs = uniqueSleep();
      const run = runOf(hangingHook(secs), 15_000);
      const controller = new AbortController();
      const result = runSrt(run, controller.signal);
      try {
        const ready = await until(
          () => existsSync(join(run.startDir, "ready")),
          5000,
        );
        expect(ready, "the confined hook never started").toBe(true);
        const cancelled = Date.now();
        controller.abort();
        expect(await result).toMatchObject({ launched: true, timedOut: false });
        expect(Date.now() - cancelled).toBeLessThan(5000);
        expect(await until(() => alive(secs) === 0, 1000)).toBe(true);
      } finally {
        controller.abort();
        reap(secs);
      }
    });

    test("a run that ends in time is not timed out", async () => {
      const r = await runSrt(runOf("exit 2", 30_000));
      expect(r).toMatchObject({ launched: true, status: 2, timedOut: false });
    });
  },
);

/** A node process, in its own group, that runs one confined hook through testbud. */
function driver(mode: "sync" | "async", run: SrtRun): ChildProcess {
  const code = `import { runSrt, runSrtSync } from ${JSON.stringify(SRT_IO)};
const run = ${JSON.stringify(run)};
const r = ${mode === "sync" ? "runSrtSync(run)" : "await runSrt(run)"};
console.log(JSON.stringify(r));`;
  return spawn(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", code],
    { detached: true, stdio: "ignore", cwd: import.meta.dirname },
  );
}

/** Start a driver and wait until its hook is running. */
async function started(
  mode: "sync" | "async",
  timeoutMs: number,
): Promise<{ readonly child: ChildProcess; readonly secs: number }> {
  const secs = uniqueSleep();
  const run = runOf(hangingHook(secs), timeoutMs);
  const child = driver(mode, run);
  const ready = await until(
    () => existsSync(join(run.startDir, "ready")),
    20_000,
  );
  expect(ready, "the confined hook never started").toBe(true);
  return { child, secs };
}

function groupOf(child: ChildProcess): number {
  if (child.pid === undefined) throw new Error("the driver did not start");
  return child.pid;
}

describe.skipIf(where.kind !== "found")("the caller is signalled", () => {
  test.each(["sync", "async"] as const)(
    "%s: Ctrl-C to the caller's group leaves nothing after 1 s",
    async (mode) => {
      const { child, secs } = await started(mode, 60_000);
      process.kill(-groupOf(child), "SIGINT");
      // Guards: srt is never detached, so the terminal's SIGINT reaches it.
      const gone = await until(() => alive(secs) === 0, 1000);
      expect(gone, gone ? "" : survivors(secs)).toBe(true);
    },
  );

  test("async: SIGTERM to the caller alone leaves nothing after 1 s", async () => {
    const { child, secs } = await started("async", 60_000);
    process.kill(groupOf(child), "SIGTERM");
    // Guards: the in-flight registry passes the signal on to every srt child.
    expect(await until(() => alive(secs) === 0, 1000)).toBe(true);
  });

  test("a SIGKILLed caller leaves nothing once the deadline passes", async () => {
    const { child, secs } = await started("sync", 2000);
    process.kill(groupOf(child), "SIGKILL");
    // Guards: no handler can run in a SIGKILLed process; the in-sandbox
    // deadline (timeout + 1 s) is what stops the hook.
    expect(await until(() => alive(secs) === 0, 6000)).toBe(true);
  });
});

describe.skipIf(where.kind !== "found")("after the command exits", () => {
  test("a background child in its group goes with the run", async () => {
    const secs = uniqueSleep();
    const r = runSrtSync(runOf(`sleep ${String(secs)} & exit 0`, 30_000));
    expect(r.status).toBe(0);
    expect(await until(() => alive(secs) === 0, 1000)).toBe(true);
  });

  test("a setsid escaper: killed on Linux, the documented survivor on macOS", async () => {
    const secs = uniqueSleep();
    const escape =
      process.platform === "darwin"
        ? `perl -e 'use POSIX; setsid(); exec "sleep", "${String(secs)}"' >/dev/null 2>&1 &`
        : `setsid sleep ${String(secs)} >/dev/null 2>&1 &`;
    runSrtSync(runOf(`${escape} sleep 0.3; exit 0`, 30_000));
    const left = (await until(() => alive(secs) === 0, 1000)) ? 0 : 1;
    reap(secs);
    // Guards: the pid namespace contains everything on Linux; macOS has none,
    // and `processes: "may-outlive"` says so.
    expect(left).toBe(process.platform === "darwin" ? 1 : 0);
  });
});

/**
 * Run the job-group launcher and send it SIGINT between the two steps "start
 * the command" and "write its group id". The group id file is a pipe with no
 * reader, which holds the launcher at that write until the signal is sent.
 */
async function interruptAtStart(
  env: Readonly<Record<string, string>> & { readonly VIG_SRT_PGID: string },
  running: () => boolean,
): Promise<void> {
  const [shell = "", ...args] = launchArgv("job-group");
  spawnSync("mkfifo", [env.VIG_SRT_PGID]);
  const child = spawn(shell, args, { env, stdio: "ignore" });
  const closed = once(child, "close");
  expect(await until(running, 5000), "the command never started").toBe(true);
  child.kill("SIGINT");
  // Non-blocking: a launcher that is already dead never opens the other end.
  const reader = openSync(
    env.VIG_SRT_PGID,
    constants.O_RDONLY | constants.O_NONBLOCK,
  );
  await closed;
  closeSync(reader);
}

describe("the job-group launcher under plain bash", () => {
  const io = makeTmpDir("job-group");
  // The env srt hands the launcher always carries HOME (`srtEnv`); without it,
  // a tool on a macOS runner's PATH prints "$HOME must be set to run brew".
  const env = (cmd: string, deadline: number): Record<string, string> => ({
    PATH: process.env.PATH ?? "",
    HOME: io,
    VIG_SRT_LAUNCHED: join(io, "launched"),
    VIG_SRT_TMP: io,
    VIG_SRT_START: io,
    VIG_SRT_DEADLINE: String(deadline),
    VIG_SRT_PGID: join(io, "job.pgid"),
    VIG_SRT_CMD: cmd,
  });
  const [shell = "", ...args] = launchArgv("job-group");

  test("passes stdin and the exit code through, and prints no job notices", () => {
    const r = spawnSync(shell, args, {
      env: env("cat; exit 7", 30),
      input: "IN",
      encoding: "utf-8",
    });
    expect([r.status, r.stdout, r.stderr]).toEqual([7, "IN", ""]);
  });

  test("a Ctrl-C right after the command starts kills it too", async () => {
    const secs = uniqueSleep();
    const pgid = join(io, "held.pgid");
    await interruptAtStart(
      { ...env(`sleep ${String(secs)}`, 30), VIG_SRT_PGID: pgid },
      () => alive(secs) === 1,
    );
    // Guards: the trap is set before the command starts.
    const gone = await until(() => alive(secs) === 0, 1000);
    reap(secs);
    expect(gone).toBe(true);
  });

  test("a TERM kills the whole job group, even one still starting processes", async () => {
    const secs = uniqueSleep();
    spawnSync(shell, args, {
      env: env(`while :; do sleep ${String(secs)} & sleep 0.01; done`, 30),
      timeout: 500,
      killSignal: "SIGTERM",
    });
    // Guards: the group is killed until it is empty; on macOS one kill misses
    // a process that is being started.
    const gone = await until(() => alive(secs) === 0, 1000);
    const left = gone ? "" : survivors(secs);
    reap(secs);
    expect(left).toBe("");
  });

  test("the deadline kills the job group when nobody else does", async () => {
    const secs = uniqueSleep();
    const r = spawnSync(shell, args, {
      env: env(`sleep ${String(secs)} & sleep ${String(secs)}`, 1),
    });
    expect(r.status).toBe(137);
    expect(await until(() => alive(secs) === 0, 1000)).toBe(true);
  });
});
