/**
 * Eval cost transparency — make what a real-model run SPENT impossible to miss.
 * testbud's whole affordability pitch is "runs on your Claude subscription, not a
 * metered API," so every real-model run should say — out loud — how many tokens it
 * spent, the API-equivalent dollar cost, and (loudly) if it was billed to a
 * METERED API key instead of your subscription.
 *
 * HONEST SCOPE: we surface tokens + the API-equivalent `$` (`total_cost_usd` from
 * the `claude` CLI) + a running session tally. We deliberately do NOT show a
 * "% of your subscription" — Anthropic does not expose a subscription's quota or
 * limit programmatically (and the real limits are rolling rate windows, not a
 * dollar bucket), so any percentage would be fiction. See research/eval-architecture.md.
 *
 * Pure + injectable (env + an output sink), so the whole thing is unit-tested
 * without a model or a real key.
 */
import type { ArmUsage, RunUsage } from "./eval.js";
import type { Reported } from "./core/reported.js";

/** A normalized cost/token snapshot — the common shape a report renders from. */
export interface CostSummary {
  /** API-equivalent cost (`total_cost_usd`) — the number that matters. */
  readonly costUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationTokens: number;
  readonly cacheReadTokens: number;
  /** Runs that reported no cost or no tokens: above 0, the sums are a floor. */
  readonly unreportedRuns: number;
}

const ZERO: CostSummary = {
  costUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
  unreportedRuns: 0,
};

/** Total tokens across all four billing buckets. */
export function totalTokens(c: CostSummary): number {
  return (
    c.inputTokens + c.outputTokens + c.cacheCreationTokens + c.cacheReadTokens
  );
}

/**
 * A per-run {@link RunUsage} → the common snapshot: what the run REPORTED.
 * A value the harness did not report adds nothing here and the run is counted
 * in `unreportedRuns`, so a summary over it is a floor and says so.
 */
export function costFromRun(u: RunUsage): CostSummary {
  const tokens = valueOr(u.tokens, { input: 0, output: 0 });
  const cache = valueOr(u.cacheTokens, { creation: 0, read: 0 });
  const silent = [u.costUsd, u.tokens].some((r) => r.state === "unreported");
  return {
    costUsd: valueOr(u.costUsd, 0),
    inputTokens: tokens.input,
    outputTokens: tokens.output,
    cacheCreationTokens: cache.creation,
    cacheReadTokens: cache.read,
    unreportedRuns: silent ? 1 : 0,
  };
}

/** A reported value, or the sum's identity for one the run did not report. */
function valueOr<T>(r: Reported<T>, identity: T): T {
  return r.state === "reported" ? r.value : identity;
}

/** An aggregated per-arm {@link ArmUsage} → the common snapshot. */
export function costFromArm(u: ArmUsage): CostSummary {
  return {
    costUsd: u.totalCostUsd,
    inputTokens: u.totalInputTokens,
    outputTokens: u.totalOutputTokens,
    cacheCreationTokens: u.totalCacheCreationTokens,
    cacheReadTokens: u.totalCacheReadTokens,
    // A report recorded before the counts existed has neither: read as 0.
    unreportedRuns: Math.max(
      u.costUnreportedRuns ?? 0,
      u.tokensUnreportedRuns ?? 0,
    ),
  };
}

/** Sum any number of snapshots (e.g. every arm of an A/B). */
export function sumCosts(costs: readonly CostSummary[]): CostSummary {
  return costs.reduce(
    (a, c) => ({
      costUsd: a.costUsd + c.costUsd,
      inputTokens: a.inputTokens + c.inputTokens,
      outputTokens: a.outputTokens + c.outputTokens,
      cacheCreationTokens: a.cacheCreationTokens + c.cacheCreationTokens,
      cacheReadTokens: a.cacheReadTokens + c.cacheReadTokens,
      unreportedRuns: a.unreportedRuns + c.unreportedRuns,
    }),
    ZERO,
  );
}

/**
 * How the run was billed. `metered` is true when a real Anthropic API key is in
 * the environment — the `claude` CLI bills those PER TOKEN, whereas a
 * subscription run (auth via `~/.claude`, no key var) costs $0 beyond the sub.
 * The mock/deterministic tier never reaches here (it has no real cost), so a
 * present key means a real metered run.
 */
export interface Billing {
  readonly metered: boolean;
  /** Which env var carried the key (for the actionable "unset X" message). */
  readonly keyVar: string | null;
}

/** The variables whose value bills the runs to a metered key, in the order they are checked. */
export const KEY_VARS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const;

export function detectBilling(
  env: Readonly<Record<string, string | undefined>>,
): Billing {
  for (const v of KEY_VARS) {
    const val = env[v];
    if (val !== undefined && val.trim() !== "")
      return { metered: true, keyVar: v };
  }
  return { metered: false, keyVar: null };
}

// --- Session tally (within one process) ------------------------------------

let SESSION: CostSummary = ZERO;

/** Add a run to the running session total and return the new total. */
export function recordSessionCost(c: CostSummary): CostSummary {
  SESSION = sumCosts([SESSION, c]);
  return SESSION;
}

/** The session total so far. */
export function sessionCost(): CostSummary {
  return SESSION;
}

/** Reset the session tally (test seam). */
export function resetSessionCost(): void {
  SESSION = ZERO;
}

// --- Formatting ------------------------------------------------------------

function fmtUsd(n: number): string {
  return `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function fmtK(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));
}

/**
 * The warning that runs were paid per token through `keyVar`, and how not to.
 * `costUsd` is undefined when no run reported one: the sum is then left out,
 * never printed as $0.
 */
export function meteredText(
  keyVar: string,
  costUsd: number | undefined,
): string {
  const paid =
    costUsd === undefined ? "" : ` — you paid ~${fmtUsd(costUsd)} this run`;
  return (
    `  ⚠ Billed to: METERED API (${keyVar} is set)${paid}.\n` +
    `     Run it free on your Claude subscription: unset ${keyVar}, then \`claude login\`.`
  );
}

/**
 * The human-readable cost block for a run. Shows tokens + API-equivalent `$`, the
 * billed-to line (a LOUD warning + an actionable fix when metered, a green ✅ when
 * on the subscription), and the session tally when it exceeds this run.
 */
export function formatCostSummary(
  c: CostSummary,
  opts: { billing: Billing; session?: CostSummary | null },
): string {
  const lines: string[] = [];
  lines.push(
    `  Spent: ${fmtInt(totalTokens(c))} tokens ` +
      `(${fmtK(c.inputTokens)} in · ${fmtK(c.outputTokens)} out · ${fmtK(c.cacheReadTokens)} cache) ` +
      `· ~${fmtUsd(c.costUsd)} API-equivalent`,
    ...(c.unreportedRuns > 0
      ? [
          `  ${String(c.unreportedRuns)} run(s) reported no cost or tokens: the totals above are a floor.`,
        ]
      : []),
  );
  if (opts.billing.metered) {
    lines.push(
      meteredText(opts.billing.keyVar ?? "ANTHROPIC_API_KEY", c.costUsd),
    );
  } else {
    lines.push(`  Billed to: your Claude subscription — $0 metered ✅`);
  }
  if (opts.session && opts.session.costUsd > c.costUsd) {
    lines.push(
      `  Session so far: ${fmtInt(totalTokens(opts.session))} tokens · ~${fmtUsd(opts.session.costUsd)} API-equivalent`,
    );
  }
  return lines.join("\n");
}

/**
 * Record `c` into the session tally and hand its cost block to `out`, which
 * the caller wires (the run's notices go to stderr, so a run's cost never
 * pollutes `--json` stdout). `billing` is read once, at a root. Returns the
 * emitted text (also handy for a skill to relay to the user).
 */
export function emitCostSummary(
  c: CostSummary,
  opts: {
    readonly billing: Billing;
    readonly out: (s: string) => void;
  },
): string {
  // A no-cost run (a replay, a zero-trial eval) has nothing to report; a run
  // that reported nothing still says so.
  if (totalTokens(c) === 0 && c.costUsd === 0 && c.unreportedRuns === 0)
    return "";
  const session = recordSessionCost(c);
  const text = formatCostSummary(c, { billing: opts.billing, session });
  opts.out(text);
  return text;
}
