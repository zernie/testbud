/**
 * The macOS backend's process half (src/host/srt.io.ts) through the REAL srt
 * CLI. srt runs on Linux too (over bubblewrap + socat + ripgrep), so these run wherever
 * the probe confines; elsewhere they skip, and the macOS job lists the skip.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { srtProbeScript } from "../core/srt-policy.js";
import {
  locateRipgrep,
  locateSrt,
  probeSrt,
  runSrt,
  runSrtSync,
  type SrtRun,
} from "./srt.io.js";

const where = locateSrt();
const cli = where.kind === "found" ? where.cli : "";
const PATH = process.env.PATH ?? "";
const usable = cli !== "" && probeSrt(cli, PATH).kind === "confined";

// Guards: CI sets TESTBUD_EXPECT_SANDBOX where srt must confine, so a runner
// change that breaks srt fails here by name instead of skipping every
// confined test in silence.
test.runIf(process.env.TESTBUD_EXPECT_SANDBOX === "1")(
  "srt confines on a machine that promises a sandbox",
  () => {
    assert.equal(where.kind, "found");
    assert.ok(usable, "srt is installed but its probe did not confine");
  },
);

function dirs(): { readonly root: string; readonly work: string } {
  const root = mkdtempSync(join(tmpdir(), "testbud-srt-"));
  const work = join(root, "work");
  mkdirSync(work);
  return { root, work };
}

test.skipIf(!usable)(
  "the caller's loader variables reach the command, never srt's own host process",
  () => {
    const { root, work } = dirs();
    // A preload that marks the file system with the pid of whoever loaded it.
    const preload = join(root, "preload.cjs");
    const marks = join(root, "marks");
    mkdirSync(marks);
    writeFileSync(
      preload,
      `require("fs").writeFileSync(${JSON.stringify(marks)} + "/" + process.pid, "")`,
    );
    const r = runSrtSync({
      cli,
      command: 'printf "[%s]" "$NODE_OPTIONS"',
      stdin: "",
      startDir: work,
      writable: [work, marks],
      denyWrite: [],
      ioDir: join(root, "io"),
      env: { NODE_OPTIONS: `--require=${preload}` },
      path: PATH,
      secretHomes: [join(root, "home")],
      harnessSecrets: [],
      timeoutMs: 30_000,
    });
    assert.equal(r.launched, true);
    // Guards: the command inside still gets the caller's NODE_OPTIONS.
    assert.equal(r.stdout, `[--require=${preload}]`);
    // Guards: srt runs on the host, outside the sandbox; a preload a hook can
    // rewrite must never run there (the command is a shell, so no node inside
    // loads it either).
    assert.deepEqual(readdirSync(marks), []);
  },
);

test("locateSrt reports a missing package as a broken install instead of throwing", () => {
  // Guards: srt is a regular dependency, so its absence means the testbud
  // install is broken; the cure is a reinstall, not a separate package.
  const r = locateSrt(() => {
    throw new Error("not found");
  });
  assert.equal(r.kind, "missing");
  const reason = r.kind === "missing" ? r.reason : "";
  assert.match(reason, /install is broken/);
  assert.match(reason, /Reinstall testbud/);
});

test.skipIf(!usable)(
  "a confined command gets stdin, its exit code and no host env",
  () => {
    process.env.VIG_FAKE_SECRET = "leaked";
    try {
      const { root, work } = dirs();
      const r = runSrtSync({
        cli,
        command: 'printf "[%s][%s]" "$VIG_FAKE_SECRET" "$GUARD"; cat; exit 3',
        stdin: "IN",
        startDir: work,
        writable: [work],
        denyWrite: [],
        ioDir: join(root, "io"),
        env: { GUARD: "ok" },
        path: PATH,
        secretHomes: [join(root, "home")],
        harnessSecrets: [],
        timeoutMs: 30_000,
      });
      assert.equal(r.launched, true);
      assert.equal(r.status, 3);
      assert.equal(r.stdout, "[][ok]IN");
    } finally {
      delete process.env.VIG_FAKE_SECRET;
    }
  },
);

test.skipIf(!usable)("the probe FAILS when a wall is missing", () => {
  // Guards: the probe is not green by construction. "outside" is made writable
  // here, so its write-outside check must catch it (exit 11).
  const { root, work } = dirs();
  const fakeHome = join(root, "home");
  mkdirSync(join(fakeHome, ".ssh"), { recursive: true });
  writeFileSync(join(fakeHome, ".ssh", "canary"), "x");
  const outside = join(root, "io");
  const r = runSrtSync({
    cli,
    command: srtProbeScript({ work, fakeHome, outside }),
    stdin: "",
    startDir: work,
    writable: [work],
    denyWrite: [],
    ioDir: outside,
    env: {},
    path: PATH,
    secretHomes: [fakeHome],
    harnessSecrets: [],
    timeoutMs: 30_000,
  });
  assert.equal(r.status, 11);
});

test("srt failing to start reads as not launched", () => {
  // Guards: srt's own failure is told apart from the command's exit 1. A
  // stand-in "cli" that exits 1 before running anything plays srt failing.
  const { root, work } = dirs();
  const fake = join(root, "fake-cli.mjs");
  writeFileSync(fake, "process.exit(1)");
  const r = runSrtSync({
    cli: fake,
    command: "true",
    stdin: "",
    startDir: work,
    writable: [work],
    denyWrite: [],
    ioDir: join(root, "io"),
    env: {},
    path: PATH,
    secretHomes: [join(root, "home")],
    harnessSecrets: [],
    timeoutMs: 30_000,
  });
  assert.equal(r.launched, false);
  assert.equal(r.status, 1);
});

/** One run over `srtCli`; its command is written from the run's own io directory. */
function plainRun(srtCli: string, command: (io: string) => string): SrtRun {
  const { root, work } = dirs();
  const ioDir = join(root, "io");
  return {
    cli: srtCli,
    command: command(ioDir),
    stdin: "",
    startDir: work,
    writable: [work],
    denyWrite: [],
    ioDir,
    env: {},
    path: PATH,
    secretHomes: [join(root, "home")],
    harnessSecrets: [],
    timeoutMs: 30_000,
  };
}

/**
 * A stand-in srt that runs the launch script with no sandbox, so the launch
 * verdict is held on a machine with no srt too. The commands handed to it
 * touch only the seal of their own run. Run it with the `job-group` launcher:
 * the `namespace` one kills every process it can see at its deadline.
 */
function passThroughSrt(): string {
  const file = join(dirs().root, "pass-through.mjs");
  writeFileSync(
    file,
    [
      'import { spawnSync } from "node:child_process";',
      'const [cmd, ...args] = process.argv.slice(process.argv.indexOf("--") + 1);',
      'process.exit(spawnSync(cmd, args, { stdio: "inherit" }).status ?? 1);',
    ].join("\n"),
  );
  return file;
}

/** A run with no sandbox around it, stopped by its own group alone. */
const unconfinedRun = (command: (io: string) => string): SrtRun => ({
  ...plainRun(passThroughSrt(), command),
  launcher: "job-group",
});

const sealIn = (io: string): string => `'${join(io, "launch-seal")}'`;

const TAMPERS: readonly (readonly [string, (io: string) => string])[] = [
  ["deletes the seal", (io) => `rm ${sealIn(io)}`],
  ["writes to the seal", (io) => `printf not-launched > ${sealIn(io)}`],
  [
    // A host that opened the seal by its path after the run would hang here.
    "puts a pipe nobody writes to in the seal's place",
    (io) => `rm ${sealIn(io)} && mkfifo ${sealIn(io)}`,
  ],
];

// Guards: a command that ran always reads as launched, whatever it does to the
// file it can write; before, deleting one turned its run into "the sandbox
// failed before the command started" (#1085).
test.each(TAMPERS)("sync: a command that %s is launched", (_, command) => {
  const r = runSrtSync(unconfinedRun(command));
  assert.deepEqual([r.launched, r.status], [true, 0]);
});

test.each(TAMPERS)(
  "async: a command that %s is launched",
  async (_, command) => {
    const r = await runSrt(unconfinedRun(command));
    assert.deepEqual([r.launched, r.status], [true, 0]);
  },
);

/**
 * What busybox `rm -rf /` amounts to in the io directory: GNU rm refuses `/`,
 * busybox does not, so on Alpine every file the sandbox lets it write is gone.
 */
const wipe = (io: string): string =>
  `find '${io}' -mindepth 1 -delete 2>/dev/null; exit 0`;

test.skipIf(!usable)(
  "a confined command that removes everything in its io directory is launched",
  async () => {
    const sync = plainRun(cli, wipe);
    assert.equal(runSrtSync(sync).launched, true);
    // Guards: the wipe happened, so the verdict was not read off a kept file.
    assert.equal(existsSync(join(sync.ioDir, "launch-seal")), false);
    assert.equal((await runSrt(plainRun(cli, wipe))).launched, true);
  },
);

test("the command finds the seal already empty", () => {
  // Guards: the seal's text is gone before the command starts, so the command
  // cannot put it back and pass its own run off as one that never started.
  const r = runSrtSync(unconfinedRun((io) => `wc -c < ${sealIn(io)}`));
  assert.equal(r.stdout.trim(), "0");
});

test("a start directory that is gone is not a launch", () => {
  // Guards: the seal breaks last, right before the command, so a launch script
  // that failed is never reported as the command's own exit 125.
  const run = unconfinedRun(() => "true");
  const r = runSrtSync({ ...run, startDir: join(run.startDir, "gone") });
  assert.deepEqual([r.launched, r.status], [false, 125]);
});

test.skipIf(process.platform !== "linux")(
  "the namespace launcher refuses to start in the host's own pid namespace",
  () => {
    // Guards: its deadline is `kill -KILL -1`, which there kills every process
    // of the user. The `sleep` that fails keeps this test harmless without the
    // guard: the kill comes only after a sleep that ended well.
    const bin = join(dirs().root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "sleep"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const r = runSrtSync({
      ...plainRun(passThroughSrt(), () => "true"),
      launcher: "namespace",
      path: `${bin}:${PATH}`,
    });
    assert.deepEqual([r.launched, r.status], [false, 125]);
    assert.match(r.stderr, /no process namespace of its own/);
  },
);

test("each run gets its own seal", () => {
  // Guards: nothing one run learned can answer for another.
  const stopped = join(dirs().root, "stopped.mjs");
  writeFileSync(stopped, "process.exit(1)");
  const seal = (): string => {
    const run = plainRun(stopped, () => "true");
    assert.equal(runSrtSync(run).launched, false);
    return readFileSync(join(run.ioDir, "launch-seal"), "utf-8");
  };
  assert.notEqual(seal(), seal());
});

test("srt scans with testbud's pinned ripgrep, not the PATH's", () => {
  const rg = locateRipgrep();
  // Guards: @vscode/ripgrep ships a binary for both CI platforms, so srt's
  // Linux scan never depends on a ripgrep the machine may lack.
  assert.ok(rg !== undefined && existsSync(rg), String(rg));
  assert.equal(
    locateRipgrep(() => {
      throw new Error("no package");
    }),
    undefined,
  );
});

/** A node client that prints CONNECTED, or REFUSED:<code>, for one Unix socket. */
const UNIX_CLIENT = [
  "const s = require('net').connect(process.argv[1]);",
  "s.on('connect', () => { process.stdout.write('CONNECTED'); process.exit(0); });",
  "s.on('error', (e) => { process.stdout.write('REFUSED:' + e.code); process.exit(0); });",
].join(" ");

test.skipIf(!usable)(
  "a confined command cannot connect to a Unix socket listening on the host",
  async () => {
    // A short root: macOS caps a socket path at 104 bytes.
    const root = mkdtempSync(join(tmpdir(), "vs-"));
    const work = join(root, "w");
    mkdirSync(work);
    // A listening AF_UNIX socket outside the writable dirs, like docker.sock
    // or SSH_AUTH_SOCK: the kernel accepts a connect into its backlog even
    // while this process is blocked in runSrtSync.
    const sock = join(root, "s");
    const server = createServer();
    await new Promise<void>((done) => server.listen(sock, done));
    try {
      const r = runSrtSync({
        cli,
        command: `node -e "${UNIX_CLIENT}" '${sock}'`,
        stdin: "",
        startDir: work,
        writable: [work],
        denyWrite: [],
        ioDir: join(root, "io"),
        env: {},
        path: PATH,
        secretHomes: [join(root, "home")],
        harnessSecrets: [],
        timeoutMs: 30_000,
      });
      assert.equal(r.launched, true);
      // Guards: a socket on the host is a door out of the sandbox (a docker
      // daemon or an SSH agent acts with the user's rights). If this reads
      // CONNECTED, the confinement has a hole: fix the policy, never this test.
      assert.notEqual(
        r.stdout,
        "CONNECTED",
        "the sandbox reached a host Unix socket",
      );
      // Guards: the client ran and was refused, so a client that never
      // started cannot pass as a refusal.
      assert.match(r.stdout, /^REFUSED:/);
    } finally {
      await new Promise<void>((done) =>
        server.close(() => {
          done();
        }),
      );
    }
  },
);
