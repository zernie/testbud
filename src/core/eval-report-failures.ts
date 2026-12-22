/**
 * The author-facing failure read off a finished trigger-rate or selection
 * report. Pure: the measurement (`src/eval.ts`) and its lock read the same text
 * from here.
 */

/**
 * The author-facing failure for a trigger-rate or selection report whose
 * runs were lost (`errored`), or undefined. These measurements declare no
 * `missing` share, so one lost run is beyond it: the rate is over the runs
 * that finished, and reading it as a pass or a fail would judge the runs
 * nobody saw. A loss that stopped the measurement (`experimental_stopped`)
 * is named first, with the runs it left unrun.
 */
export function erroredInReport(report: {
  readonly errored?: number;
  readonly experimental_stopped?: {
    readonly why: string;
    readonly notRun: number;
  };
}): string | undefined {
  const stopped = report.experimental_stopped;
  if (stopped !== undefined)
    return `a lost run stopped the measurement, so ${String(stopped.notRun)} run(s) never started: ${stopped.why}.\n  The rate is over the runs that finished before it: no lock is written, and the eval is incomplete.`;
  const errored = report.errored ?? 0;
  return errored === 0
    ? undefined
    : `${String(errored)} run(s) were lost (killed, crashed, errored or rate-limited, or the check could not tell), so the rate is over the runs that finished.\n  Those runs are not scored: no lock is written, and the eval is incomplete.`;
}
