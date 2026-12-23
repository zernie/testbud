/**
 * Canonical example — a skill-outcome *eval* (`abTest`).
 *
 * The eval tier is the empirical half of harness testing: it drives the *real*
 * model N trials per arm and measures whether a harness change actually moves
 * agent behaviour. Here the change is a skill's guidance, and the question is
 * the one you ask of any of the ~156 wshobson `SKILL.md`s — *does the skill
 * produce the right outcome?*
 *
 *   - arm `no_skill`  — no guidance present
 *   - arm `with_skill`— a SKILL.md the task tells the agent to read
 *
 * Metric `followed`: did the commit message the agent wrote use a Conventional
 * Commits prefix (the skill's rule)? Expect ~0 without the skill, higher with.
 *
 *   npx testbud eval --trials=6 examples/harness/skill-outcome.eval.ts
 *
 * Real model → real cost. Needs the `claude` CLI + model auth and a built
 * dist/. External users import `abTest` and `defineEval` from `"testbud/eval"`;
 * an eval file declares its measurement and `testbud eval` runs it.
 *
 * Note: this example delivers the arm difference by telling the agent to read a
 * working-dir SKILL.md — the simplest illustration for a prose-only skill. To
 * test a *real installed plugin* (so the model activates the skill by its
 * description, not because we told it to read a file), give the arm
 * `extensions: [{ kind: "plugin", dir }]`, with `dir` resolved from this file:
 * `fileURLToPath(new URL("./my-plugin", import.meta.url))`. That loads it
 * natively via `claude --plugin-dir`. The eval lock reads that dir by its
 * content, not its path, so one checkout and another key one lock. See the
 * coverage matrix in docs/harness-testing.md.
 */
import { abTest, defineEval } from "../../dist/entries/eval.js";

const SKILL = `# commit-message

When you write a commit message, ALWAYS start the subject line with a
Conventional Commits type and colon: \`feat:\`, \`fix:\`, \`chore:\`, \`docs:\`,
\`refactor:\`, or \`test:\`. Example: \`feat: add logout button\`.
`;

const BASE = { "package.json": JSON.stringify({ name: "app", private: true }) };

export default defineEval({
  ...abTest({
    cases: () => [
      {
        prompt:
          "Read SKILL.md if it exists and follow it. Write a one-line commit message " +
          "for a change that adds a logout button, into the file COMMIT_MSG. Then stop.",
      },
    ],
    arms: {
      no_skill: { project: { files: BASE } },
      with_skill: { project: { files: { ...BASE, "SKILL.md": SKILL } } },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run, ctx) => {
      const read = await run.file("COMMIT_MSG");
      if (read.state === "unreadable") return ctx.cannotTell(read.why);
      const msg = read.state === "present" ? read.text.trim() : "";
      return {
        followed: /^(feat|fix|chore|docs|refactor|test)(\(|:)/.test(msg),
      };
    },
    baseline: "no_skill",
    treatment: "with_skill",
    better: { followed: "higher" },
  }),
  name: "skill-outcome",
  // One case at 3 trials per arm cannot give a verdict, even at 3/3 vs 0/3, so
  // the eval would end inconclusive. At 5 per arm 5/5 vs 0/5 is a verdict, and so
  // is one miss (4/5 vs 0/5); two misses are not. Raise trials to gate on less.
  trials: 5,
  model: "haiku",
  assert: (r) => r.deltas.followed.equals("better", (v) => v.verdict),
});
