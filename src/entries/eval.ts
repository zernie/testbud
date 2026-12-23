// 🔴 PUBLIC ENTRY POINT `testbud/eval` — every export here is a promise to users. The default for a
// symbol is INTERNAL. It is exported only if (a) a NAMED external consumer uses it, or (b) it is
// a deliberate extension point listed in STABILITY.md (the adapter kit is the example). "Might
// be useful" is neither. Review point: the diff of `api-surface/testbud-eval.api.md`, which
// `npm run api:check` fails on.
/**
 * `testbud/eval` — the door of the moment you MEASURE: the pieces an eval is
 * described from (which spend nothing) and the runner that drives a real model
 * (named `paid_`, because it can spend money).
 *
 * The package root, [`testbud`](./index.ts), is the free testing surface.
 * Describing an eval is free too, but its only reader is someone about to run
 * one, so it lives here beside the runner rather than on the root.
 * "Can this call bill me?" is answered by the NAME — `paid_*` — not by the
 * door: a CI rule that forbids spending matches `paid_*`, not `testbud/eval`.
 * The name rhymes with the `testbud eval` CLI verb.
 *
 * ## Why every runner is also named `paid_`
 *
 * The import path warns ONCE, at the top of the file. The name warns EVERY time,
 * at the call site. Reading an unprefixed runner on line 140, the
 * import line is long out of view — `await paid_runEval(...)` still says what it
 * costs. This is not a new idiom in this package: the `experimental_` prefix
 * says the same kind of thing on a second axis, at the same place.
 *
 * That comparison used to read "`testbud/experimental` already pairs a
 * quarantined subpath WITH a name prefix". The subpath was deleted 2026-08-21
 * and the prefix kept, on the argument this paragraph makes: of the two, only
 * the name is present where the reader is. Which is also why THIS surface has
 * no `testbud/paid` subpath and never needed one.
 *
 * ⚠️ **The prefix slightly OVERSTATES the cost, and that is a deliberate trade
 * rather than an oversight.** `paid_runEval` spends nothing when the eval is
 * skipped, refused or replayed from its lock. The strictly accurate prefix
 * would be `metered_`, but it reads a beat slower, and a warning that is not
 * absorbed at a glance is not a warning. Clarity wins; the imprecision is
 * recorded here rather than left for a reader to discover.
 *
 * ## Why the split had to be cost, not tier
 *
 * A door named for a test tier can promise "no `claude`, no model, no
 * sandbox, no network" and still re-export a judge whose default is a real
 * model call. A test importing only from it could then spend money, and the
 * one line a reader would have relied on to know otherwise would be the false
 * one. Billing is advertised in every name that can do it instead; what
 * carries no prefix is a closed list in `scripts/check-export-prefixes.mjs`,
 * so a new unprefixed export here still fails until someone decides it is free.
 *
 * ## The eval kit
 *
 * An eval is described as its parts — `defineEval({ cases, trials, task,
 * score, report, assert })` — built from `scorer`, `aggregator` and `stat`, or
 * spread from a battery: `abTest` (two arms, field by field), `triggerRate`
 * (does a skill fire) and `experimental_selectionMatrix` (which of a plugin's
 * skills takes another's prompts). Every number in such a report is a `Stat`,
 * which is unmeasured rather than 0 when no run was scored. The kit is free: it
 * builds a description, and only `testbud eval` or `paid_runEval` runs it.
 */
import type { HarnessAdapter } from "../core/adapter.js";
import { withTestbudRunner } from "../core/eval-load-phase.js";
import type { Eval } from "../eval-define.js";
import { trialsOverride } from "../eval-entry.js";
import { worstExitOf, type EvalOutcome } from "../eval-outcome.js";
import {
  runEval,
  targetsOutcome,
  type EvalEnded,
  type EvalTargetsOutcome,
} from "../eval-targets.js";
import { evalHost } from "../host/workspace-host.io.js";
import { evalKitMachine } from "../host/eval-kit-machine.io.js";
import { processFacts } from "../host/process-facts.io.js";
import { terminalPrinter } from "../host/terminal.io.js";
import { annotationsOf } from "../core/github-actions.js";
import { evalProcessOf } from "../eval-process.js";

// --- the runner: the programmatic door to what `testbud eval` runs ---

/**
 * What this root hands a run, read once from this process: the terminal (with
 * GitHub annotations on Actions), the process facts, and the trial count
 * `TESTBUD_TRIALS` overrides when the caller names none.
 */
function rootWiring(trials: number | undefined) {
  const facts = processFacts();
  return {
    trials: trials ?? trialsOverride(facts.env["TESTBUD_TRIALS"]),
    print: terminalPrinter(annotationsOf(facts.env)),
    proc: evalProcessOf(facts),
  };
}

/**
 * Run a six-concept eval DESCRIPTION (`defineEval({ cases, task, score,
 * report, … })`) as `testbud eval` runs it. Spends money. A claim that is not
 * TRUE ends `failed` (exit 1) and missing evidence ends `incomplete` (exit 3),
 * with `process.exitCode` set as `testbud eval` would exit, so a script that
 * ignores the result still fails (testbud#416). It never throws on a failed
 * run; it returns how the run ended. A skip sets no exit code: it prints
 * `SKIPPED: <reason>` and returns `skipped`.
 *
 * It runs on Claude Code unless `options.adapter` names another harness:
 * `paid_runEval(def, { adapter: codexAdapter })` with `codexAdapter` from
 * `testbud/harness/codex`, the same choice `testbud eval --harness=codex` makes.
 *
 * An eval with `targets` runs on each of them instead, planned together
 * before the first run of any, and returns how each ended by its name:
 * `(await paid_runEval(def)).targets.codex`. Naming an adapter as well is
 * refused, since the targets already say where it runs.
 *
 * This is the ONE way to run an eval outside the CLI: a model is spawned only
 * inside a testbud runner (testbud#586).
 *
 * No warranty: testbud is provided as is (MIT). The sandbox is best effort,
 * not a security boundary; what it stops and what it does not is in
 * https://github.com/zernie/testbud/blob/main/docs/safety.md
 *
 * @public
 */
export function paid_runEval<R>(
  definition: Eval<R>,
  options?: {
    readonly trials?: number;
    /** The harness the runs drive: Claude Code when absent. */
    readonly adapter?: HarnessAdapter;
  },
): Promise<EvalOutcome<R>>;
/**
 * Run an eval that has `targets`: on each of them, to one outcome per target.
 *
 * @public
 */
// eslint-disable-next-line no-redeclare -- a TypeScript overload, which the base rule flags
export function paid_runEval<R, T extends string>(
  definition: Eval<R, T>,
  options?: {
    readonly trials?: number;
    /** Not beside `targets`: they already name the harness of each run. */
    readonly adapter?: undefined;
  },
): Promise<EvalTargetsOutcome<R, T>>;
// eslint-disable-next-line no-redeclare -- a TypeScript overload, which the base rule flags
export function paid_runEval(
  definition: unknown,
  options: {
    readonly trials?: number;
    readonly adapter?: HarnessAdapter;
  } = {},
): Promise<EvalOutcome | EvalTargetsOutcome> {
  return withTestbudRunner("eval-programmatic", async () => {
    const ended = await runEval(definition, {
      label: "paid_runEval",
      ...rootWiring(options.trials),
      host: evalHost,
      notADescription: notADescription,
      // The eval runs on the harness the caller names, else the default one,
      // its trees laid out on this machine.
      adapter: options.adapter ?? defaultAdapter,
      ...(options.adapter === undefined ? {} : { chosen: "options.adapter" }),
      machine: evalKitMachine,
    });
    failTheCaller(ended);
    return ended.kind === "one" ? ended.outcome : targetsOutcome(ended.ends);
  });
}

/**
 * The door's contract, at the composition root: on a failure the caller's
 * script fails without its process being ended under it, as Vitest's
 * `startVitest` does.
 */
function failTheCaller(ended: EvalEnded): void {
  const outcomes =
    ended.kind === "one" ? [ended.outcome] : ended.ends.map((e) => e.outcome);
  // A skip is the author's own decision, so it does not fail their script.
  if (outcomes.every((o) => o.kind === "skipped")) return;
  const code = worstExitOf(outcomes);
  // eslint-disable-next-line functional/immutable-data
  if (code !== 0) process.exitCode = code;
}

/** The refusal for a value that is not a description. */
function notADescription(why: string): string {
  return (
    `✗ paid_runEval: ${why}\n` +
    `  paid_runEval takes the description an eval file exports, not a spec (testbud#586):\n` +
    `      import { defineEval } from "testbud/eval";\n` +
    `      await paid_runEval(defineEval({ cases, task, score, report }));\n` +
    `  See docs/api/migrating.md § Migrating to v57.`
  );
}

/** How a `paid_runEval` run ended: every way is a variant, and only `passed` says a claim was TRUE. */
export type { EvalOutcome } from "../eval-run.js";
/** What an eval with `targets` is, and how its run ended on each. */
export type { Eval } from "../eval-define.js";
export type { EvalTarget, EvalTargets } from "../core/eval-kit/targets.js";
export type { EvalTargetsOutcome } from "../eval-targets.js";
export type { JudgeOptions, JudgeResult } from "../judge.js";
// The interval a 0/1 metric is judged by.
export type { Interval } from "../core/evidence.js";

// --- building the arms: free, so unprefixed ---
// The with/without arms of an output-style eval, for `abTest`. Free: the one
// run it makes to prove the style reaches the model uses the scripted model.
// Its only reader is someone about to run that eval, so it shares this door
// with the battery it feeds.
import { outputStyleArmsWith } from "../output-style-arms.js";
import type { AbArm } from "../core/eval-kit/arm.js";
import {
  defaultAdapter,
  defaultHarnessTestAdapter,
} from "../adapter-registry.js";
import { worldHost } from "../host/world-host.io.js";

/**
 * Build the with/without arms for the style at `path` (a file in the shape the
 * harness loads, e.g. a Claude Code `.md` style), as `abTest` takes its arms:
 * `abTest({ arms: await experimental_outputStyleArms(path), baseline: "without", treatment: "with", … })`.
 * `with` holds the style file in `project.files` and selects it in its harness's
 * `settings`; `without` holds no file and switches every style off, including
 * one the user set for all projects. Both replace the case's own `project` and
 * `settings`, so the case leaves them out. Spends nothing: the one run it makes uses the scripted
 * model. Throws, before any eval, when the harness has no output styles,
 * cannot tell the style's name, or the style does not reach the model.
 *
 * @experimental One real-model run behind it; how arms are built may change
 * once a style can be authored as a compiled spec with its checks attached.
 *
 * @beta
 */
export function experimental_outputStyleArms(
  path: string,
): Promise<{ readonly with: AbArm; readonly without: AbArm }> {
  return outputStyleArmsWith(path, defaultHarnessTestAdapter, worldHost);
}

// --- the eval kit: describe an eval as cases, a task, a scorer and a report ---
// Free: each piece builds a value, and only `testbud eval` (or `paid_runEval`)
// spends.
// The type of an argument a user only writes inline (what `abTest`, `stat` or a
// claim takes) is NOT exported: a name for it would make every later widening a
// change of a public type. `test/types/eval-options.ts` holds the members each
// one promises. A type a user's own wrapper, battery or piece names is exported.
export { defineEval } from "../eval-define.js";
export { scorer, aggregator } from "../core/eval-kit/def.js";
export { stat } from "../core/eval-kit/stat-build.js";
export { experimental_keyDir } from "../core/eval-kit/piece.js";
export type {
  AgentText,
  RunFile,
  Run,
  RunChange,
  RunSubagent,
  RunRequest,
  RunWorkspace,
  ShResult,
  ToolIntercept,
} from "../core/eval-kit/run.js";
export type {
  Aggregator,
  EvalHome,
  ScoreContext,
  Scorer,
} from "../core/eval-kit/def.js";
export type { AgentSetup } from "../core/agent-setup.js";
export type { LoadedSkill } from "../core/eval-kit/loaded-skills.js";
export type { Bill, UsageSummary } from "../core/eval-kit/bill.js";
export type { CannotTell, Scored } from "../core/eval-kit/cannot-tell.js";
export type { Coverage } from "../core/eval-kit/stat-store.js";
export type { EvalParts } from "../core/eval-kit/pieces.js";
export type {
  KeyData,
  KeyDir,
  KeySchema,
  PieceLabel,
  PieceMeta,
} from "../core/eval-kit/piece.js";
export type {
  CaseSamples,
  Dropped,
  InputReader,
  ReduceInput,
  Sample,
  Samples,
} from "../core/eval-kit/samples.js";
export type { Stat } from "../core/eval-kit/stat.js";
export type { Joint } from "../core/eval-kit/stat.js";
export type { Claim } from "../core/eval-kit/claim.js";
export type { Claims } from "../core/eval-kit/gate-types.js";
export type { CoverageCounts } from "../core/eval-kit/stat-store.js";
export type { DropReason, RunLoss } from "../core/eval-kit/samples.js";
export type { EvalEnv } from "../core/eval-kit/def.js";
export type { EvalCapability } from "../core/live-driver.js";
export type { StatFn } from "../core/eval-kit/stat-build.js";
export type {
  KeyIssue,
  KeyResult,
  ParsedMeta,
  WithMeta,
} from "../core/eval-kit/piece.js";
export type {
  AbCases,
  AbDeltaValue,
  AbVerdict,
  Better,
} from "../core/eval-kit/ab-delta.js";
export type {
  MeanValue,
  MedianValue,
  MetricValue,
  RateValue,
  UsageValue,
} from "../core/eval-kit/statistics.js";
export { abTest } from "../core/eval-kit/ab-test.js";
export { joinArm } from "../core/eval-kit/arm.js";
export type { AbArm } from "../core/eval-kit/arm.js";
export type { AbReport, ArmedCase, Field } from "../core/eval-kit/ab-test.js";
export { triggerRate } from "../eval-trigger-rate.js";
export type {
  LiteralSkill,
  Register,
  SkillId,
  SkillIdOf,
  TriggerCase,
  TriggerReport,
  TriggerWithFprReport,
} from "../eval-trigger-rate.js";
export { experimental_selectionMatrix } from "../eval-selection-matrix.js";
export type {
  SelectionCase,
  SelectionMatrixReport,
} from "../eval-selection-matrix.js";
