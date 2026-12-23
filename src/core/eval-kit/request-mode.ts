/**
 * The PERMISSION MODE of a request: which one it runs in, and why a mode it
 * names cannot stand.
 *
 * A run always starts in some mode, whether anybody named one or not, and the
 * mode decides which of its calls run. So a request resolves to ONE mode, in
 * one order:
 *
 *   request.permissionMode ?? def.permissionMode
 *     ?? the mode the request's own `settings` name
 *     ?? the harness's default
 *
 * The lock hashes that mode, and what the harness says it started in is
 * compared with it (`../started-with.ts`), so a settings file outside the
 * request cannot change it unseen. The harness is TOLD a mode only when the
 * author named one: a mode read off the settings reaches it in the settings,
 * and its own default needs no telling. {@link ModeOrigin} keeps that apart.
 *
 * The adapter declares the words, how the harness reports each, and where its
 * settings hold one (`RunDefaults.permissionMode`).
 *
 * Pure.
 */
import type { RunDefaults, RunPermissionModeDefault } from "../live-driver.js";
import type { RunRequest } from "./run.js";

/** Where a resolved request's mode came from, when its author did not name it. */
export interface ModeOrigin {
  /** Absent: the request or its eval named the mode, so the harness is told it. */
  readonly permissionModeBy?: "settings" | "harness";
}

/** A request as the plan resolves it, or one an author wrote. */
export type PlannedRequest = RunRequest & ModeOrigin;

/** The modes of a harness that takes one. */
type Modes = Extract<RunPermissionModeDefault, { readonly kind: "passed" }>;

/** The word the harness reports for `mode`, or undefined where it has no such mode. */
export const reportedMode = (
  mode: unknown,
  { reportedAs }: Modes,
): string | undefined =>
  typeof mode === "string" && Object.hasOwn(reportedAs, mode)
    ? reportedAs[mode]
    : undefined;

const isRecord = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === "object" && x !== null;

/** What the settings hold at `key`, or undefined. */
const settingAt = (
  settings: RunRequest["settings"],
  key: readonly string[],
): unknown =>
  key.reduce<unknown>(
    (at, part) => (isRecord(at) ? at[part] : undefined),
    settings,
  );

/** Why `mode`, written at `where`, is no mode of the harness, or undefined. */
function unknownMode(
  { where, mode }: { readonly where: string; readonly mode: unknown },
  modes: Modes,
  harness: string,
): string | undefined {
  if (mode === undefined || reportedMode(mode, modes) !== undefined)
    return undefined;
  return `${where} ${JSON.stringify(mode)} is not a permission mode of the ${harness} harness, which could start in another one and say nothing: name one of ${Object.keys(modes.reportedAs).join(", ")}`;
}

/**
 * Why the mode a request names, beside the one its own settings name, cannot
 * stand on `harness`, or undefined: a word the harness does not know, or two
 * different modes.
 */
export function modeWhy(
  request: Pick<RunRequest, "permissionMode" | "settings">,
  by: RunDefaults["permissionMode"],
  harness: string,
): string | undefined {
  if (by?.kind !== "passed") return undefined;
  const mode = request.permissionMode;
  const set = settingAt(request.settings, by.settingsKey);
  const key = `settings.${by.settingsKey.join(".")}`;
  const unknown =
    unknownMode({ where: "permissionMode", mode }, by, harness) ??
    unknownMode({ where: key, mode: set }, by, harness);
  if (unknown !== undefined) return unknown;
  return mode === undefined ||
    set === undefined ||
    reportedMode(mode, by) === reportedMode(set, by)
    ? undefined
    : `permissionMode ${JSON.stringify(mode)} and ${key} ${JSON.stringify(set)} name two modes, and a run has one: keep one of them`;
}

/**
 * The mode of a request nothing names one for: its settings' own, else the
 * harness's default. Nothing where the author named one, or where the harness
 * picks its own.
 */
export function filledMode(
  request: Pick<RunRequest, "permissionMode" | "settings">,
  { permissionMode: by }: Pick<RunDefaults, "permissionMode">,
): Pick<PlannedRequest, "permissionMode" | "permissionModeBy"> {
  if (request.permissionMode !== undefined || by?.kind !== "passed") return {};
  const set = settingAt(request.settings, by.settingsKey);
  return typeof set === "string"
    ? { permissionMode: set, permissionModeBy: "settings" }
    : { permissionMode: by.default, permissionModeBy: "harness" };
}
