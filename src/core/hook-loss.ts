/**
 * When a completed run's hooks make it no evidence: one the shell never
 * launched, or declared hooks the harness did not report.
 *
 * Pure.
 */
import type { ReportedModelRun } from "./eval-driver.js";
import { unlaunchedHook } from "./hook-launch.js";
import type { Loss } from "./run-loss.js";
import type { RunWorld } from "./run-world.js";

/** Why a completed run's hooks make it no evidence, or null. */
export function hookLoss(
  parsed: Pick<ReportedModelRun, "hooks">,
  world: Pick<RunWorld, "declared">,
): Loss | null {
  const launch = unlaunchedHook(parsed.hooks, world.declared);
  switch (launch.kind) {
    case "launched":
    case "none-declared":
      return null;
    case "not-launched": {
      const { hook, event, exit } = launch;
      return {
        cause: { kind: "hook-not-launched", hook, event, exit },
        why: `${launch.why}. The run measured a harness without that hook`,
      };
    }
    case "cannot-tell":
      return { cause: { kind: "hook-launch-unknown" }, why: launch.why };
  }
}
