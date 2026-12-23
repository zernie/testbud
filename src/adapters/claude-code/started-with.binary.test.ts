/**
 * What the real `claude` says it started with, for the flags testbud passes,
 * against the scripted mock model (no key, no cost). The rule in
 * `../../core/started-with.ts` compares this line with the request, so what
 * the line holds is pinned on the binary, not on a written stream.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect } from "vitest";

import { askedStart, startLoss } from "../../core/started-with.js";
import type { RunRequest } from "../../core/eval-kit/run.js";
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
function started(said: Partial<AgentRunArgs>): StartedWith {
  const cwd = mkdtempSync(join(tmpdir(), "started-with-"));
  try {
    const args: AgentRunArgs = {
      task: "say ok",
      cwd,
      model: "claude-sonnet-5-5",
      timeoutMs: 60_000,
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

/** Why a run asking for `tools` is lost on the real binary, or undefined. */
function lossOn(tools: readonly string[]): string | undefined {
  const request: RunRequest = { prompt: "p", tools, allowedTools: [] };
  const value = started({ availableTools: tools, allowedTools: [] });
  return startLoss(
    { experimental_startedWith: { state: "reported", value } },
    askedStart(request, runDefaultsOf(claudeCodeLiveDriver)),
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
