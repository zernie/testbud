/**
 * The pure half of an eval's scoring: per-run metric rows aggregated into an
 * arm's mean / sample std / se / pass^k, and per-run usage into its cost,
 * latency and token totals. No I/O and no harness — the run pipeline in
 * `src/eval.ts` calls these once its trials are in.
 */
import type { ArmUsage } from "./eval-report.js";
import type { RunUsage } from "./eval-driver.js";
import { totalReported } from "./reported.js";

/**
 * Aggregate per-run usage into an arm's totals and means. A total sums the runs
 * that REPORTED the value and the matching `…UnreportedRuns` counts the rest,
 * so a total is a floor whenever that count is above 0. The means keep the
 * report's old shape: a mean over no value reads 0, and the count says why.
 */
export function aggregateUsage(usages: readonly RunUsage[]): ArmUsage {
  const cost = totalReported(
    usages.map((u) => u.costUsd),
    (v) => v,
  );
  const tokens = usages.map((u) => u.tokens);
  const cache = usages.map((u) => u.cacheTokens);
  const costRuns = usages.length - cost.unreported;
  const duration = usages.reduce((a, u) => a + u.durationMs, 0);
  return {
    totalCostUsd: cost.total,
    meanCostUsd: costRuns > 0 ? cost.total / costRuns : 0,
    costUnreportedRuns: cost.unreported,
    meanDurationMs: usages.length > 0 ? duration / usages.length : 0,
    totalInputTokens: totalReported(tokens, (t) => t.input).total,
    totalOutputTokens: totalReported(tokens, (t) => t.output).total,
    tokensUnreportedRuns: totalReported(tokens, (t) => t.input).unreported,
    totalCacheCreationTokens: totalReported(cache, (c) => c.creation).total,
    totalCacheReadTokens: totalReported(cache, (c) => c.read).total,
  };
}
