/**
 * Driver conformance: the harness-test half of the adapter conformance kit.
 * `runAdapterConformance` is synchronous and checks the ports an adapter holds
 * directly; the harness-test driver sits behind an async thunk, so its methods
 * are checked here, once the thunk resolves. Pure apart from awaiting it and
 * the one stand-in run of the eval's run port, in a throwaway tree.
 *
 * Each check states one promise the runner builds on:
 * - `runtime.versionCheck` reads a version and refuses text that holds none;
 * - `harnessTest.extensionKinds` names each kind once;
 * - `prepareWorld` writes only under the run dir (the copy's digest is taken
 *   from the copy, so a write outside the run dir changes the user's world);
 * - `observeHooks` never invents a fire from a run that printed nothing, and
 *   carries the declared hooks through;
 * - `declaredExtensions` finds nothing undelivered in an empty project;
 * - the live driver's `runDefaults` is in the shape the kit reads
 *   (`./core/run-defaults-parse.ts`), never a crash on the first eval;
 * - the live driver's `evalDriver.parse` decodes and invents nothing from a
 *   run that printed nothing (`./parser-conformance.ts`);
 * - the six-concept eval's run port over that driver hands the scorer the
 *   same: a silent run's `Run` carries no cost, tokens or turns, reads the
 *   file the agent wrote, and runs no `sh` on the host unasked. The runner is
 *   a stand-in that prints nothing, so no binary or model is reached;
 * - a run that crashed (a non-zero exit) or that the timeout killed is lost
 *   through that port, never handed to the scorer, whatever the driver's own
 *   `runError` says of it (`./core/run-loss.ts`): a lost run is not a miss.
 */
import { join } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import type { DeclaredHook, HarnessTestDriver } from "./core/harness-driver.js";
import type { ConformanceResult } from "./adapter-conformance.js";
import { conformanceResult } from "./adapter-conformance.js";
import type { RunOut } from "./core/eval-driver.js";
import { parserVerdict } from "./parser-conformance.js";
import { LostRun, type RunCall } from "./core/eval-kit/execute.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import type { Run } from "./core/eval-kit/run.js";
import { liveRunPort } from "./eval-kit-live.js";
import type { EvalProcess } from "./eval-process.js";
import { memoryMachine } from "./eval-kit-tree.js";
import { noWatch } from "./core/served-model.js";
import { runDefaultsVerdict } from "./core/run-defaults-parse.js";

type Testable = Extract<HarnessAdapter, { readonly harnessTesting: true }>;

const RUN_DIR = "/testbud-conformance/run";
const WORLD = {
  runDir: RUN_DIR,
  projectDir: `${RUN_DIR}/project`,
  homeDir: `${RUN_DIR}/home`,
  extensions: [],
  skillsNamespace: "testbud-conformance",
  options: { userSettings: { testbudConformance: "{cwd}" } },
} as const;
const DECLARED: readonly DeclaredHook[] = [
  { event: "PreToolUse", source: "conformance" },
];

/** `versionCheck` reads a plain triple and refuses text with none. */
function versionProblems(adapter: Testable): readonly string[] {
  const none = adapter.runtime.versionCheck("no version here");
  const high = adapter.runtime.versionCheck("999.0.0");
  return [
    ...(none.kind === "unparsable"
      ? []
      : [
          `runtime.versionCheck read a version out of text with none (${none.kind})`,
        ]),
    ...(high.kind === "supported"
      ? []
      : [`runtime.versionCheck refused 999.0.0 (${high.kind})`]),
  ];
}

/** Each extension kind is a non-empty name, listed once. */
function capsProblems(adapter: Testable): readonly string[] {
  const kinds = adapter.harnessTest.extensionKinds;
  return kinds.every((k) => k.length > 0) &&
    new Set(kinds).size === kinds.length
    ? []
    : [
        `harnessTest.extensionKinds must be distinct non-empty names: [${kinds.join(", ")}]`,
      ];
}

/** `prepareWorld` answers, and every file it writes is under the run dir. */
function worldProblems(driver: HarnessTestDriver): readonly string[] {
  const prepared = driver.prepareWorld(WORLD);
  if (prepared.kind !== "ready")
    return [`prepareWorld refused a plain world: ${prepared.why}`];
  return prepared.writes
    .filter((w) => !w.path.startsWith(`${RUN_DIR}/`))
    .map((w) => `prepareWorld writes outside the run dir: ${w.path}`);
}

/** A silent run: no fire invented, the declared hooks carried through. */
function hookProblems(
  driver: HarnessTestDriver,
  version: string,
): readonly string[] {
  const facts = driver.observeHooks({
    stdout: "",
    stderr: "",
    version,
    declared: DECLARED,
  });
  return [
    ...(facts.declared === DECLARED
      ? []
      : ["observeHooks dropped the declared hooks it was given"]),
    ...(facts.observable && facts.fired.length > 0
      ? ["observeHooks reported a fire from a run that printed nothing"]
      : []),
  ];
}

/** An empty project declares nothing a run could fail to deliver. */
function extensionProblems(driver: HarnessTestDriver): readonly string[] {
  const missing = driver.declaredExtensions(() => undefined, []);
  return missing.length === 0
    ? []
    : [
        `declaredExtensions found undelivered extensions in an empty project: ${missing.join(", ")}`,
      ];
}

/** What the scorer saw of a silent run, as problems. */
async function silentRunProblems(run: Run): Promise<readonly string[]> {
  const facts = {
    "usage.costUsd": run.usage.costUsd,
    "usage.tokens": run.usage.tokens,
    "usage.cacheTokens": run.usage.cacheTokens,
    turns: run.turns,
  };
  const read = await run.file("conformance.txt");
  const sh = await run.sh("true");
  const wrote = read.state === "present" && read.text === "written";
  return [
    ...Object.entries(facts)
      .filter(([, fact]) => fact.state === "reported")
      .map(
        ([name]) =>
          `run port: ${name} of a run that printed nothing reached the scorer as reported; it is "unreported", never a number`,
      ),
    ...(wrote
      ? []
      : ["run port: run.file did not read the file the agent wrote"]),
    ...(sh.state === "not-started"
      ? []
      : ["run port: run.sh ran on the host without unconfinedSh"]),
  ];
}

/** A runner that writes the file the scorer reads, then exits 0 silently. */
function writingRunner(
  machine: ReturnType<typeof memoryMachine>,
): HarnessLiveDriver["evalDriver"]["runner"] {
  return (a) => {
    machine.writeFile(join(a.cwd, "conformance.txt"), "written");
    return Promise.resolve({ code: 0, stdout: "" });
  };
}

/** The harness under check, its live driver, and the process its runs start from. */
interface PortAt {
  readonly harness: string;
  readonly runtime: Testable["runtime"];
  readonly live: HarnessLiveDriver;
  readonly proc: EvalProcess;
}

/** The run port over `at.live`, its runner replaced by `runner`, on `machine`. */
function conformancePort(
  at: PortAt,
  runner: HarnessLiveDriver["evalDriver"]["runner"],
  machine = memoryMachine(),
) {
  return liveRunPort({
    runtime: at.runtime,
    live: { ...at.live, evalDriver: { ...at.live.evalDriver, runner } },
    place: {
      sandbox: { dangerouslyUnsandboxed: "conformance: no agent runs" },
    },
    host: undefined,
    proc: at.proc,
    machine,
    // The conformance run lays an empty project: it registers no hook.
    declaredHooks: () => [],
    served: noWatch("a conformance run"),
  });
}

/** How a conformance run is called: no budget cap, and nothing cancels it. */
const conformanceCall = (): RunCall => ({
  limits: {},
  signal: new AbortController().signal,
});

/** A silent run through the six-concept eval's run port, as the scorer sees it. */
async function kitPortProblems(at: PortAt): Promise<readonly string[]> {
  const machine = memoryMachine();
  const port = conformancePort(at, writingRunner(machine), machine);
  await port.begin?.(1, []);
  return port
    .run({ prompt: "conformance" }, silentRunProblems, conformanceCall())
    .catch(lostCleanRun);
}

/**
 * A clean run the port lost, as a problem: a verdict (`experimental_runLoss`)
 * that loses an exit 0 that printed nothing would lose every run. Any other
 * throw is the kit's own and is thrown on.
 */
function lostCleanRun(e: unknown): readonly string[] {
  if (!(e instanceof LostRun)) throw e;
  return [
    `run port: a clean exit 0 that printed nothing was lost (${e.cause.kind}): ${e.message}; the driver's verdict may lose only a run its output shows was lost`,
  ];
}

/** A crashed and a killed run, each as a stand-in runner returns it. */
const BROKEN_RUNS = {
  "a crash (exit 101)": { code: 101, stdout: "", stderr: "panic" },
  "a run the timeout killed": { code: -1, stdout: "", timedOut: true },
} as const;

/** Where a run the stand-in runner returned ended up. */
type RunEnd =
  | { readonly kind: "scored" }
  | { readonly kind: "lost" }
  | { readonly kind: "threw"; readonly why: string };

/** Whether `out` reached the scorer through the run port, or was lost. */
async function reachedScorer(
  at: PortAt,
  out: Readonly<RunOut>,
): Promise<RunEnd> {
  const port = conformancePort(at, () => Promise.resolve(out));
  await port.begin?.(1, []);
  try {
    return await port.run(
      { prompt: "conformance" },
      () => Promise.resolve({ kind: "scored" } as const),
      conformanceCall(),
    );
  } catch (e) {
    return e instanceof LostRun
      ? { kind: "lost" }
      : { kind: "threw", why: String(e) };
  }
}

/** What a run that should have been lost became instead. */
function wrongEnd(end: RunEnd): string | undefined {
  switch (end.kind) {
    case "lost":
      return undefined;
    case "scored":
      return "handed to the scorer";
    case "threw":
      return `neither scored nor lost (${end.why})`;
  }
}

/** A crashed or killed run is lost through the run port, never scored. */
async function lostRunProblems(at: PortAt): Promise<readonly string[]> {
  const seen = await Promise.all(
    Object.entries(BROKEN_RUNS).map(
      async ([what, out]) =>
        [what, wrongEnd(await reachedScorer(at, out))] as const,
    ),
  );
  return seen.flatMap(([what, wrong]) =>
    wrong === undefined
      ? []
      : [
          `run port: ${what} was ${wrong}; a run that did not complete is lost, never evidence`,
        ],
  );
}

/**
 * Run defaults the kit cannot read, then what the driver's parser gets
 * wrong, then what the run port does with a
 * silent, a crashed and a killed run. A result the port does not describe
 * loses every run as parse-failed, so the run port's checks would only repeat
 * it.
 */
async function parsingProblems(at: PortAt): Promise<readonly string[]> {
  const defaults = runDefaultsVerdict(at.harness, at.live.runDefaults);
  // The run port refuses defaults it cannot read before any run, so its
  // checks would only repeat this one.
  if (defaults.kind === "refused") return [defaults.why];
  const parser = parserVerdict(at.live.evalDriver);
  if (parser.kind === "undecodable") return [parser.problem];
  return [
    ...parser.problems,
    ...(await kitPortProblems(at)),
    ...(await lostRunProblems(at)),
  ];
}

/**
 * Check a harness-testable adapter's driver ports; returns the (possibly
 * empty) failure list. An adapter without harness testing has no driver and
 * passes trivially. Internal until #895 decides whether the adapter kit
 * exports it.
 *
 * @internal
 */
export async function runDriverConformance(
  adapter: HarnessAdapter,
  proc: EvalProcess,
): Promise<ConformanceResult> {
  if (!adapter.harnessTesting) return conformanceResult([]);
  const driver = await adapter.harnessTestDriver();
  const { name: harness, runtime } = adapter;
  const at = { harness, runtime, live: await adapter.liveDriver(), proc };
  return conformanceResult([
    ...versionProblems(adapter),
    ...capsProblems(adapter),
    ...worldProblems(driver),
    ...hookProblems(driver, "999.0.0"),
    ...extensionProblems(driver),
    ...(await parsingProblems(at)),
  ]);
}

/**
 * Throw if the adapter's harness-test driver fails conformance — drop this in
 * an adapter's test suite beside `assertAdapterConformance`. Internal until
 * #895 decides.
 *
 * @internal
 */
export async function assertDriverConformance(
  adapter: HarnessAdapter,
  proc: EvalProcess,
): Promise<void> {
  const r = await runDriverConformance(adapter, proc);
  if (!r.ok)
    throw new Error(
      `Adapter "${adapter.name}" failed driver conformance:\n  - ${r.failures.join("\n  - ")}`,
    );
}
