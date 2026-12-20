/**
 * Type-level constraint: an eval in the six-concept form (cases, trials, task,
 * score, report, assert) compiles in TypeScript with no annotation on any
 * piece: `score` gets the run and its case, `report` the samples of what
 * `score` returned, and `assert` the report `report` built. The old forms keep
 * their own contextual types (`eval-definition.ts`).
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import { abTest, defineEval, paid_runEval } from "../../dist/entries/eval.js";
import { stat } from "../../dist/core/eval-kit/stat-build.js";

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

// Guards: a case is plain data, because the lock hashes every case. A case
// type the plan would refuse at run time is a type error first; an interface
// passes as well as an alias, and so do regular expressions, optional fields
// and nested lists.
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

// One line each, so TypeScript 5 (the call) and 7 (the field) report it where the directive is.
// prettier-ignore
// @ts-expect-error -- a Date in a case is not data a lock can hash.
defineEval({ cases: () => [{ at: new Date(0) }], trials: 1, task: () => ({ prompt: "p" }), score: () => 1, report: () => ({}) });
// prettier-ignore
// @ts-expect-error -- a function in a case is not data.
defineEval({ cases: () => [{ f: () => 1 }], trials: 1, task: () => ({ prompt: "p" }), score: () => 1, report: () => ({}) });
// prettier-ignore
// @ts-expect-error -- a Map in a case is not data.
defineEval({ cases: () => [{ m: new Map<string, number>() }], trials: 1, task: () => ({ prompt: "p" }), score: () => 1, report: () => ({}) });
// prettier-ignore
// @ts-expect-error -- a Promise in a case is not data: load it with a top-level await.
defineEval({ cases: () => [{ p: Promise.resolve(1) }], trials: 1, task: () => ({ prompt: "p" }), score: () => 1, report: () => ({}) });

// Guards: the constraint infers through a battery: abTest's armed cases are data.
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
