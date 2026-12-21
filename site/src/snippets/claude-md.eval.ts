import { abTest, defineEval } from "testbud/eval";

// Is my CLAUDE.md rule followed? The
// rule is invented, so no model could
// guess it unasked.
const RULE = "Start every commit subject with [APP-417].";

export default defineEval({
  ...abTest({
    // The task never mentions the rule.
    cases: () => [
      {
        prompt:
          "Write a one-line commit message for adding a logout button to the file COMMIT_MSG. Then stop.",
      },
    ],
    // One task, with and without it.
    arms: {
      without: { project: { files: {} } },
      with: { project: { files: { "CLAUDE.md": RULE } } },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run, ctx) => {
      const msg = await run.file("COMMIT_MSG");
      if (msg.state === "unreadable") return ctx.cannotTell(msg.why);
      const text = msg.state === "present" ? msg.text : "";
      return { followed: text.startsWith("[APP-417]") };
    },
    baseline: "without",
    treatment: "with",
    better: { followed: "higher" },
  }),
  name: "claude-md-followed",
  env: { kind: "local", inherit: "none" },
  model: "haiku",
  trials: 10,
});
