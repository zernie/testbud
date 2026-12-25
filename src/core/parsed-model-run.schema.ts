/**
 * What a `ModelOutputParser` may return, as one Effect Schema: the wire shape
 * of the port, every spelling it has published and still accepts.
 *
 * WHY A SCHEMA: a parser is user code. A third-party adapter, an `.eval.mjs`
 * in plain JavaScript or a TypeScript parser cast through `any` hands back an
 * object nothing checked. Its fields used to be copied through, or read one by
 * one with hand-written guards, so a malformed field read as "unobservable" or
 * crashed a scorer later. Decoding once here makes a malformed field a typed
 * `parse-failed` loss that names the field.
 *
 * TWO KINDS OF FIELD, kept apart on purpose:
 *   - STRICT: `output`, `toolCalls`, `subagents`, `replies`, `skills`,
 *     `toolCallsNotCaptured`, `subagentsNotCaptured`, `hooks`,
 *     `experimental_servedModel`, `experimental_startedWith`. A value outside the published shapes fails
 *     the decode, and so does a subagent list beside `subagentsNotCaptured`:
 *     a parser that cannot read subagents has none to give. The served model
 *     and what the run started with are strict because they are new: they have
 *     no older spelling to keep, and a malformed one read as "unreported"
 *     would hide a substitution.
 *   - LENIENT: `turns`, `usage`, `costObserved`. They decode as anything and
 *     are read field by field (`./parsed-model-run.ts`), a value no reader
 *     understands being "unreported", never a lost run. That is the leniency
 *     the port has always had: `usage.costUsd: null` is a cost not reported.
 *
 * OLDER SPELLINGS still decode: `hooks` as the pre-`HookFacts` list (its items
 * are never read: such a list cannot say whether hooks were observable), and
 * `replies` as the pre-`Facts` string list or absent.
 *
 * OPEN OBJECTS: every struct keeps keys it does not name (an adapter may carry
 * more on a tool call), so decoding drops nothing a downstream reader of that
 * adapter wrote.
 *
 * Every optional key is `Schema.optional`, so an explicit `undefined` decodes
 * as absent: the repo builds without `exactOptionalPropertyTypes`, and so may a
 * caller.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import { schemaWhy } from "./eval-kit/told.js";

/** A struct that keeps the keys it does not name. */
const open = <const F extends Schema.Struct.Fields>(fields: F) =>
  Schema.StructWithRest(Schema.Struct(fields), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]);

const Unobservable = {
  observable: Schema.Literal(false),
  harness: Schema.String,
  why: Schema.String,
};

const States = Schema.Literals(["succeeded", "failed", "denied"]);

/**
 * A call's `CallOutcome`. A parser written before it still sends `isError`,
 * which cannot say "refused", so the missing key is refused by name.
 */
const OutcomeSchema = Schema.Union([
  open({ state: States }),
  open({ state: Schema.Literal("unknown"), why: Schema.String }),
]).annotateKey({
  messageMissingKey:
    "`outcome` is missing: it replaced `isError`, so send `outcome: { state }`",
});

const ToolCallSchema = open({
  name: Schema.String,
  input: Schema.Unknown,
  resultText: Schema.String,
  outcome: OutcomeSchema,
  shell: Schema.optional(Schema.String),
  mcp: Schema.optional(open({ server: Schema.String, tool: Schema.String })),
});

const SubagentSchema = open({
  name: Schema.String,
  toolCalls: Schema.Array(ToolCallSchema),
  output: Schema.String,
  outputNotCaptured: Schema.optional(open({ why: Schema.String })),
});

const SkillFactsSchema = Schema.Union([
  open({
    observable: Schema.Literal(true),
    fired: Schema.Array(
      open({
        id: Schema.String,
        outcome: OutcomeSchema,
        resultText: Schema.String,
      }),
    ),
    inferred: Schema.optional(open({ caveat: Schema.String })),
  }),
  open(Unobservable),
]);

const DeclaredHooks = Schema.Array(
  open({ event: Schema.String, source: Schema.String }),
);

const HookFireSchema = open({
  name: Schema.String,
  event: Schema.String,
  exit: Schema.Union([
    open({ reported: Schema.Literal(true), code: Schema.Number }),
    open({ reported: Schema.Literal(false) }),
  ]),
  blocked: Schema.Boolean,
  output: Schema.String,
});

/** The two `HookFacts` arms. */
export const HookFactsSchema = Schema.Union([
  open({
    observable: Schema.Literal(true),
    declared: DeclaredHooks,
    fired: Schema.Array(HookFireSchema),
  }),
  open({ ...Unobservable, declared: DeclaredHooks }),
]);

/** The `Facts<string>` arms of `replies`. */
export const ReplyFactsSchema = Schema.Union([
  open({
    observable: Schema.Literal(true),
    items: Schema.Array(Schema.String),
  }),
  open(Unobservable),
]);

/** A `Reported<T>` fact whose value is `value`. */
export const ReportedSchema = <S extends Schema.Top>(value: S) =>
  Schema.Union([
    open({ state: Schema.Literal("reported"), value }),
    open({
      state: Schema.Literal("unreported"),
      harness: Schema.String,
      why: Schema.String,
    }),
  ]);

/** One `ServedId`: the id as the harness printed it. */
const ServedIdSchema = open({ model: Schema.String });

/** The `ServedModel` a parser reports: at least one answering id. */
const ServedModelSchema = open({
  asked: Schema.optional(ServedIdSchema),
  answered: Schema.NonEmptyArray(ServedIdSchema),
});

/** The `StartedWith` a parser reports: the fields the harness printed. */
const StartedWithSchema = open({
  tools: Schema.optional(Schema.Array(Schema.String)),
  permissionMode: Schema.optional(Schema.String),
});

/**
 * What a parser may return. `hooks` takes the pre-`HookFacts` list too, and
 * `replies` the pre-`Facts` string list; `turns`, `usage` and `costObserved`
 * are read leniently after the decode.
 */
export const ParserOutputSchema = open({
  turns: Schema.optional(Schema.Unknown),
  output: Schema.String,
  toolCalls: Schema.mutable(Schema.Array(ToolCallSchema)),
  toolCallsNotCaptured: Schema.optional(open({ why: Schema.String })),
  hooks: Schema.Union([HookFactsSchema, Schema.Array(Schema.Unknown)]),
  subagents: Schema.mutable(Schema.Array(SubagentSchema)),
  subagentsNotCaptured: Schema.optional(open({ why: Schema.String })),
  replies: Schema.optional(
    Schema.Union([ReplyFactsSchema, Schema.Array(Schema.String)]),
  ),
  skills: Schema.optional(SkillFactsSchema),
  usage: Schema.optional(Schema.Unknown),
  costObserved: Schema.optional(Schema.Unknown),
  experimental_servedModel: Schema.optional(ReportedSchema(ServedModelSchema)),
  experimental_startedWith: Schema.optional(ReportedSchema(StartedWithSchema)),
}).check(
  Schema.makeFilter((p) =>
    p.subagentsNotCaptured !== undefined && p.subagents.length > 0
      ? `subagentsNotCaptured is set beside ${String(p.subagents.length)} subagent(s): a parser that cannot read subagents reports none`
      : undefined,
  ),
);

/** A parser's result, decoded: its strict fields checked, the rest as given. */
export type ParserOutput = typeof ParserOutputSchema.Type;

/** An `unreported` fact that does not name its harness. */
export const HarnesslessUnreported = open({
  state: Schema.Literal("unreported"),
  why: Schema.optional(Schema.String),
});

/** The plain-number spelling's usage fields, each read on its own. */
export const UsageFieldsSchema = open({
  costUsd: Schema.optional(Schema.Unknown),
  tokens: Schema.optional(Schema.Unknown),
  cacheTokens: Schema.optional(Schema.Unknown),
  inputTokens: Schema.optional(Schema.Unknown),
  outputTokens: Schema.optional(Schema.Unknown),
  cacheCreationTokens: Schema.optional(Schema.Unknown),
  cacheReadTokens: Schema.optional(Schema.Unknown),
});

const decode = Schema.decodeUnknownExit(ParserOutputSchema);

/**
 * `raw`, a parser's result, decoded once. Throws a TypeError naming the field
 * and what it expected when a strict field is outside the port's shapes.
 */
export function decodeParserOutput(raw: unknown): ParserOutput {
  const r = decode(raw);
  if (r._tag === "Failure")
    throw new TypeError(
      `its result is not a run the parser port describes (${schemaWhy(r.cause)})`,
    );
  return r.value;
}
