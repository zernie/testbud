/**
 * THE JUDGE of a six-concept eval: `ctx.judge(o)` grades a run's text against
 * a rubric with a model, through the RUN PORT the runner wires, inside the
 * eval's budget (`./budget.ts`).
 *
 * The port runs the judge as it runs the agent (placed, in a scrubbed env, in
 * a throwaway tree of its own, no tool approved) and hands back what it read
 * and what the harness said it spent. The engine reserves the judge's share of
 * `maxCostUsd` before the call, charges what it reported after, and adds it to
 * the bill's `judgeCostUsd`. A judge with no verdict is "cannot tell", never a
 * 0; a port that cannot run a judge is refused by name at the first call.
 *
 * Pure, apart from the budget the engine keys by its ledger.
 */
import { CannotTellError } from "../cannot-tell-error.js";
import type {
  JudgeOptions,
  JudgeReading,
  JudgeResult,
} from "../judge-result.js";
import type { EvalCapability } from "../live-driver.js";
import type { Reported } from "../reported.js";
import { settleJudge, takeJudge, type Hold } from "./budget.js";
import type { EvalDef } from "./def.js";

/**
 * The capability a piece that grades with a judge requires: a port offers it
 * when it can run a judge turn with no tool approved, so a piece that needs one
 * is refused at plan, before any run spends, where none can run.
 */
export const JUDGE_CAPABILITY: EvalCapability = "testbud:judge";

/** What one judge call through a run port came to, and what it spent. */
export interface JudgeCall {
  readonly reading: JudgeReading;
  /** What the harness reported the judge turn cost; never a made-up 0. */
  readonly costUsd: Reported<number>;
}

/** What a judge call may spend: its share of the budget, as a run's is. */
export interface JudgeLimits {
  readonly maxBudgetUsd?: number;
}

/**
 * The port's judge: run one judge turn and read it. Absent on a port that
 * cannot run one; the engine refuses `ctx.judge` there by name. `signal` is
 * the graded run's (`RunCall.signal`): when it fires the turn is stopped, as
 * the run is.
 */
export type JudgePort = (
  o: JudgeOptions,
  limits: JudgeLimits,
  signal: Readonly<AbortSignal>,
) => Promise<JudgeCall>;

/**
 * `ctx.judge` was called where no judge can run: a run port with none, or a
 * harness that cannot run a judge turn with no tool approved. A bug in the
 * eval's setup, not a lost run, so it fails the eval at the first call and no
 * later run starts. Recognised by its `name`, as `CannotTellError` is.
 */
export class JudgeUnavailableError extends Error {
  constructor(why: string) {
    super(`ctx.judge: ${why}`);
    this.name = "JudgeUnavailableError";
  }
}

/** The verdict of `call`, or "cannot tell" naming why the judge gave none. */
export function verdictOf(call: JudgeCall): JudgeResult {
  const r = call.reading;
  if (r.kind === "verdict") return r.result;
  throw new CannotTellError([
    {
      verdict: "unknown",
      message: `the judge gave no verdict: ${r.why}`,
      harness: "judge",
      why: r.why,
    },
  ]);
}

/** What `ctx.judge` needs of the engine: the port's judge, the budget, and where its spend goes. */
export interface JudgeEnv {
  readonly harness: string;
  readonly judge: JudgePort | undefined;
  /** The eval's budget, keyed by this object. */
  readonly ledger: object;
  readonly runs: number;
  readonly def: Pick<
    EvalDef<never, never, never>,
    "maxCostUsd" | "concurrency"
  >;
}

const NO_JUDGE = (harness: string): string =>
  `the ${harness} run port runs no judge, so nothing can grade this run. Score without a judge, or run the eval with testbud eval on a harness that takes a tool list`;

const limitsOf = (h: Hold): JudgeLimits =>
  h.kind === "capped" ? { maxBudgetUsd: h.cap } : {};

/** What each run's judge calls reported spending, keyed by the run's tab. */
const TABS = new WeakMap<object, number>();

/** What the judge calls of the run keyed by `tab` reported spending; undefined when none ran. */
export const judgeSpend = (tab: object): number | undefined => TABS.get(tab);

const charged = (tab: object, usd: number): void => {
  TABS.set(tab, (TABS.get(tab) ?? 0) + usd);
};

/**
 * `ctx.judge` for the run keyed by `at.tab`: reserve the judge's share of the
 * budget, call the port, charge what it reported, and read the verdict. The
 * turn gets the run's `signal`, so cancelling the run stops its judge too.
 */
export const contextJudge =
  (
    env: JudgeEnv,
    { tab, signal }: { readonly tab: object; readonly signal: AbortSignal },
  ) =>
  async (o: JudgeOptions): Promise<JudgeResult> => {
    const port = env.judge;
    if (port === undefined)
      throw new JudgeUnavailableError(NO_JUDGE(env.harness));
    const hold = takeJudge(env.def, env);
    if (hold.kind === "stopped")
      return verdictOf({
        reading: { kind: "no-verdict", why: hold.why },
        costUsd: { state: "reported", value: 0 },
      });
    const call = await port(o, limitsOf(hold), signal).catch((e: unknown) => {
      settleJudge(env.ledger, hold, { kind: "errored", costUsd: undefined });
      throw e;
    });
    const usd = settleJudge(env.ledger, hold, {
      kind: call.reading.kind === "verdict" ? "scored" : "errored",
      costUsd: call.costUsd,
    });
    charged(tab, usd);
    return verdictOf(call);
  };
