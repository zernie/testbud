/**
 * ROWS: one row per planned run in the eval lock, beside the report: which
 * case it ran (a hash, never the case), under which arm, which trial, what its
 * scorer returned or why it has no score, and what it reported spending. They
 * let one recorded run be compared with another, case by case, and a report be
 * computed again without paying.
 *
 * Locks are committed to public repositories, so a row holds no text a prompt,
 * a file or the agent wrote: a string in a scored value is kept only when it
 * reads as a label ({@link isLabel}) and is not the agent's own, and is a hash
 * otherwise. Two equal strings still compare equal.
 *
 * Pure.
 */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as R from "remeda";

import { sha256short } from "../hash.js";
import { encodeSpecValue, vocab, type SpecIO } from "../spec-encode.js";
import { noDiskIO } from "../spec-field.js";
import { RowUsageSchema, rowUsageOf } from "./row-usage.js";
import { unusable } from "./samples.js";
import type { Sound } from "./sound.js";

const At = {
  /** The hash of the case the run ran: the same case hashes the same in every arm and in every lock. */
  case: Schema.String,
  /** The case's place in the author's list: it tells two equal cases apart. */
  caseIndex: Schema.Number,
  /** The arm of an A/B; absent where the eval compares none. */
  arm: Schema.optional(Schema.String),
  trial: Schema.Number,
  /** What the run reported spending, a lost one too; absent when it never started. */
  usage: Schema.optional(RowUsageSchema),
};

/**
 * One planned run, as the lock records it: scored, lost, or scored with a
 * value a lock cannot hold. A member added later is optional.
 */
export const RunRowSchema = Schema.Union([
  Schema.Struct({ ...At, value: Schema.Unknown }),
  Schema.Struct({ ...At, lost: Schema.String }),
  Schema.Struct({ ...At, unstored: Schema.String }),
]);

/** One planned run, as the lock records it. */
export type RunRow = typeof RunRowSchema.Type;

const NO_DIRS: SpecIO = noDiskIO("a run's row");

/** `x` as canonical JSON data, or undefined when JSON cannot hold it. */
const encoded = (x: unknown): { readonly json: unknown } | undefined =>
  Result.match(encodeSpecValue(vocab.data(), x, NO_DIRS), {
    onSuccess: (json) => ({ json }),
    onFailure: () => undefined,
  });

/** The hash of a case; the plan refused every case that does not encode. */
const hashOfCase = (c: unknown): string =>
  sha256short(JSON.stringify(encoded(c)?.json ?? null));

const ArmedSchema = Schema.Struct({
  case: Schema.Unknown,
  arm: Schema.String,
  caseIndex: Schema.Number,
});
const decodeArmed = Schema.decodeUnknownResult(ArmedSchema, {
  onExcessProperty: "error",
});

/** Which case a run ran: an A/B's case under an arm is the author's case, plus the arm. */
function placeOf(
  c: unknown,
  index: number,
): Pick<RunRow, "case" | "caseIndex" | "arm"> {
  const armed = Result.getOrUndefined(decodeArmed(c));
  return armed === undefined
    ? { case: hashOfCase(c), caseIndex: index }
    : {
        case: hashOfCase(armed.case),
        caseIndex: armed.caseIndex,
        arm: labelled(armed.arm, NO_TEXT),
      };
}

const NO_TEXT: ReadonlySet<string> = new Set();

/** A word a scorer uses as a name: one token, short, with no spaces and no path. */
const isLabel = (s: string): boolean => /^[\w:.-]{0,32}$/.test(s);

const isKept = (s: string, agent: ReadonlySet<string>): boolean =>
  isLabel(s) && !agent.has(s);

/** What stands for a text the lock leaves out. */
const hashed = (s: string): string => `#${sha256short(s)}`;

/** `s` when it is a label the eval wrote, else its hash. */
const labelled = (s: string, agent: ReadonlySet<string>): string =>
  isKept(s, agent) ? s : hashed(s);

/** Encoded JSON with every text that is not a label replaced by its hash, keys included. */
function withoutText(json: unknown, agent: ReadonlySet<string>): unknown {
  if (typeof json === "string") return labelled(json, agent);
  if (typeof json !== "object" || json === null) return json;
  if (Array.isArray(json))
    return json.map((x: unknown) => withoutText(x, agent));
  return Object.fromEntries(
    Object.entries(json).map(([k, v]): readonly [string, unknown] => [
      keyOf(k, agent),
      withoutText(v, agent),
    ]),
  );
}

/** An encoded key: its `$` escape is kept, and what it escapes is read as text. */
const keyOf = (key: string, agent: ReadonlySet<string>): string =>
  isKept(key.replace(/^\$+/, ""), agent) ? key : hashed(key);

/** The most characters of JSON one run's value may add to a committed lock. */
const MAX_VALUE = 4000;

type Ending =
  | { readonly value: unknown }
  | { readonly lost: string }
  | { readonly unstored: string };

/** What a scorer returned, as the lock keeps it. */
function scoredEnding(value: unknown, agent: readonly string[]): Ending {
  if (unusable(value) !== undefined) return { lost: "not-evidence" };
  const data = encoded(value);
  if (data === undefined) return { unstored: "not plain data" };
  const kept = withoutText(data.json, new Set(agent));
  return JSON.stringify(kept).length > MAX_VALUE
    ? { unstored: `longer than ${String(MAX_VALUE)} characters` }
    : { value: kept };
}

function endingOf(o: Sound): Ending {
  switch (o.kind) {
    case "scored":
      return scoredEnding(o.value, o.agent);
    case "errored":
    case "not-run":
      return { lost: o.cause.kind };
    case "cannot-tell":
      return { lost: o.kind };
  }
}

/** A run a stop never started spent nothing, which is no measurement of it. */
const spentBy = (o: Sound): Pick<RunRow, "usage"> =>
  o.kind === "not-run" ? {} : { usage: rowUsageOf(o.usage, o.turns) };

/** One row per planned run, in case, arm and trial order: `cases` are the plan's. */
export const rowsOf = (
  outcomes: readonly Sound[],
  cases: readonly unknown[],
): readonly RunRow[] =>
  R.sortBy(
    outcomes,
    (o) => o.index,
    (o) => o.trial,
  ).map((o) => ({
    ...placeOf(cases.at(o.index), o.index),
    trial: o.trial,
    ...endingOf(o),
    ...spentBy(o),
  }));
