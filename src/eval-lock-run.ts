/**
 * A named eval's run through its lock: the lock settings a run resolves
 * (`resolveLock`), and the seam that replays a committed report on `--check`
 * and records a fresh one on `--update` (`withEvalLock`). The lock file itself
 * is `./eval-lock.ts`. Shared by the audit's trigger rate (`./eval.ts`), the
 * selection matrix and the eval kit (`./eval-kit-lock.ts`).
 */
import { resolve } from "node:path";

import {
  currentLockTracking,
  type LockTracking,
  type TrackedInputs,
} from "./core/eval-tracked.js";
import { isDatedModel } from "./core/model-id.js";
import type { Notify } from "./core/notice.js";
import type { HarnessRuntime } from "./core/runtime.js";
import type { ServedGroup, ServedTally } from "./core/served-tally.js";
import { harnessVersion } from "./eval-agent-spawn.js";
import { diffReportNumbers, formatLockUpdate } from "./eval-lock-diff.js";
import { servedUpdateLines } from "./eval-lock-served.js";
import {
  declaredEnvOf,
  staleOnDrift,
  trackedDrift,
} from "./eval-lock-tracked.js";
import {
  buildLock,
  decideLock,
  DEFAULT_LOCK_DIR,
  evalInputsHash,
  findLock,
  writeLock,
  type EvalLock,
  type EvalLockOptions,
  type FoundLock,
  type LockMode,
} from "./eval-lock.js";
import { outdatedText } from "./eval-lock-version.js";
import {
  floatingModelNotice,
  lockNote,
  lockWarning,
  replayNotices,
} from "./eval-notices.js";
import type { EvalProcess } from "./eval-process.js";
import {
  lockedSpecHash,
  staleOnSpec,
  type LockedSpec,
} from "./eval-spec-lock.js";

// ---------------------------------------------------------------------------
// The eval LOCK seam (see src/eval-lock.ts) — wraps a named eval's run so
// `--check` replays the committed report (no model) and `--update` records it.
// ---------------------------------------------------------------------------

/** Resolved lock settings for a run: mode (CLI/env) + where + the behavior epoch. */
export interface ResolvedLock {
  readonly mode: LockMode;
  readonly dir: string;
  readonly evalApiVersion: number;
  /** The env variable names the spec declares (`lock.env`), sorted. */
  readonly env: readonly string[];
}

/** Where a lock lives: the dir it names, else the default under the eval's cwd. */
export const lockDirOf = (
  over: Pick<EvalLockOptions, "dir"> | undefined,
  proc: Pick<EvalProcess, "cwd">,
): string => over?.dir ?? resolve(proc.cwd, DEFAULT_LOCK_DIR);

/**
 * The lock settings of a run: `over` where the spec or a test sets them, else
 * what the root read off the process (`TESTBUD_EVAL_LOCK`, the API epoch, the
 * working directory).
 */
export function resolveLock(
  over: EvalLockOptions | undefined,
  proc: Pick<EvalProcess, "lockMode" | "evalApiVersion" | "cwd">,
): ResolvedLock {
  return {
    mode: over?.mode ?? proc.lockMode,
    dir: lockDirOf(over, proc),
    evalApiVersion: over?.evalApiVersion ?? proc.evalApiVersion,
    env: declaredEnvOf(over?.env),
  };
}

/** A replayed lock's report, after notifying what the lock cannot see. */
function replayLock(
  name: string,
  existing: EvalLock | null,
  report: unknown,
  notify: Notify,
): unknown {
  if (existing) replayNotices(name, existing).forEach(notify);
  return report;
}

/** How `--update` records what the result depends on: through `tracking`, or not, and why. */
type Recording =
  | { readonly kind: "tracked"; readonly tracking: LockTracking }
  | { readonly kind: "untracked"; readonly why: string };

const NOT_UNDER_TESTBUD_EVAL =
  "recorded without tracking the eval's code (it did not run under " +
  "`testbud eval`): an edit to its code or a file it reads will replay this result.";

/**
 * How `--update` records, decided BEFORE the first paid run: a lock that
 * cannot name the code it depends on is refused, or written untracked with
 * the reason, never written over a tracked one.
 */
function recordingOf(
  mode: LockMode,
  tracking: LockTracking | undefined,
  found: FoundLock,
): Recording {
  if (tracking === undefined)
    return untracked(mode, NOT_UNDER_TESTBUD_EVAL, found);
  const ready = tracking.readiness();
  switch (ready.kind) {
    case "refused":
      throw new Error(`eval lock mode "${mode}": ${ready.why}`);
    case "ready":
      return { kind: "tracked", tracking };
    case "untracked":
      return untracked(mode, ready.why, found);
  }
}

/** Whether the committed lock, of any version, names the code it depends on. */
function tracksCode(found: FoundLock): boolean {
  switch (found.kind) {
    case "none":
      return false;
    case "outdated":
      return found.tracks;
    case "current":
      return found.lock.tracked !== undefined;
  }
}

/**
 * An untracked recording, refused over a tracked lock: every later `--check`
 * would replay what it wrote with only a warning.
 */
function untracked(mode: LockMode, why: string, found: FoundLock): Recording {
  if (tracksCode(found))
    throw new Error(
      `eval lock mode "${mode}": the committed lock tracks the eval's code, ` +
        `reads and env, and this run cannot record them, so it would overwrite ` +
        `it with a lock that tracks nothing (${why}). Record it with \`testbud eval --update\`.`,
    );
  return { kind: "untracked", why };
}

/** `--update`'s tracked inputs, recorded after the run, with their notes notified. */
function recordTracked(
  name: string,
  recording: Recording,
  at: { readonly env: readonly string[]; readonly notify: Notify },
): TrackedInputs | undefined {
  if (recording.kind === "untracked") {
    at.notify(lockWarning(`eval lock "${name}" ${recording.why}`));
    return undefined;
  }
  const recorded = recording.tracking.record(at.env);
  recorded.notes.forEach((n) => {
    at.notify(lockWarning(`eval lock "${name}": ${n}`));
  });
  return recorded.tracked;
}

/**
 * The committed lock of the eval `name`. One an earlier testbud recorded fails
 * `--check`, which cannot judge it, and is replaced by `--update`.
 */
function committedLock(
  { mode, dir }: ResolvedLock,
  { name, file }: { readonly name: string; readonly file: string | undefined },
  notify: Notify,
): FoundLock {
  const found = findLock(dir, name, file);
  if (found.kind !== "outdated") return found;
  if (mode === "check")
    throw new Error(outdatedText(`for "${name}"`, found.version));
  notify(
    lockNote(
      `eval lock "${name}": replacing a lock an older testbud recorded (lock version ${String(found.version)})`,
    ),
  );
  return found;
}

/** What `--check` says to an eval with no lock name: `unnamed`, or the spec's `name`. */
function unnamedInCheck(unnamed: string | undefined): string {
  return (
    unnamed ??
    `testbud eval --check: an unnamed eval cannot run in CI — it has no ` +
      `committed lock to replay, and running it would call the model. Add a ` +
      `\`name\` to the spec to gate it, or exclude it from the --check run.`
  );
}

/** Why `--check` stopped, with the migration hint when there was no lock at all. */
const staleText = (
  reason: string,
  existing: EvalLock | null,
  missing: string | undefined,
): string =>
  existing === null && missing !== undefined ? `${reason} ${missing}` : reason;

/** Warn about an undated model alias; a harness that picks its own model has none. */
const warnIfFloating = (model: string | undefined, notify: Notify): void => {
  if (model !== undefined && !isDatedModel(model))
    notify(floatingModelNotice(model));
};

/**
 * The stale line's model sentence, when the model the lock was recorded on is
 * not the one the eval now runs on: both models, and the two ways out. Empty
 * when they match or either side names none (a harness that picks its own).
 */
function modelMoved(
  recorded: string | undefined,
  now: string | undefined,
): string {
  if (recorded === undefined || now === undefined || recorded === now)
    return "";
  return (
    ` The lock was recorded on model "${recorded}" and the eval now runs on "${now}": ` +
    `re-record it with \`testbud eval --update\`, or set \`model: "${recorded}"\` ` +
    `to keep measuring on the recorded model.`
  );
}

/** Write `built` over `existing`, notifying what moved and which models served it. */
function writeRecorded(
  dir: string,
  built: EvalLock,
  at: {
    readonly file: string | undefined;
    readonly existing: EvalLock | null;
    readonly compared: ((report: unknown) => unknown) | undefined;
    readonly notify: Notify;
  },
): void {
  const { existing, compared = (report: unknown) => report } = at;
  const deltas = existing
    ? diffReportNumbers(compared(existing.report), compared(built.report))
    : [];
  writeLock(dir, built, at.file);
  const update = formatLockUpdate(built.name, deltas, existing === null);
  const served = servedUpdateLines(built.name, built.served, existing?.served);
  at.notify(lockNote([update, ...served].join("\n")));
}

/** Whether a produced report may be recorded, and which models served it. */
type Recordable =
  | { readonly kind: "refused"; readonly why: string }
  | { readonly kind: "record"; readonly groups: readonly ServedGroup[] };

/**
 * A report is recorded unless its producer refuses it or two models served
 * the runs of one request (a `mixed` tally). Pure.
 */
function recordable(
  refusal: string | undefined,
  served: ServedTally,
): Recordable {
  if (refusal !== undefined) return { kind: "refused", why: refusal };
  return served.kind === "mixed"
    ? { kind: "refused", why: served.why }
    : { kind: "record", groups: served.groups };
}

/**
 * Run a named eval through the lock. `off` → just `produce()`. `check` → replay a
 * matching committed lock (NO model call) or throw "stale". `update` → `produce()`,
 * write the lock, print the human-facing delta. The model is driven ONLY on the
 * run path — never on a clean `check`, which is what keeps the CI gate binary-free.
 * A lock-on run with no `name` is a LOUD skip (the lock needs a name to key the file).
 */
export async function withEvalLock<R>(
  args: {
    readonly name: string | undefined;
    /** The lock's file under the lock directory, where it is not the slug of `name`. */
    readonly file?: string;
    /** What `--check` says to an eval with no `name`; the spec's `name` by default. */
    readonly unnamed?: string;
    readonly inputs: unknown;
    /**
     * The spec as the caller wrote it, with its declaration: every value that
     * is not a knob is hashed into the lock's `specHash`, and one the encoder
     * cannot hash is refused before the first run.
     */
    readonly spec: LockedSpec;
    /** The runtime of the harness the runs drive, whose version the lock records; the default one when absent. */
    readonly runtime?: Pick<HarnessRuntime, "agentBinary" | "versionKey">;
    /** The model the runs use, or undefined where the harness picks its own. */
    readonly model: string | undefined;
    readonly effort?: string | number;
    readonly lock: ResolvedLock;
    /**
     * A reason this report must NOT be recorded, or undefined. A lock is a
     * claim that the committed numbers are a measurement; a report built on a
     * stub call nobody scripted is not one, so `--update` writes nothing.
     */
    readonly refuse?: (report: R) => string | undefined;
    /**
     * Which model served the report's runs: recorded in the lock, and a
     * `mixed` tally writes none. Required, so no measurement records a lock
     * without saying which model it measured.
     */
    readonly served: (report: R) => ServedTally;
    /** What of a report `--update` compares with the lock it replaces; all of it by default. */
    readonly compared?: (report: unknown) => unknown;
    /** Appended when `--check` finds no lock: how an eval that never had one migrates. */
    readonly missing?: string;
    /** Where each lock notice goes, as it arises: before a stale lock throws, too. */
    readonly notify: Notify;
  },
  produce: () => Promise<R>,
): Promise<R> {
  const { lock, notify } = args;
  if (lock.mode === "off") return produce();
  if (!args.name) {
    // An unnamed eval can't be keyed to a lock. In `check` (the CI gate) running
    // it would call the model — violating the no-model-in-CI contract and failing
    // for missing auth — so FAIL LOUDLY instead of silently hitting the model.
    // `update` (local, model available) keeps producing: the eval just isn't gated.
    if (lock.mode === "check") {
      throw new Error(unnamedInCheck(args.unnamed));
    }
    notify(
      lockWarning(
        `testbud eval --${lock.mode}: skipped the lock for an unnamed eval — set ` +
          `\`name\` on the spec to enable the staleness gate for it.`,
      ),
    );
    return produce();
  }
  warnIfFloating(args.model, notify);
  // OVERLAP, DELIBERATE — do not delete this as dead. Effort reaches the hash
  // twice: here (the CHOKEPOINT every seam passes through, so a future seam that
  // forgets to fold effort into its own `inputs` is still covered) and inside
  // each seam's `inputs` (which alone can see a PER-ARM override this line
  // cannot). Measured 2026-09-01: removing either one alone leaves the suite
  // green; removing BOTH fails `changing effort makes a committed lock STALE`.
  // That is two populations covered, not one line duplicated.
  const inputsHash = evalInputsHash({
    model: args.model,
    effort: args.effort,
    evalApiVersion: lock.evalApiVersion,
    inputs: args.inputs,
  });
  // Refused here, before the lock is read or a run starts.
  const specHash = lockedSpecHash(args.spec);
  const found = committedLock(
    lock,
    { name: args.name, file: args.file },
    notify,
  );
  const existing = found.kind === "current" ? found.lock : null;
  const tracking = currentLockTracking();
  const decision = staleOnDrift(
    staleOnSpec(
      decideLock(lock.mode, args.name, inputsHash, existing),
      args.name,
      {
        existing,
        specHash,
      },
    ),
    args.name,
    () => trackedDrift(existing, tracking, lock.env),
  );
  if (decision.kind === "stale")
    throw new Error(
      staleText(decision.reason, existing, args.missing) +
        modelMoved(existing?.model, args.model),
    );
  if (decision.kind === "replay")
    return replayLock(args.name, existing, decision.report, notify) as R;
  const recording = recordingOf(lock.mode, tracking, found);
  const report = await produce();
  const verdict = recordable(args.refuse?.(report), args.served(report));
  if (verdict.kind === "refused") {
    notify(
      lockWarning(
        `testbud eval --${lock.mode}: the lock for "${args.name}" was NOT written — ${verdict.why}`,
      ),
    );
    return report;
  }
  const tracked = recordTracked(args.name, recording, {
    env: lock.env,
    notify,
  });
  const builtLock = buildLock({
    name: args.name,
    inputsHash,
    specHash,
    model: args.model,
    effort: args.effort,
    harnessVersionKey: harnessVersion(args.runtime),
    evalApiVersion: lock.evalApiVersion,
    builtAt: new Date().toISOString(),
    report,
    tracked,
    served: verdict.groups,
  });
  writeRecorded(lock.dir, builtLock, {
    file: args.file,
    existing,
    compared: args.compared,
    notify,
  });
  return report;
}
