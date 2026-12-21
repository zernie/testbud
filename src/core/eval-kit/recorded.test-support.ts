/**
 * Test support for the score pieces' tests: a run's usage, a sample, a context
 * a scorer is handed, a claim judged as the engine judges it, and `untyped`,
 * which hands a value to a typed function the way a JavaScript caller would,
 * past the types, so a test can plant what the types forbid (an array for
 * Samples, a key with no schema) without a type assertion.
 */
import { seal } from "../future.js";
import type { RunUsage } from "../eval-driver.js";
import { reported, unreported } from "../reported.js";
import { cannotTell } from "./cannot-tell.js";
import { judgeClaim, type Claim } from "./claim.js";
import type { ScoreContext } from "./def.js";
import type { K3 } from "./evidence.js";
import type { Dropped, Sample } from "./samples.js";

/** A guard that always answers yes: the plant's way past the types. */
const lie = (_x: unknown): _x is never => true;

/** `x`, typed as whatever the caller under test expects (`never` fits every slot). */
export function untyped(x: unknown): never {
  if (lie(x)) return x;
  throw new Error("unreachable");
}

/** The own field `k` of `x`, or undefined: a typed read of untyped data. */
export const field = (x: unknown, k: string): unknown =>
  typeof x === "object" && x !== null
    ? Object.entries(x).find(([n]) => n === k)?.[1]
    : undefined;

const HARNESS = "recorded";

/** A run's usage: the cost reported, or not (`undefined`), and its duration. */
export const usageOf = (
  cost: number | undefined,
  durationMs = 1000,
): RunUsage => ({
  costUsd:
    cost === undefined
      ? unreported(HARNESS, "the harness reported no total_cost_usd")
      : reported(cost),
  durationMs,
  tokens: unreported(HARNESS, "x"),
  cacheTokens: unreported(HARNESS, "x"),
});

/** A run's usage with every field reported. */
export const USAGE: RunUsage = {
  costUsd: reported(0.2),
  durationMs: 1000,
  tokens: reported({ input: 1, output: 1 }),
  cacheTokens: reported({ creation: 0, read: 0 }),
};

/** One scored run of case `{ index }`. */
export const at = <V>(index: number, value: V, trial = 0): Sample<unknown, V> =>
  seal({
    case: { index },
    index,
    trial,
    value,
    usage: USAGE,
  });

/** A scorer's context. */
export const context = <C>(c: C, trial = 0): ScoreContext<C> =>
  seal({
    case: c,
    trial,
    cannotTell,
  });

/** Scored runs of one case, one per value, indexed from `at.from`. */
export const runs = <C, V>(
  c: C,
  values: readonly V[],
  at: { readonly from?: number; readonly u?: RunUsage } = {},
): Sample<C, V>[] =>
  values.map((value, i) =>
    seal<Sample<C, V>>({
      case: c,
      index: (at.from ?? 0) + i,
      trial: 0,
      value,
      usage: at.u ?? usageOf(0.2),
    }),
  );

/** One errored planned run. */
export const errored = <C>(c: C, index: number): Dropped<C> => ({
  case: c,
  index,
  trial: 0,
  reason: "errored",
  cause: { kind: "harness-error" },
  why: "rate limit",
});

/** `n` copies of `v`. */
export const times = <V>(n: number, v: V): V[] =>
  Array.from({ length: n }, () => v);

/** `claim` judged as the engine judges a gate over a report reduced from `root`, with `missing` accepted. */
export const verdict = (
  claim: Claim,
  root: object | undefined,
  missing = 0,
): K3["v"] => judgeClaim(claim, { root, missing }).v;
