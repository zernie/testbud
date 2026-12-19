/**
 * SCORE: every planned (case, trial) runs once and is scored while its run is
 * still live (its sandbox, its tree), through the RUN PORT the runner wires.
 *
 * Every planned run ends in exactly one outcome. A run that threw and a run
 * the budget stopped are `errored`, with the reason; a scorer that answered
 * "cannot tell" (`ctx.cannotTell`, or a thrown `CannotTellError`: a judge
 * with no verdict) is `cannot-tell`. Those are lost runs. A scorer that threw
 * anything else is `broken`: a bug in the eval, which fails it outright and
 * is never absorbed by `missing`. None of them is a value, and each keeps its
 * usage, so the bill counts what it spent.
 */
import { runEffect } from "../effect-run.js";
import * as R from "remeda";
import type { RunUsage } from "../eval-driver.js";
import type { HarnessLiveDriver, RunDefaults } from "../live-driver.js";
import { unreported } from "../reported.js";
import { cannotTell, isCannotTell } from "./cannot-tell.js";
import { CannotTellError, cannotTellWhy } from "../cannot-tell-error.js";
import type { EvalDef } from "./def.js";
import type { Plan } from "./plan.js";
import type { Run, RunRequest } from "./run.js";
import type { RunLoss } from "./samples.js";
import { rememberWorldLoss, worldStop } from "./world-stop.js";

/** What one run may spend: its share of the budget neither charged nor held by a run in flight. */
export interface RunLimits {
  /** The run's own cost cap; the harness ends a turn that would cross it. */
  readonly maxBudgetUsd?: number;
}

/** Runs a request and hands the finished run to `use` while it is still live. */
export interface RunPort {
  /** The harness name, for what it did not report. */
  readonly harness: string;
  /**
   * What a request gets when neither it nor the eval names it; the plan
   * resolves every request with them (`./resolve.ts`). Absent: requests run as
   * the task wrote them (a port in a test).
   */
  readonly defaults?: RunDefaults;
  /**
   * What the harness can observe, by the names a piece's `requires` uses
   * (`liveCapabilities`); the plan refuses a piece that requires one missing
   * here. Absent: nothing is checked (a port in a test).
   */
  readonly capabilities?: readonly string[];
  /** Whether a run reports its USD cost (`HarnessLiveDriver.costUsd`); absent: not known before a run. */
  readonly costUsd?: NonNullable<HarnessLiveDriver["costUsd"]>;
  /**
   * Ready the place every run goes (its sandbox, its login) once, before the
   * first run, given how many the plan holds. A rejection refuses the eval
   * before anything spends. Absent: there is nothing to ready.
   */
  begin?(runs: number): Promise<void>;
  run<T>(
    request: RunRequest,
    use: (run: Run) => Promise<T>,
    limits?: RunLimits,
  ): Promise<T>;
}

interface Slot {
  readonly index: number;
  readonly trial: number;
}

interface Base extends Slot {
  readonly usage: RunUsage;
  /** The agent's own strings of this run (the report's provenance rule). */
  readonly agent: readonly string[];
}

/** How one planned run ended. */
export type Outcome =
  | (Base & { readonly kind: "scored"; readonly value: unknown })
  | (Base & {
      readonly kind: "errored";
      readonly cause: RunLoss;
      readonly why: string;
    })
  | (Base & { readonly kind: "cannot-tell"; readonly why: string })
  /** A scorer that threw something other than "cannot tell": a bug in the eval. */
  | (Base & { readonly kind: "broken"; readonly why: string });

type Errored = Extract<Outcome, { readonly kind: "errored" }>;

const message = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/**
 * A run the harness said errored, thrown by a run port: lost, never scored,
 * and still billed what the harness reported it spent.
 */
export class LostRun extends Error {
  /** What ended the run; a port that names none lost it as `run-failed`. */
  readonly cause: RunLoss;
  constructor(
    why: string,
    readonly usage: RunUsage,
    cause: RunLoss = { kind: "run-failed" },
  ) {
    super(why);
    this.name = "LostRun";
    this.cause = cause;
  }
}

/** What a run the engine could not see spent: its own clock, nothing reported. */
export function silentUsage(harness: string, durationMs: number): RunUsage {
  const why = "the run ended before the harness reported";
  return {
    costUsd: unreported(harness, why),
    tokens: unreported(harness, why),
    cacheTokens: unreported(harness, why),
    durationMs,
  };
}

const agentOf = (run: Run): readonly string[] => [
  run.output,
  ...(run.replies.observable ? run.replies.items : []),
];

async function scoreRun<C, V, R>(
  def: EvalDef<C, V, R>,
  run: Run,
  at: Slot & { readonly c: C },
): Promise<Outcome> {
  const base = {
    index: at.index,
    trial: at.trial,
    usage: run.usage,
    agent: agentOf(run),
  };
  try {
    const v: unknown = await def.score(run, {
      case: at.c,
      trial: at.trial,
      cannotTell,
    });
    return isCannotTell(v)
      ? { ...base, kind: "cannot-tell", why: v.why }
      : { ...base, kind: "scored", value: v };
  } catch (e) {
    return { ...base, ...thrown(e) };
  }
}

/** A scorer's throw: "cannot tell" is a lost run, anything else a bug in the eval. */
const thrown = (
  e: unknown,
): { readonly kind: "cannot-tell" | "broken"; readonly why: string } =>
  e instanceof CannotTellError
    ? { kind: "cannot-tell", why: cannotTellWhy(e) }
    : { kind: "broken", why: `the scorer threw: ${message(e)}` };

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

interface Env {
  readonly port: RunPort;
  /** This call's budget, keyed by this object. */
  readonly ledger: object;
  /** How many runs the plan holds. */
  readonly runs: number;
}

const BUDGETS = new WeakMap<object, Budget>();

const budgetOf = (ledger: object): Budget =>
  BUDGETS.get(ledger) ?? { spent: 0, held: 0, inFlight: 0, started: 0 };

/** What a run may spend: no cap, a share of the budget, or none left. */
type Hold =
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
function chargeOf(h: Hold, o: Outcome): number {
  if (o.usage.costUsd.state === "reported") return o.usage.costUsd.value;
  return o.kind === "errored" && h.kind === "capped" ? h.cap : 0;
}

/** The budget once `h` is returned and the run's cost is charged. */
function settled(b: Budget, h: Hold, o: Outcome): Budget {
  const cost = chargeOf(h, o);
  const back =
    h.kind === "capped"
      ? { held: b.held - h.cap, inFlight: b.inFlight - 1 }
      : {};
  return { ...b, ...back, spent: b.spent + cost };
}

/** Take the next run's hold from this call's budget. */
function take(
  def: Pick<EvalDef<never, never, never>, "maxCostUsd" | "concurrency">,
  env: Env,
): Hold {
  const { hold, next } = taken(def, env.runs, budgetOf(env.ledger));
  BUDGETS.set(env.ledger, next);
  return hold;
}

/** Return `h` to `ledger`'s budget and charge what `o` reported it spent. */
function settle(ledger: object, h: Hold, o: Outcome): Outcome {
  BUDGETS.set(ledger, settled(budgetOf(ledger), h, o));
  return o;
}

const limitsOf = (h: Hold): RunLimits =>
  h.kind === "capped" ? { maxBudgetUsd: h.cap } : {};

const errored = (
  at: Slot,
  loss: { readonly cause: RunLoss; readonly why: string },
  usage: RunUsage,
): Errored => ({
  index: at.index,
  trial: at.trial,
  kind: "errored",
  ...loss,
  usage,
  agent: [],
});

interface Planned<C> extends Slot {
  readonly c: C;
  readonly request: RunRequest;
}

/** Run `at` under its share of the budget, and score it while it is live. */
const scoredRun = <C, V, R>(
  def: EvalDef<C, V, R>,
  port: RunPort,
  at: Planned<C> & { readonly hold: Hold },
): Promise<Outcome> =>
  port.run(at.request, (run) => scoreRun(def, run, at), limitsOf(at.hold));

/** A run that threw: lost, billed what it reported, else `silent`. */
const lostOutcome = (at: Slot, e: unknown, silent: RunUsage): Errored =>
  errored(
    at,
    {
      cause: e instanceof LostRun ? e.cause : { kind: "run-failed" },
      why: `the run failed: ${message(e)}`,
    },
    e instanceof LostRun ? e.usage : silent,
  );

/**
 * Run `at`, unless an earlier run was lost to a cause that reaches it
 * (`lossScope`): a fact of its case's world (a hook that never launched), or
 * one every run of the eval shares (a missing binary, a refused login, a rate
 * limit). It would be lost the same way, so it is lost now, with the same
 * cause, before it takes any budget.
 */
async function runOne<C, V, R>(
  def: EvalDef<C, V, R>,
  env: Env,
  at: Planned<C>,
): Promise<Outcome> {
  const stop = worldStop(env.ledger, at.index);
  if (stop === undefined) return startedRun(def, env, at);
  return errored(at, stop, silentUsage(env.port.harness, 0));
}

async function startedRun<C, V, R>(
  def: EvalDef<C, V, R>,
  env: Env,
  at: Planned<C>,
): Promise<Outcome> {
  const h = take(def, env);
  if (h.kind === "stopped")
    return errored(
      at,
      { cause: { kind: "over-budget" }, why: h.why },
      silentUsage(env.port.harness, 0),
    );
  const started = performance.now();
  try {
    const o = await scoredRun(def, env.port, { ...at, hold: h });
    return settle(env.ledger, h, o);
  } catch (e) {
    const silent = silentUsage(env.port.harness, performance.now() - started);
    const lost = lostOutcome(at, e, silent);
    return settle(env.ledger, h, rememberWorldLoss(env.ledger, lost));
  }
}

/** Every (case, trial) of `plan`, in plan order. */
const slotsOf = <C>(plan: Plan<C>): readonly Planned<C>[] =>
  R.zip(plan.cases, plan.requests).flatMap(([c, request], index) =>
    Array.from({ length: plan.trials }, (_, trial) => ({
      index,
      trial,
      c,
      request,
    })),
  );

/** Every planned run of `plan`, scored, in plan order. */
export async function execute<C, V, R>(
  def: EvalDef<C, V, R>,
  port: RunPort,
  plan: Plan<C>,
): Promise<readonly Outcome[]> {
  const slots = slotsOf(plan);
  const env = { port, ledger: {}, runs: slots.length };
  return runEffect(({ Effect }) =>
    Effect.forEach(slots, (at) => Effect.promise(() => runOne(def, env, at)), {
      concurrency: def.concurrency ?? 1,
    }),
  );
}
