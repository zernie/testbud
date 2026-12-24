/**
 * Canonical example — a skill *selection-collision* eval
 * (`defineEval({ ...experimental_selectionMatrix({ extensions, prompts }) })`).
 *
 * Per-skill trigger-rate asks each skill in ISOLATION. It can't see the failure
 * that actually breaks a MULTI-skill plugin: one skill hijacking a SIBLING's
 * prompt. The selection matrix installs the whole plugin, runs each skill's
 * own prompts against the entire set, and records WHICH skill fired — a matrix
 * whose diagonal is recall and whose off-diagonal mass is collision. The claims
 * in `assert` gate it: fail the build when a sibling steals the prompt.
 *
 *   npx testbud eval examples/harness/skill-selection-collision.eval.ts
 *
 * Skills are named by their folder, on every harness; `<plugin>:<skill>` where
 * two of the set share a name. The battery runs on the harness's battery model
 * (Sonnet on Claude Code) unless the eval names a `model`. Real model
 * → real cost; needs `claude` + auth + a built dist/.
 */
import {
  defineEval,
  experimental_selectionMatrix,
} from "../../dist/entries/eval.js";
import { fileURLToPath } from "node:url";

// A real, pinned vendored plugin with several skills — the case collisions matter.
const dir = fileURLToPath(
  new URL("../../test/dogfood/superpowers@6fd4507", import.meta.url),
);

export default defineEval({
  ...experimental_selectionMatrix({
    extensions: [{ kind: "plugin", dir }],
    prompts: {
      "systematic-debugging": [
        "The checkout test started failing after the last merge; find out why.",
        "Requests to /api/orders hang about one time in ten. What is going on?",
      ],
      "test-driven-development": [
        "Add an `isEven(n)` function to utils.js — write it test-first.",
        "Implement a stack class in stack.js. Use TDD.",
      ],
    },
  }),
  trials: 1,
  // Gate: no skill may hijack a sibling's prompt more than 20% of the time.
  assert: (r) => r.collision.every((c) => c.atMost(0.2, (v) => v.rate)),
});
