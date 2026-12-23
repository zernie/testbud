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
  type RunCall,
  type RunPort,
} from "./core/eval-kit/execute.js";
import { finishedRun, type Run, type RunRequest } from "./core/eval-kit/run.js";
import {
  withParsedDefaults,
  type LivePortOptions,
  type ParsedPortOptions,
} from "./eval-kit-live-options.js";
import { servicesRefusal } from "./core/eval-sandbox.js";
import { judgeMembers } from "./eval-kit-judge.js";
import { firingFacts, liveCapabilities } from "./core/live-driver.js";
import { billedUsageOf } from "./core/parsed-model-run.js";
import { classifyRun, type ClassifiedRun } from "./core/run-loss.js";
import type { RunUsage } from "./core/eval-driver.js";
import { scopeOf, type ServedScope } from "./core/served-model.js";
import { startLossOf } from "./core/start-failure.js";
import type { Facts } from "./core/harness-driver.js";
import {
  refuseMissingInstructions,
  withRunContext,
} from "./eval-kit-context.js";
import type { TrialContextCapture } from "./eval-context.js";
import {
  fileIn,
  installedDirs,
  installsOf,
  KIT_CALLER,
  layProject,
  shOf,
} from "./eval-kit-tree.js";
import { capturedFacts, parsedRun, timedRun } from "./eval-timed-run.js";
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
import {
  placedRunner,
  probePlan,
  readyProbe,
  type ProbePlace,
} from "./eval-probe-place.js";

export type { KitRunMachine } from "./eval-kit-tree.js";
export type { LivePortOptions } from "./eval-kit-live-options.js";

/** Where one run happens. */
interface Slot {
  readonly place: ProbePlace;
  readonly cwd: string;
  readonly settingsFile: string | undefined;
  /** Each plugin dir the run installs. */
  readonly pluginDirs: readonly string[];
  /** What the run may spend, and the signal that stops its agent when the eval no longer needs it. */
  readonly call: RunCall;
  /** The run's place in its eval (one port per eval): its first served model. */
  readonly check: ServedScope;
  /** The context check of this run: the env and directory its channel needs. */
  readonly context: TrialContextCapture;
  /** The run's stubs, first on its PATH; absent when it stubs nothing. */
  readonly stubs: LaidStubs | undefined;
  /** What the agent changed in the run's workspace copy, read when asked. */
  readonly changes: Run["experimental_changes"];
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
  const cap = at.call.limits.maxBudgetUsd;
  const channel = runChannel(at.context, at.stubs);
  return timedRun(placedRunner(at.place, o.live.evalDriver.runner, channel), {
    task: request.prompt,
    cwd: at.cwd,
    model: request.model ?? "",
    ...(request.effort === undefined ? {} : { effort: request.effort }),
    tools: request.tools ?? [],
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

/** What a run adds to its slot once it finished: its timeout, and what its stubs answered. */
interface RunTail {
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
  return finishedRun({
    ...capturedFacts(o.harness, p),
    output: p.output,
    replies: p.replies,
    turns: p.turns,
    skills: firingFacts(o.live.firing, o.harness, p.skills),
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
  request: RunRequest,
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
  return runOf(o, finished, { ...at, timeoutMs, stubCalls });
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
  const world = { declared: o.declaredHooks(at.cwd), served: at.check };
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
 * (files over the copy) and its settings file.
 */
function laidOut(
  o: ParsedPortOptions,
  request: RunRequest,
  at: { readonly base: string; readonly lay: LayWorkspace },
): Pick<Slot, "cwd" | "settingsFile" | "changes"> {
  const cwd = join(at.base, "project");
  const changes = at.lay(cwd, at.base);
  layProject(o.machine, request.project, cwd);
  return { cwd, changes, settingsFile: laidSettings(request, o, at.base) };
}

/**
 * One request, in a tree of its own that is gone when `use` returns. A
 * harness that cannot answer a stub or start its agent in a workspace copy
 * refuses before anything is laid.
 */
const runOnce = <T>(
  o: ParsedPortOptions,
  at: Pick<Slot, "place" | "call" | "check"> & {
    readonly request: RunRequest;
  },
  use: (run: Run) => Promise<T>,
): Promise<T> =>
  withRunWorkspace(o, at.request, (lay) =>
    withLaidStubs(at.request, stubsAtOn(o), (stubs) =>
      runLaid(o, { ...at, stubs, lay }, use),
    ),
  );

/** {@link runOnce}, its stubs laid and its workspace ready. */
async function runLaid<T>(
  o: ParsedPortOptions,
  at: Pick<Slot, "place" | "call" | "check" | "stubs"> & {
    readonly request: RunRequest;
    readonly lay: LayWorkspace;
  },
  use: (run: Run) => Promise<T>,
): Promise<T> {
  const { request, ...where } = at;
  const installs = installsOf(o.machine, request, o);
  const base = o.machine.tree();
  try {
    const tree = laidOut(o, request, { base, lay: at.lay });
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
  const plan = probePlan(o.place, KIT_CALLER, o.runtime);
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
    async run(request, use, call) {
      const place = await placeOf();
      const check = scopeOf(o.served, request.model);
      return runOnce(o, { place, request, call, check }, use);
    },
  };
  return port;
}
