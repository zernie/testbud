/**
 * THE REQUEST AS THE PLAN HOLDS IT: an author's `RunRequest` with its harness
 * value opened, so the options that reach a run sit beside its other fields.
 * Internal: the lock, the runner and the checks of what a run started with
 * read this one shape, whichever adapter made the value.
 *
 * AN OPTION IS TAKEN OR REFUSED, never dropped: an eval hands a run the
 * options in {@link TAKEN}, and any other one a harness offers is refused by
 * its name.
 *
 * Pure.
 */
import { harnessParts, type RunKnown } from "../harness-value.js";
import type { SharedHarnessOptions } from "../harness-value.js";
import type { RunRequest } from "./run.js";
import * as R from "remeda";

/** The harness options an eval hands to a run. */
export type HarnessWords = Pick<
  SharedHarnessOptions,
  "tools" | "allowedTools" | "permissionMode" | "settings"
>;

/** Where a resolved request's mode came from, when its author did not name it. */
export interface ModeOrigin {
  /** Absent: the author named the mode, so the harness is told it. */
  readonly permissionModeBy?: "settings" | "harness";
}

/** A request with its harness value opened: its name, and the options a run is given. */
export interface PlannedRequest
  extends Omit<RunRequest, "harness">, HarnessWords, ModeOrigin {
  /** The harness the request names; absent: it named none. */
  readonly harnessName?: string;
}

const TAKEN = ["tools", "allowedTools", "permissionMode", "settings"] as const;

/** What to write instead of an option no eval hands to a run. */
const INSTEAD: ReadonlyMap<string, string> = new Map([
  [
    "userSettings",
    "put them in settings, or write the file with the eval's env.home",
  ],
  [
    "outputStyle",
    "give the style file in project.files and select it in settings, or build the arms with experimental_outputStyleArms",
  ],
]);

/** Why an option of `options` cannot reach an eval's run, or undefined. */
function untaken(
  harness: string,
  options: Readonly<Record<string, unknown>>,
): string | undefined {
  const other = Object.keys(R.omit(options, TAKEN)).at(0);
  if (other === undefined) return undefined;
  const fix = INSTEAD.get(other) ?? "remove it";
  return `${harness}: ${other} does not reach an eval's run, so naming it would change nothing: ${fix}`;
}

/** `tools` without `allowedTools` limits a run to tools none of which is approved. */
function toolsAlone(
  harness: string,
  options: Readonly<Record<string, unknown>>,
): string | undefined {
  return "tools" in options && !("allowedTools" in options)
    ? `${harness}: tools is set without allowedTools: tools says which built-in tools exist in the run, and allowedTools which of them run without asking. To approve tools, rename the option to allowedTools; to limit which tools exist, keep tools and add allowedTools beside it ([] approves none)`
    : undefined;
}

/** What is known of the run besides its options, for the adapter's own refusal. */
export type RunChoice = Pick<RunKnown, "model" | "effort">;

/**
 * `request` with its harness value opened, or why its options cannot stand
 * beside the run: `run` is the model and effort it ends up on.
 */
export function opened(
  request: RunRequest,
  run: RunChoice,
): PlannedRequest | { readonly why: string } {
  const { harness, ...rest } = request;
  if (harness === undefined) return rest;
  const { options, refusal } = harnessParts(harness);
  const { name } = harness;
  const why =
    refusal({ level: "eval", ...run }) ??
    untaken(name, options) ??
    toolsAlone(name, options);
  if (why !== undefined) return { why };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- each shared word was read by the one reader of its name when the value was made
  const words = R.pick(options, TAKEN) as HarnessWords;
  return { ...rest, ...words, harnessName: name };
}
