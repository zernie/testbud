/**
 * TARGETS: the coding agents one eval runs on, each by the name its author
 * gives it. A target is a harness with the model, effort and sandbox its runs
 * use; the cases, the task, the scorer, the report and the gate stay the
 * eval's own, so every target answers one question.
 *
 * Every run on a target is that target's harness, model and effort: a request
 * that names one of them itself is refused ({@link beside}), because it would
 * run something the target's name does not say.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import type { SandboxOption } from "../confinement.js";
import { keysRefusal } from "../eval-key.js";
import { isHarness, type Harness } from "../harness-value.js";
import { ownFields } from "../own-fields.js";
import type { RunRequest } from "./run.js";
import { SandboxField, schemaWhy } from "./told.js";

/**
 * One coding agent an eval runs on (`targets` of {@link EvalDef}): its
 * harness, and what the eval's runs use there. No entry exports it: a target
 * is written inline, and `test/types/eval-options.ts` holds its members.
 *
 * @public
 */
export interface EvalTarget {
  /** The harness, from its adapter's function: `claudeCode()`, `codex({ … })`. */
  readonly harness: Harness;
  /** The model every run on this target uses; absent: what an eval on that harness uses by default. */
  readonly model?: string;
  /** The reasoning effort every run on this target uses. */
  readonly effort?: string | number;
  /** The sandbox of the runs on this target; absent: the eval's own `sandbox`. */
  readonly sandbox?: SandboxOption;
}

/**
 * An eval's targets, each by its name: letters, digits, `_` and `-`.
 *
 * @public
 */
export interface EvalTargets {
  readonly [name: string]: EvalTarget;
}

/** The fields a target sets for its runs, which nothing else may set beside it. */
const TARGETED = ["harness", "model", "effort"] as const;

const NAMES = 'targets: { name: { harness, model: "…" } }';

/** A target's fields, each read as the eval's own field of that name is. */
const TargetSchema = Schema.Struct({
  harness: Schema.Unknown.check(
    Schema.makeFilter((u) =>
      isHarness(u)
        ? undefined
        : "harness must be a harness value, as an adapter's function returns it",
    ),
  ),
  model: Schema.optional(Schema.String),
  effort: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  sandbox: Schema.optional(SandboxField),
});

const readTarget = Schema.decodeUnknownExit(TargetSchema, {
  onExcessProperty: "error",
});

const isRecord = (x: unknown): x is object =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** Why one target cannot run, or undefined. */
function targetWhy([name, target]: readonly [string, unknown]):
  | string
  | undefined {
  const at = `targets.${name}`;
  if (isHarness(target))
    return `${at} is a harness itself: write { harness: … } around it`;
  if (!isRecord(target) || !Object.hasOwn(target, "harness"))
    return `${at} must be an object that names its harness: ${NAMES}`;
  const r = readTarget(ownFields(target));
  return r._tag === "Success" ? undefined : `${at}: ${schemaWhy(r.cause)}`;
}

/** What a definition holds, as its targets are read. */
interface Declared {
  readonly targets?: unknown;
  readonly model?: unknown;
  readonly effort?: unknown;
}

/** Why the eval's own choice cannot stand beside its targets, or undefined. */
const ownChoice = (def: Declared): string | undefined =>
  (["model", "effort"] as const)
    .filter((f) => def[f] !== undefined)
    .map(
      (f) =>
        `${f}: an eval with targets names its ${f} in each target, not here`,
    )
    .at(0);

/** Why `def`'s targets cannot run, or undefined, also for an eval without any. */
export function targetsWhy(def: Declared): string | undefined {
  const { targets } = def;
  if (targets === undefined) return undefined;
  if (!isRecord(targets) || isHarness(targets))
    return `targets must be an object of targets by name: ${NAMES}`;
  const entries = Object.entries(targets);
  if (entries.length === 0)
    return `targets is empty: name at least one, ${NAMES}, or leave targets out`;
  return (
    keysRefusal(Object.keys(targets), "target") ??
    entries.map(targetWhy).find((w) => w !== undefined) ??
    ownChoice(def)
  );
}

/** The target a plan is made for: its name, and the harness value its requests are opened with. */
export interface NamedTarget {
  readonly name: string;
  readonly harness: Harness;
}

/**
 * Why a planned request cannot run on the target `name`, or undefined: it sets
 * a field the target sets, in its task or in an arm.
 */
export const beside = (
  requests: readonly RunRequest[],
  name: string,
): string | undefined =>
  requests
    .flatMap((r, i) =>
      TARGETED.filter((f) => r[f] !== undefined).map(
        (f) =>
          `case ${String(i)} sets ${f} for its run, and the eval runs on targets: the target "${name}" says the harness, model and effort, so remove ${f} from the task and its arms`,
      ),
    )
    .at(0);

/** What one target changes of a definition. */
type Choice = Pick<EvalTarget, "model" | "effort" | "sandbox">;

/**
 * `def` as it runs on `target`: the target's model and effort, its sandbox or
 * the eval's, and no targets. Everything else, a brand under a symbol
 * included, is `def`'s own.
 */
export function defOn<D extends Choice & { readonly targets?: unknown }>(
  { targets: _targets, ...def }: D,
  { model, effort, sandbox = def.sandbox }: EvalTarget,
): Omit<D, "targets"> & Choice {
  return {
    ...def,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(sandbox === undefined ? {} : { sandbox }),
  };
}
