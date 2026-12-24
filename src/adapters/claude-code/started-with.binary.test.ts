/**
 * What the real `claude` says it started with, for the flags testbud passes,
 * against the scripted mock model (no key, no cost). The rule in
 * `../../core/started-with.ts` compares this line with the request, so what
 * the line holds is pinned on the binary, not on a written stream.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { partition } from "remeda";
import { describe, expect } from "vitest";

import { askedStart, startLoss } from "../../core/started-with.js";
import type { PlannedRequest } from "../../core/eval-kit/planned-request.js";
import type { StartedWith } from "../../core/eval-driver.js";
import { buildAgentArgs, resolveSpawnEnv } from "../../eval-agent-spawn.js";
import type { AgentRunArgs } from "../../eval.js";
import { claudeCodeLiveDriver } from "../../eval.js";
import { runDefaultsOf } from "../../core/live-driver.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";
import { startedWithOf } from "./started-with.js";

/** Nothing listens here, so the init line is printed and no model is called. */
const NO_MODEL = "http://127.0.0.1:9";

/** What `claude` prints it started with, for `said` in a home of its own. */
function started(
  said: Partial<AgentRunArgs>,
  settings: { readonly project?: object; readonly run?: object } = {},
): StartedWith {
  const cwd = mkdtempSync(join(tmpdir(), "started-with-"));
  const settingsFile = join(cwd, "run-settings.json");
  mkdirSync(join(cwd, ".claude"));
  writeFileSync(
    join(cwd, ".claude", "settings.json"),
    JSON.stringify(settings.project ?? {}),
  );
  writeFileSync(settingsFile, JSON.stringify(settings.run ?? {}));
  try {
    const args: AgentRunArgs = {
      task: "say ok",
      cwd,
      model: "claude-sonnet-5-5",
      timeoutMs: 60_000,
      settingsFile,
      ...said,
    };
    const { stdout } = spawnSync(
      claudeCodeRuntime.agentBinary,
      buildAgentArgs(args),
      {
        cwd,
        encoding: "utf8",
        timeout: 20_000,
        killSignal: "SIGKILL",
        env: {
          ...resolveSpawnEnv(args, process.env),
          ...claudeCodeRuntime.wireMock(NO_MODEL).env,
          HOME: cwd,
          CLAUDE_CONFIG_DIR: join(cwd, ".claude-home"),
          CLAUDE_CODE_MAX_RETRIES: "0",
        },
      },
    );
    const said_ = startedWithOf(stdout);
    if (said_.state !== "reported") throw new Error(`no init line: ${stdout}`);
    return said_.value;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const DEFAULTS = runDefaultsOf(claudeCodeLiveDriver);

/** Why a run asking for `tools` is lost on the real binary, or undefined. */
function lossOn(tools: readonly string[]): string | undefined {
  const request: PlannedRequest = { prompt: "p", tools, allowedTools: [] };
  const value = started({ availableTools: tools, allowedTools: [] });
  return startLoss(
    { experimental_startedWith: { state: "reported", value } },
    askedStart(request, DEFAULTS),
  )?.why;
}

// Guards: testbud#984: where CI requires claude, a missing one fails by name.
const gate = testWithBinary(claudeCodeRuntime.agentBinary);

describe("the tools the real claude starts with", () => {
  gate("approving a tool leaves every other one in place", () => {
    // Guards (P1, #1401): `allowedTools` alone never limits the run.
    const { tools } = started({ allowedTools: ["Read"] });
    expect(tools).toEqual(expect.arrayContaining(["Read", "Bash", "Write"]));
  });

  gate("tools limits the run to the names it lists, an alias included", () => {
    // Guards: silent on correct, so a clean run is never lost to the harness's own spelling.
    expect(lossOn(["Read", "Bash", "Agent"])).toBeUndefined();
    expect(lossOn([])).toBeUndefined();
  });

  gate("a name the CLI drops loses the run", () => {
    // Guards (P1, #1401): the CLI starts such a run without the tool, exit 0.
    expect(lossOn(["Read", "Bsah"])).toMatch(/Bsah/);
  });
});

const PLAN = { permissions: { defaultMode: "plan" } };

describe("the permission mode the real claude starts in", () => {
  gate("is its default when nobody names one", () => {
    // Guards: silent on correct: a plain run is never lost to the harness's own default.
    expect(started({}).permissionMode).toBe("default");
  });

  gate("is the one the run's settings name, with no flag beside them", () => {
    // Guards (P1, #1402): testbud's own flag replaced the mode a request's settings asked for.
    expect(started({}, { run: PLAN }).permissionMode).toBe("plan");
  });

  gate("is the project's when nobody names one, which loses the run", () => {
    const value = started({}, { project: PLAN });
    const request = {
      permissionMode: "default",
      permissionModeBy: "harness",
    } as const;
    const loss = startLoss(
      { experimental_startedWith: { state: "reported", value } },
      askedStart(request, DEFAULTS),
    );
    // Guards (P1, #1402): a project's own mode is refused, never silently measured.
    expect(loss?.why).toMatch(/State permissionMode/);
  });

  gate("is each word a request may name, reported as the adapter says", () => {
    const by = DEFAULTS.permissionMode;
    if (by?.kind !== "passed") throw new Error("claude declares its modes");
    // The CLI refuses to bypass permissions as root, so that word is not run here.
    const modes = Object.keys(by.reportedAs).filter(
      (mode) => mode !== "bypassPermissions",
    );
    const help = spawnSync(claudeCodeRuntime.agentBinary, ["--help"], {
      encoding: "utf8",
    }).stdout;
    const [offered, refused] = partition(modes, (m) => help.includes(`"${m}"`));
    const start = (permissionMode: string) =>
      started({ permissionMode }, { project: PLAN }).permissionMode;
    // Guards (#1402): a word the CLI reports under another name would lose every run that names it.
    expect(offered).toContain("plan");
    expect(offered.map((mode) => [mode, start(mode)])).toEqual(
      offered.map((mode) => [mode, by.reportedAs[mode]]),
    );
    // Guards: a word this CLI does not have yet (`manual` on 2.1.187) stops the run, never starts it in another mode.
    for (const mode of refused)
      expect(() => start(mode)).toThrow("no init line");
  });
});
