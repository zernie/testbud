/**
 * Test doubles for an eval's own pieces: a finished `Run` for a scorer, a
 * `Trace` for a check, an
 * `InputReader` for `cases` and `task`, and a `Sample` for a report, so a user
 * unit-tests what they wrote without a model run. `Run`, `Sample` and the
 * other outputs are sealed (no literal of them compiles), so these are the
 * only way to build one; a member added in a minor release gets its default
 * here, and a test built on them keeps compiling.
 *
 * Pure.
 */
import { seal } from "../future.js";
import { unreported } from "../reported.js";
import { cannotTell } from "./cannot-tell.js";
import type { ScoreContext } from "./def.js";
import type { JudgeOptions, JudgeResult } from "../judge-result.js";
import { JudgeUnavailableError } from "./judge.js";
import type { RunUsage, Trace } from "../eval-driver.js";
import { notCaptured } from "../run-facts.js";
import { loadedSkills, type LoadedSkill } from "./loaded-skills.js";
import { awaitOnly, finishedRun, type Run, type ShResult } from "./run.js";
import type { InputReader, Sample } from "./samples.js";

const FAKE = "fakeRun";
const SILENT = "a fake run reports nothing it was not given";
const NO_STUBS = {
  observable: false,
  harness: FAKE,
  why: "a fake run stubs no command unless it is given its calls",
} as const;

const NO_WORKSPACE = {
  observable: false,
  harness: FAKE,
  why: "a fake run has no workspace unless it is given its changes",
} as const;

const NO_SUBAGENTS = {
  observable: false,
  harness: FAKE,
  why: "a fake run starts no subagent unless it is given its subagents",
} as const;

const noShell = (): Promise<ShResult> =>
  awaitOnly(
    Promise.resolve({ state: "not-started", why: "a fake run has no shell" }),
    "run.sh",
  );

const silentUsage = (): RunUsage => ({
  costUsd: unreported(FAKE, SILENT),
  tokens: unreported(FAKE, SILENT),
  cacheTokens: unreported(FAKE, SILENT),
  durationMs: 0,
});

/**
 * What {@link fakeRun} takes: any field of a `Run`, with `output` as a plain
 * string (the run's reply text).
 *
 * @public
 */
export type FakeRunInput = Partial<Omit<Run, "output">> & {
  readonly output?: string;
};

/**
 * A finished `Run` for a unit test of a scorer: a run in which nothing
 * happened (no reply, no tool call, no skill fired, every usage fact
 * unreported, no stubs, no workspace, no subagent list, no file, a shell that
 * never started),
 * with the fields you give in `partial` instead.
 *
 * @param partial - the fields the test is about
 *
 * @public
 */
export function fakeRun(partial: FakeRunInput = {}): Run {
  const output = partial.output ?? "";
  return finishedRun({
    toolCalls: { observable: true, items: [] },
    replies: { observable: true, items: output === "" ? [] : [output] },
    turns: unreported(FAKE, SILENT),
    skills: { observable: true, fired: [] },
    cwd: "/fake-run",
    usage: silentUsage(),
    experimental_stubCalls: NO_STUBS,
    experimental_subagents: NO_SUBAGENTS,
    experimental_changes: () =>
      awaitOnly(Promise.resolve(NO_WORKSPACE), "run.experimental_changes"),
    file: () => awaitOnly(Promise.resolve({ state: "absent" }), "run.file"),
    sh: noShell,
    ...partial,
    output,
  });
}

/** Why a fact nobody gave a fake trace cannot be read. */
const NO_TRACE_FACT = { harness: "fakeTrace", why: "the test did not give it" };

/**
 * What {@link fakeTrace} takes: any field of a `Trace`, and every one it is
 * not given has a default.
 *
 * @public
 */
export type FakeTraceInput = Partial<Trace>;

/**
 * A `Trace` for a unit test of a check: a run in which nothing happened (no
 * tool call, no hook, no reply, no model request, no subagent, no file), with
 * the fields you give in `partial` instead. `output` you give is also the one
 * reply, unless you give `replies`.
 *
 * What a run can fail to record is unknown until you give it, never a zero:
 * reading `turns` throws the `CannotTellError` a real run throws. Without
 * `skills`, a skill check reads `toolCalls`.
 *
 * ```ts
 * const t = fakeTrace({ output: "done", file: (p) => (p === "out.txt" ? "x" : null) });
 * assertChecks(t, [check.writes({ include: ["out.txt"] })]);
 * ```
 *
 * @param partial - the fields the test is about
 *
 * @public
 */
export function fakeTrace(partial: FakeTraceInput = {}): Trace {
  const output = partial.output ?? "";
  return seal<Trace>({
    toolCalls: [],
    hooks: { observable: true, declared: [], fired: [] },
    replies: { observable: true, items: output === "" ? [] : [output] },
    modelRequests: [],
    subagents: [],
    get turns(): number {
      return notCaptured("the turn count is", NO_TRACE_FACT);
    },
    file: () => null,
    ...partial,
    output,
  });
}

/**
 * What {@link fakeIo} reads: one plugin, its skills, and the declared files.
 *
 * @public
 */
export interface FakeIoInput {
  /** The plugin's name, as its manifest gives it. Default `"plugin"`. */
  readonly plugin?: string;
  /** The skill directory names under the plugin. Default none. */
  readonly skills?: readonly string[];
  /** The skills in the run's own project. Default none. */
  readonly projectSkills?: readonly string[];
  /** The name of the harness's instruction file. Default `"AGENTS.md"`. */
  readonly instructionFile?: string;
  /** Declared files, by path. A path not here is refused, as a missing file is. */
  readonly files?: { readonly [path: string]: string };
}

/** The skills `input` describes, as an install of them would be found. */
const fakeSkills = (input: FakeIoInput): readonly LoadedSkill[] => {
  const plugin = input.plugin ?? "plugin";
  const own = (input.projectSkills ?? []).map((name) => ({
    name,
    firesAs: name,
    from: "the project",
  }));
  const carried = (input.skills ?? []).map((name) => ({
    name,
    plugin,
    firesAs: `${plugin}:${name}`,
    from: plugin,
  }));
  return loadedSkills([...own, ...carried], FAKE);
};

/**
 * An `InputReader` for a unit test of an eval's `cases` and `task`: every
 * plugin directory reads as the one plugin you describe, and every setup loads
 * its skills and the project's.
 *
 * @param input - the plugin, its skills and the declared files
 *
 * @public
 */
export function fakeIo(input: FakeIoInput = {}): InputReader {
  const files = input.files ?? {};
  return seal<InputReader>({
    skillNames: () => input.skills ?? [],
    pluginName: () => input.plugin ?? "plugin",
    skills: () => fakeSkills(input),
    instructionFile: input.instructionFile ?? "AGENTS.md",
    read: (path) => {
      const text: unknown = Reflect.get(files, path);
      if (typeof text !== "string")
        throw new Error(`fakeIo: no file at ${JSON.stringify(path)}`);
      return text;
    },
  });
}

/**
 * What {@link fakeContext} answers with in place of the engine: the judge a
 * scorer's `ctx.judge` calls.
 *
 * @public
 */
export interface FakeContextStubs {
  /** Answers `ctx.judge`; build its verdict with `fakeJudgeResult`. Absent: `ctx.judge` throws. */
  readonly judge?: (o: JudgeOptions) => JudgeResult | Promise<JudgeResult>;
}

const NO_JUDGE_STUB =
  "fakeContext was given no judge: pass one, fakeContext(c, 0, { judge: () => fakeJudgeResult({ score: 1, pass: true }) })";

/**
 * The context a scorer gets beside the run, for a unit test: the case, the
 * trial, the engine's own `cannotTell`, so `isCannotTell` recognises what the
 * scorer returns, and the judge stub a scorer that grades calls. Without one,
 * `ctx.judge` throws `JudgeUnavailableError`, so no test calls a model.
 *
 * @param c - the case the run belongs to
 * @param trial - the trial's index, default 0
 * @param stubs - what answers in place of the engine, default none
 *
 * @public
 */
export const fakeContext = <C>(
  c: C,
  trial = 0,
  stubs: FakeContextStubs = {},
): ScoreContext<C> =>
  seal<ScoreContext<C>>({
    case: c,
    trial,
    cannotTell,
    judge: async (o) => {
      if (stubs.judge === undefined)
        throw new JudgeUnavailableError(NO_JUDGE_STUB);
      return stubs.judge(o);
    },
  });

/**
 * What {@link fakeSample} takes: the case and the scorer's value, and, when
 * the test is about them, the run's place in the plan and its usage.
 *
 * @public
 */
export interface FakeSampleInput<C, V> {
  /** The case the run belongs to. */
  readonly case: C;
  /** What the scorer gave for the run. */
  readonly value: V;
  /** The case's index in the plan. Default 0. */
  readonly index?: number;
  /** The trial's index. Default 0. */
  readonly trial?: number;
  /** What the run reported spending. Default: nothing reported, 0 ms. */
  readonly usage?: RunUsage;
}

/**
 * One scored run, for a unit test of an aggregator (with `runReport`): the
 * case, the value its scorer gave, and the defaults for the rest.
 *
 * @param input - the case, the value, and any field the test is about
 *
 * @public
 */
export const fakeSample = <C, V>(input: FakeSampleInput<C, V>): Sample<C, V> =>
  seal<Sample<C, V>>({
    index: 0,
    trial: 0,
    usage: silentUsage(),
    ...input,
  });
