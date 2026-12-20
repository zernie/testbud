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

import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import {
  LostRun,
  silentUsage,
  type RunLimits,
  type RunPort,
} from "./core/eval-kit/execute.js";
import { finishedRun, type Run, type RunRequest } from "./core/eval-kit/run.js";
import type { InputReader } from "./core/eval-kit/samples.js";
import { servicesRefusal } from "./core/eval-sandbox.js";
import {
  firingFacts,
  liveCapabilities,
  type HarnessLiveDriver,
  type RunDefaults,
} from "./core/live-driver.js";
import { billedUsageOf } from "./core/parsed-model-run.js";
import { classifyRun } from "./core/run-loss.js";
import {
  scopeOf,
  type NoWatch,
  type ServedLedger,
  type ServedScope,
} from "./core/served-model.js";
import { startLossOf } from "./core/start-failure.js";
import type { DeclaredHook } from "./core/harness-driver.js";
import { projectHooks } from "./hook-inventory.js";
import { kitInputReader } from "./eval-kit-inputs.js";
import {
  fileIn,
  installedDirs,
  installsOf,
  KIT_CALLER,
  layProject,
  shOf,
  type KitRunMachine,
} from "./eval-kit-tree.js";
import {
  parsedRun,
  placedRunner,
  probePlan,
  readyProbe,
  timedRun,
  type FinishedTimed,
  type ProbeAt,
  type ProbePlace,
  type TimedOut,
} from "./eval.js";

export type { KitRunMachine } from "./eval-kit-tree.js";

/**
 * What a run gets on an adapter that declares no `runDefaults`: the values
 * the six-concept eval passed before adapters declared their own, kept so an
 * adapter written then runs as it did. Every built-in adapter declares its own.
 */
export const UNDECLARED_RUN_DEFAULTS: RunDefaults = {
  model: { kind: "passed", model: "haiku" },
  tools: ["Read", "Edit", "Write", "Bash", "Skill"],
  timeoutMs: 240_000,
};

/** What `live` fills a request with. */
export const runDefaultsOf = (
  live: Pick<HarnessLiveDriver, "runDefaults">,
): RunDefaults => live.runDefaults ?? UNDECLARED_RUN_DEFAULTS;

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
  /** The hooks a laid project registers: what `classifyRun` checks a run against. */
  readonly declaredHooks: (projectDir: string) => readonly DeclaredHook[];
  /** The eval's memory of which model served its runs, or why it has none. */
  readonly served: ServedLedger | NoWatch;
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
}

/**
 * Start the agent on `request` in `at`, through the driver's runner, placed.
 * The plan resolved the request (`./core/eval-kit/resolve.ts`); a model it
 * left unset is one the harness picks, and its runner gets "" and ignores it.
 */
function started(
  o: LivePortOptions,
  request: RunRequest,
  at: Slot,
): Promise<TimedOut> {
  const d = runDefaultsOf(o.live);
  const cap = at.limits.maxBudgetUsd;
  return timedRun(placedRunner(at.place, o.live.evalDriver.runner), {
    task: request.prompt,
    cwd: at.cwd,
    model: request.model ?? "",
    ...(request.effort === undefined ? {} : { effort: request.effort }),
    tools: request.tools ?? d.tools,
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
  o: LivePortOptions,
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
  o: LivePortOptions,
  request: RunRequest,
  at: Slot,
): Promise<Run> {
  const begun = performance.now();
  const timed = await started(o, request, at).catch((e: unknown) => {
    throw startThrow(o.harness, e, performance.now() - begun);
  });
  const world = { declared: o.declaredHooks(at.cwd), served: at.check };
  const reader = { ...o.live.evalDriver, harness: o.harness };
  const classified = classifyRun(timed.out, reader, world);
  if (classified.kind === "lost")
    throw new LostRun(
      `the ${o.harness} run was lost: ${classified.loss.why}`,
      {
        ...billedUsageOf(o.live.evalDriver.parse, timed.out, o.harness),
        durationMs: timed.wallMs,
      },
      classified.loss.cause,
    );
  const timeoutMs = request.timeoutMs ?? runDefaultsOf(o.live).timeoutMs;
  const { out, parsed } = classified;
  return runOf(o, { out, wallMs: timed.wallMs, parsed }, { ...at, timeoutMs });
}

/** Lay out `request`'s tree under `base`: its project and its settings file. */
function laidOut(
  o: LivePortOptions,
  request: RunRequest,
  base: string,
): Pick<Slot, "cwd" | "settingsFile"> {
  const cwd = join(base, "project");
  layProject(o.machine, request.project, cwd);
  if (request.settings === undefined) return { cwd, settingsFile: undefined };
  const settingsFile = join(base, "settings.json");
  o.machine.writeFile(settingsFile, JSON.stringify(request.settings, null, 2));
  return { cwd, settingsFile };
}

/** One request, in a tree of its own that is gone when `use` returns. */
async function runOnce<T>(
  o: LivePortOptions,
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
    return await use(await runIn(o, request, slot));
  } finally {
    o.machine.remove([base, ...installs.map((i) => i.packaged)]);
  }
}

/**
 * Ready the place every run of `o` goes. A place in the sandbox is refused
 * when the eval declares services: no run there could reach them.
 */
async function readyPlace(
  o: LivePortOptions,
  runs: number,
): Promise<ProbePlace> {
  const plan = probePlan(o.place, KIT_CALLER);
  const place = await readyProbe(plan, o.live.evalDriver.runner, {
    host: o.host,
    budgetMs: Math.max(1, runs) * runDefaultsOf(o.live).timeoutMs,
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
export function liveRunPort(o: LivePortOptions): RunPort {
  const port: RunPort = {
    harness: o.harness,
    defaults: runDefaultsOf(o.live),
    capabilities: liveCapabilities(o.live),
    ...(o.live.costUsd === undefined ? {} : { costUsd: o.live.costUsd }),
    async begin(runs) {
      const place = readyPlace(o, runs);
      PLACES.set(port, place);
      await place;
    },
    async run(request, use, limits = {}) {
      const place = await (PLACES.get(port) ?? readyPlace(o, 1));
      const check = scopeOf(o.served, request.model);
      return runOnce(o, { place, request, limits, check }, use);
    },
  };
  return port;
}

/** What the engine runs a six-concept eval on: the run port and the declared inputs. */
export interface KitRun {
  readonly port: RunPort;
  readonly io: InputReader;
}

/**
 * The run port of `def` on `adapter`'s harness, and its inputs read as that
 * harness spells them. A harness with no live eval driver is refused by name.
 */
export async function kitRun<C, V, R>(
  adapter: HarnessAdapter,
  def: EvalDef<C, V, R>,
  wiring: Pick<LivePortOptions, "host" | "machine" | "served" | "proc">,
): Promise<KitRun> {
  if (!adapter.harnessTesting)
    throw new Error(
      `${KIT_CALLER}: the ${adapter.name} harness cannot run an eval: its adapter has no live driver`,
    );
  const live = await adapter.liveDriver();
  const port = liveRunPort({
    harness: adapter.name,
    live,
    place: { env: def.env, sandbox: def.sandbox },
    ...(def.unconfinedSh === undefined
      ? {}
      : { unconfinedSh: def.unconfinedSh }),
    services: def.experimental_services?.endpoints,
    declaredHooks: (dir) =>
      projectHooks(dir, adapter.layout, wiring.machine.hookReads(dir)).declared,
    ...wiring,
  });
  return { port, io: kitInputReader(wiring.machine, live) };
}
