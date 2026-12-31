/**
 * What a subagent returned, over transcripts shaped as Claude Code 2.1.357
 * writes them. That the binary writes these shapes: `./run-report.real-agent.test.ts`.
 */
import { describe, expect, it } from "vitest";

import { seal } from "../../core/future.js";
import { check } from "../../check.js";
import type { Trace } from "../../core/eval-driver.js";
import { parseClaudeRun } from "../../eval-claude-driver.js";
import {
  SUBAGENT_RETURN,
  backgroundStream,
  foregroundStream,
  subagentEvents,
  subagentStream,
} from "../../subagent-stream.test-support.js";

const returnsOf = (stdout: string) =>
  parseClaudeRun({ code: 0, stdout }).subagents.map((s) => ({
    output: s.output,
    captured: s.outputNotCaptured === undefined,
  }));

const REPORT = {
  status: "completed",
  summary: SUBAGENT_RETURN,
  summary_is_report: true,
};

/** A return as the CLI frames it for the parent model. */
const FRAMED = {
  content: `[Subagent hand-back] The report follows:\n  Found one defect.\nagentId: a1 (use SendMessage)\n<usage>tool_uses: 1</usage>`,
};
const own = (...texts: readonly string[]) => ({
  status: "completed",
  content: texts.map((text) => ({ type: "text", text })),
});

describe("subagentReturn", () => {
  it("reads the subagent's own words, not the frame around them", () => {
    // Guards (P0): a judge never grades the harness's words as the subagent's.
    expect(returnsOf(foregroundStream(FRAMED, own(SUBAGENT_RETURN)))).toEqual([
      { output: SUBAGENT_RETURN, captured: true },
    ]);
  });

  it("reads the dispatch's result in the foreground, the report in the background", () => {
    const whole = [{ output: SUBAGENT_RETURN, captured: true }];
    // Guards: a foreground return is read where it always was.
    expect(returnsOf(subagentStream())).toEqual(whole);
    // Guards (P0): the launch receipt is never the return.
    expect(returnsOf(backgroundStream(REPORT))).toEqual(whole);
  });

  const LOST: readonly [string, string][] = [
    ["no notification", backgroundStream(undefined)],
    ["stopped", backgroundStream({ status: "stopped", summary: "review" })],
    ["failed", backgroundStream({ status: "failed", summary: "API error" })],
    [
      "finished without text",
      backgroundStream({ status: "completed", summary: "review" }),
    ],
    ["framed, with no words beside it", foregroundStream(FRAMED)],
    ["foreground, without text", foregroundStream(FRAMED, own())],
    [
      "an error of the harness",
      foregroundStream({ content: "API error", is_error: true }, "Error: API"),
    ],
    ["no result of the dispatch", subagentEvents().slice(0, 1).join("\n")],
  ];
  for (const [name, stdout] of LOST)
    it(`says the return was not captured: ${name}`, () => {
      // Guards (P0): neither the receipt nor the description stands in for it.
      expect(returnsOf(stdout)).toEqual([{ output: "", captured: false }]);
    });
});

describe("check.subagent over a background subagent", () => {
  const traceOf = (stdout: string): Trace => {
    const run = parseClaudeRun({ code: 0, stdout });
    return seal<Trace>({
      toolCalls: run.toolCalls,
      hooks: run.hooks,
      output: run.output,
      replies: run.replies,
      modelRequests: [],
      turns: 1,
      subagents: run.subagents,
      file: () => null,
    });
  };
  const verdictOf = (stdout: string) =>
    check
      .subagent("reviewer", [check.output("testbud:ok")])
      .eval(traceOf(stdout)).verdict;

  it("matches the report, and cannot tell when there is none", () => {
    expect(verdictOf(backgroundStream(REPORT))).toBe("pass");
    // Guards: a return nobody captured is not a return that broke the rule.
    expect(verdictOf(backgroundStream(undefined))).toBe("unknown");
  });
});
