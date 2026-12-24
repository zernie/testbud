/**
 * Dogfood — the CHEAP firing-only path: `experimental_skillFired` + `stubSkillBodies`.
 *
 * The sibling `skill-quality.eval.ts` keeps each skill BODY because it grades
 * the suggestion (`ctx.judge`) — quality needs the body to run. This eval asks the
 * narrower, far cheaper question: does the `strengthen` skill reliably FIRE on a
 * strengthen request? Firing is a property of the frontmatter (name +
 * description), decided BEFORE the body loads — so `stubSkillBodies: true`
 * replaces each body with a no-op and the run stops AT selection instead of
 * executing the whole multi-step procedure.
 *
 * Measured on this repo's real skill: firing is identical (rate 1 either way),
 * but the stubbed run finished in ~49s vs ~889s full-body — an ~18x saving for
 * the SAME verdict. Stub when you're checking firing; DON'T stub when a
 * judged quality score needs the body (there'd be nothing to grade).
 *
 *   npx testbud eval examples/harness/dogfood/skill-firing-cheap.eval.ts
 *
 * Real model → real cost. Needs the `claude` CLI + model auth + a built dist/.
 * Write-don't-run in a keyless env; this is the artifact that runs where a key is.
 */
import { defineEval } from "../../../dist/entries/eval.js";
import {
  experimental_skillFired,
  rate,
  summary,
  usage,
} from "../../../dist/entries/eval/score.js";
import { fileURLToPath } from "node:url";

// The testbud plugin root (holds .claude-plugin/) — its skills activate natively.
const pluginDir = fileURLToPath(new URL("../../../", import.meta.url));

export default defineEval({
  cases: () => [
    {
      prompt:
        "Strengthen the testbud rules in my CLAUDE.md spec: scan the guidance() rules and find existing linter rules that could back them as enforce(). Use the right skill for this.",
    },
  ],
  trials: 5,
  model: "sonnet", // measure on the model your users actually run
  env: { kind: "local", inherit: "none" }, // a throwaway HOME and a scrubbed environment
  task: (c) => ({
    prompt: c.prompt,
    extensions: [{ kind: "plugin", dir: pluginDir }],
    stubSkillBodies: true, // measure SELECTION only — bodies stubbed, ~18x cheaper
  }),
  score: experimental_skillFired("strengthen"), // the right skill fired
  report: summary({ fired: rate(), usage: usage() }),
  // Gate: the skill fires reliably, and a stubbed firing run stays fast (no
  // procedure runs), read as the mean duration over the scored runs.
  assert: (r) => [
    r.fired.atLeast(0.8, (v) => v.rate),
    r.usage.duration.atMost(180_000, (v) => v.mean),
  ],
});
