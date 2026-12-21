/**
 * The older eval shape (`runEval` / `measureTriggerRate` /
 * `measureSelectionMatrix`, its report types and readers) is `@deprecated` for
 * USERS, at its declarations, and testbud itself still runs it until the major
 * that removes it. Internal code reads these names on purpose, so
 * `@typescript-eslint/no-deprecated` allows them by declaration file; a user's
 * own lint still flags every use. This list only shrinks: the removal deletes
 * it whole.
 */
export const OLDER_EVAL_SHAPE = [
  {
    from: "file",
    path: "src/adapters/codex/eval.ts",
    name: ["paid_codexEvalDriver"],
  },
  { from: "file", path: "src/core/eval-aggregate.ts", name: ["Metrics"] },
  {
    from: "file",
    path: "src/core/eval-report.ts",
    name: [
      "ArmReport",
      "ArmUsage",
      "CaseArmResult",
      "CaseResult",
      "EvalReport",
      "MetricStat",
      "PromptTriggerStat",
      "TriggerRateReport",
    ],
  },
  { from: "file", path: "src/check.ts", name: ["judged"] },
  { from: "file", path: "src/core/evidence.ts", name: ["Verdict"] },
  {
    from: "file",
    path: "src/core/regression-case-entries.ts",
    name: ["RegressionCaseEntry"],
  },
  {
    from: "file",
    path: "src/core/regression-case.ts",
    name: ["RegressionCaseSpec"],
  },
  {
    from: "file",
    path: "src/core/run-env.ts",
    name: ["DockerRunEnv", "RunEnv"],
  },
  {
    from: "file",
    path: "src/core/workspace.ts",
    name: ["RepoWorkspace", "TrialWorkspaceView"],
  },
  {
    from: "file",
    path: "src/entries/eval.ts",
    name: ["paid_claudeEvalDriver", "paid_runEval"],
  },
  { from: "file", path: "src/entries/index.ts", name: ["defineEval"] },
  {
    from: "file",
    path: "src/eval-baseline.ts",
    name: ["BaselineFile", "DiffOptions"],
  },
  { from: "file", path: "src/eval-cache.ts", name: ["CacheMode"] },
  {
    from: "file",
    path: "src/eval-define.ts",
    name: [
      "AnyEvalDefinitionInput",
      "EvalDefinition",
      "EvalDefinitionInput",
      "EvalHooks",
      "EvalKind",
      "EvalMeasurements",
      "EvalReports",
      "SelectionMatrixSpec",
      "defineEval",
    ],
  },
  { from: "file", path: "src/eval-entry.ts", name: ["AnyReport"] },
  { from: "file", path: "src/eval-improves.ts", name: ["ImprovesGate"] },
  {
    from: "file",
    path: "src/eval-lock.ts",
    name: ["EvalLockOptions", "LockMode"],
  },
  { from: "file", path: "src/eval-rate-bound.ts", name: ["RateBound"] },
  {
    from: "file",
    path: "src/eval-rate-gate.ts",
    name: ["ArmRateGate", "RateGate"],
  },
  {
    from: "file",
    path: "src/eval-readers.ts",
    name: ["ArmComparison", "TriggerDiff", "TriggerRateGate"],
  },
  {
    from: "file",
    path: "src/eval-regression.ts",
    name: ["PowerGate", "RegressionGate"],
  },
  {
    from: "file",
    path: "src/eval.ts",
    name: [
      "ArmSettingsField",
      "EvalArm",
      "EvalSpec",
      "RunContext",
      "TriggerRateSpec",
      "claudeEvalDriver",
    ],
  },
  { from: "file", path: "src/harness-assert.ts", name: ["toBeatBaseline"] },
  { from: "file", path: "src/jest.ts", name: ["toBeatBaseline"] },
  { from: "file", path: "src/judge.ts", name: ["judge"] },
  { from: "file", path: "src/tool-intercept.ts", name: ["ToolIntercept"] },
  { from: "file", path: "src/vitest.mts", name: ["toBeatBaseline"] },
];
