/**
 * RESOLVE: each planned request as the harness will run it, before any run.
 *
 * A request may leave its model, effort, approved tools and timeout to the eval and the
 * harness. They are filled here, once, in one order that no spread can change:
 *
 *   model   request.model ?? def.model ?? the harness's battery model, in a battery
 *           ?? the harness's default
 *   effort  request.effort ?? def.effort
 *   timeout request.timeoutMs ?? the harness's default
 *   allowedTools    request.allowedTools ?? the harness's default
 *   permissionMode  the order of `./request-mode.ts`
 *
 * `tools` (which tools exist) has no default to fill: absent, all of them do.
 *
 * The battery model is the adapter's word for what a skill's choice is measured
 * on (`RunDefaults.model`), read where a battery made the eval's parts
 * (`./battery.ts`). On a harness that picks its own model or approvals, or
 * takes a model and names none, there is nothing to fill. A value named for a field the
 * harness does not take is refused (`./field-support.ts`): it would change
 * nothing. The lock hashes the requests AS RESOLVED, so it records what a run
 * actually used, and a field the harness picks stays absent.
 *
 * Pure.
 */
import { futureArm } from "../future.js";
import type { RunDefaults } from "../live-driver.js";
import { unsupported, type ResolveTarget } from "./field-support.js";
import { filledMode } from "./request-mode.js";
import { definedOnly } from "../agent-setup.js";
import { isBattery } from "./battery.js";
import { opened, type PlannedRequest } from "./planned-request.js";
import type { RunRequest } from "./run.js";

/** The definition's values a request falls back to. */
export interface DefFallbacks {
  readonly model?: string;
  readonly effort?: string | number;
}

/** A request with what the eval and the harness fill in. */
export type ResolvedRequest = PlannedRequest & { readonly timeoutMs: number };

/** The model of a run nobody named one for: the battery's where a battery made the eval. */
const unnamedModel = (
  def: DefFallbacks,
  model: Extract<RunDefaults["model"], { readonly kind: "passed" }>,
): string | undefined =>
  (isBattery(def) ? model.batteryModel : undefined) ?? model.model;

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
      return def.model ?? unnamedModel(def, defaults.model);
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

/** The model and effort somebody named for `request`: its own, else the eval's. */
const named = (request: DefFallbacks, def: DefFallbacks): DefFallbacks =>
  definedOnly({
    model: request.model ?? def.model,
    effort: request.effort ?? def.effort,
  });

/**
 * `request`, its harness value opened, as it will run on `on`, or why it
 * cannot. Its model and effort, the eval's where it names none, are checked
 * against the harness it runs on.
 */
export function resolveRequest(
  request: RunRequest,
  def: DefFallbacks,
  on: ResolveTarget,
): ResolvedRequest | { readonly why: string } {
  const planned = opened(request, named(request, def));
  return "why" in planned ? planned : resolvePlanned(planned, def, on);
}

/** An opened request as it will run on `on`, or why it cannot. */
export function resolvePlanned(
  request: PlannedRequest,
  def: DefFallbacks,
  on: ResolveTarget,
): ResolvedRequest | { readonly why: string } {
  const { defaults } = on;
  const asked = { ...request, ...named(request, def) };
  const why = unsupported(asked, on);
  if (why !== undefined) return { why };
  return {
    ...asked,
    ...definedOnly({
      model: asked.model ?? evalModel(def, defaults),
      allowedTools: asked.allowedTools ?? defaultAllowedTools(defaults),
    }),
    ...filledMode(asked, defaults),
    timeoutMs: asked.timeoutMs ?? defaults.timeoutMs,
  };
}
