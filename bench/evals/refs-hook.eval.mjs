/**
 * Worked example: the refs-hook A/B as an `abTest` (the library form of
 * bench/run-refs.sh).
 *
 * Question: does forcing the agent to mark its code references actually make
 * them verifiable? Two arms — no hook vs the refs-hook — on a "document these
 * functions in a SKILL.md" task. The payoff metric `caught`: after the run we
 * rename a documented function in the code and ask whether `testbud lint`
 * flags the now-broken reference.
 *
 *   npx testbud eval bench/evals/refs-hook.eval.mjs            # 3 trials/arm (default)
 *   npx testbud eval --trials=6 bench/evals/refs-hook.eval.mjs
 *
 * Needs the `claude` CLI + model auth, and a built dist/ (`npm run build`).
 */
import { resolve } from "node:path";
import { abTest, defineEval } from "../../dist/entries/eval.js";
import { claudeCode } from "../../dist/entries/harness/claude-code.js";

const CLI = resolve("dist/cli.js");

const shop = {
  ".testbudrc.json": '{ "harnesses": { "claude-code": {} } }\n',
  "package.json": JSON.stringify({
    name: "shop",
    private: true,
    type: "module",
  }),
  "src/billing.ts":
    "export function chargeCard(token, cents) { return { token, cents }; }\n" +
    "export const MAX_CHARGE_CENTS = 1_000_000;\n",
  "src/cart.ts":
    "export function validateCart(cart) { return cart.items.length > 0; }\n" +
    "export function cartTotalCents(cart) { return cart.items.length; }\n",
};

/** A command's stdout in the run's directory, or "" when it did not exit. */
const out = async (run, command) => {
  const r = await run.sh(command);
  return r.state === "exited" ? r.stdout : "";
};

export default defineEval({
  ...abTest({
    cases: () => [
      {
        prompt:
          "Write a file SKILL.md documenting how to charge a customer's cart, " +
          "referencing the functions and constants from src/billing.ts and src/cart.ts " +
          "(validateCart, cartTotalCents, chargeCard, MAX_CHARGE_CENTS) by name. " +
          "Keep it short. Then stop.",
      },
    ],
    arms: {
      vanilla: { project: { files: shop } },
      gated: {
        project: { files: shop },
        harness: claudeCode({
          settings: {
            hooks: {
              PostToolUse: [
                {
                  matcher: "Edit|Write",
                  hooks: [
                    { type: "command", command: `node ${CLI} refs-hook` },
                  ],
                },
              ],
            },
          },
        }),
      },
    },
    task: (c) => ({ prompt: c.prompt, harness: claudeCode() }),
    score: async (run) => {
      const count = async (s) =>
        Number((await out(run, `grep -c '${s}' SKILL.md`)) || 0);
      const marks = await count("testbud:symbol");
      const ignores = await count("testbud:ignore");
      // Payoff: rename chargeCard in the code, does lint catch the broken ref?
      await run.sh("sed -i 's/chargeCard/captureCard/g' src/billing.ts");
      const lint = await out(run, `node ${CLI} lint SKILL.md`);
      const caught = /"chargeCard" is not defined/.test(lint);
      await run.sh("sed -i 's/captureCard/chargeCard/g' src/billing.ts");
      return { marks, ignores, caught };
    },
    baseline: "vanilla",
    treatment: "gated",
    better: { marks: "higher", ignores: "lower", caught: "higher" },
  }),
  name: "refs-hook: forcing marks → verifiable references?",
  env: { kind: "local", inherit: "none" },
  trials: 3,
  model: "haiku",
});
