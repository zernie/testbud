/**
 * #651 on Claude Code's own stream: a hook the shell never launched (exit
 * 126/127) loses the trial on every placement of the legacy `runEvalWith`,
 * and the arm's later trials never start. Here because the stream is Claude
 * Code's: its init event gates whether hooks are observable at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ContainerAttempt, ContainerHost } from "../../core/container.js";
import type { RunOut } from "../../core/eval-driver.js";
import { lostInReport } from "../../core/eval-report-failures.js";
import type { RunEnv } from "../../core/run-env.js";
import type { ConfineResult, Confiner } from "../../core/confine.js";
import {
  registerAgentSandbox,
  registerAgentVersion,
} from "../../eval-probe-place.js";
import { runEvalWith } from "../../eval.test-support.js";
import { evalHost } from "../../host/workspace-host.io.js";
import { claudeCodeAdapter } from "./adapter.js";

const VERSION = "2.1.300";
/** The init event a stream opens with: this version streams hook events. */
const INIT = JSON.stringify({
  type: "system",
  subtype: "init",
  claude_code_version: VERSION,
});
const RESULT = JSON.stringify({ type: "result", result: "ok", num_turns: 1 });

/** A PreToolUse hook's stream event, exiting `code`, having printed `stdout`. */
const fire = (code: number, stdout = ""): string =>
  JSON.stringify({
    type: "system",
    subtype: "hook_response",
    hook_name: "PreToolUse:Bash",
    hook_event: "PreToolUse",
    exit_code: code,
    stdout,
    output: "sh: 1: jq: not found",
  });
/** A real deny, printed before a later line of the hook exited 127. */
const DENY = JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
  },
});

/** A runner that streams `lines`, counting its calls. */
function streaming(lines: readonly string[]) {
  let calls = 0;
  const run = (): Promise<RunOut> => {
    calls += 1;
    return Promise.resolve({ code: 0, stdout: lines.join("\n") });
  };
  registerAgentVersion(run, () => `${VERSION} (Claude Code)\n`);
  return { run, calls: () => calls };
}

/** One arm whose project registers one PreToolUse hook, `jq .`, run 4 times. */
const hooked = (env: RunEnv) =>
  ({
    name: "hooked",
    env,
    arms: {
      a: {
        project: {
          files: {
            ".claude/settings.json": JSON.stringify({
              hooks: {
                PreToolUse: [
                  {
                    matcher: "Bash",
                    hooks: [{ type: "command", command: "jq ." }],
                  },
                ],
              },
            }),
          },
        },
      },
    },
    task: "do it",
    trials: 4,
    spacingSec: 0,
    concurrency: 1,
    experimental_contextCheck: false,
    measure: () => ({ ok: true }),
  }) as const;

const HOST = hooked({
  kind: "local",
  inherit: "all",
  reason: "unit test: a fake runner",
});

describe("a trial whose hook never launched is lost and stops its arm (#651)", () => {
  it("exit 127 on the host loses trial 1, and no later trial of the arm starts", async () => {
    const runner = streaming([INIT, fire(127), RESULT]);
    const report = await runEvalWith(HOST, runner.run);
    // Guards (P0): the run that measured a harness without its hook is lost, never scored.
    expect(report.arms.a?.runs).toBe(0);
    expect(report.arms.a?.lost?.[0]?.why).toContain("exit 127");
    // Guards: trials 2-4 would be lost the same way, so they never spend.
    expect(runner.calls()).toBe(1);
    // Guards: the report is refused as incomplete.
    expect(lostInReport(report)).toBeDefined();
  });

  it("a declared hook in a run that cannot show hooks is lost, not scored as launched", async () => {
    const runner = streaming([RESULT]);
    const report = await runEvalWith(HOST, runner.run);
    // Guards: no init event, no hook facts: a hook the project declares is "cannot tell".
    expect(report.arms.a?.runs).toBe(0);
    expect(runner.calls()).toBe(1);
  });

  it("a hook that ran (exit 0 or 2) is the harness measured: every trial is scored", async () => {
    const runner = streaming([INIT, fire(0), fire(2), RESULT]);
    const report = await runEvalWith(HOST, runner.run);
    // Guards: foreign work passes: a hook that launched never loses the trial.
    expect(report.arms.a?.runs).toBe(4);
    expect("lost" in (report.arms.a ?? {})).toBe(false);
  });
});

/** Stub the env a run reads: a dummy login, and no model host chosen by the machine running the test. */
function stubRunEnv(): void {
  // A dummy token keeps the container and sandbox paths under test on macOS
  // too, where the login is in the Keychain.
  for (const name of claudeCodeAdapter.runtime.containerImage?.authEnv ?? [])
    vi.stubEnv(name, "test-dummy-token");
  for (const name of [
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
  ])
    vi.stubEnv(name, "");
}

/** `runEvalWith` of the hooked arm in a fake container whose every attempt streamed `lines`. */
async function inContainer(lines: readonly string[]) {
  const runs: unknown[] = [];
  const port: ContainerHost = {
    preflight: () => Promise.resolve({ kind: "ready" }),
    run: (a) => {
      runs.push(a);
      const ran: ContainerAttempt = {
        kind: "ran",
        out: { code: 0, stdout: lines.join("\n") },
      };
      return Promise.resolve(ran);
    },
  };
  const report = await runEvalWith(
    hooked({ kind: "docker" }),
    streaming([]).run,
    {
      ...evalHost,
      engineFingerprint: () => ({ kind: "found", hash: "e1" }),
      container: port,
    },
  );
  return { report, runs };
}

/** `runEvalWith` of the hooked arm in a fake sandbox whose every confined run streamed `lines`. */
async function inSandbox(lines: readonly string[]) {
  let runs = 0;
  const done: ConfineResult = {
    launched: true,
    status: 0,
    signal: null,
    stdout: lines.join("\n"),
    stderr: "",
    filesWritten: [],
    createdDangerous: [],
    timedOut: false,
    egress: [],
  };
  const confiner: Confiner = {
    kind: "usable",
    name: "fake",
    runSync: () => done,
    run: () => {
      runs += 1;
      return Promise.resolve(done);
    },
  };
  const runner = streaming([]);
  registerAgentSandbox(runner.run, {
    facts: () => ({
      availability: { kind: "usable" },
      platform: "linux",
      release: { os: "linux", distro: "ubuntu", root: false },
      expectSandbox: false,
      githubHosted: false,
      inContainer: false,
    }),
    confiner: () => confiner,
    preflight: () => Promise.resolve(undefined),
  });
  const report = await runEvalWith(
    hooked({ kind: "local", inherit: "none" }),
    runner.run,
  );
  return { report, confined: () => runs, direct: runner.calls };
}

describe("in a container or the sandbox, it is the same lost trial (#651)", () => {
  beforeEach(stubRunEnv);
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  for (const code of [126, 127]) {
    it(`exit ${String(code)} in the image loses the trial and stops the arm, never a throw`, async () => {
      const { report, runs } = await inContainer([INIT, fire(code), RESULT]);
      // Guards (P0): an attempt that measured a harness without its hook is lost, not scored.
      expect(report.arms.a?.lost?.[0]?.why).toContain(`exit ${String(code)}`);
      // Guards: its arm's later trials would be lost the same way, so no container starts.
      expect(runs).toHaveLength(1);
    });
  }

  it("a hook that decided before its 127 (a real deny) ran: every attempt is scored", async () => {
    const { report, runs } = await inContainer([INIT, fire(127, DENY), RESULT]);
    // Guards: the container placement reads a hook's launch as every other
    // placement does: a decision wins over the shell's 127.
    expect(report.arms.a?.runs).toBe(4);
    expect(runs).toHaveLength(4);
  });

  it("exit 126 in a confined run loses the trial and stops the arm", async () => {
    const box = await inSandbox([INIT, fire(126), RESULT]);
    // Guards (P0): the sandboxed placement is classified like every other.
    expect(box.report.arms.a?.lost?.[0]?.why).toContain("exit 126");
    // Guards: its arm's later trials would be lost the same way, so none is confined.
    expect(box.confined()).toBe(1);
    expect(box.direct()).toBe(0);
  });
});
