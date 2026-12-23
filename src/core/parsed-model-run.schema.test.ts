/**
 * `ParserOutputSchema` (`./parsed-model-run.schema.ts`): every value the
 * published `ParsedModelRun` type admits is an input the schema takes (the
 * binding is on the ENCODED side, where the older spellings live), keys the
 * port does not name survive the decode by value, and a malformed strict field
 * throws a TypeError naming it. That rows the type cannot see (a `NaN`, an
 * explicit `undefined`, a `null` cost) keep their runs is the runtime table in
 * `./run-loss.test.ts`.
 */
import { omit } from "remeda";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { ParsedModelRun, ReportedModelRun } from "./eval-driver.js";
import type { Unconstructible } from "./future.js";
import {
  decodeParserOutput,
  type ParserOutputSchema,
} from "./parsed-model-run.schema.js";

/**
 * `T` without its string index signatures, at every depth: the schema's
 * objects are open (they keep keys they do not name), and a TypeScript
 * interface is never assignable to an index signature, so the binding
 * compares the named keys.
 */
type Named<T> = T extends readonly (infer E)[]
  ? readonly Named<E>[]
  : T extends object
    ? { [K in keyof T as string extends K ? never : K]: Named<T[K]> }
    : T;

const valid = {
  turns: 1,
  output: "o",
  toolCalls: [],
  hooks: { observable: true, declared: [], fired: [] },
  subagents: [],
  replies: { observable: true, items: [] },
  usage: {},
};

/**
 * `T` without the `~future` arm of each union in it, at every depth: that arm
 * is no value a parser can write, so it is no input the schema must take.
 */
type Buildable<T> = T extends Unconstructible
  ? never
  : T extends readonly (infer E)[]
    ? readonly Buildable<E>[]
    : T extends object
      ? { [K in keyof T]: Buildable<T[K]> }
      : T;

describe("ParserOutputSchema: the port's type, bound", () => {
  it("every published ParsedModelRun is an input the schema takes", () => {
    // Guards (P1): a field the public type admits cannot be refused by the schema's declared input.
    expectTypeOf<Buildable<ParsedModelRun>>().toExtend<
      Named<typeof ParserOutputSchema.Encoded>
    >();
  });

  it("the normalised run is still a ReportedModelRun built from the decoded strict fields", () => {
    // Guards: the decoded tool calls and subagents fit the public run type they are handed to.
    expectTypeOf<(typeof ParserOutputSchema.Type)["toolCalls"]>().toExtend<
      ReportedModelRun["toolCalls"]
    >();
    expectTypeOf<(typeof ParserOutputSchema.Type)["subagents"]>().toExtend<
      ReportedModelRun["subagents"]
    >();
  });
});

describe("decodeParserOutput", () => {
  it("keeps keys the port does not name, at the top and nested, by value", () => {
    const decoded = decodeParserOutput({
      ...valid,
      vendor: { trace: 7 },
      toolCalls: [
        {
          name: "Bash",
          input: {},
          resultText: "",
          outcome: { state: "succeeded" },
          id: "c7",
        },
      ],
    });
    // Guards (P1): an adapter's own fields are not stripped by the decode.
    expect(decoded).toMatchObject({
      vendor: { trace: 7 },
      toolCalls: [{ id: "c7" }],
    });
  });

  it("refuses a malformed strict field with a TypeError naming its path", () => {
    // Guards (P0): a malformed field is an error that says where, never a silent default.
    expect(() => decodeParserOutput({ ...valid, hooks: "x" })).toThrow(/hooks/);
    expect(() => decodeParserOutput({ ...valid, hooks: "x" })).toThrow(
      TypeError,
    );
  });
});

describe("decodeParserOutput: the served model", () => {
  it("takes a served model and refuses a malformed one, naming the field", () => {
    const served = {
      state: "reported",
      value: {
        asked: { model: "m" },
        answered: [{ model: "m-1" }, { model: "m-2", turn: 3 }],
      },
    };
    expect(
      decodeParserOutput({ ...valid, experimental_servedModel: served }),
    ).toMatchObject({ experimental_servedModel: served });
    const malformed = [
      { state: "reported", value: { answered: [] } },
      { state: "reported", value: { answered: "m" } },
      { state: "reported", value: { answered: ["m"] } },
      { state: "reported", value: { asked: "m", answered: [{ model: "m" }] } },
      "m",
    ];
    for (const bad of malformed) {
      // Guards (P0): a served model nobody can read fails the run, never reads as a match.
      expect(() =>
        decodeParserOutput({ ...valid, experimental_servedModel: bad }),
      ).toThrow(/experimental_servedModel/);
    }
  });

  it("takes the older spellings of hooks and replies", () => {
    // Guards (P0): a parser written against an earlier release still decodes.
    expect(() =>
      decodeParserOutput({ ...valid, hooks: [], replies: ["a"] }),
    ).not.toThrow();
    const noReplies = omit(valid, ["replies"]);
    expect(() => decodeParserOutput(noReplies)).not.toThrow();
  });
});

describe("decodeParserOutput: a subagent gap", () => {
  const gap = { why: "the harness's output names no subagent" };
  const sub = { name: "reviewer", toolCalls: [], output: "" };

  it("takes a gap with no subagents, and subagents with no gap", () => {
    // Guards: each half of the port's subagent fact decodes on its own.
    expect(
      decodeParserOutput({ ...valid, subagentsNotCaptured: gap }),
    ).toMatchObject({ subagentsNotCaptured: gap });
    expect(decodeParserOutput({ ...valid, subagents: [sub] })).toMatchObject({
      subagents: [sub],
    });
  });

  it("refuses subagents beside a gap, naming the field", () => {
    // Guards (P1): a parser cannot say both "these ran" and "cannot tell".
    expect(() =>
      decodeParserOutput({
        ...valid,
        subagents: [sub],
        subagentsNotCaptured: gap,
      }),
    ).toThrow(/subagentsNotCaptured/);
  });

  it("refuses a malformed gap, naming the field", () => {
    // Guards: a gap with no reason is no gap a scorer can print.
    expect(() =>
      decodeParserOutput({ ...valid, subagentsNotCaptured: "none" }),
    ).toThrow(/subagentsNotCaptured/);
  });
});
