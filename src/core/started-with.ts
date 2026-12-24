/**
 * What a harness says it STARTED WITH, compared with what the run asked for.
 *
 * WHY: a declaration (`RunDefaults`) says a field reaches the harness; it does
 * not prove the harness took it. A mistyped tool name starts a run with no
 * tool at all, exit 0, and the eval would publish a number for a run nobody
 * asked for. So a harness's parser may return what the harness itself printed
 * at the start (`ParsedModelRun.experimental_startedWith`), and the loss rule
 * compares it here with what was asked, once, for every harness.
 *
 * A difference is a SETUP failure (`setup-failed`): every run of the eval
 * would start the same way, so the eval stops on the first one.
 *
 * WHAT IT CANNOT SEE: a field the harness does not print. A parser that
 * reports nothing is not a difference, since the harness cannot tell; which
 * fields no harness prints is listed in `docs/harnesses.md`.
 *
 * Pure.
 */
import * as R from "remeda";

import type { ReportedModelRun, StartedWith } from "./eval-driver.js";
import { reportedMode } from "./eval-kit/request-mode.js";
import type { ModeOrigin, PlannedRequest } from "./eval-kit/planned-request.js";
import type { BuiltInToolNames, RunDefaults } from "./live-driver.js";

/** The built-in tools a run asked to exist, and how its harness spells them. */
interface AskedTools {
  readonly names: readonly string[];
  readonly builtIn: BuiltInToolNames;
}

/** The permission mode a run is to start in, as its harness reports it. */
interface AskedMode {
  readonly mode: string;
  /** Who chose it, when not the author ({@link ModeOrigin}). */
  readonly by: ModeOrigin["permissionModeBy"];
}

/** What a run asked its harness to start with, of what a harness may print. */
export interface AskedStart {
  /** The built-in tools that exist; absent: every tool the harness has. */
  readonly tools?: AskedTools;
  /** The mode it starts in; absent where the harness picks its own. */
  readonly permissionMode?: AskedMode;
}

/** A run that asked for nothing its harness could contradict. */
export const NOTHING_ASKED: AskedStart = {};

/** What `request` asks a harness declaring `defaults` to start with. */
export const askedStart = (
  request: Pick<
    PlannedRequest,
    "tools" | "permissionMode" | "permissionModeBy"
  >,
  {
    tools,
    permissionMode: modes,
  }: Pick<RunDefaults, "tools" | "permissionMode">,
): AskedStart => {
  const mode =
    modes?.kind === "passed"
      ? reportedMode(request.permissionMode, modes)
      : undefined;
  return {
    ...(request.tools === undefined || tools.kind !== "passed"
      ? {}
      : { tools: { names: request.tools, builtIn: tools.builtIn } }),
    ...(mode === undefined
      ? {}
      : { permissionMode: { mode, by: request.permissionModeBy } }),
  };
};

/** `names` as one sorted set, each spelled as the harness reports it. */
const asReported = (
  names: readonly string[],
  { reportedAs }: BuiltInToolNames,
): readonly string[] =>
  R.pipe(
    names,
    R.map((name) => reportedAs[name] ?? name),
    R.unique(),
    R.sort((a, b) => a.localeCompare(b)),
  );

/** A tool list as a sentence holds it. */
const listed = (names: readonly string[]): string =>
  names.length === 0 ? "none" : names.join(", ");

/**
 * Why the tools the harness started with are not the ones asked for, or
 * undefined. Only built-in tools are compared: an MCP tool exists wherever its
 * server is configured, and `tools` does not limit it.
 */
function toolsDiffer(
  asked: AskedTools | undefined,
  got: StartedWith["tools"],
): string | undefined {
  if (asked === undefined || got === undefined) return undefined;
  const { builtIn } = asked;
  const want = asReported(asked.names, builtIn);
  const have = asReported(
    got.filter((name) => builtIn.name.test(name)),
    builtIn,
  );
  return R.isDeepEqual(want, have)
    ? undefined
    : `the run asked for the built-in tools ${listed(want)} and started with ${listed(have)}: a name the harness does not know is dropped silently, so check each name in tools`;
}

/** Why the mode the harness started in is not the one the run was to start in, or undefined. */
function modeDiffers(
  asked: AskedMode | undefined,
  got: StartedWith["permissionMode"],
): string | undefined {
  if (asked === undefined || got === undefined || asked.mode === got)
    return undefined;
  const lead = `the run was to start in permission mode ${asked.mode} and started in ${got}`;
  return asked.by === undefined
    ? `${lead}: the harness did not honour permissionMode, which a managed setting or the account can forbid`
    : `${lead}: something outside the request chose it, such as the project's, the user's or a managed settings file. State permissionMode in the harness value of the request, so the run starts in the mode you mean`;
}

/** A run lost to a start other than the one asked for: the run-loss rule's shape. */
export interface StartLoss {
  readonly cause: { readonly kind: "setup-failed" };
  readonly why: string;
}

/** Why the run `parsed` started with something other than `asked`, or null. */
export function startLoss(
  parsed: Pick<ReportedModelRun, "experimental_startedWith">,
  asked: AskedStart,
): StartLoss | null {
  const said = parsed.experimental_startedWith;
  if (said?.state !== "reported") return null;
  const why =
    modeDiffers(asked.permissionMode, said.value.permissionMode) ??
    toolsDiffer(asked.tools, said.value.tools);
  return why === undefined ? null : { cause: { kind: "setup-failed" }, why };
}
