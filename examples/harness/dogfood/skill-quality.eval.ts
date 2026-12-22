/**
 * Dogfood — the SCORED check evaluator on testbud's OWN `strengthen` skill.
 *
 * Scores three facts on each run, as one record: does the skill FIRE
 * (`experimental_skillFired`), is its suggestion actually GOOD (`ctx.judge`,
 * model-graded, billed with the eval), and is the run CHEAP (its reported cost)? Each field becomes a
 * rate with its Wilson interval, and `assert` gates them. This is the
 * promptfoo-class scored path, dogfooded.
 *
 *   npx testbud eval examples/harness/dogfood/skill-quality.eval.ts
 *
 * Real model → real cost. Needs the `claude` CLI + model auth + a built dist/.
 * Write-don't-run in a keyless env; this is the artifact that runs where a key is.
 */
import {
  aggregator,
  defineEval,
  type Samples,
} from "../../../dist/entries/eval.js";
import {
  experimental_skillFired,
  rate,
  summary,
} from "../../../dist/entries/eval/score.js";
import { fileURLToPath } from "node:url";

// The testbud plugin root (holds .claude-plugin/) — its skills activate natively.
const pluginDir = fileURLToPath(new URL("../../../", import.meta.url));

const fired = experimental_skillFired("testbud:strengthen");
const RUBRIC =
  "1 if the response names a REAL linter rule (e.g. eslint/no-console, ruff/T201) that would enforce the 'no console.log' guidance; 0 if it's vague or invents a rule";

// One rate over one field of the record score.
const rateOf = <K extends string>(field: K) =>
  aggregator(
    { id: `dogfood:rateOf.${field}` },
    (samples: Samples<unknown, Record<K, boolean>>, info) =>
      rate()(
        samples.map((v) => v[field]),
        info,
      ),
  );

export default defineEval({
  cases: () => [
    {
      prompt:
        "Strengthen the guidance rules in my CLAUDE.md spec — find a real linter rule that could enforce each, instead of leaving it as prose.",
    },
  ],
  trials: 3,
  model: "sonnet", // measure on the model your users actually run
  env: { kind: "local", inherit: "none" }, // a throwaway HOME and a scrubbed environment
  task: (c) => ({
    prompt: c.prompt,
    plugin: pluginDir,
    // A repo whose CLAUDE.md spec has a guidance() rule that a linter could enforce.
    project: {
      files: {
        "CLAUDE.md.spec.ts": `import { instructionFile, guidance } from "testbud/spec";
  export default instructionFile({ rules: {
    "no-console": guidance("Don't leave console.log calls in committed code."),
  } });`,
      },
    },
  }),
  score: async (run, ctx) => {
    const fire = await fired(run, ctx);
    // not a boolean: the harness cannot see skills fire, so the run is cannot tell
    if (typeof fire !== "boolean") return fire;
    const cost = run.usage.costUsd;
    if (cost.state !== "reported")
      return ctx.cannotTell("why" in cost ? cost.why : cost.state);
    // A judge with no verdict makes the run cannot tell, never a 0.
    const judged = await ctx.judge({
      output: run.output,
      rubric: RUBRIC,
      threshold: 0.6,
    });
    return {
      fired: fire, // the right skill fired
      realRule: judged.pass,
      cheap: cost.value <= 0.1, // the run stayed cheap
    };
  },
  report: summary({
    fired: rateOf("fired"),
    realRule: rateOf("realRule"),
    cheap: rateOf("cheap"),
  }),
  // Gate: every fact holds at least 60% of the time.
  assert: (r) => [
    r.fired.atLeast(0.6, (v) => v.rate),
    r.realRule.atLeast(0.6, (v) => v.rate),
    r.cheap.atLeast(0.6, (v) => v.rate),
  ],
});
