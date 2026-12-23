/** One real `claude -p` run against a local model endpoint, spawned the way an eval's is. */
import { spawn } from "node:child_process";

import type { AgentRunArgs, RunOut } from "../../core/eval-driver.js";
import {
  buildAgentArgs,
  closedRun,
  resolveSpawnEnv,
} from "../../eval-agent-spawn.js";
import { claudeCodeRuntime } from "./runtime.js";

/** One `claude -p` run against `baseUrl`, the way `spawnAgent` starts it. */
export function runAgainst(baseUrl: string, a: AgentRunArgs): Promise<RunOut> {
  return new Promise<RunOut>((done) => {
    const env = {
      ...resolveSpawnEnv(a, process.env),
      ...claudeCodeRuntime.wireMock(baseUrl).env,
    };
    // testbud:free-tier — `wireMock` points the binary at the caller's scripted model.
    const child = spawn(claudeCodeRuntime.agentBinary, buildAgentArgs(a), {
      cwd: a.cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("close", (code, signal) => {
      done(closedRun({ code, signal, timedOut: false, stdout, stderr }));
    });
  });
}
