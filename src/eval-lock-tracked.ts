/**
 * The tracked half of an eval lock: parsing `tracked` and
 * `lock.env`, turning what moved into a stale decision, and the notes a
 * replay prints about what the lock cannot see. The recording and hashing
 * happen on the machine side and arrive here through {@link LockTracking}.
 */
import * as Schema from "effect/Schema";

import {
  byText,
  DeclaredEnvSchema,
  TrackedInputsSchema,
  type LockTracking,
  type TrackedInputs,
} from "./core/eval-tracked.js";
import type { EvalLock, LockDecision } from "./eval-lock.js";

/**
 * A lock's `tracked` field, parsed, or undefined for a lock recorded outside
 * `testbud eval`. A malformed one throws with the fix rather than replay on
 * inputs nobody checked.
 */
export function trackedOf(
  path: string,
  raw: unknown,
): TrackedInputs | undefined {
  if (raw === undefined) return undefined;
  try {
    return Schema.decodeUnknownSync(TrackedInputsSchema)(raw);
  } catch {
    throw new Error(
      `eval lock: ${path} has a malformed \`tracked\` field — delete it and re-run \`testbud eval --update\``,
    );
  }
}

/**
 * A spec's `lock.env`, parsed once at the boundary: a list of non-empty env
 * variable names, or none. Anything else throws, naming the field.
 */
export function declaredEnvOf(raw: unknown): readonly string[] {
  if (raw === undefined) return [];
  try {
    return [...Schema.decodeUnknownSync(DeclaredEnvSchema)(raw)].sort(byText);
  } catch {
    throw new Error(
      'eval lock: `lock.env` must be a list of environment variable names, e.g. ["THRESHOLD"]',
    );
  }
}

/**
 * One line per tracked input of a lock that moved. Empty for a lock that
 * tracks nothing. A tracked lock checked outside `testbud eval` cannot be
 * compared, so it gets one line and goes stale rather than replay unchecked.
 */
export function trackedDrift(
  existing: EvalLock | null,
  tracking: LockTracking | undefined,
  declaredEnv: readonly string[],
): readonly string[] {
  if (existing?.tracked === undefined) return [];
  if (tracking === undefined)
    return [
      "the lock was recorded by `testbud eval`, which tracks the eval's code, " +
        "reads and env; this run cannot compare them. Check it with the runner " +
        "that recorded it: `testbud eval --check`",
    ];
  return tracking.drift(existing.tracked, declaredEnv);
}

/**
 * A replay turned stale when what the eval reads moved. Only a replay is
 * checked, so `drift` runs (and hashes files) only when a replay is on the table.
 */
export function staleOnDrift(
  decision: LockDecision,
  name: string,
  drift: () => readonly string[],
): LockDecision {
  if (decision.kind !== "replay") return decision;
  const moved = drift();
  if (moved.length === 0) return decision;
  return {
    kind: "stale",
    reason:
      `eval lock STALE for "${name}" — what the eval reads changed since the ` +
      `committed results were recorded:\n` +
      moved.map((d) => `  ${d}\n`).join("") +
      `Re-run \`testbud eval --update\` locally and commit the updated lock.`,
  };
}

/** The warnings a replayed lock prints: what it cannot see. */
export function replayNotes(name: string, lock: EvalLock): readonly string[] {
  if (lock.tracked === undefined)
    return [
      `eval lock "${name}" was recorded without tracking the eval's code: an edit to ` +
        `its code, an import or a file it reads replays the old result. Run ` +
        `\`testbud eval --update\` to cover it.`,
    ];
  const enumerated = lock.tracked.envEnumerated
    ? [
        `eval lock "${name}": the eval's code enumerates process.env, so a change ` +
          `to a variable it passes on replays the old result (only lock.env is locked).`,
      ]
    : [];
  return [
    ...lock.tracked.envUnlocked.map(
      (n) =>
        `eval lock "${name}": the eval's code reads ${n} outside lock.env, so a change ` +
        `to it replays the old result (declare it in lock.env to lock it).`,
    ),
    ...enumerated,
  ];
}
