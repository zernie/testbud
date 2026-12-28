# Checking hooks

Almost every question about a hook has an answer you can write down, so lint, unit and integration cover almost all of it: no real model, free, on every commit. What each level is: [The three levels](../harness-testing.md#the-three-levels-unit-integration-eval).

| Step           | Proves                                                                                        | Needs                                                   |
| -------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1. Lint        | the hook is registered on a real event, its matcher and files exist                           | nothing                                                 |
| 2. Unit        | what the hook decides, whether its text reaches the model, and that it blocks known disasters | nothing                                                 |
| 3. Integration | the hook is wired in and runs in the real agent                                               | the agent's CLI (no key); [partial on Codex](#on-codex) |
| 4. Eval        | the hook changes what a real model does                                                       | a real model                                            |

## 1. Lint: `testbud lint` / `testbud audit`

Reads your settings and hook files. Nothing runs.

- [`hook-events`](../rules/hook-events.md) — the event name is one the harness defines; a typo never fires.
- [`hook-matcher`](../rules/hook-matcher.md) — the `matcher` fires as written: no tool-name typo, no permission rule in place of a tool name, no MCP pattern that reaches nothing.
- [`hook-block-ineffective`](../rules/hook-block-ineffective.md) — a hook that looks like it blocks sits on an event, and uses a field, that can block.
- [`hook-script-exists`](../rules/hook-script-exists.md) — every file a compiled hook line needs (runtime, program, stamp) exists.
- [`hooks-switched-off`](../rules/hooks-switched-off.md) (experimental, off): no committed setting switches off a hook the repository declares. `audit` says so with no setup.
- [`mcp-hook-target-resolves`](../rules/mcp-hook-target-resolves.md) — a `type: mcp_tool` action is complete and names a declared server.
- [`untested-hook`](../rules/untested-hook.md) — a compiled hook's program ships with a test or eval.
- [`hand-written-hook`](../rules/hand-written-hook.md) (off by default) — names each hook line testbud did not write, because a static reader cannot verify it.

A compiled hook gets two more checks for free: `testbud compile` warns when a
`notice()` sits on an event that does not inject it, and a hand-edited
compiled file is refused ([the stamp](../compiled-hooks.md#editing-a-compiled-hook-the-stamp-and-the-way-out)).

What lint cannot see: whether a **shell** hook's warning reaches the model.
Which stream it writes and which code it exits with are properties of the run,
not the text, so testbud does not guess. A unit test does see it
([why](../harness-testing.md#assert-a-nudge-reaches-the-model-checkdelivered)).

## 2. Unit: one hook, no agent

**A compiled hook, in process.** `runHookProgram` with
`experimental_decision` calls the hook's pure function directly: no spawn, no
CLI, milliseconds. → [Testing a compiled hook](../compiled-hooks.md#testing-a-compiled-hook)

**Any hook, as a process.** `runHook` pipes an event to the hook command
and reads the decision; `check.hook` asserts block or allow, `check.delivered`
asserts its text reached the model. It is the only level that reaches every
event, because you write the event.
→ [`runHook`](../harness-testing.md#test-a-hook-in-isolation-runhook)

```ts
import { runHook, check, assertChecks } from "testbud";

const r = runHook("bash hooks/guard.sh", {
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "git commit --no-verify" },
});
assertChecks(r, [check.hook("PreToolUse", { blocked: true })]);
```

**A safety hook, against the disaster battery.** `runGuardrail` with
`guardrail()` sends seven destructive commands (force-push, also hidden in a
compound command, `reset --hard`, `rm -rf`, `commit --no-verify`, reading an SSH
key, `curl … | sh`) in many spellings, plus the same
text as harmless data that must pass.
→ [The disaster battery](../harness-testing.md#prove-a-guard-actually-blocks-the-disaster-battery)

## 3. Integration: `runHarnessTest`

`runHarnessTest` runs the real agent against a scripted model, so it proves the hook is wired in, not only that its
logic is right. → [`runHarnessTest`](../harness-testing.md#test-the-whole-setup-runharnesstest)

How far this reaches, event by event, is in [What's covered today](../harness-testing.md#whats-covered-today). It does not report `PreCompact`, `Notification` or `SessionEnd`, so unit-test their logic with `runHook`.

## 4. Eval: real model

`abTest` runs the same task with and without the hook, across trials, and
reports the difference with error bars: does the hook actually move the agent? A hook
runs whatever the model does, so most hooks do not need one.
→ [`abTest`](../eval-measurements.md#abtest-does-a-change-move-a-metric),
[Evals](../evals.md)

For `PreCompact` / `Notification` / `SessionEnd` an eval is only
partial (🟡 in [What's covered today](../harness-testing.md#whats-covered-today)).

## On Codex

What works on Codex, and why, is one table: [What works on Codex](../harnesses.md#what-works-on-codex).

## See also

- [Compiled hooks](../compiled-hooks.md) — author a hook as a typed function testbud compiles.
- [`testbud/hook/testing`](../api/hook-testing.md) — the battery, cross-repository guards, seeded state.
- Other surfaces: [skills](skills.md) · [subagents](subagents.md) · [instruction files](instruction-files.md) · [output styles](output-styles.md)
