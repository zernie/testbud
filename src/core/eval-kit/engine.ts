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
import { agentTextPath, bareNumberPath } from "./report-rule.js";
import {
  makeSamples,
  type Dropped,
  type Samples,
  type InputReader,
  type ReduceInput,
  type Sample,
} from "./samples.js";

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
}

const message = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** A lost outcome as the samples keep it: an errored or never-started one with what ended it. */
const droppedOf = <C>([o, c]: readonly [Lost, C]): Dropped<C> => ({
  case: c,
  index: o.index,
  trial: o.trial,
  ...(o.kind === "cannot-tell"
    ? { reason: o.kind }
    : { reason: "errored" as const, cause: o.cause }),
  why: o.why,
});

/** An outcome the ledger can count: scored, or lost for a reason the eval allows. */
type Sound = Exclude<Outcome, { readonly kind: "broken" | "halted" }>;
type Scored = Extract<Outcome, { readonly kind: "scored" }>;
type Lost = Exclude<Sound, { readonly kind: "scored" }>;

const isScored = (o: Sound): o is Scored => o.kind === "scored";
const isLost = (o: Sound): o is Lost => o.kind !== "scored";

/**
 * The outcomes when no scorer broke, or why one did: a scorer that threw
 * anything but "cannot tell" is a bug in the eval, so it fails the eval
 * outright instead of being counted as a lost run under `missing`.
 */
function soundOf(
  outcomes: readonly Outcome[],
): { readonly sound: readonly Sound[] } | { readonly why: string } {
  const broken = outcomes.find((o) => o.kind === "broken");
  if (broken !== undefined)
    return {
      why: `${broken.why} (case ${String(broken.index)}, trial ${String(broken.trial)}): a bug in the eval, not a lost run`,
    };
  return {
    sound: outcomes.flatMap((o) =>
      o.kind === "broken" || o.kind === "halted" ? [] : [o],
    ),
  };
}

function withCase<O extends Outcome, C>(
  os: readonly O[],
  p: Plan<C>,
): readonly (readonly [O, C])[] {
  return os.flatMap((o) => {
    const c = p.cases.at(o.index);
    return c === undefined ? [] : [[o, c] as const];
  });
}

function samplesOf<C, V>(
  outcomes: readonly Sound[],
  p: Plan<C>,
  root: object,
): Samples<C, V> {
  const scored = withCase(outcomes.filter(isScored), p).map(
    ([o, c]): Sample<C, V> =>
      seal<Sample<C, V>>({
        case: c,
        index: o.index,
        trial: o.trial,
        usage: o.usage,
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- def.score produced it, so it is the scorer's V; badLeaf in makeSamples checks it is evidence.
        value: o.value as V,
      }),
  );
  const dropped = withCase(outcomes.filter(isLost), p).map(droppedOf);
  return makeSamples(scored, dropped, root);
}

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

/** Everything before the runs: the parse, the skip, the plan. */
function prepare<C, V, R>(
  def: EvalDef<C, V, R>,
  env: Pick<KitEnv, "io" | "port">,
): { readonly plan: Plan<C> } | KitOutcome<R> {
  const refusal = parsed(def);
  if (refusal !== undefined) return { kind: "refused", why: refusal };
  const skip = def.skipIf?.();
  if (skip !== undefined) return { kind: "skipped", why: skip };
  const planned = refusingAsync(
    () => plan(def, env.io, env.port),
    (why): Planned<C> => ({ why }),
  );
  return "why" in planned
    ? { kind: "refused", why: `plan: ${planned.why}` }
    : planned;
}

/** Why the port could not ready the plan's runs, or undefined. */
async function started<C>(
  port: RunPort,
  p: Plan<C>,
): Promise<string | undefined> {
  try {
    await port.begin?.(p.cases.length * p.trials, p.requests);
    return undefined;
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
    return runPlanned(def, env, { p: ready.plan, root: {} });
  const go = async (): Promise<KitRan<R>> => {
    const root = {};
    const outcome = await runPlanned(def, env, { p: ready.plan, root });
    return { outcome, entry: lockEntryOf(outcome, root) };
  };
  const planned = lockedPlan(def, ready.plan);
  const locked = await env.lock<R>(planned, go);
  return locked.kind === "ran"
    ? locked.outcome
    : replay(def.assert, locked.record, planned.missing);
}

/** Start the plan's runs, and score, reduce and gate what they left. */
async function runPlanned<C, V, R>(
  def: EvalDef<C, V, R>,
  env: KitEnv,
  { p, root }: { readonly p: Plan<C>; readonly root: object },
): Promise<KitOutcome<R>> {
  const start = await started(env.port, p);
  if (start !== undefined) return { kind: "refused", why: start };
  const all = await execute(def, env.port, p);
  // A run a scorer bug kept from starting spent nothing and is not on the bill.
  const bill = billOf(
    all.flatMap((o) => (o.kind === "halted" ? [] : [o.usage])),
    all.flatMap((o) => (o.judgeCostUsd === undefined ? [] : [o.judgeCostUsd])),
  );
  const checked = soundOf(all);
  if ("why" in checked)
    return {
      kind: "failed",
      why: checked.why,
      run: { bill, report: undefined },
      claims: 0,
    };
  return ledgered(def, { p, outcomes: checked.sound, bill, io: env.io, root });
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
