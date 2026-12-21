/**
 * The spec half of an eval lock (version 3): which of a spec's VALUES reach
 * the lock's `specHash`, and what `--check` does with it.
 *
 * The inputs view each runner builds (`inputsHash`) holds what steers the
 * model; it never held every value a spec can carry, so a `fired` check's
 * argument, or a value an eval file computed from an env variable, could move
 * while `--check` replayed the old result as fresh (testbud#1238). Each
 * declaration below names EVERY field of its spec, by `FieldsOf<Spec>`: a
 * value is encoded into `specHash`, or left out with its reason. A field a
 * spec gains does not compile until it is declared here.
 *
 * One encoder (`./core/spec-encode.ts`) serves both `--update`, which writes
 * the hash, and `--check`, which compares it: they cannot disagree.
 */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  specHashOf,
  specRefusalText,
  vocab as v,
  type FieldsOf,
  type SpecField,
  type SpecIO,
  type SpecRefusal,
} from "./core/spec-encode.js";
import { EvalSpecRefusalError } from "./core/regression-case-entries.js";
import { hashDir } from "./dir-hash.js";
import type { EvalArm, EvalSpec, TriggerRateSpec } from "./eval.js";
import type { SelectionMatrixSpec } from "./eval-define.js";
import type { EvalLock, LockDecision } from "./eval-lock.js";
import type { SkillPrompts } from "./scan-behavioral.js";
import * as R from "remeda";
import { pluginsOf, type RunRequest } from "./core/eval-kit/run.js";
import { dirsOnlyIO } from "./core/spec-field.js";
import type { LockedPlan } from "./core/eval-kit/engine.js";

export const KNOB = v.omit("knob");
export const COVERED = v.omit("covered");
const PLACEMENT = v.omit("placement");
export const LOCK_CONFIG = v.omit("lock-config");

/** A local run env: where the runs execute; its `reason` is prose. */
export const LOCAL_ENV = v.optional(
  v.struct({
    kind: v.text(),
    inherit: v.optional(v.text()),
    reason: v.omit("note"),
    home: v.optional(v.data()),
  }),
);

/** `measureTriggerRate`: what is not in its inputs view is here. */
export const TRIGGER_RATE_LOCK_SPEC = v.struct({
  name: LOCK_CONFIG,
  lock: LOCK_CONFIG,
  // In the inputs view as the packaged plugin's content and its competitors.
  pluginDir: COVERED,
  skillsDir: COVERED,
  installSet: COVERED,
  stubSkillBodies: COVERED,
  prompts: v.list(v.text()),
  irrelevantPrompts: v.optional(v.list(v.text())),
  fired: v.predicate(),
  model: v.optional(v.text()),
  effort: v.optional(v.data()),
  allowedTools: v.optional(v.list(v.text())),
  fixture: v.optional(v.record(v.text())),
  env: LOCAL_ENV,
  sandbox: PLACEMENT,
  minPrompts: KNOB,
  minDistance: KNOB,
  minModel: KNOB,
  trials: KNOB,
  timeoutMs: KNOB,
  spacingSec: KNOB,
  concurrency: KNOB,
} satisfies FieldsOf<TriggerRateSpec>);

const ARM = v.struct({
  // In the inputs view by content: each arm's subject digest and intercepts.
  project: COVERED,
  extensions: COVERED,
  interceptTools: COVERED,
  settings: v.optional(v.data()),
  model: v.optional(v.text()),
  effort: v.optional(v.data()),
} satisfies FieldsOf<EvalArm>);

/** `runEval`: the spec as the caller wrote it, before the boundary parses it. */
export const EVAL_SPEC_LOCK = v.struct({
  name: LOCK_CONFIG,
  lock: LOCK_CONFIG,
  arms: v.optional(v.record(ARM)),
  baseline: v.omit("verdict"),
  task: v.optional(v.text()),
  measure: v.optional(v.code()),
  checks: v.optional(v.list(v.check())),
  settings: v.optional(v.data()),
  model: v.optional(v.text()),
  effort: v.optional(v.data()),
  allowedTools: v.optional(v.list(v.text())),
  maxCostUsd: v.optional(v.number()),
  experimental_contextCheck: v.optional(v.bool()),
  // In the inputs view by content: digests, encoded stubs, env, workspace.
  project: COVERED,
  extensions: COVERED,
  interceptTools: COVERED,
  stubSkillBodies: COVERED,
  stubs: COVERED,
  env: COVERED,
  experimental_workspace: COVERED,
  experimental_regressionCases: COVERED,
  sandbox: PLACEMENT,
  unconfinedSh: PLACEMENT,
  trials: KNOB,
  timeoutMs: KNOB,
  spacingSec: KNOB,
  cache: KNOB,
  cacheDir: KNOB,
  concurrency: KNOB,
  rateLimitRetries: KNOB,
  retryBackoffMs: KNOB,
} satisfies FieldsOf<EvalSpec>);

/** `measureSelectionMatrix`: its whole spec, the plugin by content. */
export const SELECTION_MATRIX_LOCK_SPEC = v.struct({
  pluginDir: v.dir(),
  prompts: v.optional(
    v.record(
      v.struct({
        prompts: v.list(v.text()),
        irrelevant: v.omit("unread"),
      } satisfies FieldsOf<SkillPrompts>),
    ),
  ),
  model: v.optional(v.text()),
  effort: v.optional(v.data()),
  adapter: v.optional(v.harness()),
  harness: v.optional(v.text()),
  // Each must equal the adapter's, which is in the hash by name.
  layout: COVERED,
  dialect: COVERED,
  env: LOCAL_ENV,
  sandbox: PLACEMENT,
  trials: KNOB,
  concurrency: KNOB,
} satisfies FieldsOf<SelectionMatrixSpec>);

/** The request's own fields, as the lock reads each. */
const KIT_REQUEST_FIELDS = {
  prompt: v.text(),
  plugin: v.optional(v.dir()),
  skillsDir: v.optional(v.dir()),
  // A directory by its content, literal files by value (see `kitLockValue`).
  project: v.optional(
    v.struct({
      dir: v.optional(v.dir()),
      files: v.optional(v.record(v.text())),
    }),
  ),
  settings: v.optional(v.data()),
  model: v.optional(v.text()),
  effort: v.optional(v.data()),
  tools: v.optional(v.list(v.text())),
  stubSkillBodies: v.optional(v.bool()),
  // How long a run may go before it is killed and lost: a tighter one loses runs a looser one scores.
  timeoutMs: v.optional(v.number()),
  // Which calls are denied changes what the run does; a `when` RegExp hashes by source and flags.
  interceptTools: v.optional(v.data()),
  // A stub's answers are what the agent reads back; a RegExp token hashes by source and flags.
  experimental_stubs: v.optional(v.data()),
  // By the content it copies (tree, patch, deps), so `--check` reads it in any clone holding the commit.
  experimental_workspace: v.optional(v.workspace()),
} satisfies FieldsOf<RunRequest>;

/**
 * One planned request of a six-concept eval: every value that steers the run.
 * One plugin dir is `plugin`, whether the task wrote it as a string or a list
 * of one, so a lock recorded before lists existed still matches; several are
 * `plugins`, each by its content.
 */
const KIT_REQUEST = v.struct({
  ...KIT_REQUEST_FIELDS,
  plugins: v.optional(v.list(v.dir())),
});

/** A request's plugin dirs as {@link KIT_REQUEST} reads them: one is `plugin`, several `plugins`. */
function lockedPlugins(r: RunRequest): object {
  const dirs = pluginsOf(r);
  if (dirs.length === 1) return { plugin: dirs[0] };
  return dirs.length > 1 ? { plugins: dirs } : {};
}

/** A request's project as {@link KIT_REQUEST} reads it: a directory is named as one. */
const lockedProject = ({ project }: RunRequest): object =>
  project === undefined
    ? {}
    : { project: typeof project === "string" ? { dir: project } : project };

/** A request as {@link KIT_REQUEST} reads it. */
function lockedRequest(r: RunRequest): unknown {
  return {
    ...R.omit(r, ["project", "plugin"]),
    ...lockedPlugins(r),
    ...lockedProject(r),
  };
}

/**
 * A six-concept eval's plan: its cases, one request each, the trial count and
 * the share of lost runs its verdict tolerates. Its `task`, `score`, `report`
 * and `assert` are code, which the lock tracks as the eval file's.
 */
export const KIT_PLAN_LOCK_SPEC = v.struct({
  cases: v.list(v.data()),
  requests: v.list(KIT_REQUEST),
  trials: v.number(),
  missing: v.number(),
  /** Each piece's id and parsed options (`meta.key`): data, a marked directory by content, refused by path otherwise. */
  pieces: v.keyData(),
});

/** The plan as {@link KIT_PLAN_LOCK_SPEC} reads it: a project dir is named as one. */
export function kitLockValue(planned: LockedPlan): unknown {
  const { cases, requests, trials } = planned.plan;
  return {
    cases,
    requests: requests.map(lockedRequest),
    trials,
    missing: planned.missing,
    pieces: planned.pieces,
  };
}

/** A directory by its content, on this machine's disk; a workspace is refused. */
export const DISK_SPEC_IO: SpecIO = dirsOnlyIO(hashDir, "a spec");

/** A spec, with the declaration it is read through. */
export interface LockedSpec {
  readonly field: SpecField;
  readonly value: unknown;
  readonly io: SpecIO;
}

/** A spec value the lock cannot hash: refused before the first run. */
export class SpecValueRefusalError extends EvalSpecRefusalError {
  constructor(readonly refusal: SpecRefusal) {
    super(
      `${specRefusalText(refusal)}\n` +
        "  The eval lock hashes every value a spec holds, so `--check` can tell " +
        "when one changed, and it cannot hash this one faithfully.",
    );
  }
}

/** The spec's hash; throws {@link SpecValueRefusalError} for a value it cannot encode. */
export function lockedSpecHash(spec: LockedSpec): string {
  return Result.match(specHashOf(spec.field, spec.value, spec.io), {
    onSuccess: (hash): string => hash,
    onFailure: (refusal) => {
      throw new SpecValueRefusalError(refusal);
    },
  });
}

const SpecHashSchema = Schema.NonEmptyString;

/**
 * A lock's `specHash`, parsed: required on a version 3 lock, absent before.
 * Anything else throws with the fix rather than replay on a spec nobody checked.
 */
export function lockSpecHashOf(
  path: string,
  carries: boolean,
  raw: unknown,
): string | undefined {
  const fix = "delete it and re-run `testbud eval --update`";
  if (!carries && raw === undefined) return undefined;
  if (!carries)
    throw new Error(
      `eval lock: ${path} carries a \`specHash\`, which only a version 3 lock has — ${fix}`,
    );
  return Result.getOrThrowWith(
    Schema.decodeUnknownResult(SpecHashSchema)(raw),
    () =>
      new Error(
        `eval lock: ${path} has a missing or malformed \`specHash\` — ${fix}`,
      ),
  );
}

/** A replay turned stale when a spec value moved since the lock was recorded. */
export function staleOnSpec(
  decision: LockDecision,
  name: string,
  now: { readonly existing: EvalLock | null; readonly specHash: string },
): LockDecision {
  const recorded = now.existing?.specHash;
  if (decision.kind !== "replay" || recorded === undefined) return decision;
  if (recorded === now.specHash) return decision;
  return {
    kind: "stale",
    reason:
      `eval lock STALE for "${name}" — a value in the spec changed since the ` +
      `committed results were recorded (a check's argument, a setting, a value ` +
      `computed from the environment). Re-run \`testbud eval --update\` locally ` +
      `and commit the updated lock.`,
  };
}

/** The note a replayed lock prints when it predates the spec hash. */
export function specReplayNotes(
  name: string,
  lock: EvalLock,
): readonly string[] {
  return lock.specHash === undefined
    ? [
        `eval lock "${name}" was recorded before the lock hashed the spec's ` +
          `values: a change to a check's argument or a value read from the ` +
          `environment replays the old result. Run \`testbud eval --update\` to cover it.`,
      ]
    : [];
}
