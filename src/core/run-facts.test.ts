/**
 * The one reader of a run's facts: a harness test's `Trace` and an eval's
 * `Run` answer in one shape, and what a run did not capture is never a value.
 * Every check over an eval's run is in `../check-on-eval-run.test.ts`.
 */
import { describe, expect, it } from "vitest";

import { seal } from "./future.js";
import { CannotTellError } from "./cannot-tell-error.js";
import type { Trace } from "./eval-driver.js";
import { fakeRun } from "./eval-kit/fake.js";
import { reported, type Reported } from "./reported.js";
import {
  modelRequestsFact,
  notCaptured,
  outputFact,
  repliesFact,
  skillsFact,
  subagentsFact,
  toolCallsFact,
  toolSetFact,
  traceOfSubagent,
  turnsFact,
  usageFact,
  type AgentRun,
} from "./run-facts.js";

const GAP = { harness: "some-harness", why: "it prints none" } as const;

const TRACE = seal<Trace>({
  toolCalls: [],
  hooks: { observable: true, declared: [], fired: [] },
  output: "done",
  replies: { observable: true, items: ["done"] },
  modelRequests: [],
  turns: 2,
  subagents: [],
  file: () => null,
});

/** What a JavaScript caller can hand a check: a run with fields missing. */
const handBuilt = (fields: object): AgentRun => {
  const run: unknown = fields;
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the shape the types refuse and JavaScript does not
  return run as Trace;
};

/** Why a fact is missing, or that it is not. */
const whyMissing = (r: Reported<unknown>): string =>
  r.state === "reported" ? "reported" : r.why;

describe("a run's facts", () => {
  it("read a trace's plain value and a run's reported one alike", () => {
    const run = fakeRun({ turns: reported(2), output: "done" });
    for (const fact of [turnsFact, outputFact, repliesFact])
      expect(fact.read(TRACE)).toEqual(fact.read(run));
  });

  it("say what a hand-built run lacks, instead of a value for it", () => {
    const bare = handBuilt({});
    for (const fact of [
      toolCallsFact,
      toolSetFact,
      turnsFact,
      outputFact,
      repliesFact,
      skillsFact,
      subagentsFact,
    ])
      // Guards (P0): a missing field is neither an empty list nor a zero.
      expect(whyMissing(fact.read(bare))).toMatch(/^it has no `/);
    // What a JavaScript caller can hand it.
    const noUsage: unknown = {};
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- as above
    expect(usageFact.read(noUsage as never)).toMatchObject({
      state: "unreported",
    });
  });

  it("take a field that throws `cannot tell` as not captured, and no other error", () => {
    const lost = {
      ...TRACE,
      get turns(): never {
        return notCaptured("the turn count is", GAP);
      },
    };
    expect(turnsFact.read(lost)).toEqual({ state: "unreported", ...GAP });
    const broken = {
      ...TRACE,
      get turns(): never {
        throw new Error("a bug");
      },
    };
    // Guards: a bug is not a gap in what the harness printed.
    expect(() => turnsFact.read(broken)).toThrow("a bug");
  });
});

describe("the facts a trace spells otherwise", () => {
  it("read an empty list of calls as `none` on a run, and as a gap on a trace", () => {
    // Guards (P0): "we did not look" never reads as "it was clean".
    expect(toolSetFact.read(TRACE).state).toBe("unreported");
    expect(toolSetFact.read(fakeRun())).toEqual(reported([]));
  });

  it("find a skill in the `Skill` calls of a trace that has no `skills`", () => {
    const called = (input: unknown): Trace => ({
      ...TRACE,
      toolCalls: [
        {
          name: "Skill",
          input,
          resultText: "",
          outcome: { state: "succeeded" },
        },
      ],
    });
    expect(skillsFact.read(called({ skill: "p:a" }))).toMatchObject({
      value: [{ id: "p:a" }],
    });
    expect(skillsFact.read(called("?"))).toMatchObject({
      value: [{ id: "?" }],
    });
  });

  it("say why an answer nobody captured is missing", () => {
    expect(
      outputFact.read({ output: "", outputNotCaptured: { why: "stopped" } }),
    ).toMatchObject({ state: "unreported", why: "stopped" });
  });
});

describe("a subagent's trace", () => {
  const sub = traceOfSubagent({ name: "a", toolCalls: [], output: "ok" });

  it("holds its calls and its answer, and refuses every other fact", () => {
    expect(outputFact.read(sub)).toEqual(reported("ok"));
    expect(toolCallsFact.read(sub)).toEqual(reported([]));
    // Guards (P0): `turns: 0` made `check.turns({ max: 1 })` pass on every one.
    for (const fact of [
      turnsFact,
      repliesFact,
      modelRequestsFact,
      subagentsFact,
    ])
      expect(fact.read(sub).state).toBe("unreported");
    expect(() => sub.file("a.txt")).toThrow(CannotTellError);
  });

  it("keeps the reason its answer is missing", () => {
    const lost = traceOfSubagent({
      name: "a",
      toolCalls: [],
      output: "",
      outputNotCaptured: { why: "stopped" },
    });
    expect(outputFact.read(lost)).toMatchObject({ why: "stopped" });
  });
});
