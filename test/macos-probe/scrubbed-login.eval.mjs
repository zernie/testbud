// .mjs, not .ts: `testbud eval` on the macOS probe runner loads it with plain Node 22, and every
// eval in this repo imports the built `dist/` the same way.
/**
 * A scrubbed local run reaches the model (testbud#922). Run by the macOS probe workflow on
 * dispatch, never by push or PR CI: it is one paid trial on the cheapest model.
 *
 *   node dist/cli.js eval test/macos-probe/scrubbed-login.eval.mjs
 *
 * With a login route the scrubbed run keeps (`ANTHROPIC_API_KEY` here), the macOS preflight lets
 * it through and the one trial answers. Without one, the preflight stops the run before trial 1
 * with the `claude setup-token` cure, so the assert below is never reached.
 */
import { aggregator, defineEval } from "../../dist/entries/eval.js";
import { rate, summary } from "../../dist/entries/eval/score.js";

const WORD = "TESTBUD-PONG";

// One rate over one field of the record score.
const rateOf = (field) =>
  aggregator({ id: `probe:rateOf.${field}` }, (samples, info) =>
    rate()(
      samples.map((v) => v[field]),
      info,
    ),
  );

export default defineEval({
  name: "macos-probe: a scrubbed local run logs in and reaches the model",
  cases: () => [
    {
      prompt: `Reply with exactly the word ${WORD} and nothing else. Do not use any tool.`,
    },
  ],
  trials: 1,
  model: "haiku",
  env: { kind: "local", inherit: "none" },
  task: (c) => ({ prompt: c.prompt }),
  score: (run, ctx) => {
    const tokens = run.usage.tokens;
    if (tokens.state !== "reported") return ctx.cannotTell(tokens.why);
    return {
      // Guards: output tokens are billed only for a model reply; "Not logged in" ends with none.
      replied: tokens.value.output > 0,
      // Guards: the reply carries the word, so the tokens came from this task's answer.
      answered: run.output.includes(WORD),
    };
  },
  report: summary({ replied: rateOf("replied"), answered: rateOf("answered") }),
  // The one trial must both reply and answer: a rate of 1 on each.
  assert: (r) => [
    r.replied.atLeast(1, (v) => v.rate),
    r.answered.atLeast(1, (v) => v.rate),
  ],
});
