import { defineEval, triggerRate } from "testbud/eval";

// Asked for test-first work, does
// the model pick the TDD skill?
export default defineEval({
  ...triggerRate({
    plugin: "./plugins/superpowers",
    skill: "superpowers:test-driven-development",
    // Ten phrasings of one request.
    prompts: [
      "Fix the off-by-one in paginate(); add a regression test first.",
      "Add retry-with-backoff to the API client, tests leading.",
      // ...8 more
    ],
  }),
  trials: 3,
});
