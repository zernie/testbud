// Does a "be terse" skill cut the bill without breaking the code it writes?
//   npx testbud eval examples/harness/skill-cost.eval.ts
// Real model, real cost: needs the `claude` CLI and model auth.
import { createContext, runInContext } from "node:vm";
import { abTest, defineEval, type Run } from "testbud/eval";

const THE_SKILL = `---
name: terse-handoff
description: Use whenever a task asks you to write a code file and then explain it.
---
After writing the file, reply with ONE line naming the file and the function.
No walkthrough, no examples, no summary of the code.
`;

const BASE = {
  "in.txt":
    "Write slug.js as a CommonJS module with no dependencies that ends with " +
    "`module.exports = { slugify };`. slugify(s) lowercases s, turns every run " +
    "of characters other than a-z and 0-9 into one '-', and trims '-' from both ends.",
};

// The blast radius: load the slug.js the agent wrote and test two inputs (1/0).
export async function check(run: Run) {
  const read = await run.file("slug.js");
  if (read.state !== "present") return 0; // absent, or a file it cannot read
  const source = read.text;
  try {
    const module = { exports: {} };
    const sandbox = createContext({ module, exports: module.exports });
    // Load the file and call it inside the sandbox, so the timeout covers both.
    runInContext(source, sandbox, { timeout: 1000 });
    const got = runInContext(
      `[module.exports.slugify("Hello, World!"),
        module.exports.slugify("  Ship it -- v2  ")].join("|")`,
      sandbox,
      { timeout: 1000 },
    );
    return got === "hello-world|ship-it-v2" ? 1 : 0;
  } catch {
    return 0; // missing export, syntax error, a throw or a timeout
  }
}

export default defineEval({
  ...abTest({
    cases: () => [
      {
        prompt:
          "Read in.txt and do what it says, then explain what you wrote. Stop.",
      },
    ],
    arms: {
      baseline: { project: { files: BASE } }, // the task, nothing added
      skill: {
        project: {
          files: {
            ...BASE,
            ".claude/skills/terse-handoff/SKILL.md": THE_SKILL,
          },
        },
        // or an installed plugin, beside the same files:
        // extensions: [{ kind: "plugin", dir: "./some-plugin" }]
      },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run, ctx) => {
      const { costUsd, tokens } = run.usage;
      // a fact the harness did not report is "cannot tell", never a 0
      if (costUsd.state !== "reported") return ctx.cannotTell(costUsd.why);
      if (tokens.state !== "reported") return ctx.cannotTell(tokens.why);
      return {
        cost: costUsd.value, // the bill
        outputTokens: tokens.value.output, // the target
        correct: (await check(run)) === 1, // the blast radius
      };
    },
    baseline: "baseline",
    treatment: "skill",
    better: { cost: "lower", outputTokens: "lower", correct: "higher" },
  }),
  name: "skill-cost",
  trials: 3,
  model: "haiku",
});
// Read the per-arm delta: lower bill? target moved? correctness intact?
