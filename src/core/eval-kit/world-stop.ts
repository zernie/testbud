/**
 * STOPS: the runs of one eval call a lost run says will be lost the same way
 * (`lossScope`). A loss that reaches its case (a hook that never launched, a
 * prompt too large to pass) stops that case's later trials; one that reaches
 * the eval (a binary that is not there, a login the harness refused, a rate
 * limit) stops every later run of the call. The engine does not start them
 * (`./execute.ts`): they would only spend. Keyed by the call's ledger, like
 * its budget.
 */
import { lossScope } from "../run-loss.js";
import type { RunLoss } from "./samples.js";

/** The lost run later runs are stopped by. */
export interface WorldLoss {
  readonly index: number;
  readonly trial: number;
  readonly cause: RunLoss;
  readonly why: string;
}

/** One call's stops: the first loss that reached the eval, and each case's first. */
interface Stops {
  readonly evalStop?: WorldLoss;
  readonly cases: ReadonlyMap<number, WorldLoss>;
}

const STOPS = new WeakMap<object, Stops>();

const NONE: Stops = { cases: new Map() };

/** What the cause was, for the line a not-started run carries. */
function lostTo(cause: RunLoss): string {
  switch (cause.kind) {
    case "not-started":
      return "a harness that did not start";
    case "setup-failed":
      return "its setup";
    case "rate-limited":
      return "a rate limit";
    case "model-substituted":
      return "a change of the model that served it";
    default:
      return "its world";
  }
}

/**
 * The not-run line for a later run of the whole eval. The case is counted from
 * 0, as the eval's own summary counts it; the trial from 1, as the case line
 * below does.
 */
const evalWhy = (first: WorldLoss): string =>
  `not run: case ${String(first.index)} trial ${String(first.trial + 1)} was lost to ${lostTo(first.cause)}, which every later run of this eval would meet: ${first.why}`;

/** The not-run line for a later trial of the same case. */
const caseWhy = (first: WorldLoss): string =>
  `not run: trial ${String(first.trial + 1)} of this case was lost to ${lostTo(first.cause)}: ${first.why}`;

/**
 * The loss a not-started run of case `index` carries, when an earlier run of
 * this call was lost to a cause that reaches it: the same cause, and why it
 * did not run. The eval's stop is asked first.
 */
export function worldStop(
  ledger: object,
  index: number,
): Pick<WorldLoss, "cause" | "why"> | undefined {
  const stops = STOPS.get(ledger) ?? NONE;
  const first = stops.evalStop;
  if (first !== undefined) return { cause: first.cause, why: evalWhy(first) };
  const own = stops.cases.get(index);
  return own && { cause: own.cause, why: caseWhy(own) };
}

/** `stops` with `lost` remembered, when it reaches past its run and is the first to. */
function withLoss(stops: Stops, lost: WorldLoss): Stops {
  switch (lossScope(lost.cause)) {
    case "run":
      return stops;
    case "case":
      return stops.cases.has(lost.index)
        ? stops
        : { ...stops, cases: new Map([...stops.cases, [lost.index, lost]]) };
    case "eval":
      return stops.evalStop === undefined
        ? { ...stops, evalStop: lost }
        : stops;
  }
}

/** `lost`, remembered as a stop when its cause reaches past its own run. */
export function rememberWorldLoss<L extends WorldLoss>(
  ledger: object,
  lost: L,
): L {
  STOPS.set(ledger, withLoss(STOPS.get(ledger) ?? NONE, lost));
  return lost;
}
