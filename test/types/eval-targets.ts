/**
 * Type-level constraint: an eval on several `targets` gives one outcome per
 * target under the name its author wrote, and what its targets already say
 * cannot be said again beside them.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import {
  abTest,
  defineEval,
  paid_runEval,
  type Eval,
  type EvalOutcome,
} from "../../dist/entries/eval.js";
import { claudeCode } from "../../dist/entries/harness/claude-code.js";
import { codex } from "../../dist/entries/harness/codex.js";
import { rate } from "../../dist/entries/eval/score.js";

const pieces = {
  cases: () => [{ want: "yes" }],
  trials: 1,
  task: () => ({ prompt: "x" }),
  score: () => 1 as const,
  report: () => ({ n: 1 }),
};

const onTwo = defineEval({
  ...pieces,
  targets: {
    claude: { harness: claudeCode(), model: "opus" },
    codex: { harness: codex(), model: "gpt-5.5", effort: "high" },
  },
});
const lone = defineEval(pieces);

// The names are the ones written, and nothing else.
onTwo satisfies Eval<{ n: number }, "claude" | "codex">;

export async function readsEachTarget(): Promise<void> {
  const { targets } = await paid_runEval(onTwo);
  targets.claude satisfies EvalOutcome<{ n: number }>;
  targets.codex satisfies EvalOutcome<{ n: number }>;
  // @ts-expect-error -- no target of this eval has that name.
  void targets.codx;

  // An eval without targets ends as it always did.
  const one = await paid_runEval(lone);
  one satisfies EvalOutcome<{ n: number }>;
  await paid_runEval(lone, { trials: 1 });
  // @ts-expect-error -- it ran once, so there is no outcome by target.
  void one.targets;
}

// The spec's own example: a battery's pieces beside targets.
defineEval({
  ...abTest({
    cases: () => [{ prompt: "write a test" }],
    arms: { off: {}, on: {} },
    baseline: "off",
    treatment: "on",
    task: (c) => ({ prompt: c.prompt }),
    score: () => ({ ok: true }),
    better: { ok: "higher" },
  }),
  trials: 4,
  targets: { claude: { harness: claudeCode(), model: "opus" } },
}) satisfies Eval<unknown, "claude">;

// A report is still typed from its pieces.
defineEval({
  cases: () => [{ want: "yes" }],
  trials: 1,
  task: (c) => ({ prompt: c.want }),
  score: (run) => run.output === "ok",
  report: rate(),
  targets: { claude: { harness: claudeCode() } },
});

const claude = { harness: claudeCode() };

// prettier-ignore
// @ts-expect-error -- each target names its model, so the eval has none of its own.
defineEval({ ...pieces, model: "opus", targets: { claude } });

// prettier-ignore
// @ts-expect-error -- nor an effort.
defineEval({ ...pieces, effort: "high", targets: { claude } });

// A task that names a harness or model beside targets compiles: a battery's
// own task returns any request. The plan refuses it before any run
// (`src/core/eval-kit/targets.test.ts`).
defineEval({
  ...pieces,
  task: () => ({ prompt: "x", model: "opus" }),
  targets: { claude },
});

// prettier-ignore
// @ts-expect-error -- a target needs a harness.
defineEval({ ...pieces, targets: { claude: { model: "opus" } } });

// prettier-ignore
// @ts-expect-error -- targets are named, never a list.
defineEval({ ...pieces, targets: [claude] });

// prettier-ignore
// @ts-expect-error -- a harness is a value, not a name.
defineEval({ ...pieces, targets: { claude: { harness: "claude-code" } } });
