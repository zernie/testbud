/**
 * The eval lock for a six-concept eval: the engine's `KitLock` port, over the
 * same `withEvalLock` the other measurements go through. `--check` hands
 * the engine the recorded run, whose statistics it judges the CURRENT
 * `assert` over, or fails stale; it never starts the harness. `--update` runs
 * the plan and records its report and bill.
 *
 * The plan, the definition's own values and the context check's policy on
 * the harness are hashed by `KIT_LOCK_SPEC` and the run recorded by
 * `./core/eval-kit/record.ts`, with what its runs showed of their context
 * as data beside it,
 * both through the lock's one value encoder; the definition's `lock.env` is
 * read as a measurement's is.
 * Its spec has no required `name`, so the lock is keyed by the eval's `name`
 * or else by the eval FILE that declares it (`evalLockName`).
 */
import * as R from "remeda";

import type {
  KitLock,
  KitLocked,
  KitOutcome,
  KitRan,
  LockedPlan,
} from "./core/eval-kit/engine.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import { workspaceHashOn } from "./core/eval-kit/workspace.js";
import type { SpecIO } from "./core/spec-field.js";
import {
  comparedEntry,
  recordOfEntry,
  type JudgedBy,
  type LockEntry,
} from "./core/eval-kit/record.js";
import { copyHasher } from "./eval-copy-hash.js";
import { lockDirOf, resolveLock, withEvalLock } from "./eval-lock-run.js";
import type { EvalContext, EvalProcess } from "./eval-process.js";
import {
  COVERED,
  DISK_SPEC_IO,
  KIT_PLAN_LOCK_SPEC,
  KNOB,
  LOCAL_ENV,
  LOCK_CONFIG,
  kitLockValue,
} from "./eval-spec-lock.js";
import { vocab as v, type FieldsOf } from "./core/spec-encode.js";
import type { ServedTally } from "./core/served-tally.js";
import type { HarnessRuntime } from "./core/runtime.js";
import type { JudgeLedger } from "./eval-kit-judge.js";
import type { ContextCheckPolicy, ContextLedger } from "./eval-kit-context.js";

/** What keys a six-concept eval's lock, and what it runs on. */
export interface KitLockKey {
  /** The definition: its values that steer a run are hashed, and its `lock` read. */
  readonly def: EvalDef<unknown, unknown, unknown>;
  /** The eval's `name`, else its file's path; none outside `testbud eval`. */
  readonly name: string | undefined;
  /** The lock's file under the lock directory, where it is not the slug of `name`. */
  readonly file?: string;
  /** The harness the runs drive: a lock recorded on one never replays on another. */
  readonly harness: string;
  /** That harness's runtime, whose version the lock records. */
  readonly runtime:
    | Pick<HarnessRuntime, "agentBinary" | "versionKey">
    | undefined;
  /** What a judge that names no model runs on: a lock graded by one never replays under another. */
  readonly judge: JudgedBy;
  /** Which judges graded the runs: `--update` records them beside the report. */
  readonly judges: Pick<JudgeLedger, "seen">;
  /** The model the eval runs on, or undefined where the harness picks its own; its effort is the definition's. */
  readonly model: string | undefined;
  /** Which model served the runs the eval finished (`KitRun.served`). */
  readonly served: () => ServedTally;
  /** Whether the context check ran, and could, on that harness: it decides which runs count. */
  readonly contextCheck: ContextCheckPolicy;
  /**
   * What the runs showed of their context: `--update` records its tally as
   * data beside the report, never in the hash, and `--check` hands it back.
   */
  readonly context: Pick<ContextLedger, "tally" | "replayed">;
  /** What copies the directories a request names and reads its workspace; none refuses both. */
  readonly machine: KitRunMachine | undefined;
}

/**
 * A six-concept eval's definition-level values: each one that steers a run
 * (where it runs, what it may spend, its sandbox, whether `run.sh` may run on
 * the host) is hashed; the rest is in the plan, is code, or is a knob.
 */
const KIT_DEF_LOCK_SPEC = v.struct({
  name: LOCK_CONFIG,
  lock: LOCK_CONFIG,
  // In the plan: the cases, one request each, the trial count and `missing`.
  cases: COVERED,
  task: COVERED,
  trials: COVERED,
  missing: COVERED,
  // Code, which the lock tracks as the eval file's; a piece's options are in the plan.
  score: v.code(),
  report: v.code(),
  // Judged over the recorded statistics as it reads NOW: a changed bar is a valid replay.
  assert: v.omit("verdict"),
  skipIf: v.optional(v.code()),
  // In the plan: each request is hashed AS RESOLVED (`./core/eval-kit/resolve.ts`),
  // with the model, effort, tools, mode and timeout it runs on, so a run's lock
  // records the model it used and none where the harness picks its own.
  model: COVERED,
  effort: COVERED,
  maxCostUsd: v.optional(v.number()),
  env: LOCAL_ENV,
  sandbox: v.optional(v.data()),
  // Whether a check's `run.sh` may run on the host: its presence moves scores, its reason is prose.
  unconfinedSh: v.optional(v.struct({ reason: v.omit("note") })),
  // One target's lock: its harness is in the lock's inputs, its model, effort and
  // options in each request, its sandbox in `sandbox` above.
  targets: COVERED,
  // Where the runs may go, not what they measure; its ports change every start.
  experimental_services: v.omit("placement"),
  concurrency: KNOB,
} satisfies FieldsOf<EvalDef<unknown, unknown, unknown>>);

/**
 * The context check's policy as the lock hashes it: each field, so a policy
 * that gains one (an opt-out's reason) must say how it is hashed.
 */
const CONTEXT_CHECK_LOCK_SPEC = v.struct({
  state: v.text(),
  harness: v.text(),
} satisfies FieldsOf<ContextCheckPolicy>);

/**
 * What a six-concept eval's lock hashes: its plan, its definition's own
 * values, and the context check it ran under, which decides which runs count.
 */
const KIT_LOCK_SPEC = v.struct({
  plan: KIT_PLAN_LOCK_SPEC,
  def: KIT_DEF_LOCK_SPEC,
  contextCheck: CONTEXT_CHECK_LOCK_SPEC,
});

/**
 * The spec a six-concept eval's lock hashes, before the disk it reads a
 * directory from: its declaration and its value. One builder for the lock and
 * for the test that pins what the lock hashes (`eval-kit-lock-inputs.test.ts`).
 */
export const kitLockedSpec = (
  def: EvalDef<unknown, unknown, unknown>,
  planned: LockedPlan,
  contextCheck: ContextCheckPolicy,
) => ({
  field: KIT_LOCK_SPEC,
  // By its string keys: a runner's brand is a symbol.
  value: {
    plan: kitLockValue(planned),
    def: Object.fromEntries(Object.entries(def)),
    contextCheck,
  },
});

const UNNAMED =
  "testbud eval --check: a cases/task/score/report eval is locked by its " +
  "`name` or by the eval file that declares it; run it as " +
  "`testbud eval <file> --check`, or give it a `name`.";

const isObject = (x: unknown): x is object =>
  typeof x === "object" && x !== null;

/**
 * Where a six-concept eval's lock lives: it names no dir of its own, so the
 * default under the eval's cwd. A run's workspace leaves it out
 * (`src/eval-kit-workspace.ts`), as the lock's hash of one does.
 */
export const kitLockDir = (proc: Pick<EvalProcess, "cwd">): string =>
  lockDirOf(undefined, proc);

/** The lock's mode and directory as the root read them, with the eval's declared `env`. */
const lockOf = (def: KitLockKey["def"], proc: EvalProcess) =>
  resolveLock(
    {
      dir: kitLockDir(proc),
      ...(def.lock?.env === undefined ? {} : { env: def.lock.env }),
    },
    proc,
  );

/**
 * Directories and workspaces by their content, on this machine's disk:
 * `machine` copies a directory as a run does and reads a run request's
 * repository (none refuses both), leaving out `lockDir`, which the lock
 * writes into either.
 */
export const diskSpecIO = (
  machine: KitRunMachine | undefined,
  lockDir: string,
): SpecIO => {
  if (machine === undefined) return DISK_SPEC_IO;
  const { workspace } = machine;
  return {
    ...DISK_SPEC_IO,
    copyHash: copyHasher(machine, lockDir),
    ...(workspace && {
      workspaceHash: (raw: unknown) =>
        workspaceHashOn(workspace, raw, [lockDir]),
    }),
  };
};

/** The `withEvalLock` arguments for `key` and `planned`. */
const lockArgs = (
  key: KitLockKey,
  planned: LockedPlan,
  { notify, proc }: EvalContext,
) => {
  const lock = lockOf(key.def, proc);
  return {
    name: key.name,
    ...(key.file === undefined ? {} : { file: key.file }),
    unnamed: UNNAMED,
    inputs: { measurement: "eval-kit", ...R.pick(key, ["harness", "judge"]) },
    spec: {
      ...kitLockedSpec(key.def, planned, key.contextCheck),
      io: diskSpecIO(key.machine, lock.dir),
    },
    ...(key.runtime && { runtime: key.runtime }),
    ...R.pick(key, ["model", "served"]),
    effort: key.def.effort,
    lock,
    refuse: (e: LockEntry) => (e.kind === "unrecorded" ? e.why : undefined),
    compared: comparedEntry,
    notify,
  };
};

/** `entry` with what its runs showed of their context and which judges graded them, when it is recorded. */
function withSeen(
  entry: LockEntry,
  { context, judges }: Pick<KitLockKey, "context" | "judges">,
): LockEntry {
  if (entry.kind !== "recorded") return entry;
  const by = judges.seen();
  const seen = {
    context: context.tally(),
    ...(by.length === 0 ? {} : { judges: by }),
  };
  return { ...entry, record: { ...entry.record, ...seen } };
}

/** The lock over `key`, in the mode and directory the root read; its notices go to `ctx.notify`. */
export function kitLock(key: KitLockKey, ctx: EvalContext): KitLock {
  return async <R>(
    planned: LockedPlan,
    run: () => Promise<KitRan<R>>,
  ): Promise<KitLocked<R>> => {
    // The entry a fresh run hands the lock, mapped back to the run it came
    // from; an entry the lock returns that is not here was read from disk.
    const fresh = new WeakMap<object, KitOutcome<R>>();
    const entry: unknown = await withEvalLock<LockEntry>(
      lockArgs(key, planned, ctx),
      async () => {
        const ran = await run();
        const recorded = withSeen(ran.entry, key);
        fresh.set(recorded, ran.outcome);
        return recorded;
      },
    );
    const live = isObject(entry) ? fresh.get(entry) : undefined;
    if (live !== undefined) return { kind: "ran", outcome: live };
    const record = recordOfEntry(entry);
    // A record with no tally claims none.
    if (record.context !== undefined) key.context.replayed(record.context);
    return { kind: "replayed", record };
  };
}
