/**
 * A six-concept eval's run port on one harness: the adapter's live driver
 * wired into `liveRunPort` (`./eval-kit-live.ts`), with the hooks a laid
 * project registers, the channel the context check reads, and the inputs
 * read as that harness spells them.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import type { RunPort } from "./core/eval-kit/execute.js";
import type { Run } from "./core/eval-kit/run.js";
import type { FoundSkill } from "./core/eval-kit/loaded-skills.js";
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { InputReader, SkillsSetup } from "./core/eval-kit/samples.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import { alwaysLoadedFiles } from "./surface-discovery-fs.js";
import { projectHooks } from "./hook-inventory.js";
import { kitInputReader } from "./eval-kit-inputs.js";
import { foundSkills } from "./eval-kit-skills.js";
import { KIT_CALLER } from "./eval-kit-tree.js";
import { kept } from "./eval-kit-workspace.js";
import { judgeLedger, type JudgeLedger } from "./eval-kit-judge.js";
import { liveRunPort, type LivePortOptions } from "./eval-kit-live.js";
import {
  contextCheckPolicy,
  contextLedger,
  type ContextLedger,
  type ContextCheckPolicy,
} from "./eval-kit-context.js";

/**
 * What the engine runs a six-concept eval on: the run port, the declared
 * inputs, and the context check's policy on that harness, which its lock
 * records.
 */
export interface KitRun {
  readonly port: RunPort;
  readonly io: InputReader;
  readonly contextCheck: ContextCheckPolicy;
  /** What the runs showed of their context: the eval's one note. */
  readonly context: ContextLedger;
  /** Which judges graded the runs, for the lock to record. */
  readonly judges: Pick<JudgeLedger, "seen">;
  /** Each caveat a run's skill facts carried: firing that was inferred, not observed. */
  readonly caveats: () => readonly string[];
}

/**
 * `port`, telling `seen` each run it starts before the scorer reads it, and
 * nothing else changed.
 */
const watched = (port: RunPort, seen: (run: Run) => void): RunPort => ({
  ...port,
  run: (request, use, call) =>
    port.run(
      request,
      (run) => {
        seen(run);
        return use(run);
      },
      call,
    ),
});

/** The caveat `run`'s skill facts carry when its firing was inferred. Pure. */
const firingCaveat = (run: Pick<Run, "skills">): string | undefined =>
  run.skills.observable ? run.skills.inferred?.caveat : undefined;

/** Each distinct caveat a ledger was shown, in the order first seen. */
const CAVEATS = new WeakMap<object, readonly string[]>();

/** `port` with the caveat of each run it starts kept, once each. */
function caveatsOf(port: RunPort): Pick<KitRun, "port" | "caveats"> {
  const key = {};
  const caveats = () => CAVEATS.get(key) ?? [];
  const seen = (run: Run) => {
    const caveat = firingCaveat(run);
    if (caveat !== undefined && !caveats().includes(caveat))
      CAVEATS.set(key, [...caveats(), caveat]);
  };
  return { port: watched(port, seen), caveats };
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
  const { instructionFile } = adapter.layout;
  const { requestCapture } = adapter.runtime;
  const seen = { context: contextLedger(), judges: judgeLedger() };
  const skills = skillsReader(adapter, live, wiring.machine);
  const at = { ...wiring, ...seen, live, requestCapture, skills };
  const inputs = { name: adapter.name, instructionFile, skills };
  return {
    ...caveatsOf(livePortOf(adapter, def, at)),
    io: kitInputReader(wiring.machine, inputs),
    contextCheck: contextCheckPolicy(requestCapture),
    ...seen,
  };
}

/**
 * The skills a setup loads on `adapter`'s harness, found once per setup: the
 * plan and every run read one answer.
 */
function skillsReader(
  adapter: Pick<HarnessAdapter, "layout">,
  live: Pick<HarnessLiveDriver, "skillId">,
  machine: Pick<KitRunMachine, "view" | "workspace">,
): (setup: SkillsSetup) => readonly FoundSkill[] {
  const { layout } = adapter;
  const at = {
    live,
    layout,
    loadedFiles: (dir: string) => alwaysLoadedFiles(machine.view(dir), layout),
    workTreeTop: (dir: string) => machine.workspace?.workTreeTop(dir),
  };
  const known = new Map<string, readonly FoundSkill[]>();
  return (setup) => {
    const { project, extensions, experimental_workspace } = setup;
    const read = { project, extensions, experimental_workspace };
    return kept(known, JSON.stringify(read), () => foundSkills(read, at));
  };
}

/** The live run port of `def` on `adapter`, with the hooks a laid project registers. */
const livePortOf = <C, V, R>(
  adapter: Extract<HarnessAdapter, { readonly harnessTesting: true }>,
  def: EvalDef<C, V, R>,
  wiring: Omit<
    LivePortOptions,
    "harness" | "runtime" | "place" | "declaredHooks"
  >,
): RunPort =>
  liveRunPort({
    runtime: adapter.runtime,
    place: { env: def.env, sandbox: def.sandbox },
    ...(def.unconfinedSh === undefined
      ? {}
      : { unconfinedSh: def.unconfinedSh }),
    services: def.experimental_services?.endpoints,
    declaredHooks: (dir) =>
      projectHooks(dir, adapter.layout, wiring.machine.hookReads(dir)).declared,
    ...(adapter.shellHooks ? { hookProtocol: adapter.hookProtocol } : {}),
    ...wiring,
  });
