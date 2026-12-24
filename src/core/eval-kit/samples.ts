/**
 * SAMPLES: the planned runs of one aggregate, owned by the engine.
 *
 * Scored and dropped runs travel together, so an aggregator cannot hand a
 * statistic a subset without its losses: every way to narrow returns another
 * Samples, and a statistic refuses anything else (a plain array, a spread copy).
 *
 * - `where(keep)` narrows the PLAN by case: the subset's runs are its coverage;
 * - `filter(keep, why?)` narrows the RUNS: the removed ones stay planned, as
 *   `excluded`;
 * - `map(f)` projects each value: `cannotTell`, NaN, ±Infinity or `undefined`
 *   moves the run into `dropped`;
 * - `byCase()` partitions by case, a case whose runs all dropped included.
 *
 * A score that is not evidence (`undefined`, or NaN/±Infinity anywhere in it)
 * is an errored run, never a value. The values are frozen all the way down.
 */
import { seal } from "../future.js";
import * as R from "remeda";
import type { RunUsage } from "../eval-driver.js";
import type { UsageSummary } from "./bill.js";
import { isCannotTell, type CannotTell, type Scored } from "./cannot-tell.js";
import type { LoadedSkill } from "./loaded-skills.js";
import type { RunRequest } from "./run.js";
import { isStat } from "./stat-store.js";

/**
 * One scored run.
 *
 * @public
 */
export interface Sample<C, V> {
  readonly "~unconstructible": never;
  readonly case: C;
  /** Index of the case in `cases()`. */
  readonly index: number;
  readonly trial: number;
  readonly value: V;
  readonly usage: RunUsage;
}

/**
 * Why a planned run produced no sample. New reasons may be added in a minor
 * release. Its `~future` arm, which no value holds, stands for them: a
 * `switch` without a `default` branch does not compile.
 *
 * @public
 */
export type DropReason =
  | "cannot-tell"
  | "errored"
  | "excluded"
  | ("~future" & { readonly "~unconstructible": never });

/**
 * What ended an errored run, as a type, beside the sentence in `why`:
 *
 * - `timed-out`, `exited` (a non-zero code), `signal`: the harness process
 *   did not complete.
 * - `harness-error`: it completed, and said the turn failed (a rate limit, an
 *   error event).
 * - `over-budget`: never started, because `maxCostUsd` was spent.
 * - `run-failed`: the run could not be placed or started (its sandbox, a
 *   copy of its project).
 * - `not-evidence`: the scorer's value is not one (`NaN`, `undefined`).
 * - `hook-not-launched`: it completed, but a hook it fired never launched:
 *   the shell could not run its command (exit 126, not executable; 127, not
 *   found), so the run measured a harness without that hook. `hook` names
 *   it. Every other trial of the same case is then not started.
 * - `hook-launch-unknown`: it completed, its project registers hooks, and the
 *   harness did not report whether they ran. Every other trial of the same
 *   case is then not started.
 * - `parse-failed`: it completed, and the driver's parser threw on its
 *   output.
 * - `not-started`: the harness process never started: its binary was not
 *   found or could not be run, the sandbox did not launch it, or the runner
 *   refused before starting it. `code` names the spawn error (`ENOENT`,
 *   `E2BIG`) when a spawn failed. Nothing was billed. When the cause is one
 *   every run shares (a missing binary, the sandbox), no later run of the
 *   eval is started; a prompt too large to pass (`E2BIG`) stops only its
 *   case.
 * - `setup-failed`: it started and ended before any model call, for a reason
 *   every run shares: no login, a rejected key, an unknown model, a rejected
 *   flag or effort. No later run of the eval is started.
 * - `rate-limited`: the model provider refused the request for a rate or
 *   usage limit, after the harness's own retries. No later run of the eval is
 *   started, so the arms of an A/B stay comparable.
 * - `model-substituted`: it completed, and the model that answered it is not
 *   the one that answered this eval's earlier runs under the same requested
 *   model, or two models answered its own turns (a usage cap or a fallback
 *   model switched it). Read from the served model the harness's parser
 *   reports; a harness that reports none is never lost this way. No later run
 *   of the eval is started: an average over two models is a number about
 *   neither.
 * - `instructions-missing`: it completed, and the model's first request did
 *   not carry an instruction file the harness loads from the run's project
 *   (`files` names each). The run measured the model without its
 *   instructions. Checked on every run of a harness whose adapter can read
 *   what it sent; on one that cannot, the run is scored unchecked. Every
 *   other trial of the same case is then not started.
 * - `stub-unanswered`: it completed, and the agent ran a command its
 *   request stubs (`experimental_stubs`) that no rule answered: the agent read
 *   a miss, so the run measured a fixture with a hole. `tool` names the
 *   command. Only that run is lost: a later trial may run another command.
 * - `subagents-cut`: it completed, and the harness stopped a background
 *   subagent that had not finished, so the agent answered without that work.
 *   Only that run is lost. A harness that does not say so is never lost this
 *   way.
 * - `intercept-not-enforced`: it completed, and a tool call its request
 *   denies (`interceptTools`) ran. `tool` names the tool. The deny hook would
 *   fail the same way again, so the case's other trials are not started.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunLoss =
  | { readonly kind: "timed-out" }
  | { readonly kind: "exited"; readonly code: number }
  | { readonly kind: "signal"; readonly signal: string | null }
  | { readonly kind: "harness-error" }
  | { readonly kind: "over-budget" }
  | { readonly kind: "run-failed" }
  | { readonly kind: "not-evidence" }
  | {
      readonly kind: "hook-not-launched";
      readonly hook: string;
      readonly event: string;
      readonly exit: 126 | 127;
    }
  | { readonly kind: "hook-launch-unknown" }
  | { readonly kind: "parse-failed" }
  | { readonly kind: "not-started"; readonly code?: string }
  | { readonly kind: "setup-failed" }
  | { readonly kind: "rate-limited" }
  | { readonly kind: "model-substituted" }
  | { readonly kind: "instructions-missing"; readonly files: readonly string[] }
  | { readonly kind: "stub-unanswered"; readonly tool: string }
  | { readonly kind: "subagents-cut" }
  | { readonly kind: "intercept-not-enforced"; readonly tool: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * A planned run with no sample: out of the numerator and the denominator,
 * never out of sight. An errored one says what ended it in `cause`.
 *
 * @public
 */
export type Dropped<C> = {
  readonly case: C;
  readonly index: number;
  readonly trial: number;
  readonly why: string;
} & (
  | { readonly reason: "errored"; readonly cause: RunLoss }
  | { readonly reason: Exclude<DropReason, "errored"> }
);

/** A dropped run's reason, and its cause when it errored. */
type DropKind =
  | { readonly reason: "errored"; readonly cause: RunLoss }
  | { readonly reason: "cannot-tell" | "excluded" };

/**
 * Declared inputs, read at plan or reduce time.
 *
 * @public
 */
export interface InputReader {
  readonly "~unconstructible": never;
  /** Skill names under a plugin dir, as the adapter of the harness the run uses lays them out. */
  skillNames(pluginDir: string): readonly string[];
  /** The plugin's name from its manifest. */
  pluginName(pluginDir: string): string;
  /** A declared file's text. */
  read(path: string): string;
  /**
   * The skills a run with this setup loads: its extensions' and its
   * project's own, each by the name its author gave it, whatever the harness.
   * Read from a copy made as a run's is: an ignored skill is listed only when
   * `includeIgnored` names it, and a project at a commit (`ref`,
   * `experimental_workspace`) has the skills of that commit. Throws where the harness would call two of them the same.
   */
  skills(setup: SkillsSetup): readonly LoadedSkill[];
  /** The name of the file the run's harness reads its instructions from, such as `AGENTS.md`. */
  readonly instructionFile: string;
}

/**
 * The part of a run request that decides which skills it loads.
 *
 * @public
 */
export type SkillsSetup = Partial<
  Pick<RunRequest, "project" | "extensions" | "experimental_workspace">
>;

/**
 * What an aggregator gets beside the samples.
 *
 * @public
 */
export interface ReduceInput {
  readonly "~unconstructible": never;
  readonly trials: number;
  /** What every run spent, errored ones included: totals only. */
  readonly usage: UsageSummary;
  readonly io: InputReader;
  /** A statistic with no evidence. */
  cannotTell(why: string): CannotTell;
}

const MAX_DEPTH = 16;

const childPath = (x: object, path: string, k: string): string =>
  Array.isArray(x) ? `${path}[${k}]` : `${path}.${k}`;

const numberLeaf = (x: number, path: string): string | undefined =>
  Number.isFinite(x) ? undefined : `${path} is ${String(x)}`;

/** The first place `x` holds NaN, ±Infinity or `undefined`, or undefined. */
export function badLeaf(
  x: unknown,
  path: string,
  depth = 0,
): string | undefined {
  if (x === undefined) return `${path} is undefined`;
  if (typeof x === "number") return numberLeaf(x, path);
  if (typeof x !== "object" || x === null || depth > MAX_DEPTH || isStat(x))
    return undefined;
  return Object.entries(x)
    .map(([k, v]) => badLeaf(v, childPath(x, path, k), depth + 1))
    .find((found) => found !== undefined);
}

/** Freeze `x` and everything it holds (a visited set stops a cycle). */
export function deepFreeze(x: unknown, seen = new WeakSet()): void {
  if (typeof x !== "object" || x === null || seen.has(x)) return;
  seen.add(x);
  Object.freeze(x);
  Object.values(x).forEach((v) => {
    deepFreeze(v, seen);
  });
}

const ENGINE = Symbol("engine");
const ROOTS = new WeakMap<object, object>();

const lost = <C, V>(
  x: Sample<C, V>,
  kind: DropKind,
  why: string,
): Dropped<C> => ({
  case: x.case,
  index: x.index,
  trial: x.trial,
  ...kind,
  why,
});

const EXCLUDED = { reason: "excluded" } as const;
const TOLD = { reason: "cannot-tell" } as const;
const NOT_EVIDENCE = {
  reason: "errored",
  cause: { kind: "not-evidence" },
} as const;

/** Why a scorer's answer is no evidence, or undefined: such a run is lost, not scored. */
export const unusable = (v: unknown): string | undefined =>
  v === undefined ? "the score is undefined" : badLeaf(v, "the score");

/**
 * The planned runs of one aggregate: scored and dropped together. Every way
 * to narrow returns another Samples, and a statistic refuses anything else.
 *
 * @public
 */
export interface Samples<C, V> {
  readonly "~unconstructible": never;
  /** The scored runs. */
  readonly scored: readonly Sample<C, V>[];
  /** The planned runs with no sample, each with its reason. */
  readonly dropped: readonly Dropped<C>[];
  /** Narrow the plan by case. */
  where(keep: (c: C) => boolean): Samples<C, V>;
  /** Narrow the runs; the removed ones stay planned, as `excluded`. */
  filter(keep: (x: Sample<C, V>) => boolean, why?: string): Samples<C, V>;
  /** Project each value; "cannot tell" or a non-finite value drops the run. */
  map<W>(f: (value: V, x: Sample<C, V>) => Scored<W>): Samples<C, W>;
  /** One group per planned case, in case order. */
  byCase(): readonly CaseSamples<C, V>[];
}

/** The handle behind {@link Samples}. Built only by {@link makeSamples}. */
class SamplesHandle<C, V> implements Samples<C, V> {
  declare readonly "~unconstructible": never;
  /** The scored runs. */
  readonly scored: readonly Sample<C, V>[];
  /** The planned runs with no sample, each with its reason. */
  readonly dropped: readonly Dropped<C>[];

  constructor(
    token: typeof ENGINE,
    runs: {
      readonly scored: readonly Sample<C, V>[];
      readonly dropped: readonly Dropped<C>[];
    },
  ) {
    if (token !== ENGINE) throw new TypeError("only the engine builds Samples");
    this.scored = Object.freeze([...runs.scored]);
    this.dropped = Object.freeze([...runs.dropped]);
  }

  /** Narrow the plan by case. */
  where(keep: (c: C) => boolean): Samples<C, V> {
    return makeSamples(
      this.scored.filter((x) => keep(x.case)),
      this.dropped.filter((x) => keep(x.case)),
      rootOf(this),
    );
  }

  /** Narrow the runs; the removed ones stay planned, as `excluded`. */
  filter(
    keep: (x: Sample<C, V>) => boolean,
    why = "removed by samples.filter",
  ): Samples<C, V> {
    const [kept, removed] = R.partition(this.scored, keep);
    const excluded = removed.map((x) => lost(x, EXCLUDED, why));
    return makeSamples(kept, [...this.dropped, ...excluded], rootOf(this));
  }

  /** Project each value; "cannot tell" or a non-finite value drops the run. */
  map<W>(f: (value: V, x: Sample<C, V>) => Scored<W>): Samples<C, W> {
    const projected = this.scored.map((x) => ({ x, v: f(x.value, x) }));
    const kept = projected.flatMap(({ x, v }) =>
      isCannotTell(v) ? [] : [{ ...x, value: v }],
    );
    const told = projected.flatMap(({ x, v }) =>
      isCannotTell(v) ? [lost(x, TOLD, v.why)] : [],
    );
    return makeSamples(kept, [...this.dropped, ...told], rootOf(this));
  }

  /** One group per planned case, in case order. */
  byCase(): readonly CaseSamples<C, V>[] {
    const runs = [...this.scored, ...this.dropped];
    const indices = R.sortBy(R.unique(runs.map((x) => x.index)), R.identity());
    return indices.flatMap((i) => {
      const first = runs.find((x) => x.index === i);
      return first === undefined
        ? []
        : [
            seal<CaseSamples<C, V>>({
              case: first.case,
              index: i,
              samples: this.ofCase(i),
            }),
          ];
    });
  }

  private ofCase(index: number): Samples<C, V> {
    return makeSamples(
      this.scored.filter((x) => x.index === index),
      this.dropped.filter((x) => x.index === index),
      rootOf(this),
    );
  }
}

/**
 * One case's runs.
 *
 * @public
 */
export interface CaseSamples<C, V> {
  readonly "~unconstructible": never;
  readonly case: C;
  readonly index: number;
  readonly samples: Samples<C, V>;
}

/** Whether `x` is the engine's Samples (never a copy). */
export const isSamples = (x: unknown): x is Samples<unknown, unknown> =>
  x instanceof SamplesHandle && ROOTS.has(x);

/** The plan `samples` came from. */
export const rootOf = (samples: object): object | undefined =>
  ROOTS.get(samples);

/**
 * The engine's Samples over `scored` and `dropped`, planned from `root`. A
 * score that is not evidence becomes an errored run; every value is frozen.
 */
export function makeSamples<C, V>(
  scored: readonly Sample<C, V>[],
  dropped: readonly Dropped<C>[],
  root: object | undefined,
): Samples<C, V> {
  scored.forEach((x) => {
    deepFreeze(x);
  });
  const bad = scored.map((x) => ({ x, why: unusable(x.value) }));
  const errored = bad.flatMap(({ x, why }) =>
    why === undefined ? [] : [lost(x, NOT_EVIDENCE, `${why}: not evidence`)],
  );
  const usable = bad.flatMap(({ x, why }) => (why === undefined ? [x] : []));
  const self = new SamplesHandle(ENGINE, {
    scored: usable,
    dropped: [...dropped, ...errored],
  });
  ROOTS.set(self, root ?? self);
  return self;
}
