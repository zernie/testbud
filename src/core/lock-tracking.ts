/**
 * The eval lock's view of the machine, injected per eval file by the program
 * that runs it (`src/eval-program.ts`) and read by the lock: whether
 * `--update` can record what a result depends on, what it recorded, and what
 * moved at `--check`. The recording itself is `./eval-tracked.ts`.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import type { TrackedInputs } from "./eval-tracked.js";

/**
 * Whether `--update` can record what an eval's result depends on, decided
 * before the first run: `ready`; `untracked`, where the lock is still written
 * but tracks nothing, so a later `--check` replays it with a warning (a Node
 * with no `module.registerHooks`, below 22.15, inside the engines range); or
 * `refused`, where no run may start (the recorder was never loaded).
 */
export type TrackingReadiness =
  | { readonly kind: "ready" }
  | { readonly kind: "untracked"; readonly why: string }
  | { readonly kind: "refused"; readonly why: string };

/**
 * The lock's view of the machine for ONE eval file, injected by the program
 * that runs it (`src/eval-program.ts`). A run without it (an eval run in a
 * caller's own process) records no tracked inputs, and `--check` says so.
 */
export interface LockTracking {
  /** At `--update`, before the first run: whether the inputs can be recorded. */
  readonly readiness: () => TrackingReadiness;
  /** At `--update`, after the run: the tracked inputs and one note per thing worth knowing. */
  readonly record: (declaredEnv: readonly string[]) => {
    readonly tracked: TrackedInputs;
    readonly notes: readonly string[];
  };
  /** At `--check`: one line per tracked input that moved (see `driftOf`). */
  readonly drift: (
    recorded: TrackedInputs,
    declaredEnv: readonly string[],
  ) => readonly string[];
}

/** Which eval of a file a lock tracks. */
export interface TrackedEval {
  /** Its key in the default export; absent for the one eval of a file. */
  readonly key?: string;
  /** Whether it runs on `targets`, which each keep a lock of their own. */
  readonly onTargets: boolean;
}

const trackingScope = new AsyncLocalStorage<LockTracking>();

/** Run `fn` with `tracking` as the lock's view of the machine for every eval it runs. */
export function withLockTracking<T>(tracking: LockTracking, fn: () => T): T {
  return trackingScope.run(tracking, fn);
}

/** The lock tracking of the current run, or undefined outside `testbud eval`. */
export function currentLockTracking(): LockTracking | undefined {
  return trackingScope.getStore();
}
