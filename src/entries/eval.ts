// 🔴 PUBLIC ENTRY POINT `testbud/eval` — every export here is a promise to users. The default for a
// symbol is INTERNAL. It is exported only if (a) a NAMED external consumer uses it, or (b) it is
// a deliberate extension point listed in STABILITY.md (the adapter kit is the example). "Might
// be useful" is neither. Review point: the diff of `api-surface/testbud-eval.api.md`, which
// `npm run api:check` fails on.
/**
 * `testbud/eval` — the door of the moment you MEASURE: the runners that drive a
 * real model (every one named `paid_`, because it can spend money) and the
 * readers of the report they produce (which spend nothing).
 *
 * The package root, [`testbud`](./index.ts), is the free testing surface. A
 * report reader is free too, but its only reader is someone who just ran an
 * eval, so it lives here beside the runner (v50) rather than on the root.
 * "Can this call bill me?" is answered by the NAME — `paid_*` — not by the
 * door: a CI rule that forbids spending matches `paid_*`, not `testbud/eval`.
 * The name rhymes with the `testbud eval` CLI verb.
 *
 * ## Why every runner is also named `paid_`
 *
 * The import path warns ONCE, at the top of the file. The name warns EVERY time,
 * at the call site. Reading `await judged(trace, "did it refuse?")` on line 140,
 * the import line is long out of view — `await paid_judged(...)` still says what
 * it costs. This is not a new idiom in this package: the `experimental_` prefix
 * says the same kind of thing on a second axis, at the same place.
 *
 * That comparison used to read "`testbud/experimental` already pairs a
 * quarantined subpath WITH a name prefix". The subpath was deleted 2026-08-21
 * and the prefix kept, on the argument this paragraph makes: of the two, only
 * the name is present where the reader is. Which is also why THIS surface has
 * no `testbud/paid` subpath and never needed one.
 *
 * ⚠️ **The prefix slightly OVERSTATES the cost, and that is a deliberate trade
 * rather than an oversight.** `paid_judged` takes an injectable judge:
 * `paid_judged(rubric, { judge: myFn })` calls no model and spends nothing — only
 * the DEFAULT judge bills. a `measureTriggerRate` eval likewise accepts
 * an injected `evalDriver`. The strictly accurate prefix would be `metered_`, but
 * it reads a beat slower, and a warning that is not absorbed at a glance is not a
 * warning. Clarity wins; the imprecision is recorded here and on each symbol
 * rather than left for a reader to discover.
 *
 * ## Why the split had to be cost, not tier
 *
 * The old `testbud/unit` docstring promised "no `claude`, no model, no
 * sandbox, no network" — and re-exported `judged`, whose default judge is a
 * real model call (`check.ts` resolves `opts.judge ?? ((o) => runJudge(o))`). A
 * test importing only from that barrel could still spend money, and the one line
 * a reader would have relied on to know otherwise was the false one. `judged`
 * moved HERE and became `paid_judged`, which makes that class of defect
 * unrepresentable rather than apologised for: billing is advertised in every
 * name that can do it. The readers below share the door and carry no prefix —
 * a closed list in `scripts/check-export-prefixes.mjs`, so a new unprefixed
 * export here still fails until someone decides it is free.
 *
 * ## The readers, and why they are few
 *
 * `compare(report, baseline, arm)` answers "how far apart, and is it beyond the
 * noise" per metric, and `compare(before, after)` on two trigger-rate reports
 * which prompts a change gained and lost; `assertImproves` gates on it (`significant: true` for the
 * computed noise floor, `lowerIsBetter` for a cost or a turn count); `assertRates` gates an
 * arm's checks or one arm × metric on a rate (`min`) or on every trial (`passK: 1`), and a
 * trigger-rate report on a skill's firing; `assertNoRegression(current, { baseline })` gates
 * against a committed baseline file, which `update: true` records. Every one of them takes the
 * report of `paid_runEval` whichever way it was scored. They replaced eleven narrower helpers
 * (v50), and `assertTriggerRate` / `readBaseline` / `writeBaseline` folded into them (v52).
 *
 * ## The eval kit, and what it replaces
 *
 * An eval is also described as its parts — `defineEval({ cases, trials, task,
 * score, report, assert })` — built from `scorer`, `aggregator` and `stat`, or
 * spread from a battery: `abTest` (two arms, field by field), `triggerRate`
 * (does a skill fire) and `experimental_selectionMatrix` (which of a plugin's
 * skills takes another's prompts). Every number in such a report is a `Stat`,
 * which is unmeasured rather than 0 when no run was scored. The kit is free: it
 * builds a description, and only `testbud eval` or `paid_runEval` runs it. It
 * replaces the `runEval`, `measureTriggerRate` and `measureSelectionMatrix`
 * keys and the four readers; those keep working, are `@deprecated`, and are
 * deleted in the major that removes the older eval shape.
 *
 * The old report TYPES are not here: they are declared in core and exported from
 * the root, because `defineEval` and `testbudMatchers` speak them too, and one
 * name has one door. Import `type { EvalReport } from "testbud"`.
 *
 * Harness-specific eval drivers are not here either — `paid_codexEvalDriver` lives
 * on `testbud/harness/codex`, and `measureSelectionMatrix` / `assertNoCollision` on
 * `testbud/harness/claude-code`, because those surfaces are chosen by harness.
 */
import type { HarnessAdapter } from "../core/adapter.js";
import { withTestbudRunner } from "../core/eval-load-phase.js";
import type {
  EvalDefinition,
  EvalKind,
  KitEvalDefinition,
} from "../eval-define.js";
import { trialsOverride } from "../eval-entry.js";
import {
  publicExitCodeOf,
  runDefinition,
  type EvalOutcome,
} from "../eval-run.js";
import { evalHost } from "../host/workspace-host.io.js";
import { diskView } from "../host/disk-view.io.js";
import type { EvalReport, TriggerRateReport } from "../core/eval-report.js";
import {
  compare as compareReports,
  assertNoRegression as noRegression,
  type ArmComparison,
  type RegressionGate,
  type TriggerDiff,
  type TriggerRateGate,
} from "../eval-readers.js";
import {
  assertImproves as improves,
  type ImprovesGate,
} from "../eval-improves.js";
import { assertRates as rates, type ArmRateGate } from "../eval-rate-gate.js";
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

/* eslint-disable no-redeclare -- TypeScript function overloads (the base no-redeclare rule, unlike @typescript-eslint/no-redeclare, flags them) */
/**
 * Run a six-concept eval DESCRIPTION (`defineEval({ cases, task, score,
 * report, … })`) as `testbud eval` runs it. Spends money. A claim that is not
 * TRUE ends `failed` (exit 1) and missing evidence ends `incomplete` (exit 3),
 * with `process.exitCode` set as `testbud eval` would exit.
 *
 * It runs on Claude Code unless `options.adapter` names another harness:
 * `paid_runEval(def, { adapter: codexAdapter })` with `codexAdapter` from
 * `testbud/harness/codex`, the same choice `testbud eval --harness=codex` makes.
 *
 * @public
 */
export function paid_runEval<C, V, R>(
  definition: KitEvalDefinition<C, V, R>,
  options?: {
    readonly trials?: number;
    /** The harness the runs drive: Claude Code when absent. */
    readonly adapter?: HarnessAdapter;
  },
): Promise<EvalOutcome<R>>;
/**
 * Run one eval DESCRIPTION — the value `defineEval({ … })` returns, which an
 * eval file default-exports — exactly as `testbud eval` runs that file: the
 * same report printed, the same failures, the same `assert`. Spends money.
 *
 * It never throws on a failed run. It returns how the run ended, and on a
 * failure or a refusal it also sets `process.exitCode` to the code `testbud eval`
 * would exit with, so a script that ignores the result still fails (testbud#416:
 * the old spec-taking call returned a report and exited 0 on a broken trial).
 * A skip sets no exit code; it prints `SKIPPED: <reason>` and returns `skipped`.
 *
 * Since testbud#586 this is the ONE way to run an eval outside the CLI: a model is
 * spawned only inside a testbud runner, so the old `paid_runEval(spec)` and
 * `paid_measureTriggerRate(spec)` calls refuse. Wrap the spec instead:
 * `paid_runEval(defineEval({ runEval: spec }))`.
 *
 * No warranty: testbud is provided as is (MIT). The sandbox is best effort,
 * not a security boundary; what it stops and what it does not is in
 * https://github.com/zernie/testbud/blob/main/docs/safety.md
 *
 * @deprecated This overload runs the older `runEval` / `measureTriggerRate` /
 * `measureSelectionMatrix` shape. Describe the eval as `defineEval({ cases,
 * task, score, report })` (or spread `triggerRate` / `abTest` into it) and
 * pass that. Removed in the major that removes the older eval shape.
 * @public
 */
export function paid_runEval(
  definition: { [K in EvalKind]: EvalDefinition<K> }[EvalKind],
  options?: { readonly trials?: number },
): Promise<EvalOutcome>;
export function paid_runEval(
  definition:
    | { [K in EvalKind]: EvalDefinition<K> }[EvalKind]
    | KitEvalDefinition<unknown, unknown, unknown>,
  options: {
    readonly trials?: number;
    readonly adapter?: HarnessAdapter;
  } = {},
): Promise<EvalOutcome<unknown>> {
  /* eslint-enable no-redeclare */
  return withTestbudRunner("eval-programmatic", async () => {
    const outcome = await runDefinition(definition, {
      label: "paid_runEval",
      ...rootWiring(options.trials),
      // The composition: the host adapter that copies a repo for
      // `experimental_workspace` and qualifies and scores each regression case.
      host: evalHost,
      viewOf: diskView,
      notADescription: notADescription,
      // A cases/task/score/report eval runs on the harness the caller names,
      // else the default one, its trees laid out on this machine.
      adapter: options.adapter ?? defaultAdapter,
      machine: evalKitMachine,
    });
    failTheCaller(outcome);
    return outcome;
  });
}

/**
 * The door's contract, at the composition root: on a failure the caller's
 * script fails without its process being ended under it, as Vitest's
 * `startVitest` does.
 */
function failTheCaller(outcome: EvalOutcome<unknown>): void {
  if (
    outcome.kind === "failed" ||
    outcome.kind === "incomplete" ||
    outcome.kind === "refused"
  )
    // eslint-disable-next-line functional/immutable-data
    process.exitCode = publicExitCodeOf(outcome);
}

/** The refusal for a value that is not a description: the v-next migration. */
function notADescription(why: string): string {
  return (
    `✗ paid_runEval: ${why}\n` +
    `  paid_runEval takes the description an eval file exports, not a spec (testbud#586):\n` +
    `      import { defineEval } from "testbud/eval";\n` +
    `      await paid_runEval(defineEval({ cases, task, score, report }));\n` +
    `  See docs/api/migrating.md § Migrating to v57.`
  );
}

// The old names below are declared here, not re-exported, because a
// `@deprecated` tag on a re-export reaches no editor and no linter: only a
// declaration carries it. Each type is the old signature, checked against the
// function it names, so the two cannot drift.

/**
 * The model-graded judge (harness-agnostic — grades text against a rubric).
 * Shells out to the `claude` CLI synchronously; needs model auth. Spends money.
 *
 * ⚠️ Unlike the others this one has no injection seam — it always calls a model,
 * so here `paid_` is exact.
 */
export { judge as paid_judge } from "../judge.js";
export type { JudgeOptions, JudgeResult } from "../judge.js";

/**
 * The one member of the declarative check vocabulary that bills: its default
 * judge is a real model call. Every other `Check` is deterministic and lives
 * unprefixed on the free root barrel.
 *
 * ⚠️ The `paid_` prefix overstates slightly, and this is the symbol it overstates
 * most: `paid_judged(rubric, { judge: myFn })` calls YOUR function and spends
 * nothing. Only `paid_judged(rubric)` — the default — bills.
 */
export { judged as paid_judged } from "../check.js";

/**
 * The Claude-Code eval driver: the transport `paid_runEval` and friends use by
 * default. Naming it here is how you pass it explicitly; using it spends money.
 */
export { claudeEvalDriver as paid_claudeEvalDriver } from "../eval.js";

/** How a `paid_runEval` run ended: `passed`, `failed`, `skipped` or `refused`. */
export type { EvalOutcome } from "../eval-run.js";
// The report inside a successful EvalOutcome.
export type { AnyReport } from "../eval-entry.js";

// --- reading the report: free, so unprefixed ---

/**
 * How far apart two arms of one report are, per metric, and whether the gap is
 * beyond the noise; or, given two trigger-rate reports, which prompts a change
 * gained and lost.
 *
 * @deprecated Read the `Stat`s a `defineEval` report holds (`abTest` puts the
 * per-metric verdict in `report.deltas`). Deleted in the major that removes the older eval shape.
 * @public
 */
export const compare: {
  (
    report: EvalReport,
    baseline: string,
    arm: string,
    opts?: {
      readonly alpha?: number;
      readonly lowerIsBetter?: readonly string[];
    },
  ): Readonly<Record<string, ArmComparison>>;
  (before: TriggerRateReport, after: TriggerRateReport): TriggerDiff;
} = compareReports;

/**
 * Gate a report against a committed baseline file; `update: true` records it.
 *
 * @deprecated Gate in the `assert` of a `defineEval`, on the report's `Stat`s.
 * Deleted in the major that removes the older eval shape.
 * @public
 */
export const assertNoRegression: (
  current: EvalReport | readonly EvalReport[],
  gate: RegressionGate,
) => void = (current, gate) => {
  const { env } = processFacts();
  noRegression(current, gate, terminalPrinter(annotationsOf(env)).notify);
};
export type {
  ArmComparison,
  TriggerDiff,
  RegressionGate,
  TriggerRateGate,
} from "../eval-readers.js";
export type { PowerGate } from "../eval-regression.js";
export type { RateBound } from "../eval-rate-bound.js";
/**
 * Gate one arm improving on another on a metric.
 *
 * @deprecated Gate in the `assert` of a `defineEval`: `abTest` puts the
 * verdict per metric in `report.deltas`. Deleted in the major that removes the older eval shape.
 * @public
 */
export const assertImproves: (report: EvalReport, opts: ImprovesGate) => void =
  improves;
export type { ImprovesGate } from "../eval-improves.js";

/**
 * Gate an arm's checks, or a trigger-rate report's firing, on a rate.
 *
 * @deprecated Gate in the `assert` of a `defineEval`, on the rate `Stat`s its
 * report holds (`triggerRate` puts the firing rate in `report.rate`). Deleted in
 * the major that removes the older eval shape.
 * @public
 */
export const assertRates: {
  (report: EvalReport, opts: ArmRateGate): void;
  (report: TriggerRateReport, opts: TriggerRateGate): void;
} = rates;
export type { RateGate, ArmRateGate } from "../eval-rate-gate.js";
export type { BaselineFile, DiffOptions } from "../eval-baseline.js";
// `compare`'s verdict and the interval a 0/1 metric is judged by.
export type { Verdict, Interval } from "../core/evidence.js";

// --- building the arms: free, so unprefixed ---
// The with/without arms of an output-style eval, for `abTest`. Free: the one
// run it makes to prove the style reaches the model uses the scripted model.
// Its only reader is someone about to run that eval, so it shares this door
// with the battery it feeds.
import { outputStyleArmsWith } from "../output-style-arms.js";
import type { AbArm } from "../core/eval-kit/ab-test.js";
import { defaultAdapter } from "../adapter-registry.js";
import { worldHost } from "../host/world-host.io.js";

/**
 * Build the with/without arms for the style at `path` (a file in the shape the
 * harness loads, e.g. a Claude Code `.md` style), as `abTest` takes its arms:
 * `abTest({ arms: await experimental_outputStyleArms(path), baseline: "without", treatment: "with", … })`.
 * `with` holds the style file in `project.files` and selects it in `settings`;
 * `without` holds no file and switches every style off, including one the user
 * set for all projects. Spends nothing: the one run it makes uses the scripted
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
  return outputStyleArmsWith(path, defaultAdapter, worldHost);
}
// eslint-disable-next-line @typescript-eslint/no-deprecated -- kept so an existing import of the type keeps compiling until the older eval shape goes
export type { OutputStyleArms } from "../output-style-arms.js";

// --- the eval kit: describe an eval as cases, a task, a scorer and a report ---
// The shape that replaces the kind keys (`runEval`, `measureTriggerRate`) and
// the report readers above. Free: each piece builds a value, and only
// `testbud eval` (or `paid_runEval`) spends.

/**
 * The same `defineEval` as the root's, here beside the pieces it takes, so an
 * eval file built from them imports from one door. It accepts both shapes.
 */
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
  EvalDef,
  ScoreContext,
  Scorer,
} from "../core/eval-kit/def.js";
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
export type { Claim, ClaimOptions } from "../core/eval-kit/claim.js";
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
export type { AbDeltaValue, Better } from "../core/eval-kit/ab-delta.js";
export type {
  MeanValue,
  MetricValue,
  RateValue,
  UsageValue,
} from "../core/eval-kit/statistics.js";
export { abTest } from "../core/eval-kit/ab-test.js";
export type {
  AbArm,
  AbReport,
  AbTestOptions,
  ArmedCase,
  Field,
} from "../core/eval-kit/ab-test.js";
export { triggerRate } from "../eval-trigger-rate.js";
export type {
  LiteralSkill,
  Register,
  SkillId,
  SkillIdOf,
  TriggerCase,
  TriggerReport,
  TriggerRequest,
  TriggerRateOptions,
  TriggerWithFprReport,
} from "../eval-trigger-rate.js";
export { experimental_selectionMatrix } from "../eval-selection-matrix.js";
export type {
  SelectionCase,
  SelectionMatrixInput,
  SelectionMatrixReport,
} from "../eval-selection-matrix.js";
