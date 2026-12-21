/**
 * The one place a `ModelOutputParser`'s result is normalised.
 *
 * WHY: the port accepts two spellings of a run's turn count and spend (see
 * `ParsedModelRun`): the plain numbers an adapter written before `Reported`
 * returns, and the `Reported` facts. Every reader past this module takes
 * `ReportedModelRun`, so none re-asks which spelling it got.
 *
 * The result is decoded once by `ParserOutputSchema`
 * (`./parsed-model-run.schema.ts`): a malformed strict field (`hooks`,
 * `toolCalls`, ...) throws a TypeError naming the field, which the loss rule
 * reads as `parse-failed`. The lenient fields are then read here, each by its
 * own tag (`state`), never by whether a sibling field is there: a JavaScript
 * adapter that reports only `{ costUsd: 0.5, durationMs: 10 }` gets its cost
 * read as reported and its tokens as unreported. The old spelling keeps the
 * meaning it had: a number of turns is reported, a token count is reported,
 * and the cost is reported unless `costObserved` is false. A field the parser
 * left out, or wrote as something no reader understands (`null`, a string,
 * `NaN`), is unreported, never 0 and never a lost run.
 *
 * A built-in driver's public `parse` returns the plain-number spelling a
 * wrapping adapter was written against; its own richer read, which says what
 * the harness did not report, is registered for it ({@link experimental_withReportedRead})
 * and taken by {@link readModelRun} instead. That read is testbud's own typed
 * code, so it is not decoded.
 *
 * Pure, apart from the registry of built-in reads.
 */
import * as Schema from "effect/Schema";

import type {
  ModelOutputParser,
  ReportedModelRun,
  RunOut,
  RunUsage,
} from "./eval-driver.js";
import type { Facts, HookFacts } from "./harness-driver.js";
import {
  decodeParserOutput,
  HarnesslessUnreported,
  HookFactsSchema,
  ReplyFactsSchema,
  ReportedSchema,
  UsageFieldsSchema,
  type ParserOutput,
} from "./parsed-model-run.schema.js";
import { reported, unreported, type Reported } from "./reported.js";

/** Why an old-shape run's cost is not a number spent. */
const COST_NOT_OBSERVED = "the parser marked the run's cost as not observed";
const LEFT_OUT = (field: string): string =>
  `the parser's result carries no ${field}`;
const UNREADABLE = (field: string): string =>
  `the parser's ${field} is neither a number nor a Reported fact`;
const LEGACY_HOOKS = "the parser returns the pre-HookFacts hook list";
const NO_REPLIES = "the parser reports no replies";

type HarnessUsage = Omit<RunUsage, "durationMs">;
type UsageFields = typeof UsageFieldsSchema.Type;

const Finite = Schema.Finite;
const isFiniteNumber = Schema.is(Finite);
const isHarnessless = Schema.is(HarnesslessUnreported);
const isUsageFields = Schema.is(UsageFieldsSchema);
const isHookFacts = Schema.is(HookFactsSchema);
const isReplyFacts = Schema.is(ReplyFactsSchema);
const isNumberFact = Schema.is(ReportedSchema(Finite));
const isTokensFact = Schema.is(
  ReportedSchema(Schema.Struct({ input: Finite, output: Finite })),
);
const isCacheFact = Schema.is(
  ReportedSchema(Schema.Struct({ creation: Finite, read: Finite })),
);

/** How to read one lenient field: its fact form, its plain form, its name. */
interface FieldRead<T> {
  readonly fact: (x: unknown) => x is Reported<T>;
  readonly plain: () => T | undefined;
  readonly field: string;
}

/**
 * A lenient field read by its own tag: a well-formed fact as it is, an
 * `unreported` fact without a harness re-made with this one (its `why`
 * kept), a plain value as reported, anything else unreported.
 */
function factOf<T>(
  raw: unknown,
  read: FieldRead<T>,
  harness: string,
): Reported<T> {
  if (read.fact(raw)) return raw;
  if (isHarnessless(raw))
    return unreported(harness, raw.why ?? LEFT_OUT(read.field));
  const value = read.plain();
  if (value !== undefined) return reported(value);
  return unreported(
    harness,
    raw === undefined ? LEFT_OUT(read.field) : UNREADABLE(read.field),
  );
}

/** Two finite plain counts, if both are. */
const pairOf = (
  x: unknown,
  y: unknown,
): readonly [number, number] | undefined =>
  isFiniteNumber(x) && isFiniteNumber(y) ? [x, y] : undefined;

/** A lenient count: a `Reported<number>` fact or a plain finite number. */
const countOf = (
  raw: unknown,
  field: string,
  harness: string,
): Reported<number> =>
  factOf(
    raw,
    {
      fact: isNumberFact,
      plain: () => (isFiniteNumber(raw) ? raw : undefined),
      field,
    },
    harness,
  );

/** The parser's cost, unreported when it says the cost was not observed. */
function costOf(
  p: ParserOutput,
  u: UsageFields,
  harness: string,
): HarnessUsage["costUsd"] {
  const cost = countOf(u.costUsd, "cost", harness);
  return p.costObserved === false && cost.state === "reported"
    ? unreported(harness, COST_NOT_OBSERVED)
    : cost;
}

/** The parser's token counts: a fact, or the two plain counts. */
function tokensOf(u: UsageFields, harness: string): HarnessUsage["tokens"] {
  const pair = pairOf(u.inputTokens, u.outputTokens);
  return factOf(
    u.tokens,
    {
      fact: isTokensFact,
      plain: () => pair && { input: pair[0], output: pair[1] },
      field: "token counts",
    },
    harness,
  );
}

/** The parser's cache token counts: a fact, or the two plain counts. */
function cacheOf(u: UsageFields, harness: string): HarnessUsage["cacheTokens"] {
  const pair = pairOf(u.cacheCreationTokens, u.cacheReadTokens);
  return factOf(
    u.cacheTokens,
    {
      fact: isCacheFact,
      plain: () => pair && { creation: pair[0], read: pair[1] },
      field: "cache token counts",
    },
    harness,
  );
}

/** The parser's spend, each field by its own tag. */
function usageOf(p: ParserOutput, harness: string): HarnessUsage {
  const u = isUsageFields(p.usage) ? p.usage : {};
  return {
    costUsd: costOf(p, u, harness),
    tokens: tokensOf(u, harness),
    cacheTokens: cacheOf(u, harness),
  };
}

/**
 * The run's hooks as `HookFacts`. The pre-`HookFacts` list cannot say whether
 * hooks were observable (an empty one was exactly that ambiguity), so it reads
 * as unobservable, never as "every hook launched".
 */
const hooksOf = (hooks: ParserOutput["hooks"], harness: string): HookFacts =>
  isHookFacts(hooks)
    ? hooks
    : { observable: false, declared: [], harness, why: LEGACY_HOOKS };

/**
 * The run's replies as `Facts`. The pre-`Facts` spelling was a list when the
 * harness told replies apart and absent when it did not.
 */
function repliesOf(
  replies: ParserOutput["replies"],
  harness: string,
): Facts<string> {
  if (replies === undefined)
    return { observable: false, harness, why: NO_REPLIES };
  return isReplyFacts(replies) ? replies : { observable: true, items: replies };
}

/**
 * `raw`, a parser's result, decoded and normalised: the turn count and spend
 * as `Reported` facts, hooks and replies in their current spelling. `harness`
 * names the harness an `unreported` fact made here is about. Throws a
 * TypeError naming the field when a strict field is malformed.
 */
export function reportedModelRun(
  raw: unknown,
  harness: string,
): ReportedModelRun {
  const p = decodeParserOutput(raw);
  return {
    output: p.output,
    toolCalls: p.toolCalls,
    ...(p.toolCallsNotCaptured === undefined
      ? {}
      : { toolCallsNotCaptured: p.toolCallsNotCaptured }),
    hooks: hooksOf(p.hooks, harness),
    subagents: p.subagents,
    ...(p.subagentsNotCaptured === undefined
      ? {}
      : { subagentsNotCaptured: p.subagentsNotCaptured }),
    replies: repliesOf(p.replies, harness),
    ...(p.skills === undefined ? {} : { skills: p.skills }),
    ...(p.experimental_servedModel === undefined
      ? {}
      : { experimental_servedModel: p.experimental_servedModel }),
    turns: countOf(p.turns, "turn count", harness),
    usage: usageOf(p, harness),
  };
}

/** The read testbud's engine takes for a built-in driver's public `parse`. */
const READS = new WeakMap<
  ModelOutputParser,
  (out: Readonly<RunOut>) => ReportedModelRun
>();

/**
 * Give `parse`, a driver's public read in the plain-number spelling, the
 * richer `read` testbud's own engine takes for it, which says what the harness
 * did not report. Returns `parse`, so a driver keeps the shape its wrappers
 * read and the engine still learns what a plain 0 hides.
 *
 * @experimental The shape a driver hands its reported read over in may change.
 * @beta
 */
export function experimental_withReportedRead<P extends ModelOutputParser>(
  parse: P,
  read: (out: Readonly<RunOut>) => ReportedModelRun,
): P {
  READS.set(parse, read);
  return parse;
}

/**
 * A run's output read through `parse`: the registered richer read of a
 * built-in parser, else the parser's result normalised.
 */
export function readModelRun(
  parse: ModelOutputParser,
  out: Readonly<RunOut>,
  harness: string,
): ReportedModelRun {
  const read = READS.get(parse);
  return read === undefined ? reportedModelRun(parse(out), harness) : read(out);
}

/**
 * What a run reported it spent, read for the bill only. A run its parser
 * cannot read reported nothing testbud could read, so every field is
 * unreported: billing a lost run never throws and never hides why it was lost.
 */
export function billedUsageOf(
  parse: ModelOutputParser,
  out: Readonly<RunOut>,
  harness: string,
): HarnessUsage {
  try {
    return readModelRun(parse, out, harness).usage;
  } catch {
    const none = <T>(): Reported<T> =>
      unreported(harness, "its parser could not read the run");
    return { costUsd: none(), tokens: none(), cacheTokens: none() };
  }
}
