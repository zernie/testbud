/**
 * The eval engine's test seams, wired as a root wires them: the process read
 * at the moment of the call (so a test's `vi.stubEnv` still reaches the lock
 * mode and the billing), and notices printed plainly on the terminal. A test
 * that asserts on a notice passes its own recording `notify` instead.
 */
import type { EvalHost } from "./core/eval-host.js";
import type { Metrics } from "./core/eval-aggregate.js";
import type { LossReader } from "./core/run-loss.js";
import type { Notice, Notify } from "./core/notice.js";
import {
  CLAUDE_READER,
  measureTriggerRateSpec,
  runEvalReporting,
  runEvalSpec,
  type AgentRunner,
  type EvalReport,
  type EvalSpec,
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
import { diskView } from "./host/disk-view.io.js";

/** This test process, as a root would read it now. */
export function testProc(): EvalProcess {
  return evalProcessOf(processFacts());
}

/**
 * `runDefinition`'s options as a root wires them for a test: no trials
 * override, no host, the disk view, the terminal without annotations, and
 * this process.
 */
export function testRunOptions() {
  return {
    trials: undefined,
    host: undefined,
    viewOf: diskView,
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

/** `runEvalSpec` wired for a test. */
export function runEvalWith<M extends Metrics>(
  given: EvalSpec<M>,
  runner: AgentRunner,
  host?: EvalHost,
): Promise<EvalReport> {
  return runEvalSpec(given, runner, { ...testContext(), host });
}

/** `runEvalReporting` wired for a test. */
export function runEvalReportingWith<M extends Metrics>(
  spec: EvalSpec<M>,
  runner: AgentRunner,
  host?: EvalHost,
): Promise<EvalReport> {
  return runEvalReporting(spec, runner, { ...testContext(), host });
}

/** What a trigger-rate test may set; the built-in reader and the harness it names otherwise. */
export interface TriggerAt {
  readonly reader?: LossReader;
  readonly harness?: string;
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
    host: at.host,
  });
}
