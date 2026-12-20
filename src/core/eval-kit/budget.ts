/**
 * THE BUDGET of one `execute` call under `maxCostUsd` (`./execute.ts`): what
 * finished runs reported, the caps handed to runs still in flight, and the
 * share the next run may take. Charged plus held never exceeds the cap; a
 * run that finds no share left is never started. Keyed by the call's ledger.
 */
import type { RunUsage } from "../eval-driver.js";
import type { EvalDef } from "./def.js";

/** What the budget reads of a finished run: how it ended and what it reported. */
interface Spent {
  readonly kind: string;
  readonly usage: RunUsage;
}

/**
 * The eval's budget while runs are in flight: what finished runs reported,
 * the caps handed to runs still going, and how many runs have started.
 */
interface Budget {
  readonly spent: number;
  readonly held: number;
  readonly inFlight: number;
  readonly started: number;
}

const BUDGETS = new WeakMap<object, Budget>();

const budgetOf = (ledger: object): Budget =>
  BUDGETS.get(ledger) ?? { spent: 0, held: 0, inFlight: 0, started: 0 };

/** What a run may spend: no cap, a share of the budget, or none left. */
export type Hold =
  | { readonly kind: "uncapped" }
  | { readonly kind: "capped"; readonly cap: number }
  | { readonly kind: "stopped"; readonly why: string };

const stoppedWhy = (max: number, b: Budget): string =>
  `not run: the reported cost reached maxCostUsd ${String(max)} (${b.spent.toFixed(4)} spent, ${b.held.toFixed(4)} held by runs in flight)`;

/**
 * The next run's share and the budget after it is taken: what is neither
 * charged nor held, split over the runs that can be in flight with it (never
 * more than are left to start, so a short tail is not starved). Charged plus
 * held never exceeds `max`.
 */
function taken(
  def: Pick<EvalDef<never, never, never>, "maxCostUsd" | "concurrency">,
  runs: number,
  b: Budget,
): { readonly hold: Hold; readonly next: Budget } {
  const max = def.maxCostUsd;
  const left = { ...b, started: b.started + 1 };
  if (max === undefined) return { hold: { kind: "uncapped" }, next: left };
  const open = (def.concurrency ?? 1) - b.inFlight;
  const slots = Math.max(1, Math.min(open, runs - b.started));
  const share = (max - b.spent - b.held) / slots;
  if (share <= 0)
    return { hold: { kind: "stopped", why: stoppedWhy(max, b) }, next: left };
  return {
    hold: { kind: "capped", cap: share },
    next: { ...left, held: b.held + share, inFlight: b.inFlight + 1 },
  };
}

/**
 * What a run is charged: its reported cost; for a lost run that reported
 * none, its whole cap, since it may have spent up to it (runEval's rule,
 * testbud#416); a finished run that reports no cost (a harness that never
 * reports one) is charged nothing.
 */
function chargeOf(h: Hold, o: Spent): number {
  if (o.usage.costUsd.state === "reported") return o.usage.costUsd.value;
  return o.kind === "errored" && h.kind === "capped" ? h.cap : 0;
}

/** The budget once `h` is returned and the run's cost is charged. */
function settled(b: Budget, h: Hold, o: Spent): Budget {
  const cost = chargeOf(h, o);
  const back =
    h.kind === "capped"
      ? { held: b.held - h.cap, inFlight: b.inFlight - 1 }
      : {};
  return { ...b, ...back, spent: b.spent + cost };
}

/** Take the next run's hold from this call's budget. */
export function take(
  def: Pick<EvalDef<never, never, never>, "maxCostUsd" | "concurrency">,
  env: { readonly ledger: object; readonly runs: number },
): Hold {
  const { hold, next } = taken(def, env.runs, budgetOf(env.ledger));
  BUDGETS.set(env.ledger, next);
  return hold;
}

/** Return `h` to `ledger`'s budget and charge what `o` reported it spent. */
export function settle<O extends Spent>(ledger: object, h: Hold, o: O): O {
  BUDGETS.set(ledger, settled(budgetOf(ledger), h, o));
  return o;
}
