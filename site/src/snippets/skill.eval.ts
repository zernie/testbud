import { abTest, defineEval } from "testbud/eval";
import { wroteTestFirst } from "./score";

// Does the TDD skill change the work?
export default defineEval({
  ...abTest({
    // 5 tasks. None mentions tests.
    cases: () => [
      { prompt: "Add debounce(fn, ms) in src/timing.js." },
      { prompt: "Add slugify(title) to src/text.js." },
      // ...3 more
    ],
    arms: {
      without: {},
      with: {
        extensions: [{ kind: "skills", dir: "./skills" }],
      },
    },
    task: (c) => ({
      prompt: c.prompt,
      project: { dir: "./app" },
    }),
    // Your check, on what Claude did.
    score: (run) => ({ testFirst: wroteTestFirst(run) }),
    baseline: "without",
    treatment: "with",
    better: { testFirst: "higher" },
  }),
  trials: 2,
});
