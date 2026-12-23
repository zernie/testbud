/**
 * Every `check.*` on an eval's run built from output shaped as Codex prints it
 * (`codex exec --json`), through its own parser: what each answers where the
 * agent did the thing, where it did not, and which facts Codex does not print.
 * The facts by hand are in `src/check-on-eval-run.test.ts`.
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
import { parseCodexEvalRun } from "./eval.js";

const command = (text: string): object => ({
  type: "command_execution",
  command: text,
  aggregated_output: "ok",
  exit_code: 0,
  status: "completed",
});

const ITEMS: readonly object[] = [
  command("sed -n 1,80p .codex/skills/greet/SKILL.md"),
  command("git push"),
  // As `McpToolCallItem` of @openai/codex-sdk 0.180.0 declares it.
  {
    type: "mcp_tool_call",
    server: "srv",
    tool: "search",
    arguments: { q: "x" },
    result: { content: [], structured_content: null },
    status: "completed",
  },
  { type: "agent_message", text: "all done" },
];

const RUN = evalRunOf(
  "codex",
  parseCodexEvalRun({
    stdout: [
      { type: "thread.started", thread_id: "t" },
      { type: "turn.started" },
      ...ITEMS.map((item, i) => ({
        type: "item.completed",
        item: { id: `item_${String(i)}`, ...item },
      })),
      {
        type: "turn.completed",
        usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 5 },
      },
    ]
      .map((e) => JSON.stringify(e))
      .join("\n"),
  }),
);

/** A rule the run keeps and one it breaks; or a rule Codex's output cannot answer. */
const TABLE: PerCheck<
  | { readonly holds: PassCheck<Run>; readonly breaks: PassCheck<Run> }
  | { readonly cannotTell: PassCheck<Run> }
  | { readonly none: string }
> = {
  tool: { holds: check.tool("git push"), breaks: check.tool("npm test") },
  onlyTools: {
    holds: check.onlyTools([
      "sed -n 1,80p .codex/skills/greet/SKILL.md",
      "git push",
      "mcp__srv__search",
    ]),
    breaks: check.onlyTools(["git push"]),
  },
  toolSequence: {
    holds: check.toolSequence([/SKILL/, "git push"]),
    breaks: check.toolSequence(["git push", /SKILL/]),
  },
  runs: { holds: check.runs("git push"), breaks: check.runs("npm test") },
  mcp: {
    // Guards (P0): the call read as `mcp_tool_call`, so no server matched.
    holds: check.mcp("srv", "search"),
    breaks: check.mcp("srv", "delete"),
  },
  skill: { holds: check.skill("greet"), breaks: check.skill("other") },
  output: { holds: check.output("done"), breaks: check.output("nope") },
  turns: { cannotTell: check.turns({ max: 9 }) },
  writes: {
    holds: check.writes({ none: ["a.txt"] }),
    breaks: check.writes({ include: ["a.txt"] }),
  },
  subagent: { cannotTell: check.subagent("reviewer", []) },
  cost: { cannotTell: check.cost({ maxUsd: 9 }) },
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
  hook: { cannotTell: check.hook("Stop") },
  received: { none: "refused on an eval's run" },
  delivered: { none: "refused on an eval's run" },
  egress: { none: "refused on an eval's run" },
};

describe("check.* on an eval's run of Codex", () => {
  for (const [name, row] of Object.entries(TABLE)) {
    if ("none" in row) continue;
    if ("cannotTell" in row) {
      it(`${name} cannot tell, for Codex prints no such fact`, async () => {
        // Guards (P0): never "none ran" or zero for what was not printed.
        expect(await answerOf(row.cannotTell, RUN)).toBe("cannot tell");
      });
      continue;
    }
    it(`${name} tells the two apart`, async () => {
      // Guards (P0): the real parser's shapes, not only the ones built by hand.
      expect([
        await answerOf(row.holds, RUN),
        await answerOf(row.breaks, RUN),
      ]).toEqual(["pass", "fail"]);
    });
  }
});
