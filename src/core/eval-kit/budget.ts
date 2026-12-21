/**
 * THE BUDGET of one `execute` call under `maxCostUsd` (`./execute.ts`): what
 * finished runs and judge calls reported, the caps handed to runs and judge
 * calls still in flight, and the share the next one may take. Charged plus
 * held never exceeds the cap; a run that finds no share left is never
 * started, and a judge call that finds none gives no verdict. Keyed by the
 * call's ledger.
 */
import type { RunUsage } from "../eval-driver.js";
import type { Reported } from "../reported.js";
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

/** Each hold already returned: a hold is settled once, whoever settles it first. */
const SETTLED = new WeakSet<Hold>();

/**
 * Return `h` to `ledger`'s budget and charge what `o` reported it spent, once:
 * a finished run is settled before it is scored, so a judge call in its scorer
 * can take a share of what the run did not spend, and settling it again after
 * the scorer changes nothing.
 */
export function settle<O extends Spent>(ledger: object, h: Hold, o: O): O {
  if (SETTLED.has(h)) return o;
  SETTLED.add(h);
  BUDGETS.set(ledger, settled(budgetOf(ledger), h, o));
  return o;
}

/**
 * The judge call's share and the budget after it is taken: what is neither
 * charged nor held, split over this call and every run not yet started, so a
 * judge never takes the share a later run needs. Not a run: it starts none.
 */
function judgeTaken(
  max: number | undefined,
  runs: number,
  b: Budget,
): { readonly hold: Hold; readonly next: Budget } {
  if (max === undefined) return { hold: { kind: "uncapped" }, next: b };
  const share = (max - b.spent - b.held) / Math.max(1, runs - b.started + 1);
  if (share <= 0)
    return { hold: { kind: "stopped", why: judgeStoppedWhy(max, b) }, next: b };
  return {
    hold: { kind: "capped", cap: share },
    next: { ...b, held: b.held + share },
  };
}

const judgeStoppedWhy = (max: number, b: Budget): string =>
  `not judged: the reported cost reached maxCostUsd ${String(max)} (${b.spent.toFixed(4)} spent, ${b.held.toFixed(4)} held)`;

/** Reserve a judge call's share of this call's budget, before it runs. */
export function takeJudge(
  def: Pick<EvalDef<never, never, never>, "maxCostUsd">,
  env: { readonly ledger: object; readonly runs: number },
): Hold {
  const { hold, next } = judgeTaken(
    def.maxCostUsd,
    env.runs,
    budgetOf(env.ledger),
  );
  BUDGETS.set(env.ledger, next);
  return hold;
}

/** How a judge call ended, as the budget reads it. */
export interface JudgeSpent {
  /** `scored` gave a verdict; `errored` gave none, and may have spent up to its cap. */
  readonly kind: "scored" | "errored";
  /** What it reported spending; undefined when it never answered. */
  readonly costUsd: Reported<number> | undefined;
}

/**
 * Return a judge call's hold and charge it as a run is charged: its reported
 * cost, or its whole cap when it gave no verdict and reported none. Returns
 * the cost it reported, for the bill.
 */
export function settleJudge(ledger: object, h: Hold, o: JudgeSpent): number {
  const reported =
    o.costUsd?.state === "reported" ? o.costUsd.value : undefined;
  const cost =
    reported ?? (o.kind === "errored" && h.kind === "capped" ? h.cap : 0);
  const b = budgetOf(ledger);
  const held = h.kind === "capped" ? b.held - h.cap : b.held;
  BUDGETS.set(ledger, { ...b, held, spent: b.spent + cost });
  return reported ?? 0;
}
