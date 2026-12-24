/**
 * What a run testbud starts by itself (a trigger-rate trial, a selection
 * trial, a gate attack, a reference draft) tells the harness of its tools, and
 * what the harness must then say it started with.
 *
 * WHY ONE FUNCTION: these runs have no `RunRequest`, and each used to name a
 * tool list of its own in one harness's words, whatever harness it ran on.
 * Here they resolve as a request does (`resolvePlanned`), on what the adapter
 * declares, so they start and are checked by the same rule as an eval's runs.
 *
 * Pure.
 */
import * as R from "remeda";

import type { AgentRunArgs } from "./core/eval-driver.js";
import type { ResolveTarget } from "./core/eval-kit/field-support.js";
import { resolvePlanned } from "./core/eval-kit/resolve.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { askedStart, type AskedStart } from "./core/started-with.js";
import { requestArgs } from "./eval-kit-args.js";

/** How a run starts: what its runner is told, and what the harness must report. */
export interface RunStart {
  readonly args: Pick<AgentRunArgs, "allowedTools">;
  readonly asked: AskedStart;
}

/**
 * How a run on `on` starts, approving `allowedTools`, or the harness's own
 * default. Throws where the harness takes no such list.
 */
export function runStart(
  on: ResolveTarget,
  allowedTools?: readonly string[],
): RunStart {
  const request = resolvePlanned(
    { prompt: "", ...(allowedTools === undefined ? {} : { allowedTools }) },
    {},
    on,
  );
  if ("why" in request) throw new Error(request.why);
  const args = R.pick(requestArgs(request), ["allowedTools"]);
  return { args, asked: askedStart(request, on.defaults) };
}

/** The harness a live driver runs, as a run resolves on it. */
export function startTarget(
  live: Pick<HarnessLiveDriver, "evalDriver" | "runDefaults">,
): ResolveTarget {
  const harness = live.evalDriver.harness ?? "driven";
  return { harness, defaults: parsedRunDefaults(harness, live.runDefaults) };
}

/**
 * How a run that needs no tool starts: nothing approved, where the harness
 * takes such a list at all.
 */
export const nothingApproved = (on: ResolveTarget): RunStart =>
  runStart(on, on.defaults.allowedTools?.kind === "passed" ? [] : undefined);
