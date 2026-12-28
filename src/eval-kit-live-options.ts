/**
 * What the live run port (`./eval-kit-live.ts`) is built from: the options a
 * root hands it, and the same options with the adapter's run defaults read
 * once, at the boundary.
 */
import type { HookSwitchesReader } from "./core/hook-switches.js";
import type { ConfigFile } from "./core/layout-files.js";
import type { HarnessLiveDriver, RunDefaults } from "./core/live-driver.js";
import type { UnconfinedSh } from "./core/eval-kit/def.js";
import type { RunPort } from "./core/eval-kit/execute.js";
import type { FoundSkill } from "./core/eval-kit/loaded-skills.js";
import type { PlannedRequest } from "./core/eval-kit/planned-request.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import type { NoWatch, ServedLedger } from "./core/served-model.js";
import type { DeclaredHook } from "./core/harness-driver.js";
import type { JudgeLedger } from "./eval-kit-judge.js";
import type { ContextLedger } from "./eval-kit-context.js";
import type { RequestCapture } from "./core/runtime.js";
import type { KitRunMachine } from "./eval-kit-tree.js";
import type { DenyHookWriter } from "./eval-kit-intercept.js";
import type { ProbeAt, ProbeRuntime } from "./eval-probe-place.js";

/**
 * What `liveRunPort` needs: the harness, its driver, and where its runs
 * go; the machine's sandbox port (`host`) and the process the runs start from
 * (`proc`) as the root read them.
 */
export interface LivePortOptions extends Pick<ProbeAt, "host" | "proc"> {
  /**
   * The harness's runtime, which plans where its runs go and how a scrubbed
   * run logs in; its `name` is the harness name, for what it did not report.
   */
  readonly runtime: ProbeRuntime;
  readonly live: Pick<
    HarnessLiveDriver,
    "evalDriver" | "installsStubs" | "runDefaults" | "firing" | "costUsd"
  >;
  /** The eval's own `env` and `sandbox`, parsed as a measurement's are. */
  readonly place: { readonly env?: unknown; readonly sandbox?: unknown };
  /** The eval's `unconfinedSh`: `run.sh` may run on the host where there is no sandbox. */
  readonly unconfinedSh?: UnconfinedSh;
  /** The `host:port` of each service the eval declares (`experimental_services`); none when absent. */
  readonly services?: readonly string[];
  /** The machine each run's tree lives on. */
  readonly machine: KitRunMachine;
  /**
   * How to read the request the harness sent the model: what the context
   * check reads (`./eval-kit-context.ts`). Absent: runs are not checked.
   */
  readonly requestCapture?: RequestCapture;
  /** Where each finished run's context evidence goes; absent: nowhere. */
  readonly context?: Pick<ContextLedger, "record">;
  /** Where each judge turn says what it ran on; absent: nowhere. */
  readonly judges?: Pick<JudgeLedger, "record">;
  /** The hooks a laid project registers: what `classifyRun` checks a run against. */
  readonly declaredHooks: (projectDir: string) => readonly DeclaredHook[];
  /** The eval's memory of which model served its runs, or why it has none. */
  readonly served: ServedLedger | NoWatch;
  /**
   * The skills a request installs, as the harness spells their fires: each
   * fire is then named as its author named the skill
   * (`./core/eval-kit/loaded-skills.ts`). Absent: fires keep the harness's
   * spelling.
   */
  readonly skills?: (request: PlannedRequest) => readonly FoundSkill[];
  /**
   * Every folder the harness reads a project's skills from, by its layout: a
   * plugin dir that is a project holds them there. Absent: only the plugin's
   * own `skills/` is read.
   */
  readonly skillsHomes?: readonly string[];
  /**
   * The project's settings files, the one that wins first: where a project may
   * turn hooks off, which an eval that intercepts tools refuses. Absent: none
   * is looked at.
   */
  readonly settingsFiles?: readonly ConfigFile[];
  /**
   * What switches hooks off in one of those files, or in a request's own
   * `settings`. Absent: a request's `interceptTools` is refused.
   */
  readonly hookSwitches?: HookSwitchesReader;
  /** How the harness writes a hook: absent, a request's `interceptTools` is refused. */
  readonly hookProtocol?: DenyHookWriter;
}

/** The port's options with its adapter's run defaults, read once. */
export interface ParsedPortOptions extends LivePortOptions {
  /** The harness name: `runtime.name`, the one source. */
  readonly harness: string;
  readonly defaults: RunDefaults;
}

/**
 * `o` with its adapter's run defaults read once, here at the boundary: an
 * older or malformed shape is refused by the adapter's name before any run
 * (`./core/run-defaults-parse.ts`), and every later read trusts the value.
 * They sit beside the driver, never in a copy of it: a third party's driver
 * may be a class instance, whose members a spread would lose.
 */
export function withParsedDefaults(o: LivePortOptions): ParsedPortOptions {
  const harness = o.runtime.name;
  return {
    ...o,
    harness,
    defaults: parsedRunDefaults(harness, o.live.runDefaults),
  };
}

/** How a request's own settings are read for a switch: as a file of the run's. */
export const switchesOfRequest = ({
  hookSwitches: read,
  settingsFiles,
}: ParsedPortOptions): Pick<RunPort, "hookSwitches"> => {
  const path = settingsFiles?.at(-1)?.path ?? "settings";
  return read === undefined
    ? {}
    : { hookSwitches: (settings) => read({ path, settings }) };
};
