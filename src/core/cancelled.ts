/**
 * The one guard both eval shapes put between a run and its scorer: a run
 * whose signal fired is never scored, recorded or replayed.
 */

/**
 * Throw for a run whose signal fired. A cancelled run's output is partial:
 * scored, or replayed later, it would count as a real trial, and its scorer's
 * judge would spend, so it is neither recorded nor scored (#527). The
 * runner's kill stops most cancelled runs; this covers one that finished as
 * the cancel arrived, and a sandboxed one whose kill reads as a clean exit.
 */
export function refuseCancelled(
  signal: Readonly<AbortSignal> | undefined,
): void {
  if (signal?.aborted === true) throw new Error("trial cancelled");
}
