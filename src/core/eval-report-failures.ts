/**
 * The author-facing failures read off a finished eval report — a stub call no
 * rule answered, an instruction file that missed the model's request. Pure: the
 * run pipeline (`src/eval.ts`), its lock and `testbud eval` all read the same
 * text from here.
 */
import type { EvalReport } from "./eval-report.js";
import { unansweredMessage, type ToolStub } from "./stub-rules.js";
import { contextFailure } from "./context-evidence.js";
import type { ServedTally } from "./served-tally.js";

/**
 * The author-facing failure for a report whose stubs left a call unanswered, or
 * undefined. One owner for the rule — `testbud eval`'s exit 2 and the lock's
 * refusal both read it — so a consumer whose `assert` calls no helper still
 * fails. Pure.
 */
export function unansweredInReport(
  report: Pick<EvalReport, "arms">,
  stubs: readonly ToolStub[],
): string | undefined {
  const calls = Object.values(report.arms).flatMap(
    (a) => a.unansweredStubCalls,
  );
  const message = unansweredMessage(calls, stubs);
  return message === undefined
    ? undefined
    : `${message}\n  The report is not a measurement: no lock is written, and \`testbud eval\` exits 2.`;
}

/**
 * The author-facing failure for a report where an instruction file missed the
 * model's request in some trial, or undefined (testbud#416). One owner, like
 * {@link unansweredInReport}: the lock's refusal and `testbud eval` read it.
 */
export function contextInReport(
  report: Pick<EvalReport, "arms">,
): string | undefined {
  const lines = contextFailure(report.arms);
  return lines === undefined
    ? undefined
    : `${lines}\n  Those trials are not scored: no lock is written, and the eval fails.`;
}

/**
 * The author-facing failure for a regression-case report where a trial's
 * tree could not be scored as the agent left it, or undefined (testbud#416).
 * Such a trial is left out of every rate, so a run that has one is not a
 * measurement: the lock's refusal and `testbud eval` read this.
 */
export function unscoredInReport(
  report: Pick<EvalReport, "experimental_regressionCases">,
): string | undefined {
  const lines = (report.experimental_regressionCases ?? []).flatMap((c) =>
    Object.entries(c.arms)
      .filter(([, a]) => a.unscored > 0)
      .map(
        ([arm, a]) =>
          `  ${c.id} / ${arm}: ${String(a.unscored)} trial(s) left unscored`,
      ),
  );
  return lines.length === 0
    ? undefined
    : `a trial's tree could not be scored as the agent left it (an unstaged path, a link out of the world, or an unhealthy scoring tree):\n${lines.join("\n")}\n  Those trials are not scored: no lock is written, and the eval fails.`;
}

/**
 * The author-facing failure for a report where a trial was lost: its run did
 * not finish (`classifyRun`), or its scoring could not tell (a judge that
 * gave no verdict, a check the run carries no evidence for), or undefined. Such a trial is in no rate, so the report is not a
 * measurement: the lock's refusal and `testbud eval` read this, like
 * {@link unscoredInReport}.
 */
export function lostInReport(
  report: Pick<EvalReport, "arms">,
): string | undefined {
  const lines = Object.entries(report.arms).flatMap(([arm, a]) =>
    (a.lost ?? []).map(
      (l) => `  ${arm} / trial ${String(l.trial + 1)}: ${l.why}`,
    ),
  );
  return lines.length === 0
    ? undefined
    : `a trial was lost (its run did not finish, or its scoring could not tell), so it is in no rate:\n${lines.join("\n")}\n  Those trials are not scored: no lock is written, and the eval is incomplete.`;
}

/**
 * The author-facing failure for an A/B report an arm of which is short:
 * trials a stop (the budget cap, a loss every trial shares) left unrun, or
 * undefined. A short arm is not the sample it was asked for, so the report is
 * not a measurement: the lock's refusal and `testbud eval` read this.
 */
export function notRunInReport(
  report: Pick<EvalReport, "arms">,
): string | undefined {
  const lines = Object.entries(report.arms).flatMap(([arm, a]) =>
    a.notRun === undefined
      ? []
      : [`  ${arm}: ${String(a.notRun)} trial(s) never started`],
  );
  return lines.length === 0
    ? undefined
    : `a stop (the maxCostUsd cap, or a loss every trial shares) left trials unrun, so an arm is short:\n${lines.join("\n")}\n  Those trials measured nothing: no lock is written, and the eval is incomplete.`;
}

/**
 * The author-facing failure for a trigger-rate or selection report whose
 * runs were lost (`errored`), or undefined. The older measurements declare no
 * `missing` share, so one lost run is beyond it: the rate is over the runs
 * that finished, and reading it as a pass or a fail would judge the runs
 * nobody saw. A loss that stopped the measurement (`experimental_stopped`)
 * is named first, with the runs it left unrun. Like {@link lostInReport}, the
 * lock's refusal and `testbud eval` read this.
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

/**
 * The author-facing failure for a report whose runs two models served under
 * one request (`experimental_served` is `mixed`), or undefined: an average
 * over two models is a number about neither.
 */
export function mixedServedIn(report: {
  readonly experimental_served?: ServedTally;
}): string | undefined {
  const served = report.experimental_served;
  return served?.kind === "mixed"
    ? `${served.why}.\n  Those runs measure no one model: no lock is written, and the eval is incomplete.`
    : undefined;
}

/**
 * Why a report's evidence is missing, so no claim over it may be judged, or
 * undefined: runs two models served under one request, an A/B report's
 * instruction file that missed the request, its unscored case trials, its
 * lost trials or its trials a stop left unrun, or a trigger-rate or
 * selection report's lost runs. THE one
 * reading of lost evidence: `testbud eval`'s `runFailure` and `assertRates`
 * both ask it, so a report cannot be incomplete to one and passing to the
 * other.
 */
export function lostEvidenceIn(
  report: (
    | Pick<EvalReport, "arms" | "experimental_regressionCases">
    | Parameters<typeof erroredInReport>[0]
  ) & { readonly experimental_served?: ServedTally },
): string | undefined {
  const mixed = mixedServedIn(report);
  if (mixed !== undefined) return mixed;
  if (!("arms" in report)) return erroredInReport(report);
  const context = contextInReport(report);
  return context === undefined
    ? (unscoredInReport(report) ??
        lostInReport(report) ??
        notRunInReport(report))
    : `an instruction file missed the model's request — those trials are not scored.\n${context}`;
}
