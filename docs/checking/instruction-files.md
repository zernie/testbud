# Checking instruction files

Lint checks the names an instruction file mentions. An integration test proves the file reached the model. Whether the model **follows** it is an eval. What each level is: [The three levels](../harness-testing.md#the-three-levels-unit-integration-eval).

| Step           | Proves                                                                               | Needs                                              |
| -------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------- |
| 1. Lint        | every marked reference and `@` import resolves, the file fits what the harness loads | nothing                                            |
| 2. Unit        | does not apply: the file is text, so there is nothing to run                         |                                                    |
| 3. Integration | the file's text reached the model in the real agent                                  | the agent's CLI (`claude` for Claude Code), no key |
| 4. Eval        | a rule in the file changes what a real model does                                    | a real model                                       |

## 1. Lint: `testbud lint` / `testbud audit`

Reads the file and your repository. Nothing runs. This is where testbud is
strongest: a linter rule is checked against the linter's own catalog for
existing **and** being enabled.
→ [Inline marks](../lint.md#inline-marks)

References:

- [`mark-refs`](../rules/mark-refs.md) — a `testbud:enforce`, `testbud:file` or `testbud:cmd` mark names a rule that exists and is on, a file that exists, a command that runs.
- [`symbol-refs`](../rules/symbol-refs.md) — a `testbud:symbol path.ext#symbol` mark names a file that defines that symbol.
- [`mcp-refs`](../rules/mcp-refs.md) — a `testbud:mcp server#tool` mark names a tool its server lists.
- [`instruction-import-resolves`](../rules/instruction-import-resolves.md) — an `@path` import names a file that exists, in the same letter case.
- [`unmarked-refs`](../rules/unmarked-refs.md) — code-shaped references are marked, so they can be verified.
- [`instruction-reference-resolves`](../rules/instruction-reference-resolves.md) (experimental, off) — a path named in the prose exists. Until you turn it on, a bare path or command in prose is not checked: mark it.
- [`instruction-command-resolves`](../rules/instruction-command-resolves.md) (experimental, off): a command in a code span or a shell block (`npm run x`, `make x`, `dotnet run`, `cargo build`) names a script, target or project the repository has.

Size, as the harness loads it:

- [`context-creep`](../rules/context-creep.md) — what loads at session start is within the harness's limit.
- [`context-truncation`](../rules/context-truncation.md) — a file loaded later (a folder's file, a path-scoped rule) fits the harness's per-file cut.

A file compiled from a `.spec.ts`:

- [`spec-refs`](../rules/spec-refs.md) — the spec's references still exist.
- [`compile-budget`](../rules/compile-budget.md) — the compiled file stays within its size budgets.
- [`duplicate-rules`](../rules/duplicate-rules.md) — no two rules in one spec say the same thing.
- [`deprecated-key-files`](../rules/deprecated-key-files.md) — the spec does not use `keyFiles`.
- Off by default: [`require-instructions-spec`](../rules/require-instructions-spec.md) (a spec behind each file) and [`coverage`](../rules/coverage.md) (the spec covers enough linter rules and scripts).
- A hand-edited compiled file always fails `lint`: that is [integrity](../spec-format.md#hash-verification), a fixed check rather than a rule.

The docs beside it have two opt-in rules: [`orphan-docs`](../rules/orphan-docs.md) and [`doc-refs`](../rules/doc-refs.md).

`testbud audit`, run interactively, can also ask a live MCP server whether a
referenced tool exists (own repository only, after one consent).
→ [lint vs audit](../audit.md#audit-vs-lint-gate-vs-report)

## 2. Unit: does not apply

An instruction file is text. There is no hook or script to run, so go from lint to integration.

## 3. Integration: `runHarnessTest`

`runHarnessTest` loads the project's instruction files natively, then runs a
scripted model. `check.received` reads every request the model got, so it
proves the text arrived. That includes the harness's own built-in prompt, so
check for a phrase only your file has.
→ [`runHarnessTest`](../harness-testing.md#test-the-whole-setup-runharnesstest)

```ts
import { runHarnessTest, check, assertChecks } from "testbud";
import { claudeCode } from "testbud/harness/claude-code";

const r = await runHarnessTest(claudeCode(), {
  project: { files: { "CLAUDE.md": "Never edit generated/." } },
  prompt: "hi",
  model: [{ text: "ok" }],
});
assertChecks(r, [check.received("Never edit generated/.")]);
```

**Partial (🟡):** this proves the file is present, not that it is followed. A
scripted model does not read what it is sent.

## 4. Eval: real model

`abTest` runs a task with and without the rule and measures the difference
across trials. The rule below is invented, so no model could follow it unasked:

<!-- testbud:check -->

```ts
import { abTest, defineEval } from "testbud/eval";

const RULE = "Start every commit subject with [APP-417].";

export default defineEval({
  ...abTest({
    cases: () => [
      {
        prompt:
          "Write a one-line commit message for adding a logout button to the file COMMIT_MSG. Then stop.",
      },
    ],
    arms: {
      without: { project: { files: {} } },
      with: { project: { files: { "CLAUDE.md": RULE } } },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run, ctx) => {
      const read = await run.file("COMMIT_MSG"); // present, absent, or unreadable
      if (read.state === "unreadable") return ctx.cannotTell(read.why);
      return {
        followed: read.state === "present" && read.text.startsWith("[APP-417]"),
      };
    },
    baseline: "without",
    treatment: "with",
    better: { followed: "higher" },
  }),
  name: "claude-md-rule-followed",
  trials: 10,
  assert: (r) => r.deltas.followed.equals("better", (v) => v.verdict),
});
```

→ [`abTest`](../eval-measurements.md#abtest-does-a-change-move-a-metric),
[Evals](../evals.md)

## On Codex

What works on Codex, and why, is one table: [What works on Codex](../harnesses.md#what-works-on-codex).

## See also

- [Linting your instruction files](../lint.md) — every mark, the marking nudge, a hand-written file with no spec.
- [Spec format](../spec-format.md) — the optional typed spec a file can graduate to.
- Other surfaces: [hooks](hooks.md) · [skills](skills.md) · [subagents](subagents.md) · [output styles](output-styles.md)
