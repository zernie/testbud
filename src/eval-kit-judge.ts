/**
 * The LIVE RUN PORT's judge (`ctx.judge`, `./core/eval-kit/judge.ts`): one
 * judge turn on the eval's own harness, through the same runner and parser
 * its runs use, placed where they go (a throwaway HOME, a scrubbed env, the
 * sandbox) but without the eval's `env.home` files, in an empty tree of its own with no tool at all, awaited rather
 * than blocking the event loop. Its reply is read by the one judge reader
 * (`readJudgeReply`), and its cost is what the harness reported, never 0.
 *
 * A harness that picks its own tools cannot run a turn with none approved, so
 * its port refuses `ctx.judge` by name and offers no judge capability: a piece
 * that requires one is refused at plan, before any run spends.
 */
import { join } from "node:path";
import * as R from "remeda";

import type { AgentRunner, RunOut } from "./core/eval-driver.js";
import type { RunPort } from "./core/eval-kit/execute.js";
import {
  JUDGE_CAPABILITY,
  JudgeUnavailableError,
  type JudgeCall,
  type JudgeLimits,
  type JudgePort,
} from "./core/eval-kit/judge.js";
import type { JudgedBy } from "./core/eval-kit/record.js";
import type { JudgeOptions, JudgeReading } from "./core/judge-result.js";
import { futureArm } from "./core/future.js";
import type {
  EvalCapability,
  HarnessLiveDriver,
  RunDefaults,
} from "./core/live-driver.js";
import { placedRunner, type ProbePlace } from "./eval-probe-place.js";
import { readModelRun } from "./core/parsed-model-run.js";
import { unreported } from "./core/reported.js";
import type { KitRunMachine } from "./eval-kit-tree.js";
import { timedRun } from "./eval-timed-run.js";
import { judgePrompt, readJudgeReply } from "./judge.js";

/** Where a judge turn runs: the eval's harness, its eval driver, and a machine for its tree. */
export interface JudgeAt {
  readonly harness: string;
  readonly defaults: RunDefaults;
  readonly live: {
    readonly evalDriver: Pick<
      HarnessLiveDriver["evalDriver"],
      "runner" | "parse"
    >;
  };
  readonly machine: KitRunMachine;
  /** Where each judge turn says what it ran on; absent: nowhere. */
  readonly judges?: Pick<JudgeLedger, "record">;
}

/** Which judges graded an eval's runs, for its lock to record. */
export interface JudgeLedger {
  readonly record: (by: JudgedBy) => void;
  /** Each judge once, in the order they were first asked. */
  readonly seen: () => readonly JudgedBy[];
}

/** What each ledger recorded, keyed by the ledger itself. */
const JUDGES = new WeakMap<JudgeLedger, readonly JudgedBy[]>();

/** An empty ledger, for one eval. */
export function judgeLedger(): JudgeLedger {
  const seen = () => JUDGES.get(ledger) ?? [];
  const ledger: JudgeLedger = {
    record: (by) => {
      JUDGES.set(ledger, R.uniqueWith([...seen(), by], R.isDeepEqual));
    },
    seen,
  };
  return ledger;
}

/** What a judge turn on `harness` runs on. Pure. */
const judgedBy = (harness: string, model: string | undefined): JudgedBy => ({
  harness,
  ...(model === undefined ? {} : { model }),
});

/**
 * The judge an eval's lock hashes: the one a `ctx.judge` with no model of its
 * own runs on. One that names a model names it in the eval's code, which the
 * lock tracks. Pure.
 */
export const defaultJudge = (
  harness: string,
  { model }: Pick<RunDefaults, "model">,
): JudgedBy =>
  judgedBy(harness, model.kind === "passed" ? model.model : undefined);

/** Where the eval's runs go, readied once for the port. */
type PlaceOf = () => Promise<ProbePlace>;

/** A judge call's timeout when it names none, in milliseconds. */
const JUDGE_TIMEOUT_MS = 60_000;

/** Why `harness` cannot run a judge turn, or undefined. Pure. */
export function judgeRefusal(
  defaults: Pick<RunDefaults, "tools">,
  harness: string,
): string | undefined {
  const tools = defaults.tools;
  switch (tools.kind) {
    case "passed":
      return undefined;
    case "harness-picks":
      return `the ${harness} harness picks its own tools (${tools.why}), so a judge turn there cannot run with no tool approved`;
    case "~future":
      return futureArm(tools);
  }
}

/** The model a judge turn asks for, none where the harness picks its own, or why `o.model` cannot apply. Pure. */
function judgeModel(
  o: Pick<JudgeOptions, "model">,
  at: Pick<JudgeAt, "defaults" | "harness">,
): string | undefined {
  const m = at.defaults.model;
  switch (m.kind) {
    case "passed":
      return o.model ?? m.model;
    case "named-only":
      return o.model;
    case "harness-picks":
      if (o.model === undefined) return undefined;
      throw new JudgeUnavailableError(
        `model ${JSON.stringify(o.model)}: the ${at.harness} harness picks its own model (${m.why}), so naming one would change nothing: remove it`,
      );
    case "~future":
      return futureArm(m);
  }
}

/**
 * What a live port offers for judging on `at`'s harness: the judge
 * capability beside the ones its runs offer, where a judge turn can run, and
 * the judge itself, which refuses by name where one cannot.
 */
export const judgeMembers = (
  at: JudgeAt,
  place: PlaceOf,
  observed: readonly EvalCapability[],
): Pick<RunPort, "capabilities" | "judge"> => ({
  capabilities:
    judgeRefusal(at.defaults, at.harness) === undefined
      ? [...observed, JUDGE_CAPABILITY]
      : observed,
  judge: liveJudge(at, place),
});

/**
 * Where the judge of runs placed at `runs` goes: the same place and login,
 * without the files the eval lays in their HOME (`env.home`). Those are often
 * the user-level instructions under test, and a judge that read them would
 * grade under them. An eval on the real HOME (`inherit: "all"`) judges there.
 */
const judgePlace = (runs: ProbePlace): ProbePlace =>
  runs.env.inherit === "none"
    ? { ...runs, env: { kind: "local", inherit: "none" } }
    : runs;

/** The model a judge turn on `at`'s harness runs on, noted there; throws where none can run. */
function judgingModel(
  o: Pick<JudgeOptions, "model">,
  at: JudgeAt,
): string | undefined {
  const refused = judgeRefusal(at.defaults, at.harness);
  if (refused !== undefined) throw new JudgeUnavailableError(refused);
  const model = judgeModel(o, at);
  at.judges?.record(judgedBy(at.harness, model));
  return model;
}

/** The port's judge on `at`'s harness: a turn of its own, read, and billed. */
const liveJudge =
  (at: JudgeAt, place: PlaceOf): JudgePort =>
  async (o, limits, signal) => {
    const model = judgingModel(o, at);
    const runner = placedRunner(
      judgePlace(await place()),
      at.live.evalDriver.runner,
    );
    const base = at.machine.tree();
    try {
      const cwd = join(base, "judge");
      at.machine.makeDir(cwd);
      return await judgeTurn(at, runner, { o, model, cwd, limits, signal });
    } finally {
      at.machine.remove([base]);
    }
  };

/** One judge turn in `cwd`, and what it came to. */
async function judgeTurn(
  at: JudgeAt,
  runner: AgentRunner,
  t: {
    readonly o: JudgeOptions;
    readonly model: string | undefined;
    readonly cwd: string;
    readonly limits: JudgeLimits;
    readonly signal: AbortSignal;
  },
): Promise<JudgeCall> {
  const cap = t.limits.maxBudgetUsd;
  const timeoutMs = t.o.timeoutMs ?? JUDGE_TIMEOUT_MS;
  const { out } = await timedRun(runner, {
    task: judgePrompt(t.o),
    cwd: t.cwd,
    ...(t.model === undefined ? {} : { model: t.model }),
    // No tool at all and no edit accepted: the judge reads untrusted agent
    // output, so a prompt injection in it finds nothing to call.
    experimental_noTools: true,
    timeoutMs,
    ...(cap === undefined ? {} : { maxBudgetUsd: cap }),
    signal: t.signal,
  });
  return callOf(at, out, { timeoutMs, threshold: t.o.threshold ?? 0.5 });
}

/** What a finished judge turn came to: a timeout is no verdict, else its reply read. */
function callOf(
  at: Pick<JudgeAt, "live" | "harness">,
  out: Readonly<RunOut>,
  t: { readonly timeoutMs: number; readonly threshold: number },
): JudgeCall {
  const read = readOut(at, out);
  const reading: JudgeReading =
    out.timedOut === true
      ? {
          kind: "no-verdict",
          why: `the judge timed out after ${String(t.timeoutMs)} ms`,
        }
      : readJudgeReply(read.output, t.threshold);
  return { reading, costUsd: read.costUsd };
}

/** The judge turn's reply text and cost, as its harness's parser reads them. */
function readOut(
  at: Pick<JudgeAt, "live" | "harness">,
  out: Readonly<RunOut>,
): Pick<JudgeCall, "costUsd"> & { readonly output: string } {
  try {
    const run = readModelRun(at.live.evalDriver.parse, out, at.harness);
    return { output: run.output, costUsd: run.usage.costUsd };
  } catch {
    return {
      output: "",
      costUsd: unreported(
        at.harness,
        "its parser could not read the judge turn",
      ),
    };
  }
}
