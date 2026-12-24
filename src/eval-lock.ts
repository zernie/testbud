/**
 * testbud — the eval LOCK (the CI staleness gate for evals run on a subscription).
 *
 * Real-model evals authenticate as your own `claude` CLI on your Claude
 * subscription, so they only run **locally** — never in CI (no metered key, and
 * the subscription can't be driven from a headless runner). That leaves a hole:
 * how does CI know the committed eval numbers still match the current inputs?
 * Someone edits a skill, forgets to re-eval, and ships stale results.
 *
 * The lock closes it with an **integrity hash**, NOT a cache: it is a COMMITTED
 * staleness stamp (`.testbud/eval-locks/<slug>.lock.json`), reviewed in the git
 * diff, checked in CI without ever touching the model.
 *
 * It is the snapshot/lockfile pattern (`Cargo.lock` + `npm ci`; `jest --ci` /
 * `cargo-insta`): you produce numbers locally with `--update`, commit the lock,
 * and CI runs `--check` — recompute the input hash, compare, and fail "stale,
 * re-run `--update`" on a mismatch. The committed diff of `recall: 0.90 → 0.65`
 * IS the quality gate a human reviews. The same integrity-hash-of-inputs idea
 * testbud already ships in `core/integrity.ts` (compiled markdown) and
 * `core/sidecar.ts` (spec inputs), applied a third time to eval results.
 *
 * Honest scope (no fiction): the lock promises "your committed results match your
 * current inputs," NOT "your results reflect current model behavior." Model /
 * harness drift is only caught when YOU re-run `--update` locally — there is no
 * automated live run, by design. The clean split that makes replay sound: the
 * lock stores only the model's OBSERVED BEHAVIOR (the report); the eval's own
 * `assert` re-runs live against the replayed report, so a threshold-only edit is a valid replay (no model call)
 * while an input change is stale. See `research/cache-invalidation.md`.
 *
 * Pure + model-free (the only side effects are the two small fs helpers).
 */
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readdirSync,
} from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { canonical } from "./core/canonical.js";
import { sha256short, type SHA256Hash } from "./core/hash.js";
import { byText, type TrackedInputs } from "./core/eval-tracked.js";
import type { ServedGroup } from "./core/served-tally.js";
import {
  lockAge,
  LOCK_VERSION,
  outdatedText,
  parsedFields,
} from "./eval-lock-version.js";

export { LOCK_VERSION } from "./eval-lock-version.js";
import { isEvalInputFile } from "./source-kinds.js";

export { isEvalInputFile } from "./source-kinds.js";

/**
 * The lock key of an eval file: its path from the working folder, `/`-separated,
 * so the same file keys the same lock on every machine. Pure.
 */
export function evalLockName(cwd: string, file: string): string {
  return relative(cwd, resolve(cwd, file)).split(sep).join(posix.sep);
}

/**
 * Lock mode: never touch the lock / verify-only (CI) / record-and-write (local).
 */
export type LockMode = "off" | "check" | "update";

/**
 * Per-spec lock overrides (`TriggerRateSpec.lock`). Normally the
 * mode comes from the CLI (`eval --check`/`--update` → `TESTBUD_EVAL_LOCK`) and
 * the dir/epoch from defaults/config; set these to drive the lock programmatically
 * (or to point a test at a throwaway dir). Each field falls back to its env/default.
 */
export interface EvalLockOptions {
  /** Override the lock mode (else `TESTBUD_EVAL_LOCK`, else `off`). */
  readonly mode?: LockMode;
  /** Override the lock directory (else `<cwd>/.testbud/eval-locks`). */
  readonly dir?: string;
  /** Override the behavior epoch (else `TESTBUD_EVAL_API_VERSION`, else 1). */
  readonly evalApiVersion?: number;
  /**
   * Environment variables the result depends on, by name — a `fired` that
   * reads `process.env.THRESHOLD`, say. Each value is hashed into
   * the lock, so `testbud eval --check` goes stale when it changes. Never
   * declare a secret: a hash of a short value can be guessed. A variable the
   * eval's code reads without declaring it is named in a warning on every
   * `--update` and `--check`, and a change to it replays the old result.
   */
  readonly env?: readonly string[];
}

/** Default directory for committed eval locks (tracked, NOT gitignored). */
export const DEFAULT_LOCK_DIR = ".testbud/eval-locks";

/**
 * The model-affecting inputs hashed into a lock's `inputsHash`. Everything here
 * is something that, if it changes, means the recorded model behavior is stale
 * and you MUST re-drive the model (→ subscription → local). Deliberately EXCLUDED:
 * the scoring `measure`/assertions (re-run live against the replayed report), the
 * trial count (a sample-size knob, not a behavior input), and per-run env noise.
 */
export interface EvalLockInputs {
  /**
   * Model id used (folded in; a floating alias can't detect weight drift —
   * warned), or undefined where the harness picks its own model.
   */
  readonly model: string | undefined;
  /**
   * Reasoning budget (`--effort`) the run was pinned to, or undefined for the
   * harness default. Hashed because it steers the model — the criterion this
   * interface already states — so a committed report recorded at one effort is
   * STALE for a run at another. `undefined` is dropped by `JSON.stringify`, so
   * locks committed before effort existed keep their hash and still replay.
   *
   * Caveat kept honest: "omitted" means the harness's own default, which is
   * per-model and can move between builds — reproducible only modulo that, the
   * same class of provenance caveat as `harnessVersion` below.
   */
  readonly effort?: string | number;
  /**
   * A hand-bumped behavior epoch the project owns (`.testbudrc.json`
   * `eval.apiVersion`), bumped when a harness-side change YOU made (a CLAUDE.md
   * edit, a global hook) would shift eval outputs but isn't otherwise in the
   * inputs. The escape hatch for "force a re-eval."
   */
  readonly evalApiVersion: number;
  /**
   * The seam-specific canonical input object — the tasks/prompts/files/settings/
   * sorted-tools/pluginDirHash/serialized-checks that steer the model. Assembled
   * by each entry point (it knows its own shape) and hashed opaquely here.
   */
  readonly inputs: unknown;
  /**
   * Never hashed: which model SERVED the runs is what a run found, not what
   * it was asked, so a moved served model never turns a lock stale. `never`
   * so a caller cannot pass it; the hash also picks its fields by name.
   */
  readonly served?: never;
}

/**
 * Why the harness binary version is **NOT** hashed (only recorded as provenance):
 * `--check` runs in CI where `claude` is PINNED to a fixed version, while a dev's
 * local `claude` is whatever they have — folding the version into the hash would
 * false-trip `--check` on every PR where those differ. It is also the lock's
 * honest scope: the gate verifies your committed results match your current
 * *author-controlled inputs*, not current model/harness behavior (there is no
 * automated live run). Harness/model drift is caught when YOU re-run `--update`
 * locally and review the moved numbers in the git diff. Keeping the version out
 * of the hash is what lets `--check` stay binary-free + deterministic in CI.
 * (The eval CACHE still keys on it — that's local replay soundness, a different
 * axis.) See research/cache-invalidation.md.
 */

/** Deterministic content hash of a lock's model-affecting inputs. */
export function evalInputsHash(input: EvalLockInputs): SHA256Hash {
  const { model, effort, evalApiVersion, inputs } = input;
  return sha256short(
    JSON.stringify(canonical({ model, effort, evalApiVersion, inputs })),
  );
}

/** A committed eval lock: the integrity stamp + the replayable recorded report. */
export interface EvalLock {
  readonly version: number;
  /** The eval's report name (human-facing; also the lock filename slug source). */
  readonly name: string;
  /** Hash of the model-affecting inputs ({@link evalInputsHash}). */
  readonly inputsHash: string;
  /**
   * Hash of every value the spec holds that is not a knob (`./eval-spec-lock.ts`):
   * a check's argument, a setting, a value an eval file computed from the
   * environment.
   */
  readonly specHash: string;
  /**
   * The model id the report was produced against (for the drift warning and
   * the stale message); undefined (absent on disk) where the harness picked
   * its own.
   */
  readonly model: string | undefined;
  /**
   * The effort the report was produced at, or undefined for the harness default
   * (provenance; already in the hash). Recorded because the complaint that
   * motivated effort support was not only that it could not be SET — it was that
   * nothing in the run record said which effort produced the numbers.
   */
  readonly effort?: string | number;
  /** The harness version token at record time (provenance; already in the hash). */
  readonly harnessVersionKey: string;
  /** The behavior epoch at record time (provenance; already in the hash). */
  readonly evalApiVersion: number;
  /** ISO-8601 timestamp the lock was recorded (provenance; NOT in the hash). */
  readonly builtAt: string;
  /**
   * The entry point's recorded report — the model's observed behavior, REPLAYED
   * verbatim on `--check` so the script's own assertions judge it. Stored as the
   * exact report the entry point returned
   * so replay is transparent to the caller.
   */
  readonly report: unknown;
  /**
   * What the eval read besides its spec — its code closure, the project files
   * its code read, its declared env — recorded by `testbud eval --update`.
   * Absent on a lock recorded outside `testbud eval`: such a lock replays with a note on every `--check`.
   */
  readonly tracked?: TrackedInputs;
  /**
   * Which model served the recorded runs, per requested model
   * (`./eval-lock-served.ts`): an output, never hashed.
   */
  readonly served: readonly ServedGroup[];
}

/** Filesystem-safe slug for a report name (the lock filename). */
export function lockSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "eval";
}

/** What every lock file's name ends with. */
export const LOCK_EXTENSION = ".lock.json";

/** The lock file an eval's name gives, for an eval that says no other. */
export const slugFile = (name: string): string =>
  `${lockSlug(name)}${LOCK_EXTENSION}`;

/**
 * Path to an eval's lock under `dir`: `file` where the eval says which (one of
 * several in its file, `./eval-lock-files.ts`), else the slug of its name.
 */
export function lockPath(
  dir: string,
  name: string,
  file: string = slugFile(name),
): string {
  return join(dir, file);
}

/** What an eval's lock file holds. */
export type FoundLock =
  /** No file, or one that holds another eval's lock. */
  | { readonly kind: "none" }
  /** A lock an earlier testbud recorded; `tracks` says whether it names the code it depends on. */
  | {
      readonly kind: "outdated";
      readonly version: number;
      readonly tracks: boolean;
    }
  | { readonly kind: "current"; readonly lock: EvalLock };

const NONE: FoundLock = { kind: "none" };

/** The JSON object in the lock at `path`; anything else throws, saying how to recover. */
function rawLock(path: string): Record<string, unknown> {
  const raw = readFileSync(path, "utf-8");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `eval lock: corrupt lock ${path} (invalid JSON) — delete it and re-run \`testbud eval --update\``,
    );
  }
  if (typeof data !== "object" || data === null)
    throw new Error(`eval lock: ${path} is not a JSON object`);
  return data as Record<string, unknown>;
}

/**
 * Find a named eval's lock. A lock of an earlier version is said to be one and
 * is never read further. A corrupt lock, or one of a newer version, **throws**:
 * a broken lock is a real failure the CI gate must surface, not silently
 * treat as "no lock" (which would let a stale eval pass).
 */
export function findLock(dir: string, name: string, file?: string): FoundLock {
  const path = lockPath(dir, name, file);
  if (!existsSync(path)) return NONE;
  const obj = rawLock(path);
  const age = lockAge(path, obj.version);
  // Slug collision guard: two distinct names can normalize to the same file
  // (`foo/bar` and `foo bar` → `foo-bar.lock.json`). A lock whose stored `name`
  // differs from the one requested belongs to the OTHER eval — treat it as a
  // MISS (not this eval's lock) so `--check` degrades to "stale → re-run" and
  // NEVER replays the wrong eval's report. The stored name is the source of truth.
  if (obj.name !== name) return NONE;
  if (age.kind === "outdated")
    return { ...age, tracks: obj.tracked !== undefined };
  const lock = obj as unknown as EvalLock;
  return { kind: "current", lock: { ...lock, ...parsedFields(path, obj) } };
}

/** A named eval's lock, or `null` where there is none; one of an earlier version throws with the fix. */
export function readLock(
  dir: string,
  name: string,
  file?: string,
): EvalLock | null {
  const found = findLock(dir, name, file);
  if (found.kind === "outdated")
    throw new Error(outdatedText(lockPath(dir, name, file), found.version));
  return found.kind === "current" ? found.lock : null;
}

/**
 * Whether ANY lock has been committed under `dir`. `eval --check` fails when none
 * is (#197): with no lock there is no recorded result to verify the current inputs
 * against, so a pass would mean nothing was checked. Once the first lock is
 * committed, every named eval is held to having a fresh one (a new unlocked eval
 * then reads as stale). The edit-time nudge also stays silent until then.
 */
export function anyLocksCommitted(dir: string): boolean {
  return countLocks(dir) > 0;
}

const StoredName = Schema.fromJsonString(
  Schema.Struct({ name: Schema.String }),
);

/** A lock file on disk: its path, its file under the lock directory, and the eval name it stores ("" where it holds none). */
export interface StoredLock {
  readonly path: string;
  readonly file: string;
  readonly name: string;
}

/** Every lock under `dir`, with the name it stores. */
export const storedLocks = (dir: string): readonly StoredLock[] =>
  lockFilesUnder(dir).map((file) => {
    const path = join(dir, file);
    const stored = Schema.decodeUnknownOption(StoredName)(
      readFileSync(path, "utf-8"),
    );
    return { path, file, name: Option.getOrUndefined(stored)?.name ?? "" };
  });

/** Every lock file under `dir`, `/`-separated from it, in a stable order: none when the dir does not exist. */
function lockFilesUnder(dir: string): readonly string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(LOCK_EXTENSION))
    .map((f) => f.split(sep).join(posix.sep))
    .sort(byText);
}

/**
 * How many locks are committed under `dir` — 0 when the dir does not exist.
 *
 * No try/catch around the read: `anyLocksCommitted` never had one, and adding a
 * branch here that no test can reach would trade a real coverage line for a
 * defensive case the caller already survives (an unreadable `.testbud/` is a
 * broken checkout, not a state this counter should paper over).
 */
export function countLocks(dir: string): number {
  return lockFilesUnder(dir).length;
}

/**
 * The NON-BLOCKING nudge to emit after an eval-input edit when committed locks
 * exist, or `null` for no nudge. Self-gating: it stays silent until you've opted
 * into the lock (committed one), so it can't annoy a repo that doesn't use evals.
 * It deliberately does NOT recompute staleness (that needs the eval script + is
 * the job of `eval --check`) — a reminder, not a gate. The honest harness-neutral
 * reminder; how it reaches the agent (both CC and Codex inject `additionalContext`
 * on `PostToolUse`) is the caller's concern. See docs/harness-testing-*.md.
 */
export function evalLockNudge(
  filePath: string,
  lockDir: string,
): string | null {
  if (!isEvalInputFile(filePath)) return null;
  if (!anyLocksCommitted(lockDir)) return null;
  return (
    `testbud: you edited ${filePath}, which can change an eval's inputs — a ` +
    `committed eval lock may now be stale. When you're done, run ` +
    `\`testbud eval --update\` (local, on your subscription) and commit the ` +
    `updated lock; CI's \`testbud eval --check\` will otherwise flag it stale. ` +
    `This is a reminder, not a block.`
  );
}

/** Write a named eval's lock (pretty JSON for a reviewable git diff), at `file` as {@link lockPath} reads it. */
export function writeLock(dir: string, lock: EvalLock, file?: string): void {
  const path = lockPath(dir, lock.name, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(lock, null, 2) + "\n");
}

/**
 * Build a fresh lock envelope from a just-recorded report (the `--update` write).
 * `builtAt` is passed in (never read from the clock here) so the module stays
 * pure + deterministically testable; the CLI stamps the real timestamp.
 */
export function buildLock(args: {
  readonly name: string;
  readonly inputsHash: string;
  readonly specHash: string;
  readonly model: string | undefined;
  readonly effort?: string | number;
  readonly harnessVersionKey: string;
  readonly evalApiVersion: number;
  readonly builtAt: string;
  readonly report: unknown;
  readonly tracked?: TrackedInputs;
  readonly served: readonly ServedGroup[];
}): EvalLock {
  const { tracked, ...rest } = args;
  return tracked === undefined
    ? { version: LOCK_VERSION, ...rest }
    : { version: LOCK_VERSION, ...rest, tracked };
}

/** What the lock layer decides an entry point should do for this run. */
export type LockDecision =
  /** Drive the model normally (mode `off`, or `update`, or `check` with no lock-skip). */
  | { readonly kind: "run" }
  /** `check` + a matching fresh lock → return the recorded report, NO model call. */
  | { readonly kind: "replay"; readonly report: unknown }
  /** `check` + a missing/stale lock → fail; the caller throws `reason`. */
  | { readonly kind: "stale"; readonly reason: string };

/**
 * Decide what `check` mode should do given the current input hash and the
 * committed lock. `off`/`update` always `run` (update records afterwards). `check`
 * replays a matching lock (no model) and is `stale` on a missing lock or a hash
 * mismatch — the deterministic CI gate.
 */
export function decideLock(
  mode: LockMode,
  name: string,
  currentHash: string,
  existing: EvalLock | null,
): LockDecision {
  if (mode !== "check") return { kind: "run" };
  if (!existing)
    return {
      kind: "stale",
      reason:
        `eval lock missing for "${name}" — no committed results to verify against. ` +
        `Run \`testbud eval --update\` locally (on your subscription) and commit the lock.`,
    };
  if (existing.inputsHash !== currentHash)
    return {
      kind: "stale",
      reason:
        `eval lock STALE for "${name}" — the inputs changed since the committed results ` +
        `were recorded (skill/prompts/model/harness/apiVersion). Re-run ` +
        `\`testbud eval --update\` locally and commit the updated lock.`,
    };
  return { kind: "replay", report: existing.report };
}

/**
 * Read the lock mode from the environment (`TESTBUD_EVAL_LOCK`), set by the CLI's
 * `eval --check` / `--update` flags. A run knob (like `TESTBUD_TRIALS`): the CLI
 * is the only place that should set it. Anything unrecognized → `off`.
 */
export function lockModeFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): LockMode {
  const v = env.TESTBUD_EVAL_LOCK;
  return v === "check" || v === "update" ? v : "off";
}

/**
 * The behavior epoch (`evalApiVersion`) for this run, read from the env the CLI
 * populates from `.testbudrc.json` `eval.apiVersion`. Default 1. A malformed
 * value falls back to 1 (never throws) — the lock stays usable.
 */
export function evalApiVersionFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): number {
  const raw = env.TESTBUD_EVAL_API_VERSION;
  if (raw === undefined) return 1;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}
