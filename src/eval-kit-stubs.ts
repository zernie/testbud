/**
 * The live run port's half of `RunRequest.experimental_stubs`: the stub root a
 * run's PATH finds first, and what its calls say once the run is done.
 *
 * The harness says whether its shell commands get the run's PATH
 * (`RunDefaults.experimental_stubs`, read once at the boundary); the shims,
 * their rules and the call log are `./tool-stub.ts`, the same machinery the
 * older eval shape writes. The root is a temp dir of its own, never in the
 * run's project, so the agent does not find testbud plumbing there. The plan has
 * already refused a harness that cannot put the stubs on PATH (`stubsRefusal`);
 * a request that reaches here on one anyway is refused again rather than run
 * against the real tools.
 */
import type { RunDefaults } from "./core/live-driver.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import type { Facts, ToolCall } from "./core/harness-driver.js";
import type { PlacedExtras } from "./eval-probe-place.js";
import type { TrialContextCapture } from "./eval-context.js";
import { LostRun } from "./core/eval-kit/execute.js";
import type { RunUsage } from "./core/eval-driver.js";
import { testbudCliOn } from "./eval-kit-intercept.js";
import type { KitRunMachine } from "./eval-kit-tree.js";
import {
  isUnanswered,
  unloggedMisses,
  type StubCall,
  type ToolStub,
} from "./core/stub-rules.js";
import {
  readStubCalls,
  removeStubDir,
  writeStubDir,
  type StubDir,
  type StubLauncher,
} from "./tool-stub.js";

/** Where the stubs of a run go, and what they run with. */
export interface StubsAt {
  readonly harness: string;
  readonly defaults: Pick<RunDefaults, "experimental_stubs">;
  /** This node and this package's CLI: what each shim execs. */
  readonly launcher: StubLauncher;
}

/** Where `port`'s stubs go: its harness, and the node and CLI each shim execs. */
export const stubsAtOn = (port: {
  readonly harness: string;
  readonly defaults: StubsAt["defaults"];
  readonly proc: { readonly execPath: string };
  readonly machine: Pick<KitRunMachine, "readFile">;
}): StubsAt => ({
  harness: port.harness,
  defaults: port.defaults,
  launcher: { node: port.proc.execPath, cli: testbudCliOn(port.machine) },
});

/** Throw why `at`'s harness cannot put stubs on the run's PATH, or return. */
function refuseUnless(at: StubsAt): void {
  const how = at.defaults.experimental_stubs;
  const lead = `experimental_stubs: the ${at.harness} harness cannot answer a stubbed command here`;
  if (how === undefined)
    throw new Error(`${lead}: its adapter declares no way to`);
  switch (how.kind) {
    case "refused":
      throw new Error(`${lead}: ${how.why}`);
    case "path-stubs":
      return;
  }
}

/** A run's stubs, laid: the request's stubs and the root they are written in. */
export interface LaidStubs {
  readonly stubs: readonly ToolStub[];
  readonly dir: StubDir;
}

/**
 * The stubs of `request`, laid in a root of their own, or undefined when it
 * stubs nothing. Refuses rather than run with the stubs left out.
 */
export function laidStubs(
  request: Pick<RunRequest, "experimental_stubs">,
  at: StubsAt,
): LaidStubs | undefined {
  const stubs = request.experimental_stubs;
  if (stubs === undefined) return undefined;
  refuseUnless(at);
  return { stubs, dir: writeStubDir(stubs, at.launcher) };
}

/** `use` with `request`'s stubs laid, and their root gone when it returns. */
export async function withLaidStubs<T>(
  request: Pick<RunRequest, "experimental_stubs">,
  at: StubsAt,
  use: (laid: LaidStubs | undefined) => Promise<T>,
): Promise<T> {
  const laid = laidStubs(request, at);
  try {
    return await use(laid);
  } finally {
    if (laid !== undefined) removeStubDir(laid.dir);
  }
}

/**
 * What a run's agent is placed with: the context check's env and the dirs it
 * writes, and the stub root (each stub appends its call to the root's log)
 * with its bin first on the run's PATH. Pure.
 */
export function runChannel(
  context: Pick<TrialContextCapture, "env" | "dirs">,
  laid: LaidStubs | undefined,
): PlacedExtras {
  const overlay =
    Object.keys(context.env).length === 0 ? {} : { overlay: context.env };
  if (laid === undefined) return { ...overlay, rwDirs: context.dirs };
  const rwDirs = [...context.dirs, laid.dir.root];
  return { ...overlay, rwDirs, stubBin: laid.dir.binDir };
}

/** A run's stub calls: each one its log recorded, and those no rule answered. */
interface StubCallsRead {
  readonly calls: readonly StubCall[];
  readonly unanswered: readonly StubCall[];
}

/**
 * What `dir`'s stubs saw in a finished run: the logged calls, and every call
 * no rule answered, a miss the log could not hold included (found from the
 * agent's tool results by testbud's own miss line).
 */
function stubCallsOf(
  dir: StubDir,
  stubs: readonly ToolStub[],
  toolCalls: readonly ToolCall[],
): StubCallsRead {
  const calls = readStubCalls(dir);
  const unlogged = unloggedMisses(
    toolCalls.map((c) => c.resultText),
    calls,
    stubs.map((s) => s.name),
  );
  const unanswered = [...calls, ...unlogged].filter((c) =>
    isUnanswered(c.outcome),
  );
  return { calls, unanswered };
}

/** The sentence a run lost to an unanswered stub call carries. Pure. */
export function unansweredWhy(harness: string, call: StubCall): string {
  const argv = call.argv.length === 0 ? "" : ` ${call.argv.join(" ")}`;
  return `the ${harness} run called the stubbed \`${call.tool}${argv}\`, and no rule of its stub answered it (${call.outcome.kind}): add a rule or an answer for it, so the run measures the agent rather than a hole in the fixture`;
}

/** What a finished run's stubs say: the calls they answered, or one no rule answered. */
export type StubVerdict =
  | { readonly kind: "answered"; readonly calls: Facts<StubCall> }
  | { readonly kind: "unanswered"; readonly call: StubCall };

/**
 * The verdict of `laid` over a finished run of `harness`. A run that stubs
 * nothing has no stub log, which is not a log of no calls.
 */
export function stubVerdict(
  harness: string,
  laid: LaidStubs | undefined,
  toolCalls: readonly ToolCall[],
): StubVerdict {
  if (laid === undefined) {
    const why = "the run stubbed no command (`experimental_stubs`)";
    return { kind: "answered", calls: { observable: false, harness, why } };
  }
  const read = stubCallsOf(laid.dir, laid.stubs, toolCalls);
  const call = read.unanswered.at(0);
  if (call !== undefined) return { kind: "unanswered", call };
  return { kind: "answered", calls: { observable: true, items: read.calls } };
}

/** The run a stub verdict is about: its harness, tool calls, and what it is billed if lost. */
export interface StubbedRun {
  readonly harness: string;
  readonly toolCalls: readonly ToolCall[];
  readonly billed: () => RunUsage;
}

/**
 * The stub calls of a finished run, every one answered; a run with a call no
 * rule answered is thrown as lost (`stub-unanswered`), billed what it
 * reported: the agent read a miss, so the run measured a hole in the fixture.
 */
export function answeredStubCalls(
  laid: LaidStubs | undefined,
  run: StubbedRun,
): Facts<StubCall> {
  const verdict = stubVerdict(run.harness, laid, run.toolCalls);
  if (verdict.kind === "answered") return verdict.calls;
  const { call } = verdict;
  throw new LostRun(unansweredWhy(run.harness, call), run.billed(), {
    kind: "stub-unanswered",
    tool: call.tool,
  });
}
