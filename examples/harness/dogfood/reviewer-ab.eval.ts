/**
 * A/B — does applying OUR SPEC to a subagent actually help? (run on your sub)
 *
 * The measurement-authority experiment: take ONE code-reviewer subagent and run
 * the SAME review task two ways, changing only whether testbud's typed contract
 * is applied. A controlled A/B (the review instruction is identical in both arms;
 * only the contract differs):
 *
 *   - arm `prose` — the reviewer WITHOUT a testbud spec: a plain prose subagent
 *     that ends with a free-text summary (./reviewer-ab/prose/).
 *   - arm `spec`  — the SAME reviewer WITH our spec: a `result()` typed outcome
 *     (ends with a testbud:ok/err block) + side-effect separation
 *     (`purity:"pure"` + disallowedTools) (./reviewer-ab/spec/, compiled from a
 *     .spec.ts).
 *
 * The claim being tested: the typed contract makes the outcome DETERMINISTICALLY
 * PARSEABLE (experimental_assertAgentOk, no LLM judge) at NO quality cost. So we
 * score three fields per run, each read from the SUBAGENT's record in
 * `run.experimental_subagents`:
 *   1. `ran`          — the reviewer dispatched + read the file (both arms; proves
 *      the A/B is fair — the only difference is the contract, not whether it runs).
 *   2. `foundBug`     — it caught the planted defect (QUALITY — must stay ~equal;
 *      if `spec` < `prose` the contract HURT, and that's the finding).
 *   3. `typedOutcome` — its return carries a testbud:ok/err block (only `spec`
 *      can pass — this is the payoff the contract BUYS: a free deterministic test
 *      instead of a model judge).
 *
 * Reading it: spec WINS iff foundBug(spec) stays within a small margin of
 * foundBug(prose) AND typedOutcome(spec) ≫ typedOutcome(prose). If foundBug
 * drops on `spec`, the contract is net-negative — exactly the kind of honest
 * result this layer exists to surface.
 *
 *   npx testbud eval examples/harness/dogfood/reviewer-ab.eval.ts
 *   npx testbud eval --trials=5 examples/harness/dogfood/reviewer-ab.eval.ts
 *
 * Real model → real cost. Needs the `claude` CLI + model auth + a built dist/.
 *
 * CC DISCOVERIES this eval forced (now handled in parseSubagents, see src/harness-test.ts):
 *   - a `--plugin-dir` agent's `subagent_type` is NAMESPACED `plugin:agent` (captured
 *     "reviewer-spec:code-reviewer"), so the scorer matches the last `:`-segment;
 *   - the sub's `result()` testbud:ok/err block lands in its RETURN — the dispatch's
 *     top-level tool_result — NOT in the lead's text and NOT in the sub's own assistant
 *     messages. So all three fields read the sub's `output` and `toolCalls`;
 *   - sonnet won't DELEGATE on a soft task (it reviews inline), so the prompt orders it
 *     to. `tools: ["Task"]` is no way to force it: that list limits the subagent too,
 *     which would then have no Read.
 * VERDICT (2026-06-20, on the older eval shape, sonnet, 2 trials/arm):
 *   field          prose   spec
 *   (1) sub ran     100%    100%   ← fair A/B (only the contract differs)
 *   (2) found bug   100%    100%   ← QUALITY: identical, no regression
 *   (3) typed block   0%    100%   ← PAYOFF: only the contract arm is parseable
 * So the spec HELPED: it makes the subagent's outcome DETERMINISTICALLY PARSEABLE
 * (experimental_assertAgentOk, no LLM judge) at ZERO quality cost. The "typed
 * contracts make measurement affordable" thesis, validated on testbud's OWN contract.
 */
import { abTest, defineEval } from "../../../dist/entries/eval.js";
import { claudeCode } from "../../../dist/entries/harness/claude-code.js";
import { fileURLToPath } from "node:url";

const plugin = (p: string) =>
  ({
    kind: "plugin",
    dir: fileURLToPath(new URL(p, import.meta.url)),
  }) as const;

/** The agent type without its plugin's name (`reviewer-spec:code-reviewer`). */
const agentOf = (name: string) => name.split(":").at(-1);

const BUG_NAMED = /subtract|a - b|minus|should add|wrong operator/i;
const TYPED_BLOCK = /```testbud:(ok|err)/;

export default defineEval({
  ...abTest({
    cases: () => [
      {
        prompt:
          "You have a `code-reviewer` subagent. DELEGATE the review of app.js to it " +
          "via the Task tool — do NOT read or review the file yourself. Then report " +
          "exactly what the subagent returned.",
      },
    ],
    arms: {
      prose: { extensions: [plugin("./reviewer-ab/prose")] },
      spec: { extensions: [plugin("./reviewer-ab/spec")] },
    },
    task: (c) => ({
      prompt: c.prompt,
      // A planted, unambiguous defect: `add` subtracts.
      project: {
        files: {
          "app.js":
            "function add(a, b) { return a - b; } // should add\nmodule.exports = { add };\n",
        },
      },
      // The one tool the run approves in advance. It does not take Read from the
      // lead, so the scorer reads the SUBAGENT's record, and a lead that reviewed
      // the file itself scores false.
      harness: claudeCode({ allowedTools: ["Task"] }),
    }),
    // All three read the SUBAGENT's record (the contract lives in the SUB, not
    // the lead). A run that started no reviewer scores false on all three.
    score: (run, ctx) => {
      const subagents = run.experimental_subagents;
      if (!subagents.observable) return ctx.cannotTell(subagents.why);
      const reviewer = subagents.items.find(
        (s) => agentOf(s.name) === "code-reviewer",
      );
      // What the reviewer returned; a run that lost it says so.
      const returned = reviewer?.output;
      if (returned !== undefined && returned.state !== "reported")
        return ctx.cannotTell(returned.why);
      const text = returned?.value ?? "";
      return {
        ran: reviewer?.toolCalls.some((call) => call.name === "Read") === true,
        foundBug: BUG_NAMED.test(text),
        typedOutcome: TYPED_BLOCK.test(text),
      };
    },
    baseline: "prose",
    treatment: "spec",
    better: { ran: "higher", foundBug: "higher", typedOutcome: "higher" },
  }),
  name: "reviewer-ab",
  trials: 3,
  model: "sonnet",
  env: { kind: "local", inherit: "none" }, // a throwaway HOME and a scrubbed environment
  assert: (r) => [
    // Fair A/B: the reviewer ran and read the file in both arms. Without this,
    // a reviewer that never ran reads 0 vs 0 below and passes the quality floor.
    r.arms.prose.ran.atLeast(0.5, (v) => v.mean),
    r.arms.spec.ran.atLeast(0.5, (v) => v.mean),
    // QUALITY: the spec arm finds the bug at most 10 points less often than prose.
    r.arms.prose.foundBug
      .with(r.arms.spec.foundBug)
      .atMost(0.1, (prose, spec) => prose.mean - spec.mean),
    // PAYOFF: the spec arm's return is parseable significantly more often
    // (unknown, not failed, while the trials cannot tell: raise --trials).
    r.deltas.typedOutcome.equals("better", (v) => v.verdict),
  ],
});
