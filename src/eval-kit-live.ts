/**
 * The LIVE RUN PORT of the six-concept eval (`src/core/eval-kit/`): one
 * engine request run on a real harness and handed to the scorer as a `Run`
 * while its tree is still there.
 *
 * It adds no runner of its own. A run goes through the harness adapter's
 * eval driver (`liveDriver().evalDriver`: the runner and parser
 * `measureTriggerRate` uses), placed as a measurement is placed (`probePlan`
 * → `readyProbe` → `placedRunner`: a throwaway HOME, a scrubbed env, the
 * sandbox, refused where there is none unless the eval opts out by name),
 * and its output is read by the one trace reader every real-model run goes
 * through (`parsedRun`). So every fact on the `Run` is what that harness
 * reported: a cost it did not print is `unreported`, never 0.
 *
 * The run's tree and `run.sh` are `./eval-kit-tree.ts`.
 */
import { join } from "node:path";

import {
  LostRun,
  silentUsage,
  type RunLimits,
  type RunPort,
} from "./core/eval-kit/execute.js";
import { finishedRun, type Run, type RunRequest } from "./core/eval-kit/run.js";
import { servicesRefusal } from "./core/eval-sandbox.js";
import { judgeMembers } from "./eval-kit-judge.js";
import {
  firingFacts,
  liveCapabilities,
  type HarnessLiveDriver,
  type RunDefaults,
} from "./core/live-driver.js";
import { billedUsageOf } from "./core/parsed-model-run.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { classifyRun, type ClassifiedRun } from "./core/run-loss.js";
import type { RunUsage } from "./core/eval-driver.js";
import {
  scopeOf,
  type NoWatch,
  type ServedLedger,
  type ServedScope,
} from "./core/served-model.js";
import { startLossOf } from "./core/start-failure.js";
import type { DeclaredHook } from "./core/harness-driver.js";
import {
  refuseMissingInstructions,
  withRunContext,
  type ContextLedger,
} from "./eval-kit-context.js";
import type { TrialContextCapture } from "./eval-context.js";
import type { RequestCapture } from "./core/runtime.js";
import {
  fileIn,
  installedDirs,
  installsOf,
  KIT_CALLER,
  layProject,
  shOf,
  type KitRunMachine,
} from "./eval-kit-tree.js";
import { parsedRun, timedRun } from "./eval-timed-run.js";
import { laidSettings, type DenyHookWriter } from "./eval-kit-intercept.js";
import type { FinishedTimed, TimedOut } from "./eval-timed-run.js";
import {
  placedRunner,
  probePlan,
  readyProbe,
  type ProbeAt,
  type ProbePlace,
} from "./eval-probe-place.js";

export type { KitRunMachine } from "./eval-kit-tree.js";

/**
 * What {@link liveRunPort} needs: the harness, its driver, and where its runs
 * go; the machine's sandbox port (`host`) and the process the runs start from
 * (`proc`) as the root read them.
 */
export interface LivePortOptions extends Pick<ProbeAt, "host" | "proc"> {
  /** The harness name, for what it did not report. */
  readonly harness: string;
  readonly live: Pick<
    HarnessLiveDriver,
    "evalDriver" | "installsStubs" | "runDefaults" | "firing" | "costUsd"
  >;
  /** The eval's own `env` and `sandbox`, parsed as a measurement's are. */
  readonly place: { readonly env?: unknown; readonly sandbox?: unknown };
  /** The eval's `unconfinedSh`: `run.sh` may run on the host where there is no sandbox. */
  readonly unconfinedSh?: { readonly reason: string };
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
  /** The hooks a laid project registers: what `classifyRun` checks a run against. */
  readonly declaredHooks: (projectDir: string) => readonly DeclaredHook[];
  /** The eval's memory of which model served its runs, or why it has none. */
  readonly served: ServedLedger | NoWatch;
  /** How the harness writes a hook: absent, a request's `interceptTools` is refused. */
  readonly hookProtocol?: DenyHookWriter;
}

/** Where one run happens. */
interface Slot {
  readonly place: ProbePlace;
  readonly cwd: string;
  readonly settingsFile: string | undefined;
  /** Each plugin dir the run installs. */
  readonly pluginDirs: readonly string[];
  /** What the run may spend. */
  readonly limits: RunLimits;
  /** The run's place in its eval (one port per eval): its first served model. */
  readonly check: ServedScope;
  /** The context check of this run: the env and directory its channel needs. */
  readonly context: TrialContextCapture;
}

/**
 * Start the agent on `request` in `at`, through the driver's runner, placed.
 * The plan resolved the request (`./core/eval-kit/resolve.ts`); a model or
 * tool list it left unset is one the harness picks, and its runner gets "" or
 * an empty list and ignores it.
 */
function started(
  o: ParsedPortOptions,
  request: RunRequest,
  at: Slot,
): Promise<TimedOut> {
  const d = o.defaults;
  const cap = at.limits.maxBudgetUsd;
  const channel = {
    ...(Object.keys(at.context.env).length === 0
      ? {}
      : { overlay: at.context.env }),
    rwDirs: at.context.dirs,
  };
  return timedRun(placedRunner(at.place, o.live.evalDriver.runner, channel), {
    task: request.prompt,
    cwd: at.cwd,
    model: request.model ?? "",
    ...(request.effort === undefined ? {} : { effort: request.effort }),
    tools: request.tools ?? [],
    ...(at.settingsFile === undefined ? {} : { settingsFile: at.settingsFile }),
    ...(at.pluginDirs.length === 0 ? {} : { pluginDirs: at.pluginDirs }),
    timeoutMs: request.timeoutMs ?? d.timeoutMs,
    ...(cap === undefined ? {} : { maxBudgetUsd: cap }),
  });
}

/**
 * A runner's throw as the port reports it: a start failure (no binary, a
 * refused login or effort) is a lost run with its cause, billed nothing, so
 * the engine stops what it reaches; any other throw is left as thrown.
 */
function startThrow(harness: string, e: unknown, durationMs: number): unknown {
  const loss = startLossOf(e);
  const said = e instanceof Error ? e.message : String(e);
  const why = `the ${harness} run never reached the model: ${said}`;
  return loss ? new LostRun(why, silentUsage(harness, durationMs), loss) : e;
}

/** The `Run` the scorer reads: what the harness reported, and the live tree. */
function runOf(
  o: ParsedPortOptions,
  timed: FinishedTimed,
  at: Slot & { readonly timeoutMs: number },
): Run {
  const p = parsedRun(timed);
  return finishedRun({
    toolCalls:
      p.toolCallsNotCaptured === undefined
        ? { observable: true, items: p.toolCalls }
        : { observable: false, harness: o.harness, ...p.toolCallsNotCaptured },
    output: p.output,
    replies: p.replies,
    turns: p.turns,
    skills: firingFacts(o.live.firing, o.harness, p.skills),
    cwd: at.cwd,
    usage: { ...p.usage, durationMs: timed.wallMs },
    file: fileIn(o.machine, at.cwd),
    sh: shOf(o.machine, at.place.execution, {
      cwd: at.cwd,
      timeoutMs: at.timeoutMs,
      hostAllowed: o.unconfinedSh !== undefined,
    }),
  });
}

/**
 * Run `request` in `at`; a lost run (killed, crashed, or a turn the harness
 * says errored: `classifyRun`) is never scored, and billed what it reported.
 * Not retried: a limit that surfaces outlived the harness's own retries, and
 * the engine stops the eval on it (`lossScope`): incomplete, never passed.
 */
async function runIn(
  o: ParsedPortOptions,
  request: RunRequest,
  at: Slot,
): Promise<Run> {
  const begun = performance.now();
  const timed = await started(o, request, at).catch((e: unknown) => {
    throw startThrow(o.harness, e, performance.now() - begun);
  });
  const { out, parsed } = finishedOrThrow(o, timed, at);
  const timeoutMs = request.timeoutMs ?? o.defaults.timeoutMs;
  return runOf(o, { out, wallMs: timed.wallMs, parsed }, { ...at, timeoutMs });
}

/**
 * `timed` as a finished run, or thrown as lost: what `classifyRun` says
 * ended it, or instructions that never reached the model. Billed what it
 * reported either way.
 */
function finishedOrThrow(
  o: ParsedPortOptions,
  timed: TimedOut,
  at: Slot,
): ClassifiedRun & { readonly kind: "finished" } {
  const world = { declared: o.declaredHooks(at.cwd), served: at.check };
  const reader = { ...o.live.evalDriver, harness: o.harness };
  const classified = classifyRun(timed.out, reader, world);
  // Read only for a lost run: the parser runs once per finished one.
  const billed = (): RunUsage => ({
    ...billedUsageOf(o.live.evalDriver.parse, timed.out, o.harness),
    durationMs: timed.wallMs,
  });
  if (classified.kind === "lost")
    throw new LostRun(
      `the ${o.harness} run was lost: ${classified.loss.why}`,
      billed(),
      classified.loss.cause,
    );
  // Decided before it is recorded: `?.` would skip the check with no ledger.
  const evidence = refuseMissingInstructions(at.context, o.harness, billed);
  o.context?.record(evidence);
  return classified;
}

/** Lay out `request`'s tree under `base`: its project and its settings file. */
function laidOut(
  o: ParsedPortOptions,
  request: RunRequest,
  base: string,
): Pick<Slot, "cwd" | "settingsFile"> {
  const cwd = join(base, "project");
  layProject(o.machine, request.project, cwd);
  return { cwd, settingsFile: laidSettings(request, o, base) };
}

/** One request, in a tree of its own that is gone when `use` returns. */
async function runOnce<T>(
  o: ParsedPortOptions,
  at: Pick<Slot, "place" | "limits" | "check"> & {
    readonly request: RunRequest;
  },
  use: (run: Run) => Promise<T>,
): Promise<T> {
  const { request, ...where } = at;
  const installs = installsOf(o.machine, request, o);
  const base = o.machine.tree();
  try {
    const tree = laidOut(o, request, base);
    const slot = { ...tree, ...where, pluginDirs: installedDirs(installs) };
    const machine = o.machine;
    return await withRunContext(
      o.requestCapture,
      { machine, cwd: tree.cwd },
      async (context) => use(await runIn(o, request, { ...slot, context })),
    );
  } finally {
    o.machine.remove([base, ...installs.map((i) => i.packaged)]);
  }
}

/**
 * Ready the place every run of `o` goes. A place in the sandbox is refused
 * when the eval declares services: no run there could reach them.
 */
async function readyPlace(
  o: ParsedPortOptions,
  runs: number,
): Promise<ProbePlace> {
  const plan = probePlan(o.place, KIT_CALLER);
  const place = await readyProbe(plan, o.live.evalDriver.runner, {
    host: o.host,
    budgetMs: Math.max(1, runs) * o.defaults.timeoutMs,
    proc: o.proc,
  });
  const why =
    place.execution.kind === "confined"
      ? servicesRefusal(o.services ?? [], KIT_CALLER)
      : undefined;
  if (why !== undefined) throw new Error(why);
  return place;
}

/** The port's options with its adapter's run defaults, read once. */
interface ParsedPortOptions extends LivePortOptions {
  readonly defaults: RunDefaults;
}

/**
 * `o` with its adapter's run defaults read once, here at the boundary: an
 * older or malformed shape is refused by the adapter's name before any run
 * (`./core/run-defaults-parse.ts`), and every later read trusts the value.
 * They sit beside the driver, never in a copy of it: a third party's driver
 * may be a class instance, whose members a spread would lose.
 */
function withParsedDefaults(o: LivePortOptions): ParsedPortOptions {
  return { ...o, defaults: parsedRunDefaults(o.harness, o.live.runDefaults) };
}

/** Where every run of a port goes, readied once. */
const PLACES = new WeakMap<RunPort, Promise<ProbePlace>>();

/**
 * The run port over `o.live`'s eval driver. `begin` readies the place every
 * run goes (a refusal rejects it); a port whose `begin` was not called
 * readies it at its first run.
 */
export function liveRunPort(given: LivePortOptions): RunPort {
  const o = withParsedDefaults(given);
  const placeOf = () => PLACES.get(port) ?? readyPlace(o, 1);
  const port: RunPort = {
    harness: o.harness,
    defaults: o.defaults,
    ...judgeMembers(o, placeOf, liveCapabilities(o.live)),
    ...(o.live.costUsd === undefined ? {} : { costUsd: o.live.costUsd }),
    async begin(runs) {
      const place = readyPlace(o, runs);
      PLACES.set(port, place);
      await place;
    },
    async run(request, use, limits = {}) {
      const place = await placeOf();
      const check = scopeOf(o.served, request.model);
      return runOnce(o, { place, request, limits, check }, use);
    },
  };
  return port;
}
