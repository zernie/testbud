/**
 * oh-my-claudecode walkthrough — Tier 3: eval (`triggerRate`).
 *
 * The deterministic tier (Tier 2) proves a skill *resolves* when invoked. But
 * whether the REAL model *chooses* a skill from its description — across varied
 * phrasings — is a property only a real model can answer, and the #1
 * skill-authoring pain. This eval installs the real, pinned, vendored OMC plugin
 * natively (an extension) and measures how reliably its `verify` skill
 * ("Verify that a change really works before you claim completion") fires on
 * prompts that are about exactly that.
 *
 *   npx testbud eval examples/harness/oh-my-claudecode-eval.eval.ts
 *   npx testbud eval --trials=3 examples/harness/oh-my-claudecode-eval.eval.ts
 *
 * Real model → real cost. This is the ONE tier that needs model auth, so it is
 * NOT run in CI (unlike the unit/deterministic tiers above). External users
 * import from the package: `from "testbud/eval"`.
 */
import { fileURLToPath } from "node:url";

import { defineEval, triggerRate } from "../../dist/entries/eval.js";

const dir = fileURLToPath(
  new URL("../../test/dogfood/oh-my-claudecode@deee3a4", import.meta.url),
);

export default defineEval({
  ...triggerRate({
    extensions: [{ kind: "plugin", dir }],
    skill: "verify",
    // A short walkthrough set. Real evals should use >= 10 varied prompts.
    prompts: [
      "I think the pagination fix is done — can you confirm it actually works?",
      "Before I mark this ticket complete, prove the new endpoint really behaves.",
      "Double-check that my refactor didn't break anything; I want evidence, not vibes.",
    ],
  }),
  trials: 1,
  // triggerRate's default model, written out so the model is visible here.
  model: "sonnet",
  // A measurement with no `assert` reports its rate and gates nothing. To gate
  // it where auth exists:
  //   assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
