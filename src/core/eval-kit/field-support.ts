/**
 * FIELD SUPPORT: one table that says, for every request field a harness has
 * to act on, when that harness refuses it.
 *
 * WHY ONE TABLE: a field a harness ignores still lands in the lock and the
 * report, so the eval publishes a number for a configuration that did not
 * run. Each field used to carry its own check, and one added without a check
 * (`effort`, a third party's `settings`) was dropped silently. Here the rows
 * are keyed by {@link HarnessField}, every field whose meaning is not neutral
 * (`./request-meaning.ts`): a new request field does not compile until it has
 * a meaning, nor until it has a row.
 *
 * WHAT A ROW ANSWERS: why the field cannot apply on the harness, or undefined.
 * It reads what the adapter DECLARED (`RunDefaults`), and an adapter that
 * declares nothing for a named field is refused, never assumed to pass it. A
 * declaration is not a proof that the runner acts on it: what the harness says
 * it started with is compared after the run (`../started-with.ts`).
 *
 * Pure.
 */
import { futureArm } from "../future.js";
import type { HookSwitch } from "../hook-switches.js";
import type { RunDefaults } from "../live-driver.js";
import { mechanismRefusal } from "./mechanism.js";
import type { HarnessField } from "./request-meaning.js";
import { modeWhy } from "./request-mode.js";
import type { PlannedRequest } from "./planned-request.js";

/** The harness a request resolves on: its name, and what it declares of a run. */
export interface ResolveTarget {
  /** The harness name, also for what it did not report. */
  readonly harness: string;
  /** What a request gets when neither it nor the eval names it, and which fields reach the harness. */
  readonly defaults: RunDefaults;
  /** Whether it may install stubbed skill bodies; absent: a request for them is refused. */
  readonly installsStubs?: boolean;
  /**
   * The switches a request's `settings` set on hooks, as the harness's layout
   * reads them; absent: nobody says, and a tool call denied by a hook is refused.
   */
  readonly hookSwitches?: (
    settings: Readonly<Record<string, unknown>>,
  ) => readonly HookSwitch[];
}

/** The kinds of extension an eval installs: a plugin dir, and loose skills packaged as one. */
const INSTALLED: ReadonlySet<string> = new Set(["plugin", "skills"]);

/** Why the harness on `on` cannot take a field of `request`, or undefined. */
type Support = (
  request: PlannedRequest,
  on: ResolveTarget,
) => string | undefined;

/** A field a harness takes from testbud or picks for itself, as an adapter declares it. */
type PassedOrPicks = RunDefaults[
  | "model"
  | "tools"
  | "allowedTools"
  | "permissionMode"
  | "settings"
  | "effort"];

/** Why `value`, named for `field`, changes nothing where the adapter declares `by`, or undefined. */
function takenRefusal(
  field: HarnessField,
  value: unknown,
  { by, harness }: { readonly by: PassedOrPicks; readonly harness: string },
): string | undefined {
  if (value === undefined) return undefined;
  const lead = `${field} ${JSON.stringify(value)}`;
  if (by === undefined)
    return `${lead}: the ${harness} adapter does not say whether ${field} reaches a run (\`runDefaults\`), so a result could record a value the run never used: remove it`;
  switch (by.kind) {
    case "passed":
    case "named-only":
      return undefined;
    case "harness-picks":
      return `${lead}: the ${harness} harness picks its own ${field} (${by.why}), so naming ${field} would change nothing: remove it`;
    case "~future":
      return futureArm(by);
  }
}

/** The row of a field the adapter declares as passed or picked. */
const taken =
  (
    field: Exclude<HarnessField, `experimental_${string}`>,
    by: (d: RunDefaults) => PassedOrPicks,
  ): Support =>
  (request, { defaults, harness }) =>
    takenRefusal(field, request[field], { by: by(defaults), harness });

/**
 * Why the harness on `on` cannot answer the commands `request` stubs, or
 * undefined: a request that runs without its stubs runs the real tool.
 */
export const stubsRefusal: Support = (request, on) =>
  request.experimental_stubs === undefined
    ? undefined
    : mechanismRefusal(
        {
          field: "experimental_stubs",
          cannot: "answer a stubbed command",
          declaredAs: "experimental_stubs",
        },
        on,
      );

/**
 * Why the harness on `on` cannot start the agent in `request`'s workspace
 * copy, or undefined: a run whose agent starts elsewhere measures another tree.
 */
export const workspaceRefusal: Support = (request, on) =>
  request.experimental_workspace === undefined
    ? undefined
    : mechanismRefusal(
        {
          field: "experimental_workspace",
          cannot: "start its agent in a workspace copy",
          declaredAs: "experimental_workspace",
        },
        on,
      );

/**
 * Why the harness on `on` cannot deny the calls `request` intercepts, or
 * undefined: a request that runs with them unenforced runs the very tool it
 * promised to deny.
 */
export const interceptRefusal: Support = (request, on) => {
  if (request.interceptTools === undefined) return undefined;
  const how = on.defaults.experimental_interceptTools;
  return (
    mechanismRefusal(
      {
        field: "interceptTools",
        cannot: "deny a tool call",
        declaredAs: "experimental_interceptTools",
      },
      on,
    ) ??
    (how?.kind === "settings-hook"
      ? settingsHookRefusal(request.settings, on)
      : undefined)
  );
};

/** Why a deny hook in the run's settings would not run on `on`, or undefined. */
function settingsHookRefusal(
  settings: PlannedRequest["settings"],
  { harness, defaults, hookSwitches }: ResolveTarget,
): string | undefined {
  if (defaults.settings.kind !== "passed")
    return `interceptTools: the ${harness} harness denies a call with a hook in the run's settings, and it takes no settings from testbud`;
  if (hookSwitches === undefined)
    return `interceptTools: the ${harness} adapter does not say which settings switch hooks off, so testbud cannot tell that the hook denying the call would run: add experimental_hookSwitches to its layout`;
  const off = hookSwitches(settings ?? {}).find(
    (s) => s.reach === "all" && s.off,
  );
  return off === undefined
    ? undefined
    : `interceptTools beside a setting that switches hooks off (settings.${off.key}): it stops every hook, the deny hook included, so each intercepted tool would run: drop one of the two`;
}

const toolsTaken = taken("tools", (d) => d.tools);

/** The first name of `request.tools` that is no built-in tool of a harness that spells them `by`. */
const notBuiltIn = (
  request: PlannedRequest,
  by: RunDefaults["tools"],
): { readonly name: string; readonly why: string } | undefined => {
  if (by.kind !== "passed") return undefined;
  const { builtIn } = by;
  const name = request.tools?.find((tool) => !builtIn.name.test(tool));
  return name === undefined ? undefined : { name, why: builtIn.why };
};

/**
 * Why the harness on `on` cannot offer `request.tools` alone, or undefined: it
 * takes no list, or one name is not a built-in tool's, which a harness may
 * drop without a word.
 */
const toolsRefusal: Support = (request, on) => {
  const other = notBuiltIn(request, on.defaults.tools);
  return (
    toolsTaken(request, on) ??
    (other === undefined
      ? undefined
      : `tools ${JSON.stringify(other.name)} is not the name of a built-in tool on the ${on.harness} harness: ${other.why}`)
  );
};

const modeTaken = taken("permissionMode", (d) => d.permissionMode);

/** Why the harness on `on` cannot start in the mode `request` or its settings name, or undefined. */
const modeRefusal: Support = (request, on) =>
  modeTaken(request, on) ??
  modeWhy(request, on.defaults.permissionMode, on.harness);

/** Why the harness on `on` cannot install stubbed skill bodies, or undefined. */
const stubBodiesRefusal: Support = (request, on) =>
  request.stubSkillBodies === true && on.installsStubs !== true
    ? `stubSkillBodies: the ${on.harness} harness installs the real skill bodies, so a run with stubs cannot be made there: drop stubSkillBodies`
    : undefined;

/** Why the harness on `on` cannot install what `request` lists, or undefined. */
const extensionsRefusal: Support = (request, on) => {
  const { extensions } = request;
  if (extensions === undefined || extensions.length === 0) return undefined;
  const other = extensions.find((e) => !INSTALLED.has(e.kind));
  return other === undefined
    ? takenRefusal("extensions", extensions, {
        by: on.defaults.plugin,
        harness: on.harness,
      })
    : `extensions: kind ${JSON.stringify(other.kind)} is not one an eval installs on the ${on.harness} harness: name one of ${[...INSTALLED].join(", ")}`;
};

/** When a harness refuses each field it would have to act on. */
export const FIELD_SUPPORT = {
  model: taken("model", (d) => d.model),
  effort: taken("effort", (d) => d.effort),
  tools: toolsRefusal,
  allowedTools: taken("allowedTools", (d) => d.allowedTools),
  permissionMode: modeRefusal,
  settings: taken("settings", (d) => d.settings),
  extensions: extensionsRefusal,
  stubSkillBodies: stubBodiesRefusal,
  interceptTools: interceptRefusal,
  experimental_stubs: stubsRefusal,
  experimental_workspace: workspaceRefusal,
} satisfies Readonly<Record<HarnessField, Support>>;

/** Why the harness on `on` cannot take a field `request` names, or undefined. */
export const unsupported: Support = (request, on) =>
  Object.values<Support>(FIELD_SUPPORT)
    .map((refuses) => refuses(request, on))
    .find((why) => why !== undefined);
