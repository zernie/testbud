# Checking subagents

Lint and unit check a subagent's declared contract: which tools, which result. Whether the main agent hands it work, and what it does with that work, is an eval. What each level is: [The three levels](../harness-testing.md#the-three-levels-unit-integration-eval).

| Step           | Proves                                                                    | Needs                    |
| -------------- | ------------------------------------------------------------------------- | ------------------------ |
| 1. Lint        | the frontmatter is valid and every declared tool is real                  | nothing                  |
| 2. Unit        | the tool limits allow and deny the right calls; a typed outcome validates | nothing                  |
| 3. Integration | the subagent loads, and runs when called, in the real agent               | the agent's CLI (no key) |
| 4. Eval        | a real model hands it work and it does the work                           | a real model             |

## 1. Lint: `testbud lint` / `testbud audit`

Reads the agent files. Nothing runs.

- [`subagent-frontmatter`](../rules/subagent-frontmatter.md) — `name` and `description` are present; `model` and `color` are not typos.
- [`frontmatter-valid`](../rules/frontmatter-valid.md) — the `---` block parses as YAML.
- [`subagent-tool-contract`](../rules/subagent-tool-contract.md) — every tool in `tools:` is real (no typo, nothing that is never available).
- [`disallowed-tools-contract`](../rules/disallowed-tools-contract.md) — a `disallowedTools:` entry is not a typo that blocks nothing.
- [`mcp-tool-resolves`](../rules/mcp-tool-resolves.md) — an `mcp__server__tool` names a declared server.
- [`lethal-trifecta`](../rules/lethal-trifecta.md) and [`delegation-trifecta`](../rules/delegation-trifecta.md) — no subagent's tools, its own or those it can delegate to, hold all three trifecta legs (the audit's Safety ring).
- [`untested-subagent`](../rules/untested-subagent.md) — the subagent ships with a test or eval.

If you author subagents in a typed spec, the compiler adds a check no linter
can make: a pipeline whose handoffs do not line up does not compile.
→ [Typed composition](../railway-subagents.md#typed-composition--handoffs-that-must-line-up)

## 2. Unit: its tool limits and its outcome

**Its tool limits.** `testbud hook-runtime agent` is a generated
`PreToolUse` hook that enforces the declared `tools:` list. Being a hook, it
is tested with `runHook` like any other
([`runHook`](../harness-testing.md#test-a-hook-in-isolation-runhook)).
**Partial:** the limits are proven at unit only. Claude Code names the active
subagent in the event (`agent_type`), but testbud's limit hook does not read it
yet, so the limits are not on in a live session
([#836](https://github.com/zernie/testbud/issues/836)). Until then, a limit you
need today is [a hook of your own](../compiled-hooks.md).

**A typed outcome.** Give the subagent a `result()` contract and it ends its
turn with a `testbud:ok` or `testbud:err` block. `experimental_assertAgentOk`
validates that block: a deterministic assert where you would otherwise pay a
model judge. It runs over plain text, so it needs no agent.
→ [Assert a subagent's typed outcome](../harness-testing.md#assert-a-subagents-typed-outcome-railway--result),
[Test the outcome deterministically](../railway-subagents.md#test-the-outcome-deterministically)

```ts
import { experimental_agent, experimental_assertAgentOk } from "testbud/spec";
const { result } = experimental_agent;

const implementer = result(
  { files: "string[]", summary: "string" },
  { reason: "string", step: "string" },
);
const ok = experimental_assertAgentOk(output, implementer); // throws unless a valid ok block
```

Runnable: [`railway-result.harness.ts`](../../examples/harness/railway-result.harness.ts).

## 3. Integration: `runHarnessTest`

The real agent loads the subagent, and a scripted `Agent` call starts it. You wrote the
model's turns, so this checks the wiring, not what a real model would return.
The tool limits above are not on here: 🟡 in
[What's covered today](../harness-testing.md#whats-covered-today).
→ [`runHarnessTest`](../harness-testing.md#test-the-whole-setup-runharnesstest)

## 4. Eval: real model

A scorer reads `run.experimental_subagents`: each subagent the run started,
with its `name`, the tool calls it made itself and the text it returned. So an
eval scores what the **subagent** did, not only that the agent started one, and
a `result()` contract's `testbud:ok` block is read from the subagent's return.
The text is `output.value` when `output.state` is `"reported"`; a subagent that
was stopped or failed has no text, and `output.why` says so.
On Codex the list is not observable yet, never an empty one.
→ [Reading subagents](../api/eval.md#runrequest-and-run),
[`abTest`](../eval-measurements.md#abtest-does-a-change-move-a-metric),
[Evals](../evals.md)

Runnable: [`subagent.eval.ts`](../../examples/harness/subagent.eval.ts)
(the `code-reviewer` subagent of a vendored plugin ran and read the file), and
[`reviewer-ab.eval.ts`](../../examples/harness/dogfood/reviewer-ab.eval.ts)
(an `abTest` of the same reviewer with and without a `result()` contract).

## On Codex

What works on Codex, and why, is one table: [What works on Codex](../harnesses.md#what-works-on-codex).

## See also

- [Railway subagents](../railway-subagents.md) — the typed-outcome contract end to end.
- Other surfaces: [hooks](hooks.md) · [skills](skills.md) · [instruction files](instruction-files.md) · [output styles](output-styles.md)
