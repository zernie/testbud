/**
 * The eval engine's test seams, wired as a root wires them: the process read
 * at the moment of the call (so a test's `vi.stubEnv` still reaches the lock
 * mode and the billing), and notices printed plainly on the terminal. A test
 * that asserts on a notice passes its own recording `notify` instead.
 */
import { TAKES_ALL } from "./core/eval-kit/fake-run.test-support.js";
import type { EvalHost } from "./core/eval-host.js";
import type { LossReader } from "./core/run-loss.js";
import type { RunDefaults } from "./core/live-driver.js";
import {
  isEvalDefinition,
  type Eval,
  type KitEvalDefinition,
} from "./eval-define.js";
import type { Notice, Notify } from "./core/notice.js";
import {
  CLAUDE_READER,
  measureTriggerRateSpec,
  type AgentRunner,
  type TriggerRateReport,
  type TriggerRateSpec,
} from "./eval.js";
import {
  evalProcessOf,
  type EvalContext,
  type EvalProcess,
} from "./eval-process.js";
import { processFacts } from "./host/process-facts.io.js";
import { terminalPrinter } from "./host/terminal.io.js";

/** What `defineEval` was given, read back from the value it returned. */
export function definitionIn(
  declared: Eval<unknown, string>,
): KitEvalDefinition {
  if (isEvalDefinition(declared)) return declared;
  throw new Error("not a value defineEval built");
}

/** This test process, as a root would read it now. */
export function testProc(): EvalProcess {
  return evalProcessOf(processFacts());
}

/**
 * `runDefinition`'s options as a root wires them for a test: no trials
 * override, no host, the terminal without annotations, and
 * this process.
 */
export function testRunOptions() {
  return {
    trials: undefined,
    host: undefined,
    print: terminalPrinter("none"),
    proc: testProc(),
  } as const;
}

/** A root's wiring for a test: this process, notices on the terminal, plain. */
export function testContext(
  notify: Notify = terminalPrinter("none").notify,
): EvalContext {
  return { notify, proc: testProc() };
}

/** A `notify` that keeps every notice, in the order they arose. */
export function recording(): {
  readonly notify: Notify;
  readonly seen: Notice[];
} {
  const seen: Notice[] = [];
  return { notify: (n) => seen.push(n) && undefined, seen };
}

/** What a trigger-rate test may set; the built-in reader and the harness it names otherwise. */
export interface TriggerAt {
  readonly reader?: LossReader;
  readonly harness?: string;
  readonly defaults?: RunDefaults;
  readonly host?: EvalHost;
  readonly notify?: Notify;
}

/** `measureTriggerRateSpec` wired for a test. */
export function measureTriggerRateWith(
  spec: TriggerRateSpec,
  runner: AgentRunner,
  at: TriggerAt = {},
): Promise<TriggerRateReport> {
  return measureTriggerRateSpec(spec, runner, {
    ...testContext(at.notify),
    reader: at.reader ?? CLAUDE_READER,
    harness: at.harness ?? CLAUDE_READER.harness,
    defaults: at.defaults ?? TAKES_ALL,
    host: at.host,
  });
}
