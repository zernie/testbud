/**
 * RESOLVE: each planned request as the harness will run it, before any run.
 *
 * A request may leave its model, effort, approved tools and timeout to the eval and the
 * harness. They are filled here, once, in one order that no spread can change:
 *
 *   model   request.model ?? def.model ?? def.defaultModel ?? the harness's default
 *   effort  request.effort ?? def.effort
 *   timeout request.timeoutMs ?? the harness's default
 *   allowedTools    request.allowedTools ?? the harness's default
 *   permissionMode  the order of `./request-mode.ts`
 *
 * `tools` (which tools exist) has no default to fill: absent, all of them do.
 *
 * `defaultModel` is a battery's preference (`triggerRate` sets one), so an
 * author's own `model` wins wherever it is written. On a harness that picks its
 * own model or approvals there is nothing to fill. A value named for a field the
 * harness does not take is refused (`./field-support.ts`): it would change
 * nothing. The lock hashes the requests AS RESOLVED, so it records what a run
 * actually used, and a field the harness picks stays absent.
 *
 * Pure.
 */
import { futureArm } from "../future.js";
import type { RunDefaults } from "../live-driver.js";
import { unsupported, type ResolveTarget } from "./field-support.js";
import { filledMode, type PlannedRequest } from "./request-mode.js";
import type { RunRequest } from "./run.js";

/** The definition's values a request falls back to. */
export interface DefFallbacks {
  readonly model?: string;
  readonly defaultModel?: string;
  readonly effort?: string | number;
  readonly permissionMode?: string;
}

/** A request with what the eval and the harness fill in. */
export type ResolvedRequest = PlannedRequest & { readonly timeoutMs: number };

/** The model the eval itself names, before any request: its own, else its battery's. */
export function evalModel(
  def: DefFallbacks,
  defaults: RunDefaults,
): string | undefined {
  switch (defaults.model.kind) {
    case "harness-picks":
      return undefined;
    case "named-only":
      return def.model;
    case "passed":
      return def.model ?? def.defaultModel ?? defaults.model.model;
    case "~future":
      return futureArm(defaults.model);
  }
}

/** The tools a request approves when it names none, or undefined where the harness picks. */
function defaultAllowedTools({
  allowedTools,
}: RunDefaults): readonly string[] | undefined {
  switch (allowedTools?.kind) {
    case undefined:
    case "harness-picks":
      return undefined;
    case "passed":
      return allowedTools.tools;
    case "~future":
      return futureArm(allowedTools);
  }
}

/** `request` with what the eval names for it: what the support table judges. */
const named = (request: RunRequest, def: DefFallbacks): RunRequest => {
  const model = request.model ?? def.model;
  const effort = request.effort ?? def.effort;
  const permissionMode = request.permissionMode ?? def.permissionMode;
  return {
    ...request,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(permissionMode === undefined ? {} : { permissionMode }),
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
  const allowedTools = asked.allowedTools ?? defaultAllowedTools(defaults);
  return {
    ...asked,
    ...(model === undefined ? {} : { model }),
    ...(allowedTools === undefined ? {} : { allowedTools }),
    ...filledMode(asked, defaults),
    timeoutMs: asked.timeoutMs ?? defaults.timeoutMs,
  };
}
