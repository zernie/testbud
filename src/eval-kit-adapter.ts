/**
 * A six-concept eval's run port on one harness: the adapter's live driver
 * wired into `liveRunPort` (`./eval-kit-live.ts`), with the hooks a laid
 * project registers, the channel the context check reads, and the inputs
 * read as that harness spells them.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import type { RunPort } from "./core/eval-kit/execute.js";
import type { InputReader } from "./core/eval-kit/samples.js";
import { projectHooks } from "./hook-inventory.js";
import { kitInputReader } from "./eval-kit-inputs.js";
import { KIT_CALLER } from "./eval-kit-tree.js";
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
  const capture = adapter.runtime.requestCapture;
  const context = contextLedger();
  return {
    port: livePortOf(adapter, def, {
      ...wiring,
      live,
      requestCapture: capture,
      context,
    }),
    io: kitInputReader(wiring.machine, live),
    contextCheck: contextCheckPolicy(capture),
    context,
  };
}

/** The live run port of `def` on `adapter`, with the hooks a laid project registers. */
const livePortOf = <C, V, R>(
  adapter: HarnessAdapter,
  def: EvalDef<C, V, R>,
  wiring: Omit<LivePortOptions, "harness" | "place" | "declaredHooks">,
): RunPort =>
  liveRunPort({
    harness: adapter.name,
    place: { env: def.env, sandbox: def.sandbox },
    ...(def.unconfinedSh === undefined
      ? {}
      : { unconfinedSh: def.unconfinedSh }),
    services: def.experimental_services?.endpoints,
    declaredHooks: (dir) =>
      projectHooks(dir, adapter.layout, wiring.machine.hookReads(dir)).declared,
    ...wiring,
  });
