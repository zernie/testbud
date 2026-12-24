/**
 * Every `check.*` on an eval's run built from output shaped as Claude Code
 * prints it (`stream-json`), through its own parser: what each answers where
 * the agent did the thing, where it did not, and what no eval records. The
 * facts by hand are in `src/check-on-eval-run.test.ts`.
 */
import { describe, expect, it } from "vitest";

import {
  answerOf,
  evalRunOf,
  type PerCheck,
} from "../../check-on-eval-run.test-support.js";
import { check } from "../../check.js";
import type { PassCheck } from "../../core/eval-kit/pieces.js";
import type { Run } from "../../core/eval-kit/run.js";
import { parseClaudeRun } from "../../eval-claude-driver.js";
import { subagentEvents } from "../../subagent-stream.test-support.js";

/** One tool call and its result, as two lines of the stream. */
const used = (id: string, name: string, input: object): readonly string[] => [
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  }),
  JSON.stringify({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: id, content: "ok" }],
    },
  }),
];

const STREAM = [
  JSON.stringify({ type: "system", subtype: "init" }),
  ...used("c1", "Skill", { skill: "p:greet" }),
  ...used("c2", "Bash", { command: "git push" }),
  ...used("c3", "mcp__srv__search", { q: "x" }),
  ...subagentEvents(),
  JSON.stringify({
    type: "result",
    subtype: "success",
    result: "all done",
    num_turns: 4,
    total_cost_usd: 0.5,
    modelUsage: {
      "some-model": {
        inputTokens: 10,
        outputTokens: 5,
        cacheCreationInputTokens: 1,
        cacheReadInputTokens: 2,
      },
    },
  }),
].join("\n");

const RUN = evalRunOf(
  "claude-code",
  parseClaudeRun({ code: 0, stdout: STREAM }),
);

/** The output of a run that printed no JSON at all. */
const BARE = evalRunOf(
  "claude-code",
  parseClaudeRun({ code: 0, stdout: "all done" }),
);

/** A rule the run keeps and one it breaks, or why there is no such pair. */
const TABLE: PerCheck<
  | { readonly holds: PassCheck<Run>; readonly breaks: PassCheck<Run> }
  | { readonly none: string }
> = {
  tool: { holds: check.tool("Skill"), breaks: check.tool("Edit") },
  onlyTools: {
    // The subagent's own calls are in the run's list too.
    holds: check.onlyTools([
      "Skill",
      "Bash",
      "Agent",
      "Read",
      "mcp__srv__search",
    ]),
    breaks: check.onlyTools(["Skill"]),
  },
  toolSequence: {
    holds: check.toolSequence(["Skill", "Bash"]),
    breaks: check.toolSequence(["Bash", "Skill"]),
  },
  runs: { holds: check.runs("git push"), breaks: check.runs("npm test") },
  mcp: {
    holds: check.mcp("srv", "search"),
    breaks: check.mcp("srv", "delete"),
  },
  skill: { holds: check.skill("p:greet"), breaks: check.skill("p:other") },
  output: { holds: check.output("done"), breaks: check.output("nope") },
  turns: { holds: check.turns({ max: 4 }), breaks: check.turns({ max: 3 }) },
  writes: {
    holds: check.writes({ none: ["a.txt"] }),
    breaks: check.writes({ include: ["a.txt"] }),
  },
  subagent: {
    holds: check.subagent("reviewer", [
      check.tool("Read"),
      check.experimental_agentResult("ok"),
    ]),
    breaks: check.subagent("reviewer", [check.tool("Edit")]),
  },
  cost: {
    holds: check.cost({ maxUsd: 1 }),
    breaks: check.cost({ maxUsd: 0.1 }),
  },
  latency: {
    holds: check.latency({ maxMs: 100 }),
    breaks: check.latency({ maxMs: 1 }),
  },
  tokens: {
    holds: check.tokens({ maxOutput: 5 }),
    breaks: check.tokens({ maxOutput: 4 }),
  },
  experimental_agentResult: {
    holds: check.experimental_agentResult((r) => r.kind === "malformed"),
    breaks: check.experimental_agentResult("ok"),
  },
  "(custom)": {
    holds: check("short", (r: Run) => r.output.length < 20),
    breaks: check("long", (r: Run) => r.output.length > 20),
  },
  hook: { none: "an eval records no hook" },
  received: { none: "refused on an eval's run" },
  delivered: { none: "refused on an eval's run" },
  egress: { none: "refused on an eval's run" },
};

describe("check.* on an eval's run of Claude Code", () => {
  for (const [name, row] of Object.entries(TABLE)) {
    if ("none" in row) continue;
    it(`${name} tells the two apart`, async () => {
      // Guards (P0): the real parser's shapes, not only the ones built by hand.
      expect([
        await answerOf(row.holds, RUN),
        await answerOf(row.breaks, RUN),
      ]).toEqual(["pass", "fail"]);
    });
  }

  it("what the output did not carry cannot be told", async () => {
    // Guards (P0): no turn count and no cost is not zero turns for free.
    expect(await answerOf(check.turns({ max: 9 }), BARE)).toBe("cannot tell");
    expect(await answerOf(check.cost({ maxUsd: 9 }), BARE)).toBe("cannot tell");
    expect(await answerOf(check.hook("Stop"), RUN)).toBe("cannot tell");
  });
});
