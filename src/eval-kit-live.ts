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
import { requestArgs } from "./eval-kit-args.js";
import {
  LostRun,
  silentUsage,
  type RunCall,
  type RunPort,
} from "./core/eval-kit/execute.js";
import { firesByName } from "./core/eval-kit/loaded-skills.js";
import type { PlannedRequest } from "./core/eval-kit/planned-request.js";
import { finishedRun, type Run } from "./core/eval-kit/run.js";
import {
  switchesOfRequest,
  withParsedDefaults,
  type LivePortOptions,
  type ParsedPortOptions,
} from "./eval-kit-live-options.js";
import { judgeMembers } from "./eval-kit-judge.js";
import { firingFacts, liveCapabilities } from "./core/live-driver.js";
import { billedUsageOf } from "./core/parsed-model-run.js";
import { classifyRun, type ClassifiedRun } from "./core/run-loss.js";
import { expectedOf, type RunExpectation } from "./core/run-world.js";
import type { RunUsage } from "./core/eval-driver.js";
import { startLossOf } from "./core/start-failure.js";
import type { Facts } from "./core/harness-driver.js";
import {
  refuseMissingInstructions,
  withRunContext,
} from "./eval-kit-context.js";
import type { TrialContextCapture } from "./eval-context.js";
import { laySetup, withInstalls, type LaidExtension } from "./eval-kit-lay.js";
import { fileIn, shOf } from "./eval-kit-tree.js";
import { capturedFacts, parsedRun, timedRun } from "./eval-timed-run.js";
import { refuseHooksOff, type HooksOffPort } from "./eval-kit-hooks-off.js";
import { laidSettings } from "./eval-kit-intercept.js";
import {
  answeredStubCalls,
  runChannel,
  stubsAtOn,
  withLaidStubs,
  type LaidStubs,
} from "./eval-kit-stubs.js";
import { refuseRanIntercept } from "./eval-kit-intercept-check.js";
import type { StubCall } from "./core/stub-rules.js";
import { withRunWorkspace, type LayWorkspace } from "./eval-kit-workspace.js";
import type { FinishedTimed, TimedOut } from "./eval-timed-run.js";
import { placeOf, readyAll, sandboxOf } from "./eval-kit-places.js";
import { placedRunner, type ProbePlace } from "./eval-probe-place.js";

export type { KitRunMachine } from "./eval-kit-tree.js";
export type { LivePortOptions } from "./eval-kit-live-options.js";

/** Where one run happens. */
interface Slot {
  readonly place: ProbePlace;
  readonly cwd: string;
  readonly settingsFile: string | undefined;
  /** Each plugin dir the run installs: a copy, never the author's dir. */
  readonly pluginDirs: readonly string[];
  /** What the run may spend, and the signal that stops its agent when the eval no longer needs it. */
  readonly call: RunCall;
  /** The run's place in its eval (one port per eval), and what it asked the harness to start with. */
  readonly expects: RunExpectation;
  /** The context check of this run: the env and directory its channel needs. */
  readonly context: TrialContextCapture;
  /** The run's stubs, first on its PATH; absent when it stubs nothing. */
  readonly stubs: LaidStubs | undefined;
  /** What the agent changed in the run's workspace copy, read when asked. */
  readonly changes: Run["experimental_changes"];
}

/** Start the agent on `request` in `at`, through the driver's runner, placed. */
function started(
  o: ParsedPortOptions,
  request: PlannedRequest,
  at: Slot,
): Promise<TimedOut> {
  const cap = at.call.limits.maxBudgetUsd;
  const channel = runChannel(at.context, at.stubs);
  return timedRun(placedRunner(at.place, o.live.evalDriver.runner, channel), {
    ...requestArgs(request),
    cwd: at.cwd,
    ...(at.settingsFile === undefined ? {} : { settingsFile: at.settingsFile }),
    ...(at.pluginDirs.length === 0 ? {} : { pluginDirs: at.pluginDirs }),
    timeoutMs: request.timeoutMs ?? o.defaults.timeoutMs,
    ...(cap === undefined ? {} : { maxBudgetUsd: cap }),
    signal: at.call.signal,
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

/** What a run adds to its slot once it finished: its request, its timeout, and what its stubs answered. */
interface RunTail {
  readonly request: PlannedRequest;
  readonly timeoutMs: number;
  readonly stubCalls: Facts<StubCall>;
}

/** The `Run` the scorer reads: what the harness reported, and the live tree. */
function runOf(
  o: ParsedPortOptions,
  timed: FinishedTimed,
  at: Slot & RunTail,
): Run {
  const p = parsedRun(timed);
  const fired = firingFacts(o.live.firing, o.harness, p.skills);
  return finishedRun({
    ...capturedFacts(o.harness, p),
    output: p.output,
    replies: p.replies,
    turns: p.turns,
    skills: firesByName(fired, o.skills?.(at.request) ?? []),
    cwd: at.cwd,
    usage: { ...p.usage, durationMs: timed.wallMs },
    experimental_stubCalls: at.stubCalls,
    experimental_changes: at.changes,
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
  request: PlannedRequest,
  at: Slot,
): Promise<Run> {
  const begun = performance.now();
  const timed = await started(o, request, at).catch((e: unknown) => {
    throw startThrow(o.harness, e, performance.now() - begun);
  });
  const { out, parsed } = finishedOrThrow(o, timed, at);
  const finished = { out, wallMs: timed.wallMs, parsed };
  const billed = (): RunUsage => billedOf(o, finished);
  const ended = { harness: o.harness, toolCalls: parsed.toolCalls, billed };
  refuseRanIntercept(request, ended);
  const stubCalls = answeredStubCalls(at.stubs, ended);
  const timeoutMs = request.timeoutMs ?? o.defaults.timeoutMs;
  return runOf(o, finished, { ...at, request, timeoutMs, stubCalls });
}

/** What a finished run reported it spent: what a lost one is billed. */
const billedOf = (
  o: ParsedPortOptions,
  timed: Pick<TimedOut, "out" | "wallMs">,
): RunUsage => ({
  ...billedUsageOf(o.live.evalDriver.parse, timed.out, o.harness),
  durationMs: timed.wallMs,
});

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
  const world = { declared: o.declaredHooks(at.cwd), ...at.expects };
  const reader = { ...o.live.evalDriver, harness: o.harness };
  const classified = classifyRun(timed.out, reader, world);
  // Read only for a lost run: the parser runs once per finished one.
  const billed = (): RunUsage => billedOf(o, timed);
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

/**
 * Lay out `request`'s tree under `base`: its workspace copy, its project
 * (files over the copy), its extensions' copies and its settings file.
 */
function laidOut(
  o: ParsedPortOptions,
  request: PlannedRequest,
  at: { readonly base: string; readonly lay: LayWorkspace },
): Pick<Slot, "cwd" | "settingsFile" | "changes"> & {
  readonly extensions: readonly LaidExtension[];
} {
  const { base } = at;
  const { skillsHomes } = o;
  const workspace = (cwd: string) => at.lay(cwd, base);
  const laid = laySetup(o.machine, request, { base, workspace, skillsHomes });
  const { cwd, extensions, workspace: changes } = laid;
  const settingsFile = laidSettings(request, o, base);
  return { cwd, changes, extensions, settingsFile };
}

/**
 * One request, in a tree of its own that is gone when `use` returns. A
 * harness that cannot answer a stub or start its agent in a workspace copy
 * refuses before anything is laid.
 */
const runOnce = <T>(
  o: ParsedPortOptions,
  at: Pick<Slot, "place" | "call" | "expects"> & {
    readonly request: PlannedRequest;
  },
  use: (run: Run) => Promise<T>,
): Promise<T> =>
  withRunWorkspace(o, at.request, (lay) =>
    withLaidStubs(at.request, stubsAtOn(o), (stubs) =>
      runLaid(o, { ...at, stubs, lay }, use),
    ),
  );

/** A run's slot and request, before its context check opens. */
type Installed = Omit<Slot, "context"> & { readonly request: PlannedRequest };

/** Run the agent in `at`, laid and installed, with the context check open. */
const runInstalled = <T>(
  o: ParsedPortOptions,
  at: Installed,
  use: (run: Run) => Promise<T>,
): Promise<T> =>
  withRunContext(
    o.requestCapture,
    { machine: o.machine, cwd: at.cwd },
    async (context) => use(await runIn(o, at.request, { ...at, context })),
  );

/** {@link runOnce}, its stubs laid and its workspace ready. */
async function runLaid<T>(
  o: ParsedPortOptions,
  at: Pick<Installed, "place" | "call" | "expects" | "stubs" | "request"> & {
    readonly lay: LayWorkspace;
  },
  use: (run: Run) => Promise<T>,
): Promise<T> {
  const { lay, ...where } = at;
  const { machine } = o;
  const base = machine.tree();
  try {
    const { extensions, ...tree } = laidOut(o, at.request, { base, lay });
    const { stubSkillBodies } = at.request;
    const installs = { extensions, stubSkillBodies };
    return await withInstalls(machine, installs, (pluginDirs) =>
      runInstalled(o, { ...tree, ...where, pluginDirs }, use),
    );
  } finally {
    machine.remove([base]);
  }
}

/** What {@link refuseHooksOff} reads off the port. */
const hooksOffPort = (o: ParsedPortOptions): HooksOffPort => ({
  laidWith: { port: o, skillsHomes: o.skillsHomes ?? [] },
  defaults: o.defaults,
  settingsFiles: o.settingsFiles ?? [],
  hookSwitches: o.hookSwitches,
});

/**
 * The run port over `o.live`'s eval driver. `begin` readies the place each
 * run goes (a refusal rejects it), one per sandbox its requests name; a run
 * whose place was not readied readies it itself.
 */
export function liveRunPort(given: LivePortOptions): RunPort {
  const o = withParsedDefaults(given);
  const judgePlace = () => placeOf(o, o.place.sandbox);
  return {
    harness: o.harness,
    defaults: o.defaults,
    installsStubs: o.live.installsStubs,
    ...switchesOfRequest(o),
    ...judgeMembers(o, judgePlace, liveCapabilities(o.live)),
    ...(o.live.costUsd === undefined ? {} : { costUsd: o.live.costUsd }),
    begin: async (runs, requests) => {
      const refused = o.live.evalDriver.runner.refusal?.(o.proc.env);
      if (refused !== undefined) throw new Error(refused);
      refuseHooksOff(requests, hooksOffPort(o));
      await readyAll(o, runs, requests);
    },
    async run(request, use, call) {
      const place = await placeOf(o, sandboxOf(o, request));
      const expects = expectedOf(o.served, request, o.defaults);
      return runOnce(o, { place, request, call, expects }, use);
    },
  };
}
