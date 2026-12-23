/**
 * RESOLVE: each planned request as the harness will run it, before any run.
 *
 * A request may leave its model, effort, tools and timeout to the eval and the
 * harness. They are filled here, once, in one order that no spread can change:
 *
 *   model   request.model ?? def.model ?? def.defaultModel ?? the harness's default
 *   effort  request.effort ?? def.effort
 *   tools   request.tools ?? the harness's default
 *   timeout request.timeoutMs ?? the harness's default
 *
 * `defaultModel` is a battery's preference (`triggerRate` sets one), so an
 * author's own `model` wins wherever it is written. On a harness that picks its
 * own model or tools there is nothing to fill. A value named for a field the
 * harness does not take is refused (`./field-support.ts`): it would change
 * nothing. The lock hashes the requests AS RESOLVED, so it records what a run
 * actually used, and a field the harness picks stays absent.
 *
 * Pure.
 */
import { futureArm } from "../future.js";
import type { RunDefaults } from "../live-driver.js";
import { unsupported, type ResolveTarget } from "./field-support.js";
import type { RunRequest } from "./run.js";

/** The definition's values a request falls back to. */
export interface DefFallbacks {
  readonly model?: string;
  readonly defaultModel?: string;
  readonly effort?: string | number;
}

/** A request with what the eval and the harness fill in. */
export type ResolvedRequest = RunRequest & { readonly timeoutMs: number };

/** The model the eval itself names, before any request: its own, else its battery's. */
export function evalModel(
  def: DefFallbacks,
  defaults: RunDefaults,
): string | undefined {
  switch (defaults.model.kind) {
    case "harness-picks":
      return undefined;
    case "passed":
      return def.model ?? def.defaultModel ?? defaults.model.model;
    case "~future":
      return futureArm(defaults.model);
  }
}

/** The tools a request runs with when it names none, or undefined where the harness picks. */
function defaultTools(defaults: RunDefaults): readonly string[] | undefined {
  switch (defaults.tools.kind) {
    case "harness-picks":
      return undefined;
    case "passed":
      return defaults.tools.tools;
    case "~future":
      return futureArm(defaults.tools);
  }
}

/** `request` with what the eval names for it: what the support table judges. */
const named = (request: RunRequest, def: DefFallbacks): RunRequest => {
  const model = request.model ?? def.model;
  const effort = request.effort ?? def.effort;
  return {
    ...request,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
  };
};

/** `request` as it will run on `on`, or why it cannot. */
export function resolveRequest(
  request: RunRequest,
  def: DefFallbacks,
  on: ResolveTarget,
): ResolvedRequest | { readonly why: string } {
  const { defaults } = on;
  const asked = named(request, def);
  const why = unsupported(asked, on);
  if (why !== undefined) return { why };
  const model = asked.model ?? evalModel(def, defaults);
  const tools = asked.tools ?? defaultTools(defaults);
  return {
    ...asked,
    ...(model === undefined ? {} : { model }),
    ...(tools === undefined ? {} : { tools }),
    timeoutMs: asked.timeoutMs ?? defaults.timeoutMs,
  };
}
