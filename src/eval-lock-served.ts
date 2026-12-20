/**
 * The served half of an eval lock (version 4): parsing `served`, the notes a
 * replay prints about it, and the lines `--update` prints. The record itself
 * is tallied in `./core/served-tally.ts`; it is an output of the runs, so it
 * is never in the lock's `inputsHash` or `specHash`.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  requestedName,
  type ServedGroup,
  type ServedRequested,
} from "./core/served-tally.js";
import type { EvalLock } from "./eval-lock.js";

const RequestedSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("passed"), model: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("harness-picks") }),
]);

const ServedStateSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("reported"),
    model: Schema.String,
    unreportedRuns: Schema.Number,
  }),
  Schema.Struct({ kind: Schema.Literal("unreported"), why: Schema.String }),
]);

/** A lock's `served`: one served model, or none, per requested model. */
const ServedRecordSchema = Schema.Array(
  Schema.Struct({
    requested: RequestedSchema,
    runs: Schema.Number,
    served: ServedStateSchema,
  }),
);

const requestKey = (r: ServedRequested): string =>
  r.kind === "passed" ? `model:${r.model}` : "";

/** Whether no requested model is named by two groups. */
const distinctRequests = (groups: readonly ServedGroup[]): boolean =>
  new Set(groups.map((g) => requestKey(g.requested))).size === groups.length;

/**
 * A lock's `served` field, parsed: required on a version 4 lock, absent
 * before. A malformed one (a group naming two models, a request named twice)
 * or one on an older lock throws with the fix rather than replay a record
 * nobody checked.
 */
export function servedRecordOf(
  path: string,
  carries: boolean,
  raw: unknown,
): readonly ServedGroup[] | undefined {
  const fix = "delete it and re-run `testbud eval --update`";
  if (!carries && raw === undefined) return undefined;
  if (!carries)
    throw new Error(
      `eval lock: ${path} carries a \`served\` field, which only a version 4 lock has — ${fix}`,
    );
  const groups = Option.getOrUndefined(
    Schema.decodeUnknownOption(ServedRecordSchema)(raw),
  );
  if (groups === undefined || !distinctRequests(groups))
    throw new Error(
      `eval lock: ${path} has a missing or malformed \`served\` field (one model per requested model) — ${fix}`,
    );
  return groups;
}

/** How a group's served model reads: the model, and how many runs named it. */
function servedText(g: ServedGroup): string {
  if (g.served.kind === "unreported")
    return `no reported model (${g.served.why})`;
  const named = g.runs - g.served.unreportedRuns;
  return g.served.unreportedRuns === 0
    ? g.served.model
    : `${g.served.model} (${String(named)} of ${String(g.runs)} runs reported)`;
}

/** "requested X → served Y" for one group. */
const servedLine = (g: ServedGroup): string =>
  `requested ${requestedName(g.requested)} → served ${servedText(g)}`;

/**
 * The warning a replayed lock from before version 4 prints: it cannot say
 * which model served its runs. None for a lock that records it.
 */
export function servedReplayNotes(
  name: string,
  lock: Pick<EvalLock, "served">,
): readonly string[] {
  return lock.served === undefined
    ? [
        `eval lock "${name}" was recorded before testbud recorded which model ` +
          `served its runs; re-run \`testbud eval --update\` to record it.`,
      ]
    : [];
}

/**
 * The lines a replayed lock shows about its served record: each group whose
 * served model is not spelled as requested, since a switch made before the
 * eval's first run (a usage cap at session start) is seen only here. An
 * alias resolving to its dated id shows too: the lines inform, never stop.
 */
export function servedReplayLines(
  name: string,
  lock: Pick<EvalLock, "served">,
): readonly string[] {
  return (lock.served ?? [])
    .filter(
      (g) =>
        g.served.kind === "reported" &&
        (g.requested.kind !== "passed" || g.requested.model !== g.served.model),
    )
    .map((g) => `eval lock "${name}": ${servedLine(g)}`);
}

/** The served model a prior group under the same request recorded, if any. */
function priorModel(
  g: ServedGroup,
  prior: readonly ServedGroup[],
): string | undefined {
  const before = prior.find(
    (p) => requestKey(p.requested) === requestKey(g.requested),
  );
  return before?.served.kind === "reported" ? before.served.model : undefined;
}

/**
 * What `--update` prints about the runs' served models: one line per
 * requested model, and a line for each served model that moved since the
 * lock it replaces.
 */
export function servedUpdateLines(
  name: string,
  groups: readonly ServedGroup[],
  prior: readonly ServedGroup[] | undefined,
): readonly string[] {
  const moved = groups.flatMap((g) => {
    const before = priorModel(g, prior ?? []);
    const now = g.served.kind === "reported" ? g.served.model : undefined;
    return before === undefined || now === undefined || before === now
      ? []
      : [
          `  served model moved under ${requestedName(g.requested)}: ${before} → ${now}`,
        ];
  });
  return [
    `eval lock "${name}": which model served the runs:`,
    ...groups.map((g) => `  ${servedLine(g)}`),
    ...moved,
  ];
}
