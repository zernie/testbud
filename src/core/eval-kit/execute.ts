/**
 * SCORE: every planned (case, trial) runs once and is scored while its run is
 * still live (its sandbox, its tree), through the RUN PORT the runner wires.
 *
 * Every planned run ends in exactly one outcome. A run that threw is
 * `errored`, with the reason; a run a stop never started (the budget, or an
 * earlier loss every later run would meet) is `not-run`; a scorer that answered
 * "cannot tell" (`ctx.cannotTell`, or a thrown `CannotTellError`: a judge
 * with no verdict) is `cannot-tell` (`./scored.ts`). Those are lost runs, and a `not-run` one
 * is never inside the declared `missing` share (`./engine.ts`). A scorer that threw
 * anything else is `broken`: a bug in the eval, which fails it outright and
 * is never absorbed by `missing`; no run starts after one (`halted`), since
 * none could change that verdict. None of them is a value, and each keeps its
 * usage, so the bill counts what it spent.
 */
import { seal } from "../future.js";
import { refuseCancelled } from "../cancelled.js";
import { runEffect } from "../effect-run.js";
import * as R from "remeda";
import type { RunUsage } from "../eval-driver.js";
import type { EvalCapability, HarnessLiveDriver } from "../live-driver.js";
import { unreported, type Reported } from "../reported.js";
import { cannotTell } from "./cannot-tell.js";
import type { EvalDef, ScoreContext } from "./def.js";
import type { ResolveTarget } from "./field-support.js";
import type { Plan } from "./plan.js";
import type { PlannedRequest } from "./planned-request.js";
import type { Run } from "./run.js";
import type { RunLoss } from "./samples.js";
import { rememberWorldLoss, worldStop } from "./world-stop.js";
import { settle, take, type Hold } from "./budget.js";
import { contextJudge, judgeSpend, type JudgePort } from "./judge.js";
import { agentOf, scoredOrThrown } from "./scored.js";

/** What one run may spend: its share of the budget neither charged nor held by a run in flight. */
export interface RunLimits {
  /** The run's own cost cap; the harness ends a turn that would cross it. */
  readonly maxBudgetUsd?: number;
}

/** How the engine calls one run: what it may spend, and when nobody will read it. */
export interface RunCall {
  readonly limits: RunLimits;
  /**
   * Fires when the eval is interrupted and this run's outcome will never be
   * read. The port hands it to its runner (`AgentRunArgs.signal`), which stops
   * the agent: a run nobody reads still spends. Required, so no port call can
   * leave a run uncancellable.
   */
  readonly signal: AbortSignal;
}

/** Runs a request and hands the finished run to `use` while it is still live. */
export interface RunPort extends ResolveTarget {
  /**
   * What the harness can observe, by the names a piece's `requires` uses
   * (`liveCapabilities`); the plan refuses a piece that requires one missing
   * here. Absent: nothing is checked (a port in a test).
   */
  readonly capabilities?: readonly EvalCapability[];
  /** Whether a run reports its USD cost (`HarnessLiveDriver.costUsd`); absent: not known before a run. */
  readonly costUsd?: NonNullable<HarnessLiveDriver["costUsd"]>;
  /**
   * Ready the place every run goes (its sandbox, its login) once, before the
   * first run, given how many the plan holds and the requests they are of,
   * each of which may name a sandbox of its own. A rejection refuses the eval
   * before anything spends. Absent: there is nothing to ready.
   */
  begin?(runs: number, requests: readonly PlannedRequest[]): Promise<void>;
  /**
   * Run one judge turn and read it (`ctx.judge`). Absent: this port runs no
   * judge, and `ctx.judge` is refused by name at its first call.
   */
  readonly judge?: JudgePort;
  run<T>(
    request: PlannedRequest,
    use: (run: Run) => Promise<T>,
    call: RunCall,
  ): Promise<T>;
}

interface Slot {
  readonly index: number;
  readonly trial: number;
}

interface Base extends Slot {
  readonly usage: RunUsage;
  /** Its model turns; absent when the run ended before its scorer saw it. */
  readonly turns?: Reported<number>;
  /** What its scorer's judge calls reported spending; absent when none ran. */
  readonly judgeCostUsd?: number;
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
  /** A run a stop never started: it measured nothing and spent nothing. */
  | (Base & {
      readonly kind: "not-run";
      readonly cause: RunLoss;
      readonly why: string;
    })
  | (Base & { readonly kind: "cannot-tell"; readonly why: string })
  /** A scorer that threw something other than "cannot tell": a bug in the eval. */
  | (Base & { readonly kind: "broken"; readonly why: string })
  /**
   * A run a scorer bug kept from starting: the bug fails the eval whatever
   * the later runs show, so starting one would only spend. Never billed.
   */
  | (Base & { readonly kind: "halted"; readonly why: string });

type Errored = Extract<Outcome, { readonly kind: "errored" }>;
type NotRun = Extract<Outcome, { readonly kind: "not-run" }>;
type Halted = Extract<Outcome, { readonly kind: "halted" }>;

/** Each call's first scorer bug, keyed by the call's ledger: no run starts after it. */
const BUGS = new WeakMap<object, Slot>();

/** `o`, remembered as the call's bug when it is the first broken outcome. */
function rememberBug(ledger: object, o: Outcome): Outcome {
  if (o.kind === "broken" && !BUGS.has(ledger)) BUGS.set(ledger, o);
  return o;
}

/** A slot the call's first scorer bug kept from starting. */
const halted = (at: Slot, bug: Slot, harness: string): Halted => ({
  index: at.index,
  trial: at.trial,
  kind: "halted",
  why: `not run: the scorer of case ${String(bug.index)} trial ${String(bug.trial + 1)} threw, a bug in the eval that fails it whatever this run shows`,
  usage: silentUsage(harness, 0),
  agent: [],
});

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

/** Score `at.run` while it is live: its outcome, and what its judge calls spent. */
async function scoreRun<C, V, R>(
  def: EvalDef<C, V, R>,
  env: Env,
  at: Called<C> & { readonly run: Run },
): Promise<Outcome> {
  const tab = {};
  const judging = { ...env, def, judge: env.port.judge };
  const ctx = seal<ScoreContext<C>>({
    case: at.c,
    trial: at.trial,
    cannotTell,
    judge: contextJudge(judging, { tab, signal: at.signal }),
  });
  const ended = await scoredOrThrown(() => def.score(at.run, ctx));
  const judged = judgeSpend(tab);
  return {
    index: at.index,
    trial: at.trial,
    usage: at.run.usage,
    turns: at.run.turns,
    agent: agentOf(at.run),
    ...(judged === undefined ? {} : { judgeCostUsd: judged }),
    ...ended,
  };
}

interface Env {
  readonly harness: string;
  readonly port: RunPort;
  /** This call's budget, keyed by this object. */
  readonly ledger: object;
  /** How many runs the plan holds. */
  readonly runs: number;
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

/** A slot a stop answered before it took any budget: lost, and never started. */
const notRun = (
  at: Slot,
  stop: { readonly cause: RunLoss; readonly why: string },
  harness: string,
): NotRun => ({
  index: at.index,
  trial: at.trial,
  kind: "not-run",
  ...stop,
  usage: silentUsage(harness, 0),
  agent: [],
});

interface Planned<C> extends Slot {
  readonly c: C;
  readonly request: PlannedRequest;
}

/** A planned run, and the signal that fires when the eval no longer needs it. */
type Called<C> = Planned<C> & { readonly signal: AbortSignal };

/**
 * Run `at` under its share of the budget, and score it while it is live. The
 * finished run is charged before its scorer runs, so a judge call there takes
 * its share of what the run did not spend. A run whose signal fired is never
 * scored (`refuseCancelled`).
 */
const scoredRun = <C, V, R>(
  def: EvalDef<C, V, R>,
  env: Env,
  at: Called<C> & { readonly hold: Hold },
): Promise<Outcome> =>
  env.port.run(
    at.request,
    (run) => {
      refuseCancelled(at.signal);
      settle(env.ledger, at.hold, { kind: "finished", usage: run.usage });
      return scoreRun(def, env, { ...at, run });
    },
    { limits: limitsOf(at.hold), signal: at.signal },
  );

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
  at: Called<C>,
): Promise<Outcome> {
  const bug = BUGS.get(env.ledger);
  if (bug !== undefined) return halted(at, bug, env.port.harness);
  const stop = worldStop(env.ledger, at.index);
  if (stop !== undefined) return notRun(at, stop, env.port.harness);
  return rememberBug(env.ledger, await startedRun(def, env, at));
}

async function startedRun<C, V, R>(
  def: EvalDef<C, V, R>,
  env: Env,
  at: Called<C>,
): Promise<Outcome> {
  const h = take(def, env);
  if (h.kind === "stopped")
    return notRun(
      at,
      { cause: { kind: "over-budget" }, why: h.why },
      env.port.harness,
    );
  const started = performance.now();
  try {
    const o = await scoredRun(def, env, { ...at, hold: h });
    return settle(env.ledger, h, o);
  } catch (e) {
    const silent = silentUsage(env.port.harness, performance.now() - started);
    const lost = lostOutcome(at, e, silent);
    return settle(env.ledger, h, rememberWorldLoss(env.ledger, lost));
  }
}

/**
 * Every (case, trial) of `plan`: trial 1 of every case, then trial 2 of every
 * case. An eval often has one case per arm, so going case by case would run
 * the arms one after another, and a slow hour, a model rollout or a limit that
 * stops the eval would land on one of them.
 */
const slotsOf = <C>(plan: Plan<C>): readonly Planned<C>[] => {
  const cases = R.zip(plan.cases, plan.requests);
  return R.range(0, plan.trials).flatMap((trial) =>
    cases.map(([c, request], index) => ({ index, trial, c, request })),
  );
};

/**
 * {@link execute} as one Effect. Interrupting it (a timeout, a caller's
 * cancel) fires the signal of every run in flight, through the port to its
 * runner, which kills the agent: a run nobody will read stops spending. (#527)
 */
export const executing =
  <C, V, R>(def: EvalDef<C, V, R>, port: RunPort, plan: Plan<C>) =>
  (
    fx: Readonly<typeof import("effect")>,
  ): Readonly<import("effect").Effect.Effect<readonly Outcome[], unknown>> => {
    const slots = slotsOf(plan);
    const env = { harness: port.harness, port, ledger: {}, runs: slots.length };
    // The thunk must NAME its parameter: Effect passes the AbortSignal only
    // to a callback that declares one.
    const one = (at: Planned<C>) =>
      fx.Effect.tryPromise({
        try: (signal) => runOne(def, env, { ...at, signal }),
        catch: (error) => error,
      });
    return fx.Effect.forEach(slots, one, { concurrency: def.concurrency ?? 1 });
  };

/** Every planned run of `plan`, scored, in the order they start. */
export async function execute<C, V, R>(
  def: EvalDef<C, V, R>,
  port: RunPort,
  plan: Plan<C>,
): Promise<readonly Outcome[]> {
  return runEffect(executing(def, port, plan));
}
