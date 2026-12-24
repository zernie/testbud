/**
 * AN ARM: the fields one side of a comparison puts over a case's request, and
 * the ONE join of the two. `abTest` joins its arms with it, so a battery of
 * the author's own compares what `abTest` compares.
 *
 * FIELD BY FIELD. An arm's field replaces the request's, whole: `settings` and
 * `project` are never merged by key, since a merge would leave the arm running
 * on a file nobody wrote. Only the harness value is joined inside: two values
 * of one harness join option by option, so an arm that changes one option
 * keeps the others. A value of another harness replaces it, and then the
 * request's `model` and `effort`, which were chosen in the first harness's
 * names, must be named again.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";
import { omit } from "remeda";
import { harnessParts, type Harness } from "../harness-value.js";
import { definedOnly } from "../agent-setup.js";
import { schemaWhy } from "./told.js";
import { movedFieldWhy } from "./moved-fields.js";
import { RunRequestSchema, type RunRequest } from "./run.js";

/**
 * What an arm may set: every field of a run request but `prompt`, which is the
 * case's.
 *
 * @public
 */
export type AbArm = Partial<Omit<RunRequest, "prompt">>;

/** An arm: the request fields it may set (the request's own schema, less the case's `prompt`), and no other. */
const ArmSchema = Schema.Struct(omit(RunRequestSchema.fields, ["prompt"]));

const decode = Schema.decodeUnknownExit(ArmSchema, {
  onExcessProperty: "error",
});

/** `raw` as an arm, a field written as `undefined` left out, or why it is none. */
function armOf(raw: unknown): AbArm | { readonly why: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { why: "an arm is a record of request fields" };
  const fields = definedOnly(raw);
  const moved = movedFieldWhy(fields);
  if (moved !== undefined) return { why: moved };
  const r = decode(fields);
  return r._tag === "Success" ? r.value : { why: schemaWhy(r.cause) };
}

/** `raw` as an arm; throws a `TypeError` led by `who` where it is none. */
export function parsedArm(raw: unknown, who: string): AbArm {
  const arm = armOf(raw);
  if ("why" in arm) throw new TypeError(`${who}: ${arm.why}`);
  return arm;
}

/** The request's harness with the arm's over it: option by option on one harness, else the arm's. */
function joinedHarness(
  base: Harness | undefined,
  arm: Harness | undefined,
): Harness | undefined {
  if (base === undefined || arm === undefined) return arm ?? base;
  return base.name === arm.name
    ? harnessParts(base).with(harnessParts(arm).options)
    : arm;
}

const CHOSEN = ["model", "effort"] as const;

/** Refuse a model or an effort the request chose for a harness the arm replaces. */
function refuseForeignChoice(base: RunRequest, arm: AbArm, who: string): void {
  const [from, to] = [base.harness?.name, arm.harness?.name];
  if (from === undefined || to === undefined || from === to) return;
  const field = CHOSEN.find(
    (f) => base[f] !== undefined && arm[f] === undefined,
  );
  if (field !== undefined)
    throw new TypeError(
      `${who} runs on ${to}, but ${field} ${JSON.stringify(base[field])} was chosen for ${from}: name the ${field} in the arm`,
    );
}

/**
 * `request` with `arm` over it, as `abTest` joins its arms: a field the arm
 * sets replaces the request's whole, and two values of one harness join option
 * by option. A field written as `undefined` is one that is not set. Use it in
 * the `task` of a comparison of your own.
 *
 * Throws when the arm holds a field no request has, or runs on another harness
 * than the request while the request's `model` or `effort` is left standing.
 *
 * @param request - the case's request
 * @param arm - the fields the arm sets
 * @param name - the arm's name, for a refusal
 *
 * @public
 */
export function joinArm(
  request: RunRequest,
  arm: AbArm,
  name?: string,
): RunRequest {
  const who = name === undefined ? "the arm" : `arm ${JSON.stringify(name)}`;
  const base = definedOnly(request);
  const over = parsedArm(arm, who);
  refuseForeignChoice(base, over, who);
  return definedOnly({
    ...base,
    ...over,
    harness: joinedHarness(base.harness, over.harness),
  });
}
