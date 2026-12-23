/**
 * The readers of a call's outcome, by every outcome. A new state leaves cells
 * missing here, and the table does not compile.
 */
import { keys } from "remeda";
import { describe, expect, test } from "vitest";

import { seal } from "./core/future.js";
import { check } from "./check.js";
import type { CallOutcome } from "./core/call-outcome.js";
import { context } from "./core/eval-kit/recorded.test-support.js";
import { isCannotTell } from "./core/eval-kit/cannot-tell.js";
import {
  experimental_skillFired,
  whichSkill,
} from "./core/eval-kit/scorers.js";
import type { SkillFacts, ToolCall } from "./core/harness-driver.js";
import { traceRefs } from "./coverage-probe.js";
import { whichSkillsFired } from "./eval-claude-driver.js";
import { experimental_agent } from "./core/spec.js";
import { experimental_parseEmitted } from "./experimental-emit.js";
import type { Trace } from "./harness-test.js";

type State = Exclude<CallOutcome["state"], "~future">;

const OUTCOMES: Readonly<Record<State, CallOutcome>> = {
  succeeded: { state: "succeeded" },
  failed: { state: "failed" },
  denied: { state: "denied" },
  unknown: { state: "unknown", why: "the stream was cut" },
};
const STATES = ["succeeded", "failed", "denied", "unknown"] as const;

const skillCall = (outcome: CallOutcome): ToolCall => ({
  name: "Skill",
  input: { skill: "p:a" },
  resultText: "what came back",
  outcome,
});
const trace = (...calls: ToolCall[]): Trace =>
  seal<Trace>({
    replies: { observable: true, items: [] },
    toolCalls: calls,
    hooks: { observable: true, declared: [], fired: [] },
    output: "",
    modelRequests: [],
    turns: 1,
    file: () => null,
  });
const facts = (outcome: CallOutcome): { readonly skills: SkillFacts } => ({
  skills: {
    observable: true,
    fired: [{ id: "p:a", outcome, resultText: "" }],
  },
});
const scored = (v: unknown): unknown => (isCannotTell(v) ? v.why : v);
const CONTRACT = experimental_agent.result(
  { count: "number" },
  { message: "string" },
);

/** What each reader says of one call with that outcome. */
const READERS = {
  "check.skill": (o: CallOutcome) =>
    check.skill("p:a").eval(trace(skillCall(o))).message,
  "the coverage probe": (o: CallOutcome) =>
    traceRefs({ toolCalls: [skillCall(o)] }).length,
  whichSkillsFired: (o: CallOutcome) => {
    const set = whichSkillsFired(trace(skillCall(o)));
    return set.kind === "known" ? set.ids : set.why;
  },
  experimental_skillFired: (o: CallOutcome) =>
    scored(experimental_skillFired("p:a")(facts(o), context<unknown>({}))),
  whichSkill: (o: CallOutcome) =>
    scored(whichSkill()(facts(o), context<unknown>({}))),
  experimental_parseEmitted: (o: CallOutcome) => {
    const parsed = experimental_parseEmitted(
      [
        {
          name: "emit_result",
          input: { track: "ok", ok: { count: 1 } },
          resultText: "",
          outcome: o,
        },
      ],
      CONTRACT,
    );
    return parsed.kind === "malformed" ? parsed.reason : parsed.kind;
  },
} as const;

const said = (text: string): unknown => expect.stringContaining(text);
const WHY = "the stream was cut";

const TABLE: Readonly<
  Record<keyof typeof READERS, Readonly<Record<State, unknown>>>
> = {
  "check.skill": {
    succeeded: said("resolved"),
    failed: said("was invoked but failed: what came back"),
    denied: said("was denied before it ran: what came back"),
    unknown: said(`cannot tell whether skill "p:a" fired: ${WHY}`),
  },
  "the coverage probe": { succeeded: 1, failed: 0, denied: 0, unknown: 0 },
  whichSkillsFired: {
    succeeded: ["p:a"],
    failed: [],
    denied: [],
    unknown: WHY,
  },
  experimental_skillFired: {
    succeeded: true,
    failed: false,
    denied: false,
    unknown: WHY,
  },
  whichSkill: { succeeded: "p:a", failed: null, denied: null, unknown: WHY },
  experimental_parseEmitted: {
    succeeded: "ok",
    failed: said("call failed"),
    denied: said("allowedTools"),
    unknown: said(`cannot tell whether`),
  },
};

describe.each(keys(READERS))("%s", (r) => {
  test.each(STATES)("%s", (state) => {
    // Guards (P0): a refusal, a failure and "not said" never read as a success or as each other.
    expect(READERS[r](OUTCOMES[state])).toEqual(TABLE[r][state]);
  });
});

test("a success beside an unsettled activation still fired", () => {
  const both = trace(
    skillCall(OUTCOMES.unknown),
    skillCall(OUTCOMES.succeeded),
  );
  expect(check.skill("p:a").eval(both).verdict).toBe("pass");
  expect(
    check.skill("p:a").eval(trace(skillCall(OUTCOMES.unknown))).verdict,
  ).toBe("unknown");
});
