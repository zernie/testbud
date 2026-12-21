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
 * own model, tools or settings there is nothing to fill, and a value the eval
 * names for one is refused: it would change nothing. The lock hashes the
 * requests AS RESOLVED, so it records what a run actually used, and a field
 * the harness picks stays absent.
 *
 * Pure.
 */
import { futureArm } from "../future.js";
import type { RunDefaults } from "../live-driver.js";
import type { RunRequest } from "./run.js";

/** The definition's values a request falls back to. */
export interface DefFallbacks {
  readonly model?: string;
  readonly defaultModel?: string;
  readonly effort?: string | number;
}

/** The harness a request resolves on: its name, and what it fills a request with. */
export interface ResolveTarget {
  readonly harness: string;
  readonly defaults: RunDefaults;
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

/** A field a harness may pick for itself, named on the request or the eval. */
interface Named {
  readonly field: "model" | "tools" | "settings";
  readonly named: unknown;
  readonly by: RunDefaults["model" | "tools" | "settings"];
}

/** Why `n` cannot apply on `harness`, or undefined. */
function refusal(n: Named, harness: string): string | undefined {
  if (n.by.kind !== "harness-picks" || n.named === undefined) return undefined;
  return `${n.field} ${JSON.stringify(n.named)}: the ${harness} harness picks its own ${n.field} (${n.by.why}), so naming ${n.field} would change nothing: remove it`;
}

/** The intercept refusal when the adapter declares nothing about intercepts. */
const UNDECLARED_INTERCEPT =
  "its adapter declares no way to deny a tool call (`runDefaults.experimental_interceptTools`)";

/** The settings key of `hooksOff` that `settings` turns on, or undefined. Pure. */
const hooksTurnedOff = (
  settings: RunRequest["settings"],
  hooksOff: readonly string[],
): string | undefined =>
  hooksOff.find((key) => settings !== undefined && settings[key] === true);

/**
 * Why the harness on `on` cannot deny the calls `request` intercepts, or
 * undefined. Fails closed: an adapter that declares nothing refuses them,
 * since a request that runs with them unenforced runs the very tool it
 * promised to deny.
 */
export function interceptRefusal(
  request: Pick<RunRequest, "interceptTools" | "settings">,
  on: ResolveTarget,
): string | undefined {
  if (request.interceptTools === undefined) return undefined;
  const lead = `interceptTools: the ${on.harness} harness cannot deny a tool call here`;
  const how = on.defaults.experimental_interceptTools;
  if (how === undefined) return `${lead}: ${UNDECLARED_INTERCEPT}`;
  switch (how.kind) {
    case "refused":
      return `${lead}: ${how.why}`;
    case "settings-hook":
      return settingsHookRefusal(request.settings, how.hooksOff, on);
  }
}

/**
 * Why the harness on `on` cannot answer the commands `request` stubs, or
 * undefined. Fails closed: an adapter that declares nothing refuses them,
 * since a request that runs without its stubs runs the real tool.
 */
export function stubsRefusal(
  request: Pick<RunRequest, "experimental_stubs">,
  on: ResolveTarget,
): string | undefined {
  if (request.experimental_stubs === undefined) return undefined;
  const lead = `experimental_stubs: the ${on.harness} harness cannot answer a stubbed command here`;
  const how = on.defaults.experimental_stubs;
  if (how === undefined)
    return `${lead}: its adapter declares no way to (\`runDefaults.experimental_stubs\`)`;
  switch (how.kind) {
    case "refused":
      return `${lead}: ${how.why}`;
    case "path-stubs":
      return undefined;
  }
}

/**
 * Why the harness on `on` cannot start the agent in `request`'s workspace
 * copy, or undefined. Fails closed: an adapter that declares nothing refuses
 * it, since a run whose agent starts elsewhere measures another tree.
 */
export function workspaceRefusal(
  request: Pick<RunRequest, "experimental_workspace">,
  on: ResolveTarget,
): string | undefined {
  if (request.experimental_workspace === undefined) return undefined;
  const lead = `experimental_workspace: the ${on.harness} harness cannot start its agent in a workspace copy here`;
  const how = on.defaults.experimental_workspace;
  if (how === undefined)
    return `${lead}: its adapter declares no way to (\`runDefaults.experimental_workspace\`)`;
  switch (how.kind) {
    case "refused":
      return `${lead}: ${how.why}`;
    case "in-cwd":
      return undefined;
  }
}

/** Why a deny hook in the run's settings would not run on `on`, or undefined. */
function settingsHookRefusal(
  settings: RunRequest["settings"],
  hooksOff: readonly string[],
  on: ResolveTarget,
): string | undefined {
  if (on.defaults.settings.kind !== "passed")
    return `interceptTools: the ${on.harness} harness denies a call with a hook in the run's settings, and it takes no settings from testbud`;
  const off = hooksTurnedOff(settings, hooksOff);
  return off === undefined
    ? undefined
    : `interceptTools beside settings.${off}: true: that setting stops every hook, the deny hook included, so each intercepted tool would run: drop one of the two`;
}

/** Why `request` names a field the harness on `on` picks for itself or cannot take, or undefined. */
function pickedRefusal(
  request: RunRequest,
  def: DefFallbacks,
  on: ResolveTarget,
): string | undefined {
  const { defaults } = on;
  const named: readonly Named[] = [
    { field: "model", named: request.model ?? def.model, by: defaults.model },
    { field: "tools", named: request.tools, by: defaults.tools },
    { field: "settings", named: request.settings, by: defaults.settings },
  ];
  return (
    named.map((n) => refusal(n, on.harness)).find((w) => w !== undefined) ??
    interceptRefusal(request, on) ??
    stubsRefusal(request, on) ??
    workspaceRefusal(request, on)
  );
}

/** `request` as it will run on `on`, or why it cannot. */
export function resolveRequest(
  request: RunRequest,
  def: DefFallbacks,
  on: ResolveTarget,
): ResolvedRequest | { readonly why: string } {
  const { defaults } = on;
  const why = pickedRefusal(request, def, on);
  if (why !== undefined) return { why };
  const model = request.model ?? evalModel(def, defaults);
  const effort = request.effort ?? def.effort;
  const tools = request.tools ?? defaultTools(defaults);
  return {
    ...request,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(tools === undefined ? {} : { tools }),
    timeoutMs: request.timeoutMs ?? defaults.timeoutMs,
  };
}
