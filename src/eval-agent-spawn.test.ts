/**
 * Tests for the eval tier's agent spawn (src/eval-agent-spawn.ts): the
 * `claude` argv, how a finished or unstarted child reads as a run, the
 * scrubbed env and throwaway HOME a trial runs with. No model.
 */
import { test } from "vitest";
import type { Termination } from "./core/confinement.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

import {
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  symlinkSync,
  lstatSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import type { Known } from "./core/future.js";
import { lossScope } from "./core/run-loss.js";
import { startLossOf } from "./core/start-failure.js";
import { delimiter, join } from "node:path";

import {
  runOutOfChild,
  ephemeralRunEnv,
  seedEphemeralHome,
  resolveSpawnEnv,
  SUBAGENT_WAIT_ENV_VAR,
  EVAL_RUNTIME,
  closedRun,
  buildAgentArgs,
  localTrialEnv,
} from "./eval-agent-spawn.js";
import { makeTmpDir, cleanupTmpDir } from "./core/test-utils.js";
// The built-in runner's half of #527 and #1285: `runChild` kills the agent's
// group on the signal or the deadline; this is how its result reads as a run.
test("runOutOfChild: an exit keeps its code; a kill is -1 and names its signal; only the deadline is a timeout", () => {
  const ran = (termination: Known<Termination>) =>
    runOutOfChild({ kind: "ran", termination, stdout: "o", stderr: "e" });
  // Guards (#416): a run a signal ended is never a clean exit 0.
  assert.deepEqual(ran({ kind: "exited", code: 3 }), {
    code: 3,
    stdout: "o",
    stderr: "e",
  });
  // Guards (#527): a cancelled run is not a timeout, so it is not charged its cap.
  assert.deepEqual(ran({ kind: "signalled", signal: "SIGKILL" }), {
    code: -1,
    stdout: "o",
    stderr: "e",
    signal: "SIGKILL",
  });
  assert.deepEqual(ran({ kind: "timed-out", afterMs: 5 }), {
    code: -1,
    stdout: "o",
    stderr: "e",
    signal: "SIGKILL",
    timedOut: true,
  });
});

test("runOutOfChild: an agent binary that never started throws with its path and code, never an exit", () => {
  assert.throws(
    () =>
      runOutOfChild({
        kind: "not-started",
        binary: "/no/claude",
        code: "ENOENT",
        message: "spawn /no/claude ENOENT",
      }),
    /the agent binary \/no\/claude could not start \(ENOENT\)/,
  );
});

test("runOutOfChild: a spawn that failed carries its code, so its reach is the code's", () => {
  const scopes = ["ENOENT", "EACCES", "E2BIG", "EAGAIN"].map((code) => {
    try {
      runOutOfChild({
        kind: "not-started",
        binary: "/no/claude",
        code,
        message: `spawn /no/claude ${code}`,
      });
      return "returned";
    } catch (e) {
      const loss = startLossOf(e);
      return loss === undefined ? "untyped" : lossScope(loss);
    }
  });
  // Guards (P0): a missing or unrunnable binary stops the eval, one case's
  // prompt too long to pass stops its case, a passing resource limit stops
  // nothing else.
  assert.deepEqual(scopes, ["eval", "eval", "case", "run"]);
});

test("closedRun: a signal is not a clean exit, and the timeout is named", () => {
  const killed = closedRun({
    code: null,
    signal: "SIGKILL",
    timedOut: true,
    stdout: "",
    stderr: "",
  });
  assert.equal(killed.code, -1);
  assert.equal(killed.signal, "SIGKILL");
  assert.equal(killed.timedOut, true);
  const exited = closedRun({
    code: 0,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "",
  });
  assert.equal(exited.code, 0);
  assert.equal(exited.signal, undefined);
  assert.equal(exited.timedOut, undefined);
});

test("buildAgentArgs hands the per-run cap to the CLI only when there is one", () => {
  const base = {
    task: "t",
    cwd: "/tmp/x",
    model: "haiku",
    allowedTools: [],
    timeoutMs: 1000,
  };
  const args = buildAgentArgs({ ...base, maxBudgetUsd: 0.25 });
  assert.equal(args[args.indexOf("--max-budget-usd") + 1], "0.25");
  assert.equal(buildAgentArgs(base).includes("--max-budget-usd"), false);
});

test("buildAgentArgs: a no-tool run (the judge turn) has no tool, no MCP server of its own and no edit-accepting mode", () => {
  const base = {
    task: "t",
    cwd: "/tmp/x",
    model: "haiku",
    allowedTools: ["Read", "Edit"],
    timeoutMs: 1000,
  };
  const args = buildAgentArgs({ ...base, experimental_noTools: true });
  const after = (flag: string): string[] =>
    args.flatMap((v, i) => (v === flag ? [args[i + 1] ?? ""] : []));
  // Guards (P0): `--tools ""` is Claude Code's "no built-in tool exists", stronger than an empty allowlist.
  assert.deepEqual(after("--tools"), [""]);
  // Guards (P0): the eval's acceptEdits would let an injected instruction edit the tree; dontAsk denies.
  assert.deepEqual(after("--permission-mode"), ["dontAsk"]);
  assert.equal(args.includes("acceptEdits"), false);
  // Guards: no MCP server from any config file joins the turn.
  // eslint-disable-next-line local/no-rule-ids -- a Claude Code CLI flag that contains the words of a rule id, not the rule
  assert.equal(args.includes("--strict-mcp-config"), true);
  // Guards: a tool list beside the flag approves nothing.
  assert.equal(args.includes("--allowedTools"), false);
  // Guards (P1, #1402): an ordinary run names no mode, so nothing replaces the one its settings say.
  const plain = buildAgentArgs(base);
  assert.equal(plain.includes("--tools"), false);
  assert.equal(plain.includes("--permission-mode"), false);
  // Guards: a mode somebody named reaches the CLI.
  const named = buildAgentArgs({ ...base, permissionMode: "plan" });
  assert.equal(named[named.indexOf("--permission-mode") + 1], "plan");
  assert.equal(plain.includes("--allowedTools"), true);
});

// The claude CLI flag, spelled out: the test pins the contract with the CLI,
// not testbud' own constant.
// eslint-disable-next-line local/no-rule-ids -- a Claude Code CLI flag that contains the words of a rule id, not the rule
const HOOK_EVENTS_FLAG_LITERAL = "--include-hook-events";

test("buildAgentArgs asks claude for hook events, so trace.hooks is not empty by omission", () => {
  const args = buildAgentArgs({
    task: "t",
    cwd: "/tmp/x",
    model: "haiku",
    allowedTools: [],
    timeoutMs: 1000,
  });
  // Guards: without the flag the stream carries no hook_response events, so
  // every eval trial reports `hooks: []` whatever its hooks did (#770).
  assert.equal(args.includes(HOOK_EVENTS_FLAG_LITERAL), true);
});

test("buildAgentArgs loads each extension dir and the settings file beside the copy", () => {
  const args = buildAgentArgs({
    task: "t",
    cwd: "/tmp/x",
    model: "haiku",
    allowedTools: [],
    timeoutMs: 1000,
    pluginDirs: ["/run/ext/0", "/run/ext/1"],
    settingsFile: "/run/settings.json",
  });
  const after = (flag: string): string[] =>
    args.flatMap((v, i) => (v === flag ? [args[i + 1] ?? ""] : []));
  // Guards: one --plugin-dir per extension, none dropped.
  assert.deepEqual(after("--plugin-dir"), ["/run/ext/0", "/run/ext/1"]);
  // Guards: the settings file is passed by its own path, not the copy's.
  assert.deepEqual(after("--settings"), ["/run/settings.json"]);
  // Guards: no extension and no settings: neither flag.
  const bare = buildAgentArgs({
    task: "t",
    cwd: "/tmp/x",
    model: "haiku",
    allowedTools: [],
    timeoutMs: 1000,
  });
  assert.equal(bare.includes("--plugin-dir"), false);
  assert.equal(bare.includes("--settings"), false);
});

// --- ephemeral run environment (opt-in, default OFF) -----------------------

test("ephemeralRunEnv sets a fresh HOME/TMPDIR and passes the auth allowlist", () => {
  const env = ephemeralRunEnv(
    {
      HOME: "/Users/real",
      TMPDIR: "/var/real-tmp",
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      TERM: "xterm",
      ANTHROPIC_API_KEY: "sk-real",
      ANTHROPIC_BASE_URL: "https://api.anthropic.com",
      ANTHROPIC_AUTH_TOKEN: "oauth-tok",
      CLAUDE_CONFIG_DIR: "/Users/real/.claude",
    },
    { home: "/tmp/ephemeral-home", runtime: EVAL_RUNTIME },
  );
  // Fresh HOME + TMPDIR, NOT the real ones.
  assert.equal(env.HOME, "/tmp/ephemeral-home");
  assert.equal(env.TMPDIR, "/tmp/ephemeral-home");
  // Runtime essentials survive.
  assert.equal(env.PATH, "/usr/bin:/bin");
  assert.equal(env.LANG, "en_US.UTF-8");
  assert.equal(env.LC_ALL, "en_US.UTF-8"); // LC_* prefix
  assert.equal(env.TERM, "xterm");
  // Auth survives — the real `claude` CLI must still authenticate.
  assert.equal(env.ANTHROPIC_API_KEY, "sk-real");
  assert.equal(env.ANTHROPIC_BASE_URL, "https://api.anthropic.com");
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, "oauth-tok");
  // Not auth: it points the child at the REAL config dir, which the throwaway
  // HOME exists to hide. The harness declares its auth by name, not by prefix.
  assert.equal(env.CLAUDE_CONFIG_DIR, undefined);
});

test("ephemeralRunEnv DROPS git/ssh/aws-secret and other non-allowlisted vars", () => {
  const env = ephemeralRunEnv(
    {
      PATH: "/bin",
      ANTHROPIC_API_KEY: "sk-real",
      // Secret-shaped / escape-the-CWD vars that must NOT leak into a run.
      GIT_AUTHOR_NAME: "real",
      GIT_SSH_COMMAND: "ssh -i ~/.ssh/id_rsa",
      GH_TOKEN: "ghp_secret",
      SSH_AUTH_SOCK: "/run/ssh-agent.sock",
      AWS_ACCESS_KEY_ID: "AKIA...",
      AWS_SECRET_ACCESS_KEY: "secret",
      NPM_TOKEN: "npm_secret",
      SOME_RANDOM_SECRET: "x",
    },
    { home: "/tmp/h", runtime: EVAL_RUNTIME },
  );
  // Auth + runtime kept...
  assert.equal(env.PATH, "/bin");
  assert.equal(env.ANTHROPIC_API_KEY, "sk-real");
  // ...everything secret-shaped dropped.
  for (const k of [
    "GIT_AUTHOR_NAME",
    "GIT_SSH_COMMAND",
    "GH_TOKEN",
    "SSH_AUTH_SOCK",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "NPM_TOKEN",
    "SOME_RANDOM_SECRET",
  ]) {
    assert.equal(env[k], undefined, `${k} must be dropped`);
  }
});

test("ephemeralRunEnv keeps the opts.allow extras (e.g. TESTBUD_*)", () => {
  const env = ephemeralRunEnv(
    {
      PATH: "/bin",
      TESTBUD_INTERCEPT_TOOLS: "Bash",
      TESTBUD_OTHER: "y",
      NOT_ALLOWED: "z",
    },
    {
      home: "/tmp/h",
      allow: ["TESTBUD_INTERCEPT_TOOLS", "TESTBUD_OTHER"],
      runtime: EVAL_RUNTIME,
    },
  );
  assert.equal(env.TESTBUD_INTERCEPT_TOOLS, "Bash");
  assert.equal(env.TESTBUD_OTHER, "y");
  // An extra NOT in the allow list is still dropped.
  assert.equal(env.NOT_ALLOWED, undefined);
});

test("ephemeralRunEnv ignores undefined values in the base env", () => {
  const env = ephemeralRunEnv(
    { PATH: "/bin", ANTHROPIC_API_KEY: undefined },
    { home: "/tmp/h", runtime: EVAL_RUNTIME },
  );
  assert.equal(env.PATH, "/bin");
  assert.equal("ANTHROPIC_API_KEY" in env, false);
});

/** The default runtime's kept login files: what its throwaway HOME is seeded with. */
const KEEP = EVAL_RUNTIME.runEnv?.keepHomeFiles ?? [];

// eslint-disable-next-line local/no-harness-names -- the default runtime's login file, the one seedEphemeralHome copies
const AUTH_REL = join(".claude", ".credentials.json");

/** A login file in the harness's format, with obviously fake values. */
const LOGIN = (expiresAt: number): string =>
  JSON.stringify({
    claudeAiOauth: {
      accessToken: "fake-access",
      refreshToken: "fake-refresh",
      expiresAt,
      scopes: ["user:inference"],
    },
    mcpOAuth: { other: "fake-other" },
  });

test("seedEphemeralHome copies the auth login into the fresh HOME without its refresh token", async () => {
  const realHome = makeTmpDir();
  const fakeHome = makeTmpDir();
  try {
    // Lay down a credential file under the real HOME (parent dir nested).
    mkdirSync(join(realHome, ".claude"), { recursive: true });
    writeFileSync(
      join(realHome, ".claude", ".credentials.json"),
      LOGIN(Date.now() + 3_600_000),
    );

    await seedEphemeralHome(fakeHome, realHome, { keep: KEEP });

    const dest = join(fakeHome, ".claude", ".credentials.json");
    const copied = readFileSync(dest, "utf-8");
    // Guards: the run can use the access token ...
    assert.ok(copied.includes("fake-access"));
    // Guards: ... but never mint new ones, or reach the other logins.
    assert.ok(!copied.includes("fake-refresh"));
    assert.ok(!copied.includes("fake-other"));
    // Guards: the copy is the owner's alone.
    assert.equal(statSync(dest).mode & 0o777, 0o600);
  } finally {
    cleanupTmpDir(realHome);
    cleanupTmpDir(fakeHome);
  }
});

test("seedEphemeralHome leaves out a login that has expired", async () => {
  const realHome = makeTmpDir();
  const fakeHome = makeTmpDir();
  try {
    mkdirSync(join(realHome, AUTH_REL, ".."), { recursive: true });
    writeFileSync(join(realHome, AUTH_REL), LOGIN(1));
    await seedEphemeralHome(fakeHome, realHome, { keep: KEEP, nowMs: 10 });
    // Guards: an expired login is not copied (the run fails at its first
    // request, and the check before trial 1 refused it with the cure).
    assert.equal(existsSync(join(fakeHome, AUTH_REL)), false);
  } finally {
    cleanupTmpDir(realHome);
    cleanupTmpDir(fakeHome);
  }
});

test("seedEphemeralHome copies the DATA of a symlinked credential, never the link", async () => {
  // Guards: a credential kept as a symlink (dotfiles, a secret manager) must not
  // be recreated as a link in the throwaway HOME, or the run writes through it
  // into the real file.
  const realHome = makeTmpDir();
  const fakeHome = makeTmpDir();
  const vault = makeTmpDir();
  try {
    writeFileSync(join(vault, "creds.json"), "{tok:1}");
    mkdirSync(join(realHome, ".agent"), { recursive: true });
    symlinkSync(
      join(vault, "creds.json"),
      join(realHome, ".agent", "creds.json"),
    );

    await seedEphemeralHome(fakeHome, realHome, {
      keep: [".agent/creds.json"],
    });

    const dest = join(fakeHome, ".agent", "creds.json");
    assert.equal(lstatSync(dest).isSymbolicLink(), false);
    assert.equal(readFileSync(dest, "utf-8"), "{tok:1}");
    writeFileSync(dest, "overwritten by the run");
    assert.equal(readFileSync(join(vault, "creds.json"), "utf-8"), "{tok:1}");
  } finally {
    cleanupTmpDir(realHome);
    cleanupTmpDir(fakeHome);
    cleanupTmpDir(vault);
  }
});

test("seedEphemeralHome skips silently when the credential file is absent", async () => {
  const realHome = makeTmpDir(); // no .claude/.credentials.json
  const fakeHome = makeTmpDir();
  try {
    await seedEphemeralHome(fakeHome, realHome, { keep: KEEP }); // must not throw
    assert.equal(
      existsSync(join(fakeHome, ".claude", ".credentials.json")),
      false,
    );
  } finally {
    cleanupTmpDir(realHome);
    cleanupTmpDir(fakeHome);
  }
});

test("seedEphemeralHome does NOT carry .gitconfig/.ssh even when present", async () => {
  const realHome = makeTmpDir();
  const fakeHome = makeTmpDir();
  try {
    // The credential is carried; the secret-shaped files must NOT be.
    mkdirSync(join(realHome, ".claude"), { recursive: true });
    writeFileSync(
      join(realHome, ".claude", ".credentials.json"),
      LOGIN(Date.now() + 3_600_000),
    );
    writeFileSync(join(realHome, ".gitconfig"), "[user] name = real");
    mkdirSync(join(realHome, ".ssh"), { recursive: true });
    writeFileSync(join(realHome, ".ssh", "id_rsa"), "PRIVATE KEY");

    await seedEphemeralHome(fakeHome, realHome, { keep: KEEP });

    assert.equal(
      existsSync(join(fakeHome, ".claude", ".credentials.json")),
      true,
    );
    assert.equal(existsSync(join(fakeHome, ".gitconfig")), false);
    assert.equal(existsSync(join(fakeHome, ".ssh", "id_rsa")), false);
  } finally {
    cleanupTmpDir(realHome);
    cleanupTmpDir(fakeHome);
  }
});

// The security-critical env resolution behind an ephemeral env — the one line that
// actually drops the host environment — lives in `resolveSpawnEnv` (extracted
// from the v8-ignored real-spawn path so it's testable). These two tests pin the
// DECISION (pure) and the BEHAVIOUR (a real child honours the scrub).
test("resolveSpawnEnv: replaceEnv replaces (drops base), default overlays", () => {
  const base = { SECRET: "leak", PATH: "/bin", HOME: "/real" };
  // replaceEnv → EXACTLY the scrubbed env; the base (incl. SECRET) is dropped.
  const scrubbed = { PATH: "/bin", HOME: "/tmp/throwaway" };
  assert.deepEqual(
    resolveSpawnEnv({ env: scrubbed, replaceEnv: true, timeoutMs: 1 }, base),
    { PATH: "/bin", HOME: "/tmp/throwaway", [SUBAGENT_WAIT_ENV_VAR]: "1" },
  );
  // default (overlay) → base merged under the overlay (the pre-ephemeral path).
  const overlay = resolveSpawnEnv(
    { env: { X: "1" }, replaceEnv: false, timeoutMs: 1 },
    base,
  );
  assert.equal(overlay.SECRET, "leak");
  assert.equal(overlay.X, "1");
});

test("resolveSpawnEnv: the harness waits for background subagents as long as the run may take", () => {
  const ambient = { [SUBAGENT_WAIT_ENV_VAR]: "3000" };
  for (const replaceEnv of [true, false]) {
    const env = resolveSpawnEnv(
      { env: ambient, replaceEnv, timeoutMs: 240_000.5 },
      ambient,
    );
    // Guards (P0): neither the shell nor the eval's env can shorten the wait
    // below the run's own limit, so no run is answered without its helpers.
    assert.equal(env[SUBAGENT_WAIT_ENV_VAR], "240001");
  }
});

test("resolveSpawnEnv: a REAL subprocess honours the scrub (secret gone, HOME redirected, ~/.ssh unreachable)", () => {
  const realHome = mkdtempSync(join(tmpdir(), "vig-realhome-"));
  const throwaway = mkdtempSync(join(tmpdir(), "vig-throwaway-"));
  try {
    // Plant a secret in the 'real' env and a private key under the real HOME.
    mkdirSync(join(realHome, ".ssh"), { recursive: true });
    writeFileSync(join(realHome, ".ssh", "id_rsa"), "PRIVATE-KEY");
    const base = {
      ...process.env,
      HOME: realHome,
      VIG_PROBE_SECRET: "leak-me",
    };
    const scrubbed = ephemeralRunEnv(base, {
      home: throwaway,
      runtime: EVAL_RUNTIME,
    });
    const env = resolveSpawnEnv(
      { env: scrubbed, replaceEnv: true, timeoutMs: 1 },
      base,
    );
    // A real node child reports what it can actually see with that env.
    const probe =
      "const fs=require('fs'),p=require('path');" +
      "process.stdout.write(JSON.stringify({" +
      "secret: process.env.VIG_PROBE_SECRET ?? null," +
      "home: process.env.HOME," +
      "sshReadable: fs.existsSync(p.join(process.env.HOME||'','.ssh','id_rsa'))" +
      "}))";
    const out = spawnSync(process.execPath, ["-e", probe], {
      env,
      encoding: "utf8",
    });
    const seen = JSON.parse(out.stdout) as {
      secret: string | null;
      home: string;
      sshReadable: boolean;
    };
    assert.equal(seen.secret, null, "planted secret must be scrubbed");
    assert.equal(seen.home, throwaway, "HOME must be the throwaway dir");
    assert.equal(
      seen.sshReadable,
      false,
      "HOME redirection must make the real ~/.ssh unreachable",
    );
  } finally {
    rmSync(realHome, { recursive: true, force: true });
    rmSync(throwaway, { recursive: true, force: true });
  }
});

test("localTrialEnv: a throwaway HOME holds the seed's files, and the overlay reaches the run", async () => {
  const home = makeTmpDir("seeded-home");
  try {
    const { env, replaceEnv } = await localTrialEnv(
      {
        kind: "local",
        inherit: "none",
        home: { kind: "files", files: { ".a/b.txt": "hi" } },
      },
      {
        runtime: {},
        home,
        overlay: { KNOB: "1" },
        stubBin: undefined,
        parentEnv: { SECRET: "s" },
      },
    );
    // Guards: a seeded file is where the agent's HOME says, its folders made.
    assert.equal(readFileSync(join(home, ".a", "b.txt"), "utf-8"), "hi");
    assert.equal(env?.KNOB, "1");
    // Guards: the run's env replaces this process's, so nothing else leaks in.
    assert.equal(replaceEnv, true);
    assert.equal(env?.SECRET, undefined);
  } finally {
    cleanupTmpDir(home);
  }
});

test("localTrialEnv: the stub folder comes first on PATH, and alone when there is none", async () => {
  const pathOf = async (parentEnv: Record<string, string>) => {
    const { env } = await localTrialEnv(
      { kind: "local", inherit: "all", reason: "unit test" },
      {
        runtime: {},
        home: "/h",
        overlay: undefined,
        stubBin: "/stubs",
        parentEnv,
      },
    );
    return env?.PATH;
  };
  // Guards: a stubbed command is found before the machine's own.
  assert.equal(await pathOf({ PATH: "/bin" }), `/stubs${delimiter}/bin`);
  assert.equal(await pathOf({}), "/stubs");
});
