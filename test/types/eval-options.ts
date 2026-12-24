/**
 * Type-level constraint: every member of the option types `testbud/eval` does
 * not export. No entry names them, so the add-only gate over `api-surface/`
 * cannot see a member removed or narrowed; this file is what does. Each value
 * is `Required<…>` of its type, so a member that is gone, one that no longer
 * takes what it took, and one added without a line here each fail to compile.
 * Widening a member stays free, which is why the types are not exported.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 */
import type {
  AgentSetup,
  EvalEnv,
  EvalHome,
  PieceMeta,
} from "../../dist/entries/eval.js";
import type { KitEvalInput } from "../../dist/entries/index.js";
import { claudeCode } from "../../dist/entries/harness/claude-code.js";
import { defineEval, scorer, stat } from "../../dist/entries/eval.js";
import type {
  EvalLockSettings,
  EvalServices,
  UnconfinedSh,
} from "../../dist/core/eval-kit/def.js";
import type { AbTestOptions } from "../../dist/core/eval-kit/ab-test.js";
import type { ClaimOptions } from "../../dist/core/eval-kit/claim.js";
import type { SkillsSetup } from "../../dist/core/eval-kit/samples.js";
import type { StatMeta } from "../../dist/core/eval-kit/stat-build.js";
import type { EvalTarget } from "../../dist/core/eval-kit/targets.js";
import type { TriggerRateOptions } from "../../dist/eval-trigger-rate.js";
import type { SelectionMatrixInput } from "../../dist/eval-selection-matrix.js";

/** The members a type adds to the setup every test takes, which is exported. */
type Own<T> = Required<Omit<T, keyof AgentSetup>>;

const passed = scorer({ id: "acme:passed" }, () => true);
const count = stat<boolean, number>(
  { id: "acme:count" },
  (scored) => scored.length,
);

const home: Required<EvalHome> = { kind: "files", files: { ".rc": "" } };
const lock: Required<EvalLockSettings> = { env: ["TZ"] };
const unconfinedSh: Required<UnconfinedSh> = { reason: "reads no secret" };
const services: Required<EvalServices> = { endpoints: ["localhost:5432"] };
const env: EvalEnv = { kind: "local", inherit: "none", home };

type Input = KitEvalInput<string, boolean, ReturnType<typeof count>>;

// Guards: every field `defineEval` takes today, each holding a value it takes
// today; `targets`, which stands in place of a model, is below.
export const everyField: Required<Omit<Input, "targets">> = {
  name: "demo",
  lock,
  cases: () => ["a"],
  trials: 3,
  model: "m",
  effort: "high",
  task: (c) => ({ prompt: c }),
  score: passed,
  report: count,
  assert: (r) => [r.atLeast(1)],
  missing: 0.1,
  skipIf: () => undefined,
  concurrency: 2,
  maxCostUsd: 1,
  env,
  sandbox: "strict",
  unconfinedSh,
  experimental_services: services,
};

// Guards: every member of a target, and that a definition takes targets by name.
const target: Required<EvalTarget> = {
  harness: claudeCode(),
  model: "m",
  effort: "high",
  sandbox: "strict",
};
export const onTargets = defineEval({
  cases: () => ["a"],
  trials: 1,
  task: (c) => ({ prompt: c }),
  score: passed,
  report: count,
  targets: { claude: target },
});

// Guards: the options of the A/B, trigger-rate and selection batteries.
export const ab: Required<
  AbTestOptions<string, "off" | "on", { ok: boolean }, "off">
> = {
  cases: () => ["a"],
  arms: { off: {}, on: {} },
  task: (c) => ({ prompt: c }),
  score: scorer({ id: "acme:ok" }, () => ({ ok: true })),
  baseline: "off",
  treatment: "on",
  better: { ok: "higher" },
  alpha: 0.05,
};
export const trigger: Own<TriggerRateOptions<"greet">> = {
  skill: "greet",
  prompts: ["hi"],
  irrelevant: ["bye"],
};
export const matrix: Own<SelectionMatrixInput<"greet">> = {
  prompts: { greet: ["hi"] },
};

// Guards: a piece's label and options, a statistic's `show`, a claim's options, a reader's setup.
const schema = {
  "~standard": {
    version: 1 as const,
    vendor: "acme",
    validate: (value: unknown) => ({ value }),
  },
};
export const piece: Required<Extract<PieceMeta, { readonly key: unknown }>> = {
  id: "acme:x",
  requires: ["skillFiring"],
  key: { min: 1 },
  schema,
};
export const statistic: StatMeta<number> = { id: "acme:n", show: String };
export const claim: Required<ClaimOptions> = { excluded: 1 };
export const setup: Required<SkillsSetup> = {
  project: { files: {} },
  extensions: [],
  experimental_workspace: { dir: "." },
};

// Guards: a user's own wrapper of `defineEval` still has a name for its argument.
export const withTrials = <C, V, R>(
  def: Omit<KitEvalInput<C, V, R>, "trials">,
) => defineEval({ ...def, trials: 5 });
