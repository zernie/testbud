/**
 * The testbud equivalent of a promptfoo skill test — run on your Claude
 * subscription instead of the metered API. See docs/evals.md#coming-from-promptfoo.
 *
 * The promptfoo test this mirrors:
 *
 *   providers: [anthropic:messages:claude-sonnet-4]     # metered API, billed/token
 *   prompts:   ["Summarize {{doc}} in one sentence."]
 *   tests:
 *     - vars: { doc: "…" }
 *       assert:
 *         - { type: icontains,  value: "invoice" }
 *         - { type: llm-rubric, value: "A single, accurate one-sentence summary", threshold: 0.7 }
 *         - { type: cost,       threshold: 0.01 }
 *
 * Each assert becomes a field of the score; the provider becomes `model` on the sub.
 *
 *   npx testbud eval examples/harness/from-promptfoo.eval.ts   # needs claude + model auth
 *
 * Real model → real work (but $0 beyond your subscription, apiKeySource "none").
 * External users import from the package: `defineEval` and `aggregator` from
 * `"testbud/eval"`, `rate` and `summary` from `"testbud/eval/score"`. The
 * llm-rubric is `ctx.judge`, the scorer's own judge: billed with the eval and
 * held inside `maxCostUsd`.
 *
 *   npx testbud eval examples/harness/from-promptfoo.eval.ts
 */
import {
  aggregator,
  defineEval,
  type Samples,
} from "../../dist/entries/eval.js";
import { rate, summary } from "../../dist/entries/eval/score.js";

// One rate per field of the record score.
const rateOf = <K extends string>(field: K) =>
  aggregator(
    { id: `summary:rateOf.${field}` },
    (samples: Samples<unknown, Record<K, boolean>>, info) =>
      rate()(
        samples.map((v) => v[field]),
        info,
      ),
  );

// The testbud counterpart of a promptfooconfig.yaml: this file DESCRIBES the
// eval and `testbud eval` runs it. Like the YAML — and unlike a script that
// calls the runner at the top — reading this file cannot spend anything.
export default defineEval({
  name: "summary: one accurate sentence, mentions the invoice, cheap",
  cases: () => [
    {
      // Reply with the sentence as the final answer: the scorer reads the
      // agent's RESPONSE text (run.output), as promptfoo scores the completion.
      prompt:
        "Summarize in.txt in ONE sentence. Reply with only that sentence, then stop.",
      files: {
        "in.txt":
          "Invoice #4102 from Acme totals $980, due 2026-08-01, net-30 terms.",
      },
    },
  ],
  trials: 5,
  model: "sonnet",
  task: (c) => ({ prompt: c.prompt, project: { files: c.files } }),
  score: async (run, ctx) => {
    const cost = run.usage.costUsd;
    // a harness that reported no cost is "cannot tell", never a free run
    if (cost.state !== "reported")
      return ctx.cannotTell("why" in cost ? cost.why : cost.state);
    // promptfoo: llm-rubric. A judge with no verdict makes the run cannot tell.
    const judged = await ctx.judge({
      output: run.output,
      rubric: "A single, accurate one-sentence summary",
      threshold: 0.7,
    });
    return {
      invoice: /invoice/i.test(run.output), // promptfoo: icontains "invoice"
      summary: judged.pass,
      cheap: cost.value <= 0.01, // promptfoo: cost threshold
    };
  },
  report: summary({
    invoice: rateOf("invoice"),
    summary: rateOf("summary"),
    cheap: rateOf("cheap"),
  }),
  // promptfoo passes/fails a run; testbud reports a RATE across trials and
  // claims over each one (the scored equivalent of `assert`).
  assert: (r) => [
    r.invoice.atLeast(0.8, (v) => v.rate),
    r.summary.atLeast(0.8, (v) => v.rate),
    r.cheap.atLeast(0.8, (v) => v.rate),
  ],
});
