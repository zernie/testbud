/**
 * `subagentFacts` (`./eval-timed-run.ts`): what a parsed run says about the
 * subagents it started, as the `Run` a scorer reads carries it. A parser that
 * cannot read subagents, and a run whose tool calls were not captured, give
 * "cannot tell", never the empty list that means none ran.
 */
import { expect, test } from "vitest";

import type { ReportedModelRun } from "./core/eval-driver.js";
import { reported } from "./core/reported.js";
import { subagentFacts } from "./eval-timed-run.js";

const quiet: ReportedModelRun = {
  turns: reported(1),
  output: "",
  toolCalls: [],
  hooks: { observable: true, declared: [], fired: [] },
  subagents: [],
  replies: { observable: true, items: [] },
  usage: {
    costUsd: reported(0),
    tokens: reported({ input: 0, output: 0 }),
    cacheTokens: reported({ creation: 0, read: 0 }),
  },
};

const reviewer = {
  name: "reviewer-spec:code-reviewer",
  toolCalls: [
    {
      name: "Read",
      input: {},
      resultText: "body",
      outcome: { state: "succeeded" as const },
    },
  ],
  output: "```testbud:ok\n{}\n```",
};

test("a subagent the parser read reaches the run with its name, calls and return", () => {
  const facts = subagentFacts("h", { ...quiet, subagents: [reviewer] });
  // Guards: every field the parser recovered is what the scorer reads.
  expect(facts).toEqual({
    observable: true,
    items: [
      {
        name: reviewer.name,
        toolCalls: reviewer.toolCalls,
        output: { state: "reported", value: reviewer.output },
      },
    ],
  });
});

test("none ran: an observable empty list", () => {
  // Guards: a parser that reads subagents and found none says "none ran".
  expect(subagentFacts("h", quiet)).toEqual({ observable: true, items: [] });
});

test("a parser that cannot read subagents gives its reason, never an empty list", () => {
  const why = "this harness's output names no subagent";
  // Guards: "cannot read" and "none ran" are two values a scorer tells apart.
  expect(
    subagentFacts("h", { ...quiet, subagentsNotCaptured: { why } }),
  ).toEqual({ observable: false, harness: "h", why });
});

test("a run whose tool calls were not captured cannot tell its subagents either", () => {
  const why = "the run produced no stream";
  // Guards: a run with no captured calls never reads as one that started no subagent.
  expect(
    subagentFacts("h", { ...quiet, toolCallsNotCaptured: { why } }),
  ).toEqual({ observable: false, harness: "h", why });
});
