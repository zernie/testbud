/**
 * Type-level constraint: an eval in the six-concept form (cases, trials, task,
 * score, report, assert) compiles in TypeScript with no annotation on any
 * piece: `score` gets the run and its case, `report` the samples of what
 * `score` returned, and `assert` the report `report` built.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import {
  abTest,
  defineEval,
  experimental_selectionMatrix,
  joinArm,
  paid_runEval,
  triggerRate,
  type AbArm,
  type AgentSetup,
  type RunRequest,
} from "../../dist/entries/eval.js";
import { claudeCode } from "../../dist/entries/harness/claude-code.js";
import { codex } from "../../dist/entries/harness/codex.js";
import {
  over,
  rate as rateOf,
  summary,
} from "../../dist/entries/eval/score.js";
import { stat } from "../../dist/core/eval-kit/stat-build.js";
import type { Stat } from "../../dist/core/eval-kit/stat.js";

const rate = stat<number, number, { readonly want: string }>(
  { id: "t:rate" },
  (xs) => xs.filter((x) => x.value === 1).length / xs.length,
);

// Every piece is typed from the others: no annotation, no cast.
const kit = defineEval({
  cases: () => [{ want: "yes" }],
  trials: 3,
  task: (c) => ({ prompt: `say ${c.want}` }),
  score: (run, ctx) =>
    run.output.includes(ctx.case.want) ? 1 : ctx.cannotTell("no reply"),
  report: (s, i) => ({ rate: rate(s, i) }),
  assert: (r) => r.rate.atLeast(0.9),
});

// The programmatic door takes the new form too.
void paid_runEval(kit);

defineEval({
  cases: () => [{ want: "yes" }],
  trials: 1,
  task: (c) => ({ prompt: c.want }),
  score: (run) => (run.turns.state === "reported" ? 1 : 0),
  report: (s, i) => ({ rate: rate(s, i) }),
  // @ts-expect-error -- the report has no `recall`: assert reads what report built.
  assert: (r) => r.recall.atLeast(0.9),
});

// One line, so TypeScript 5 (the call) and 7 (the field) report it where the directive is.
// prettier-ignore
// @ts-expect-error -- `trials` is required: an eval says how often it repeats.
defineEval({ cases: () => [{ want: "yes" }], task: (c: { readonly want: string }) => ({ prompt: c.want }), score: () => 1, report: () => ({}) });

// One line, so TypeScript 5 (the call) and 7 (the field) report it where the directive is.
// prettier-ignore
// @ts-expect-error -- a task returns a run request, and `prompt` is a string.
defineEval({ cases: () => [{ want: "yes" }], trials: 1, task: () => ({ prompt: 1 }), score: () => 1, report: () => ({}) });

// One line, so TypeScript 5 (the call) and 7 (the field) report it where the directive is.
// prettier-ignore
// @ts-expect-error -- one eval is one form: a measurement key beside the pieces is refused.
defineEval({ cases: () => [{ want: "yes" }], trials: 1, task: (c: { readonly want: string }) => ({ prompt: c.want }), score: () => 1, report: () => ({}), measureTriggerRate: { prompts: [], fired: () => true } });

// A report field that may be absent (`Partial`, `?:`) is still on the view:
// a gate addresses it.
defineEval({
  cases: () => [{ want: "yes" }],
  trials: 1,
  task: (c) => ({ prompt: c.want }),
  score: () => 1,
  report: (s, i): { readonly rate?: ReturnType<typeof rate> } => ({
    rate: rate(s, i),
  }),
  assert: (r) => r.rate.atLeast(0.9),
});

// Guards: any case type that can hold plain data compiles. The lock hashes
// every case, and the plan refuses a value it cannot hash (a function, a Date,
// a Map, a bigint) by its path before any run (plan.test.ts), so the type
// rejects nothing valid: an interface, a regular expression, an optional field,
// a recursive JSON type, a record of unknowns, an unknown field, and a case
// type a generic helper passes through.
interface Prompted {
  readonly prompt: string;
  readonly tags?: readonly string[];
  readonly match: RegExp;
  readonly deep: { readonly n: number; readonly ok: boolean | null };
}
declare const prompted: readonly Prompted[];
defineEval({
  cases: () => prompted,
  trials: 1,
  task: (c) => ({ prompt: c.prompt }),
  score: () => 1,
  report: () => ({}),
});
defineEval({
  cases: () => ["a", "b"],
  trials: 1,
  task: (c) => ({ prompt: c }),
  score: () => 1,
  report: () => ({}),
});
type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [k: string]: Json };
interface Expecting {
  readonly prompt: string;
  readonly expected: Json;
  readonly meta: Record<string, unknown>;
  readonly extra: unknown;
}
declare const expecting: readonly Expecting[];
defineEval({
  cases: () => expecting,
  trials: 1,
  task: (c) => ({ prompt: c.prompt }),
  score: () => 1,
  report: () => ({}),
});
export function promptsEval<C extends { readonly p: string }>(
  cases: readonly C[],
) {
  return defineEval({
    cases: () => cases,
    trials: 1,
    task: (c) => ({ prompt: c.p }),
    score: () => 1,
    report: () => ({}),
  });
}

// Guards: over() reads one field of a record score, by a name and type it has.
const record = {
  cases: () => [{ q: "x" }],
  trials: 1,
  task: (c: { readonly q: string }) => ({ prompt: c.q }),
  score: () => ({ solved: true, cost: 1 }),
};
defineEval({
  ...record,
  report: summary({ solved: over("solved", rateOf()) }),
  assert: (r) => r.solved.atLeast(0.5, (v) => v.rate),
});
// @ts-expect-error a misspelt field
defineEval({
  ...record,
  report: summary({ solved: over("slved", rateOf()) }),
});
// @ts-expect-error a rate over a number
defineEval({
  ...record,
  report: summary({ cost: over("cost", rateOf()) }),
});

// Guards: a battery's armed cases infer through defineEval (abTest).
defineEval({
  ...abTest({
    cases: () => [{ q: "fix it" }],
    task: (c) => ({ prompt: c.q }),
    score: () => ({ solved: true }),
    arms: { base: {}, tuned: { effort: "high" } },
    baseline: "base",
    treatment: "tuned",
    better: { solved: "higher" },
  }),
  trials: 1,
});

// Guards: with() hands the selector one typed value per statistic, in order.
declare const cost: Stat<{ readonly mean: number }>;
declare const share: Stat<{ readonly rate: number }>;
declare const count: Stat<number>;
cost.with(share).atMost(1, (c, s) => c.mean / s.rate);
cost.with(share, count).atLeast(1, (c, s, n) => c.mean + s.rate + n);
cost
  .with(...[cost, cost])
  .atMost(1, (first, ...rest) => first.mean + rest.length);
// @ts-expect-error a misspelt field
cost.with(share).atMost(1, (c, s) => c.meen / s.rate);
// @ts-expect-error the values come in the order of the statistics
cost.with(share).atMost(1, (s, c) => c.mean / s.rate);
// @ts-expect-error a selector is a function, not a field name
cost.with(share).atMost(1, "mean");
// @ts-expect-error several statistics need a selector
count.with(count).atMost(1);

// Guards: one set of words describes a run, wherever a run is described.
const setup = {
  harness: claudeCode({ allowedTools: ["Read"], permissionMode: "plan" }),
  project: { dir: ".", includeIgnored: ["dist"], overlay: { "a.txt": "x" } },
  extensions: [{ kind: "plugin", dir: "./p" }],
  timeoutMs: 1000,
  sandbox: "strict",
  model: "m",
  effort: "low",
} satisfies AgentSetup;
const asked: RunRequest = { prompt: "p", ...setup };
const arm: AbArm = setup;
const joined: RunRequest = joinArm(asked, arm, "tuned");
void joined;
triggerRate({ skill: "greet", prompts: ["hi"], ...setup });
experimental_selectionMatrix({
  prompts: { a: ["one"], b: ["two"] },
  ...setup,
});

const wrongSetups: readonly AgentSetup[] = [
  // @ts-expect-error -- a harness is made by its adapter's function, never written by hand.
  { harness: { name: "codex" } },
  // @ts-expect-error -- a project says what it is: `{ dir }` or `{ files }`.
  { project: "." },
  // @ts-expect-error -- a project is one of the two shapes, never both.
  { project: { dir: ".", files: {} } },
  // @ts-expect-error -- an extension's kind is a word of ours or `<vendor>:<name>`.
  { extensions: [{ kind: "plugins", dir: "." }] },
  // @ts-expect-error -- the harness's own option is in its value.
  { allowedTools: ["Read"] },
  // @ts-expect-error -- a plugin is an extension.
  { plugin: "./p" },
];
void wrongSetups;
// @ts-expect-error -- Codex has no tool list, so its value takes none.
codex({ allowedTools: ["Read"] });
// @ts-expect-error -- the prompt is the case's, never an arm's.
const promptArm: AbArm = { prompt: "p" };
void promptArm;
