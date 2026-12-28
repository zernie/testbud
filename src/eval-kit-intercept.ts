/**
 * The live run port's half of `RunRequest.interceptTools`: the deny hook a
 * run's settings register, and the list file it reads.
 *
 * The harness says how a call is denied (`RunDefaults.experimental_interceptTools`,
 * read once at the boundary) and how a hook is written in its settings
 * (`HookProtocol.registration`); this module only puts the two together. The
 * hook is testbud's own `hook-runtime intercept-tool <list-file>`, which reads
 * the list from a file in the run's tree and fails CLOSED: a list it cannot
 * read denies the call (`interceptListDecision` in `./intercept-list.ts`). The plan has already refused
 * a harness that cannot run it (`interceptRefusal`); a request that reaches
 * here on one anyway is refused again rather than run with the calls allowed.
 */
import { join } from "node:path";

import type { HookProtocol } from "./core/hook-protocol.js";
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { RunDefaults, RunInterceptDefault } from "./core/live-driver.js";
import type { PlannedRequest } from "./core/eval-kit/planned-request.js";
import { interceptCommand } from "./eval-container-attempt.js";
import {
  interceptToolsMatcher,
  serializeIntercepts,
} from "./tool-intercept.js";
import type { StubLauncher } from "./tool-stub.js";

/**
 * Where this package's `cli.js` may be, first match wins: beside this module
 * once built, under `dist/` when run from source. A hook or a shim an eval
 * writes runs it with this node, since the run's cwd is a throwaway dir where
 * `npx testbud` would not resolve.
 */
export const TESTBUD_CLI_PLACES = [
  join(import.meta.dirname, "cli.js"),
  join(import.meta.dirname, "..", "dist", "cli.js"),
] as const;

/** This package's `cli.js` on `machine`: the first of the places that is there. */
export const testbudCliOn = (m: Pick<KitRunMachine, "readFile">): string =>
  TESTBUD_CLI_PLACES.find((p) => m.readFile(p).state === "present") ??
  TESTBUD_CLI_PLACES[0];

/** The list file's name, in the run's own tree. */
export const INTERCEPT_LIST_FILE = "intercept-tools.json";

/** The run's settings file's name, beside its project in the run's tree. */
export const RUN_SETTINGS_FILE = "settings.json";

/** How the port writes a hook into the run's settings: the harness's own shape. */
export type DenyHookWriter = Pick<
  HookProtocol,
  "registration" | "matcherStyle"
>;

/** Where the deny hook goes, and what it runs with. */
export interface DenyHookAt {
  readonly harness: string;
  readonly defaults: Pick<RunDefaults, "experimental_interceptTools">;
  /** The harness's hook writer; absent where its adapter has no shell hooks. */
  readonly hooks: DenyHookWriter | undefined;
  /** This node and this package's CLI. */
  readonly launcher: StubLauncher;
}

/** The deny hook's command: testbud's intercept hook, handed its list file. */
export const denyHookCommand = (
  launcher: StubLauncher,
  listFile: string,
): string => `${interceptCommand(launcher)} "${listFile}"`;

/** The matcher of every intercepted tool, in the harness's matcher style. Pure. */
export function denyHookMatcher(
  tools: readonly string[],
  style: DenyHookWriter["matcherStyle"],
): string {
  const names = interceptToolsMatcher(tools);
  return style === "regex" ? `^(${names})$` : names;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `top` laid over `base`: a table in both is merged, anything else is `top`'s. Pure. */
function laidOver(
  base: Readonly<Record<string, unknown>>,
  top: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const laid = Object.entries(top).map(([key, value]) => {
    const under = base[key];
    const both = isRecord(under) && isRecord(value);
    return [key, both ? laidOver(under, value) : value] as const;
  });
  return { ...base, ...Object.fromEntries(laid) };
}

/** `existing` with `added` appended under each event. Pure. */
function mergedHooks(
  existing: unknown,
  added: Readonly<Record<string, readonly unknown[]>>,
): Readonly<Record<string, unknown>> {
  if (existing !== undefined && !isRecord(existing))
    throw new Error(
      "interceptTools: the request's settings.hooks is not a record, so the deny hook cannot be added beside it",
    );
  const base = existing ?? {};
  const merged = Object.entries(added).map(([event, entries]) => {
    const before: unknown = base[event] ?? [];
    if (!Array.isArray(before))
      throw new Error(
        `interceptTools: the request's settings.hooks.${event} is not a list, so the deny hook cannot be added beside it`,
      );
    const kept: readonly unknown[] = before;
    return [event, [...kept, ...entries]] as const;
  });
  return { ...base, ...Object.fromEntries(merged) };
}

/** How a deny hook is registered: its event, and the settings that switch hooks on. */
type SettingsHook = Extract<
  RunInterceptDefault,
  { readonly kind: "settings-hook" }
>;

/** How the deny hook is registered here, or why it cannot go anywhere. */
function denyRegistration(at: DenyHookAt): SettingsHook {
  const how = at.defaults.experimental_interceptTools;
  const lead = `interceptTools: the ${at.harness} harness cannot deny a tool call here`;
  if (how === undefined)
    throw new Error(`${lead}: its adapter declares no way to`);
  switch (how.kind) {
    case "refused":
      throw new Error(`${lead}: ${how.why}`);
    case "settings-hook":
      return how;
  }
}

/**
 * The settings a request with `interceptTools` runs with: its own, with the
 * deny hook appended on the harness's before-a-tool-call event, and what
 * switches hooks on (`hooksOn`) laid over them. A run's settings win
 * over the project's and the user's, so no other file can turn the hook off,
 * not even one the agent writes while it runs. Pure.
 */
export function withDenyHook(
  request: Pick<PlannedRequest, "settings" | "interceptTools">,
  at: DenyHookAt,
  listFile: string,
): Readonly<Record<string, unknown>> {
  const { event, hooksOn } = denyRegistration(at);
  if (at.hooks === undefined)
    throw new Error(
      `interceptTools: the ${at.harness} adapter has no hook protocol, so testbud cannot write the deny hook`,
    );
  const tools = (request.interceptTools ?? []).map((i) => i.tool);
  const matcher = denyHookMatcher(tools, at.hooks.matcherStyle);
  const command = denyHookCommand(at.launcher, listFile);
  const added = at.hooks.registration(event, matcher, command).hooks;
  const settings = request.settings ?? {};
  return {
    ...laidOver(settings, hooksOn),
    hooks: mergedHooks(settings.hooks, added),
  };
}

/** The list file's text: the intercepts, a RegExp `when` as `{ re, flags }`. Pure. */
export const interceptListText = (
  request: Pick<PlannedRequest, "interceptTools">,
): string => serializeIntercepts(request.interceptTools ?? []);

/** What laying out a run's deny hook reads off the live port. */
export interface DenyHookPort {
  readonly harness: string;
  readonly defaults: DenyHookAt["defaults"];
  /** The harness's hook writer; absent where its adapter has no shell hooks. */
  readonly hookProtocol?: DenyHookWriter;
  readonly proc: { readonly execPath: string };
  readonly machine: Pick<KitRunMachine, "writeFile" | "readFile">;
}

/** The settings `request` runs with, deny hook and all. Refuses rather than drop the hook. */
function runSettings(
  request: Pick<PlannedRequest, "settings" | "interceptTools">,
  port: DenyHookPort,
  base: string,
): PlannedRequest["settings"] {
  if (request.interceptTools === undefined) return request.settings;
  const listFile = join(base, INTERCEPT_LIST_FILE);
  const settings = withDenyHook(
    request,
    {
      harness: port.harness,
      defaults: port.defaults,
      hooks: port.hookProtocol,
      launcher: { node: port.proc.execPath, cli: testbudCliOn(port.machine) },
    },
    listFile,
  );
  port.machine.writeFile(listFile, interceptListText(request));
  return settings;
}

/**
 * Write the settings file `request` runs with into `base` and return its
 * path, or undefined when it runs with none: its own settings, or, when it
 * intercepts tools, its own with the deny hook added and the hook's list file
 * written beside them.
 */
export function laidSettings(
  request: Pick<PlannedRequest, "settings" | "interceptTools">,
  port: DenyHookPort,
  base: string,
): string | undefined {
  const settings = runSettings(request, port, base);
  if (settings === undefined) return undefined;
  const settingsFile = join(base, RUN_SETTINGS_FILE);
  port.machine.writeFile(settingsFile, JSON.stringify(settings, null, 2));
  return settingsFile;
}
