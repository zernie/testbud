/**
 * Canonical example — a skill *trigger-rate* eval (`triggerRate`).
 *
 * A skill's value is its description firing on the right task — the #1 documented
 * skill-authoring pain. Wiring (does the Skill tool resolve it) is the
 * deterministic tier's job; whether the *real model chooses* the skill across
 * varied phrasings is a property only the model can answer. `triggerRate`
 * installs a plugin natively (an extension), stubs every skill body so a run stops
 * at selection, runs each prompt, and reports how often the skill fired.
 *
 *   npx testbud eval examples/harness/skill-trigger-rate.eval.mjs
 *   npx testbud eval --trials=2 examples/harness/skill-trigger-rate.eval.mjs
 *
 * Real model → real cost. Needs the `claude` CLI + model auth and a built dist/.
 * External users import `defineEval` and `triggerRate` from `"testbud/eval"`.
 * An eval file declares its measurement; `testbud eval` runs it.
 */
import { defineEval, triggerRate } from "../../dist/entries/eval.js";
import { fileURLToPath } from "node:url";

// A real, pinned vendored plugin (no clone at test time). Its TDD skill should
// activate when a task is about writing/changing code with tests.
const dir = fileURLToPath(
  new URL("../../test/dogfood/superpowers@6fd4507", import.meta.url),
);

export default defineEval({
  ...triggerRate({
    extensions: [{ kind: "plugin", dir }],
    skill: "test-driven-development",
    // Aim for >= 10 varied phrasings: one prompt's rate is not the skill's.
    prompts: [
      "Add an `isEven(n)` function to utils.js — write it test-first.",
      "Implement a stack class in stack.js. Use TDD.",
      "Fix the off-by-one in paginate(); add a regression test first.",
      "Build a small LRU cache, driving it with failing tests first.",
      "Add a `slugify` helper — red/green/refactor please.",
      "Write a rate limiter; start from the tests and work outward.",
      "Implement currency rounding with a test-first approach.",
      "Add retry-with-backoff to the API client, tests leading.",
      "Create a debounce utility; specify behaviour as tests first.",
      "Parse ISO durations into seconds — write the spec before the code.",
    ],
  }),
  // Named, so `testbud eval --update` writes a committed lock.
  name: "superpowers-tdd-trigger-rate",
  trials: 3,
  // A trigger-rate eval is a measurement, not a hard gate by default: with no
  // `assert` it prints its rate and exits 0. To gate it in CI:
  //   assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
