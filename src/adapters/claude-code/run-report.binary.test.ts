/**
 * What an eval reads of a run that starts a subagent, on the real binary and a
 * scripted model: its answer and its tokens. The parser's own cases are in
 * `src/eval-claude-driver.test.ts`; this pins the stream they are cut from.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect } from "vitest";

import type { RunOut } from "../../core/eval-driver.js";
import { claudeRunLoss } from "../../eval-run-loss.js";
import { parseClaudeRun } from "../../eval-claude-driver.js";
import { startMock } from "../../mock-model.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { runAgainst } from "./run-against.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

/** The run of an agent that starts one subagent, then says `then` in order. */
async function delegating(
  background: boolean,
  then: readonly string[],
): Promise<RunOut> {
  const mock = await startMock([
    {
      tool: "Agent",
      input: {
        description: "help",
        prompt: "say hi",
        subagent_type: "general-purpose",
        run_in_background: background,
      },
    },
    ...then.map((text) => ({ text })),
  ]);
  const cwd = mkdtempSync(join(tmpdir(), "run-report-"));
  try {
    return await runAgainst(mock.url, {
      task: "delegate",
      cwd,
      model: "claude-sonnet-5-5",
      allowedTools: ["Agent"],
      timeoutMs: 120_000,
    });
  } finally {
    mock.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

const gate = testWithBinary(claudeCodeRuntime.agentBinary);
/** The input tokens the scripted model reports for every request it answers. */
const PER_REQUEST = 10;

describe("a real run that starts a subagent", () => {
  const CASES: readonly [string, boolean, readonly string[], number][] = [
    // The agent and its subagent each answer while the other works, then the
    // agent answers again: four requests.
    ["background", true, ["working", "working", "LAST"], 4],
    ["foreground", false, ["working", "LAST"], 3],
  ];
  for (const [name, background, then, requests] of CASES)
    gate(
      `in the ${name}: the last answer, and every agent's tokens`,
      async () => {
        const out = await delegating(background, then);
        expect(claudeRunLoss(out)).toBeNull();
        const run = parseClaudeRun(out);
        // Guards (P0): the answer the run ends with, on the shipped binary.
        expect(run.output).toBe("LAST");
        // Guards (P0): the subagent's requests are in the count.
        expect(run.usage.tokens).toMatchObject({
          state: "reported",
          value: { input: requests * PER_REQUEST },
        });
        // Guards (P0): the subagent's own text, never the launch receipt
        // nor the frame the CLI writes around it for the parent model. A CLI
        // that gives a background subagent's text nowhere (2.1.187) must be
        // read as "not captured", never as an empty answer.
        const given = !background || out.stdout.includes("summary_is_report");
        expect(run.subagents).toMatchObject([
          given ? { output: "working" } : { output: "", outputNotCaptured: {} },
        ]);
      },
    );
});
