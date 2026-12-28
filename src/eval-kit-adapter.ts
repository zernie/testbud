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
import type { InputReader } from "./core/eval-kit/samples.js";
import { settingsByPrecedence } from "./core/layout-lists.js";
import { projectSkillsOf } from "./plugin-format.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { projectHooks } from "./hook-inventory.js";
import { kitInputReader, type InputHarness } from "./eval-kit-inputs.js";
import {
  foundSkills,
  pluginSkillsAt,
  type SkillPlaces,
} from "./eval-kit-skills.js";
import type { PluginSkills } from "./eval-skill-install.js";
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
  const readers = skillReaders(adapter, live, wiring);
  const at = { ...wiring, ...seen, live, requestCapture };
  const inputs = { name: adapter.name, instructionFile, ...readers };
  return {
    ...caveatsOf(livePortOf(adapter, def, { ...at, skills: readers.skills })),
    io: kitInputReader(wiring.machine, inputs),
    contextCheck: contextCheckPolicy(requestCapture),
    ...seen,
  };
}

/**
 * The skills a setup or a plugin loads on `adapter`'s harness, each found
 * once: finding them makes a copy, and the plan and every run read one answer.
 */
function skillReaders(
  { name, layout }: Pick<HarnessAdapter, "name" | "layout">,
  live: Pick<HarnessLiveDriver, "skillId" | "runDefaults">,
  { machine, proc }: Pick<LivePortOptions, "machine" | "proc">,
): Pick<InputHarness, "skills" | "plugin"> {
  const defaults = parsedRunDefaults(name, live.runDefaults);
  const port = { harness: name, proc, defaults, machine };
  const at: SkillPlaces = { live, layout, port };
  const setups = new Map<string, readonly FoundSkill[]>();
  const plugins = new Map<string, PluginSkills>();
  return {
    skills: ({ project, extensions, experimental_workspace }) => {
      const read = { project, extensions, experimental_workspace };
      return kept(setups, JSON.stringify(read), () => foundSkills(read, at));
    },
    plugin: (dir) => kept(plugins, dir, () => pluginSkillsAt(dir, at)),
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
    skillsHomes: projectSkillsOf(adapter.layout),
    settingsFiles: settingsByPrecedence(adapter.layout),
    ...(adapter.layout.experimental_hookSwitches === undefined
      ? {}
      : { hookSwitches: adapter.layout.experimental_hookSwitches }),
    ...(def.unconfinedSh === undefined
      ? {}
      : { unconfinedSh: def.unconfinedSh }),
    services: def.experimental_services?.endpoints,
    declaredHooks: (dir) =>
      projectHooks(wiring.machine.view(dir), adapter.layout).declared,
    ...(adapter.shellHooks ? { hookProtocol: adapter.hookProtocol } : {}),
    ...wiring,
  });
