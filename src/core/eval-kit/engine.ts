/**
 * THE ENGINE: plan → score → ledger → reduce → gate, for an eval declared in
 * the six-concept form (cases, trials, task, score, report, assert).
 *
 * Its one promise: missing evidence never becomes a number or a pass.
 * - The LEDGER is counted from the plan, per case, before `report` runs: a case
 *   whose lost runs exceed the declared `missing` share, or any run a stop never
 *   started, makes the eval incomplete, whatever the statistics say
 *   (`./ledger.ts`). The report is then still built, to be printed; no claim
 *   is judged over it.
 * - `report` gets the engine's Samples (frozen, over a copy of the cases) and the
 *   bill (totals only); a number outside a Stat in what it returns, or one of the
 *   agent's own strings, fails the eval.
 * - The gate's claims are judged in three-valued logic; only TRUE passes.
 *
 * - The eval LOCK, when wired, decides after the plan and before any run: it
 *   hashes the plan, fails stale, or runs the plan and records its report and
 *   bill (`./record.ts`); on replay the engine judges the CURRENT `assert`
 *   over the recorded statistics, not a recorded verdict. Both the hash
 *   and the record go through the lock's one value encoder
 *   (`../spec-encode.ts`).
 */
import { seal } from "../future.js";
import { billOf, type UsageSummary } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { parseDef, type EvalDef } from "./def.js";
import { execute, type Outcome, type RunPort } from "./execute.js";
import { ledgerWhy, notRunWhy } from "./ledger.js";
import { lockedPlan, replay, type KitLock, type KitRan } from "./lock-port.js";
import { gated, type KitOutcome } from "./outcome.js";
import { plan, type Plan, type Planned } from "./plan.js";
import { refusingAsync } from "./sync-only.js";
import { lockEntryOf } from "./record.js";
import { rowsOf, type RunRow } from "./rows.js";
import { samplesOf, soundOf, type Sound } from "./sound.js";
import { agentTextPath, bareNumberPath } from "./report-rule.js";
import { type InputReader, type ReduceInput } from "./samples.js";
import type { NamedTarget } from "./targets.js";

export type { RunPort, Outcome } from "./execute.js";
export type { KitOutcome, RunFacts } from "./outcome.js";
export type {
  KitLock,
  KitLocked,
  KitRan,
  LockedPiece,
  LockedPlan,
} from "./lock-port.js";

/** What the runner wires: how to run a request, and how to read declared inputs. */
export interface KitEnv {
  readonly port: RunPort;
  readonly io: InputReader;
  /** The eval lock; without one every plan runs. */
  readonly lock?: KitLock;
  /** The one of the eval's targets this run is for; `def` is then `defOn` it. */
  readonly target?: NamedTarget;
  /**
   * Asked once the plan is ready and before its first run: resolves when the
   * runs may start, or to why they must not. A replay starts none and does not
   * ask.
   */
  readonly gate?: () => Promise<string | undefined>;
}

const message = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

interface Reduced<C> {
  readonly p: Plan<C>;
  readonly outcomes: readonly Sound[];
  readonly bill: UsageSummary;
  readonly io: InputReader;
  readonly root: object;
}

/** Why `report` breaks the report rule, or undefined. */
function ruleWhy(
  report: unknown,
  outcomes: readonly Outcome[],
): string | undefined {
  const bare = bareNumberPath(report, "report");
  if (bare !== undefined)
    return `report rule: ${bare} is a number outside a Stat: build it with stat(meta, fn), which reads "unmeasured" when no run left evidence`;
  const agent = agentTextPath(
    report,
    "report",
    new Set(outcomes.flatMap((o) => o.agent)),
  );
  return agent === undefined
    ? undefined
    : `report rule: ${agent} is the agent's own text: a gate over the agent's words is a gate the agent can write`;
}

/** Reduce: the report, or why it is refused. */
function reduce<C, V, R>(
  def: EvalDef<C, V, R>,
  run: Reduced<C>,
): { readonly report: R } | { readonly why: string } {
  try {
    const samples = samplesOf<C, V>(run.outcomes, run.p, run.root);
    const report = def.report(
      samples,
      seal<ReduceInput>({
        trials: run.p.trials,
        usage: run.bill,
        io: run.io,
        cannotTell,
      }),
    );
    const why = ruleWhy(report, run.outcomes);
    return why === undefined ? { report } : { why };
  } catch (e) {
    return { why: `report threw: ${message(e)}` };
  }
}

function parsed(def: unknown): string | undefined {
  try {
    parseDef(def);
    return undefined;
  } catch (e) {
    return message(e);
  }
}

/** An eval with `targets` is run once per target, as `defOn` each: run whole, they would change nothing. */
const untargeted = (def: { readonly targets?: unknown }): string | undefined =>
  def.targets === undefined
    ? undefined
    : "targets: this runner starts one harness, so it would ignore them: run the eval with testbud eval or paid_runEval";

/** Everything before the runs: the parse, the skip, the plan. */
function prepare<C, V, R>(
  def: EvalDef<C, V, R>,
  env: Pick<KitEnv, "io" | "port" | "target">,
): { readonly plan: Plan<C> } | KitOutcome<R> {
  const refusal = parsed(def) ?? untargeted(def);
  if (refusal !== undefined) return { kind: "refused", why: refusal };
  const skip = def.skipIf?.();
  if (skip !== undefined) return { kind: "skipped", why: skip };
  const at =
    env.target === undefined ? env.port : { ...env.port, named: env.target };
  const planned = refusingAsync(
    () => plan(def, env.io, at),
    (why): Planned<C> => ({ why }),
  );
  return "why" in planned
    ? { kind: "refused", why: `plan: ${planned.why}` }
    : planned;
}

/** Why the plan's runs cannot start, or undefined: the port could not ready them, or the gate keeps them from it. */
async function started<C>(
  { port, gate }: Pick<KitEnv, "port" | "gate">,
  p: Plan<C>,
): Promise<string | undefined> {
  try {
    await port.begin?.(p.cases.length * p.trials, p.requests);
    return await gate?.();
  } catch (e) {
    return message(e);
  }
}

/** Run a six-concept eval end to end. `def` is parsed here if `defineEval` did not. */
export async function runKitEval<C, V, R>(
  def: EvalDef<C, V, R>,
  env: KitEnv,
): Promise<KitOutcome<R>> {
  const ready = prepare(def, env);
  if ("kind" in ready) return ready;
  if (env.lock === undefined)
    return (await runPlanned(def, env, { p: ready.plan, root: {} })).outcome;
  const go = async (): Promise<KitRan<R>> => {
    const root = {};
    const ran = await runPlanned(def, env, { p: ready.plan, root });
    return {
      outcome: ran.outcome,
      entry: lockEntryOf(ran.outcome, { root, rows: ran.rows() }),
    };
  };
  const planned = lockedPlan(def, ready.plan);
  const locked = await env.lock<R>(planned, go);
  return locked.kind === "ran"
    ? locked.outcome
    : replay(def.assert, locked.record, planned.missing);
}

/** What the runs spent; one a scorer bug kept from starting is not on the bill. */
const spentOn = (all: readonly Outcome[]): UsageSummary =>
  billOf(
    all.flatMap((o) => (o.kind === "halted" ? [] : [o.usage])),
    all.flatMap((o) => (o.judgeCostUsd === undefined ? [] : [o.judgeCostUsd])),
  );

/** What a plan's runs came to, and the row of each: built only for a lock. */
interface Finished<R> {
  readonly outcome: KitOutcome<R>;
  readonly rows: () => readonly RunRow[];
}

/** An eval that ended with no run to record a row of. */
const noRows = <R>(outcome: KitOutcome<R>): Finished<R> => ({
  outcome,
  rows: () => [],
});

/** Start the plan's runs, and score, reduce and gate what they left. */
async function runPlanned<C, V, R>(
  def: EvalDef<C, V, R>,
  env: KitEnv,
  { p, root }: { readonly p: Plan<C>; readonly root: object },
): Promise<Finished<R>> {
  const start = await started(env, p);
  if (start !== undefined) return noRows<R>({ kind: "refused", why: start });
  const all = await execute(def, env.port, p);
  const bill = spentOn(all);
  const checked = soundOf(all);
  if ("why" in checked)
    return noRows<R>({
      kind: "failed",
      why: checked.why,
      run: { bill, report: undefined },
      claims: 0,
    });
  const run = { p, outcomes: checked.sound, bill, io: env.io, root };
  return {
    outcome: ledgered(def, run),
    rows: () => rowsOf(checked.sound, p.cases),
  };
}

/** Incomplete when runs were lost beyond the declared share; else reduce and gate. */
function ledgered<C, V, R>(
  def: EvalDef<C, V, R>,
  run: Reduced<C>,
): KitOutcome<R> {
  const missing = def.missing ?? 0;
  const short =
    notRunWhy(run.outcomes) ??
    ledgerWhy(run.outcomes, run.p.cases.length, missing);
  if (short === undefined) return reduceAndGate(def, run, missing);
  // For printing only: each statistic says what share it stands on, and one
  // that cannot be built over what is left is left out.
  const r = reduce(def, run);
  const report = "report" in r ? r.report : undefined;
  return { kind: "incomplete", why: short, run: { bill: run.bill, report } };
}

function reduceAndGate<C, V, R>(
  def: EvalDef<C, V, R>,
  run: Reduced<C>,
  missing: number,
): KitOutcome<R> {
  const r = reduce(def, run);
  if ("why" in r)
    return {
      kind: "failed",
      why: r.why,
      run: { bill: run.bill, report: undefined },
      claims: 0,
    };
  return gated(
    def.assert,
    { bill: run.bill, report: r.report },
    { root: run.root, missing },
  );
}
