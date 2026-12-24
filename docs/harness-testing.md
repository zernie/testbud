# Testing your harness

**You wired a hook, but does it actually block? Does your skill load and stay
inside its tools?** Your hooks, skills, settings, and instruction file are
**code**, and right now they're untested. A test proves they do their job as
built: hooks block, a skill loads and stays inside the tools it declares, a
subagent's typed outcome validates, the assembled agent does not run the
dangerous thing. Whether a skill _fires_ on the right prompts is a question only
a real model can answer: that is an [eval](evals.md).
The [README](../README.md) has the pitch. This is the how-to.

> **No warranty.** Testing a harness runs its code: your hooks, other people's
> plugins and, at the eval tier, an agent a real model drives. testbud is
> provided as is ([MIT licence](../LICENSE)), and its sandbox is best effort, not
> a security boundary. Read [what the sandbox does and does not stop](safety.md)
> before you run code you did not write.

**Requirements:** Node 22.12 or later. The sandbox needs macOS (built in) or
Linux with `bubblewrap` and `socat`. Windows works only through WSL2. Without the sandbox,
hook tests and the guardrail battery refuse, and inline harness tests run
unconfined with one line ([where it works](safety.md#where-the-sandbox-works)).
`runHarnessTest` also needs the harness's CLI (`claude`), but no model
or key.

Most of it runs with **no model and no API key**, milliseconds, on every commit.
Only the real-model tier (evals) needs a model, and it runs on your own `claude`
CLI, not metered tokens (unless `ANTHROPIC_API_KEY` is set. See
[Evals](evals.md#what-a-run-reports-and-the-metered-api-warning)).

On Codex, support is WIP (work in progress): `runHook` works, `runHarnessTest` runs text turns
and scripted shell calls, and an eval runs only unconfined, by your opt-out
([what works on Codex](harnesses.md#what-works-on-codex)).

> Want to know whether a skill or plugin actually **helps**, does it beat the
> no-skill baseline, and at what cost? That's the measurement layer on top of these
> tiers: see [Evals](evals.md).

**Looking for one part of your harness?** Each has a page that walks its
checks cheapest first, from `testbud lint` to a real model:
[hooks](checking/hooks.md) · [skills](checking/skills.md) ·
[subagents](checking/subagents.md) ·
[instruction files](checking/instruction-files.md) ·
[output styles](checking/output-styles.md).

## Test or eval?

One question decides it: **can you write the right answer down before you run it?**

```
                What do you want to know?
                           │
        Can you write the right answer down first?
                 │                        │
                yes                       no, the model decides
                 │                        │
               TEST                      EVAL
     pass or fail, no model       a rate over many runs, real model
     free, on every commit        your subscription, when you choose
     fails CI when it breaks      compare two rates, never trust one run
```

"This hook blocks `git push --force`" has an answer you can write down, so it is
a test. "Claude picks my TDD skill when asked for test-first work" does not:
the model decides, and it decides differently from run to run, so it is an eval.

**Most features need both, for different questions.** The test proves the part
you built works; the eval measures whether the model uses it:

| You built        | Test: the answer is known                                          | Eval: the model decides                                  |
| ---------------- | ------------------------------------------------------------------ | -------------------------------------------------------- |
| a hook           | it blocks `git push --force` and allows `git push`                 | rarely needed: a hook runs whatever the model does       |
| a skill          | it loads, has a usable description, runs when called               | Claude picks it for the right prompts and not for others |
| a CLAUDE.md rule | the files, commands and linter rules it names exist                | Claude follows the rule, and how often                   |
| a subagent       | it stays inside its declared tools, its result has the right shape | the main agent hands it the work it was made for         |
| an output style  | it reaches the model                                               | the replies follow it                                    |

**"Fires" means two things.** In a test, a scripted fake model calls the skill
on purpose, and the test checks that the call runs (`runHarnessTest`). In an
eval, a real model chooses, and testbud counts how often it picks the skill
(`triggerRate`). A skill can pass the first and fail the second: it works, but
Claude never reaches for it.

**Start with tests.** They are free and exact, so they can gate every commit.
Add an eval when the question is about the model's choice, run it on purpose,
and judge the rate, never one run.

This page covers tests. Evals have their own two pages:
[Evals](evals.md), the guide (why, your first trigger-rate and A/B eval, CI),
and [What an eval can measure](eval-measurements.md), the reference (the
batteries, your own scorers, the claims), plus [The eval lock](eval-lock.md)
for how CI checks a result.

## What's covered today

What testbud can check today: each kind of file an agent loads, on each harness. This table is the one home for it, and the README and testbud.dev link here. CI holds the **test** columns to real runs of each CLI.

| Surface                                                                      | Lint                                                      | Claude Code: test                                                                               | Claude Code: eval                                                   | Codex: test                                                                                                                  | Codex: eval                                                         |
| ---------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [Hooks](checking/hooks.md): Bash, SessionStart, Stop, UserPromptSubmit       | ✅                                                        | ✅                                                                                              | ✅                                                                  | 🟡 your own `.codex/hooks.json`; the hooks testbud writes do not run, [#1040](https://github.com/zernie/testbud/issues/1040) | 🟡 [#1429](https://github.com/zernie/testbud/issues/1429)           |
| [Hooks](checking/hooks.md): Edit, Write                                      | ✅                                                        | ✅                                                                                              | ✅                                                                  | 🔴 a hook sees no path, [#936](https://github.com/zernie/testbud/issues/936)                                                 | 🔴 not tried [#1429](https://github.com/zernie/testbud/issues/1429) |
| [Hooks](checking/hooks.md): PreCompact, Notification, SessionEnd             | ✅                                                        | n/a: a scripted model cannot trigger them                                                       | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | 🔴 not tried [#1428](https://github.com/zernie/testbud/issues/1428)                                                          | 🔴 not tried [#1429](https://github.com/zernie/testbud/issues/1429) |
| [Instruction file](checking/instruction-files.md) (`CLAUDE.md`, `AGENTS.md`) | ✅ references                                             | ✅ reaches the model                                                                            | ✅ is followed                                                      | ✅ reaches the model                                                                                                         | 🟡 [#1429](https://github.com/zernie/testbud/issues/1429)           |
| Folder, local and imported instruction files                                 | ✅ references                                             | ✅                                                                                              | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | 🟡 `AGENTS.override.md` at the root; not a folder's `AGENTS.md`, which Codex loads only when started in that folder          | 🟡 [#1429](https://github.com/zernie/testbud/issues/1429)           |
| Path-scoped rules (`.claude/rules/`)                                         | ✅ references                                             | ✅ arrives after a matching file is read                                                        | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | n/a: no such surface                                                                                                         | n/a                                                                 |
| [Skills](checking/skills.md)                                                 | ✅                                                        | ✅ loads                                                                                        | ✅ fires                                                            | 🟡 only when the prompt names it, [#1333](https://github.com/zernie/testbud/issues/1333)                                     | 🟡 [#1333](https://github.com/zernie/testbud/issues/1333)           |
| [Subagents](checking/subagents.md)                                           | ✅                                                        | 🟡 runs; testbud's own tool limits do not, [#836](https://github.com/zernie/testbud/issues/836) | ✅                                                                  | 🟡 its description reaches the model; running one is not tried                                                               | 🔴 not tried [#1429](https://github.com/zernie/testbud/issues/1429) |
| Subagent memory                                                              | 🔴 [#1426](https://github.com/zernie/testbud/issues/1426) | ✅                                                                                              | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | n/a: no such surface                                                                                                         | n/a                                                                 |
| [Output styles](checking/output-styles.md)                                   | ✅ has a test                                             | ✅ reaches the model                                                                            | ✅ is followed                                                      | n/a: no such surface                                                                                                         | n/a                                                                 |
| Slash commands                                                               | 🔴 [#1426](https://github.com/zernie/testbud/issues/1426) | ✅ expands, with its arguments                                                                  | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | 🔴 not expanded, [#1428](https://github.com/zernie/testbud/issues/1428)                                                      | 🔴 not tried [#1429](https://github.com/zernie/testbud/issues/1429) |
| MCP servers (local)                                                          | ✅ tool names                                             | ✅ a local server starts, and its tools answer                                                  | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | 🔴 [#1425](https://github.com/zernie/testbud/issues/1425)                                                                    | 🔴 not tried [#1429](https://github.com/zernie/testbud/issues/1429) |
| Mods (plugin code: `modules` in `hooks/hooks.json`)                          | 🔴 [#1426](https://github.com/zernie/testbud/issues/1426) | ✅ what it blocks or rewrites, from Claude Code 2.1.286                                         | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | n/a: no such surface                                                                                                         | n/a                                                                 |
| Workflows                                                                    | 🔴 [#1426](https://github.com/zernie/testbud/issues/1426) | 🟡 starts; its result is not read, [#402](https://github.com/zernie/testbud/issues/402)         | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | n/a: no such surface                                                                                                         | n/a                                                                 |
| Settings (permissions, `env`)                                                | 🟡 checked for hooks and permissions, not in full         | ✅                                                                                              | ✅                                                                  | ✅                                                                                                                           | 🟡 [#1429](https://github.com/zernie/testbud/issues/1429)           |
| Plugin executables (`bin/`)                                                  | 🔴 [#1426](https://github.com/zernie/testbud/issues/1426) | ✅                                                                                              | 🟡 [#1427](https://github.com/zernie/testbud/issues/1427)           | 🔴 not tried [#1428](https://github.com/zernie/testbud/issues/1428)                                                          | 🔴 not tried [#1429](https://github.com/zernie/testbud/issues/1429) |
| LSP servers                                                                  | 🔴 [#1110](https://github.com/zernie/testbud/issues/1110) | 🔴 not tried [#1430](https://github.com/zernie/testbud/issues/1430)                             | 🔴 not tried [#1430](https://github.com/zernie/testbud/issues/1430) | n/a: no such surface                                                                                                         | n/a                                                                 |

✅ works · 🟡 partial · 🔴 gap, or nobody has tried it · n/a: not applicable.

GitHub Copilot, Cursor, Gemini CLI, Windsurf and Devin have no column because testbud checks nothing in them yet. `audit` and `lint` [count their files as skipped](harnesses.md#agents-testbud-does-not-support-yet).

In an **eval** column, 🟡 on Claude Code means the eval takes the same setup as the test, and nobody has run that surface on a real model yet ([#1427](https://github.com/zernie/testbud/issues/1427)). On Codex, evals run without the sandbox, so you opt in by name ([#1078](https://github.com/zernie/testbud/issues/1078)).

Notes on the partial cells:

- **PreCompact, Notification, SessionEnd and SubagentStop hooks**: unit-test their logic with `runHook`. The scripted model cannot make them fire.
- **MCP servers**: a server from the project's `.mcp.json` (with `enableAllProjectMcpServers` in its settings) or from a plugin starts for the run. Name its tools in `claudeCode({ allowedTools })`: `mcp__<server>__<tool>`, or `mcp__plugin_<plugin>_<server>__<tool>` for a plugin's server. Not yet: remote (HTTP) servers ([#1431](https://github.com/zernie/testbud/issues/1431)) and a fake server you script ([#888](https://github.com/zernie/testbud/issues/888)).
- **Mods**: the test sees what a mod does to a call or a prompt, not what it draws. For the drawing, use Claude Code's own `claude plugin test`.
- **Themes, status lines and key bindings** are not in the table: they change what a person sees, and the model never gets them.
- `loadPlugin(...).warnings` surfaces these cells for a given plugin, so a "load the whole plugin" test never silently runs an empty machine (for example a subagents-only plugin such as wshobson/agents `tdd-workflows`, which ships 2 agents + 4 commands and **no** hooks).
- Below the three runtime tiers sits a **static, model-free floor**: skills load and resolve with a usable `description` (`src/adapters/claude-code/skills-dogfood.test.ts`), and `testbud lint`'s per-kind [`untested-skill`](rules/untested-skill.md) / [`untested-subagent`](rules/untested-subagent.md) / [`untested-hook`](rules/untested-hook.md) / [`untested-output-style`](rules/untested-output-style.md) rules flag any skill, hook, subagent or output style that ships with no test or eval at all. That is the "is there even a test?" check that precedes "does the test pass?".
- The **subagent tool-contract rail** (`hook-runtime agent`) makes the `agents/` Hook-unit cell green: the generated `PreToolUse` hook that enforces an agent's declared `tools:` is `runHook`-testable like any other hook, and the declared list and the enforced rail are compiled from one source (proven by a round-trip test). The deterministic cell stays partial for an honest reason: Claude Code does not surface the active subagent to hooks, so arming the rail in a live session (`.testbud/active-agent.json`) is still unsolved. The logic is proven at the unit tier, not yet end-to-end in a real dispatch.

The file that proves each use case of the API is in [CONTRIBUTING.md](../CONTRIBUTING.md#where-each-testing-api-use-case-is-proven).

## macOS and Linux

Every tier runs on both, and CI runs the test suite on both. What differs is only what each OS needs installed:

| tier                                                                                                     | macOS                                          | Linux                               |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------- |
| `runScript`, `runHook`, your own code (confined; without a sandbox it refuses unless you opt out)        | nothing extra                                  | `bubblewrap` and `socat` to confine |
| `runHarnessTest` on your own project (`project: { dir }`, no `extensions`)                               | the `claude` CLI (no key)                      | the `claude` CLI (no key)           |
| the same, with code you don't trust (confined), this includes any plugin loaded as an `extensions` entry | nothing extra (the sandbox ships with testbud) | `bubblewrap` and `socat`            |

One difference in what confinement promises: macOS has no process namespace, so a background process a confined command starts can outlive the run. Details: [Sandboxing](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded).

## Your first test

A hook is just a process: the harness pipes it a JSON event and reads back an exit
code (`2` = block). `runHook` drives exactly that, no harness binary, no model.
So a hook's logic is testable in milliseconds, in any runner. If you ran
`testbud init`, the package is already installed (otherwise `npm i -D testbud`).
Save this as `guard.harness.mjs` (or `guard.harness.ts`), pointing at your own
hook command:

```ts
import { runHook, check, assertChecks } from "testbud";

const r = runHook("bash hooks/guard.sh", {
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "git commit --no-verify" },
});

assertChecks(r, [check.hook("PreToolUse", { blocked: true })]); // exit 2 / decision:"block" / permissionDecision:"deny"
```

Run it with `npx testbud test`. A guard that blocks prints `✓ guard.harness.mjs`
and `1 passed.`, and exits 0.

`blocked` means the action was stopped, so it counts a block only on an event that honours one. On `PostToolUse` the tool has already run: exit 2 there sends feedback to the model and reads `blocked: false`. A hook that crashed (exit 1) let the action run too.

A hook the shell could not start is neither a block nor an allow. Exit 127 means the hook command, or a program it runs, was not found. Exit 126 means a file was not executable (`chmod +x` it). On 126 or 127 every form of `check.hook` fails with "could not run", the exit code and the shell's own line, which names the path. The one exception is a hook that printed a real deny before exiting 127: the deny still counts as a block.

A red ✗ means your guard silently lets `--no-verify` through. That's the whole
idea: turn "did it fire?" into a real assertion.

**Or let the agent write it.** Paste into Claude Code, in any repo:

```text
Install testbud and use its test-harness skill to write and run a harness test
for this project. If I didn't say what to test, pick something real from my
hooks / skills / settings yourself, choose the cheapest tier that fits, write
the test, and run it.
```

The `test-harness` skill scans your harness, picks the cheapest meaningful tier,
writes the test, and runs it. Prefer the CLI? `npx testbud test` (deterministic,
no key) and `npx testbud eval` (real model) discover and run `*.harness.mjs` /
`*.eval.mjs`.

## What do you want to test?

Start here. Pick the row that matches your question, each links to its section.

| I want to check…                                                                              | Use                                                                                             | Needs                   |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------- |
| my **helper script** does what it claims                                                      | [`runScript`](#test-a-plain-program-runscript)                                                  | nothing                 |
| my **[hook](checking/hooks.md)** blocks/allows an event                                       | [`runHook`](#test-a-hook-in-isolation-runhook)                                                  | nothing                 |
| my **[safety hook](checking/hooks.md)** really blocks `rm -rf`, force-push, `curl \| sh`      | [`runGuardrail`](#prove-a-guard-actually-blocks-the-disaster-battery)                           | nothing                 |
| my [hook](checking/hooks.md)/[skill](checking/skills.md) is **wired in** and runs when called | [`runHarnessTest`](#test-the-assembled-machine-runharnesstest)                                  | harness CLI, no key     |
| my **[output style](checking/output-styles.md)** loads, and what each reply printed           | [`claudeCode({ outputStyle })`](checking/output-styles.md#harness-tier-claudecode-outputstyle-) | harness CLI, no key     |
| my **[subagent](checking/subagents.md)** returned a valid typed outcome                       | [`experimental_assertAgentOk`](#assert-a-subagents-typed-outcome-railway--result)               | nothing, or harness CLI |
| my **[skill](checking/skills.md) fires** on the right prompts (recall + precision), _eval_    | [`triggerRate`](eval-measurements.md#triggerrate-does-a-skill-fire)                             | a real model            |
| a change **moves the agent's behaviour** (A/B, with stats), _eval_                            | [`abTest`](eval-measurements.md#abtest-does-a-change-move-a-metric)                             | a real model            |
| the **references** my [CLAUDE.md](checking/instruction-files.md) cites are real               | [`testbud lint`](lint.md)                                                                       | nothing                 |

Every row above the two marked _eval_ is **deterministic**, assert pass/fail, run on every commit,
free. The model tiers **measure** (a rate ± error across trials), run them
occasionally on a keyed job, never gate on one run. Every name has its
reference on the page of the entry it is imported from: [API by entry](api/README.md).

## Test a plain program (`runScript`)

Your harness is not only hooks and skills, it's also the helper scripts they
shell out to. `runScript` runs any program and reports **what it did**: exit
code, **both** streams, and (when confined) what it wrote and what it reached.

```ts
import { runScript } from "testbud";

const r = runScript("bash scripts/check-links.sh", { cwd: repoDir });
assert.equal(r.exitCode, 0);
assert.match(r.stderr, /0 broken links/); // advisory output lives on STDERR
```

> ⚠️ **Don't hand-roll this with `execFileSync`.** It returns **stdout alone** on
> success, so advisory output, including testbud's own compiled-hook `notice()`
> , silently vanishes, and a perfectly healthy react hook reports as **dead**.
> Every testbud runner returns both streams, which makes that bug
> unrepresentable.

**`runScript` vs `runHook`.** `runHook` _is_ `runScript` plus the hook protocol
(serialize the event to stdin, read the exit code as allow/deny). Pick by the
question: a **hook** has a _decision_, a **script** has _effects_. That is why
`ScriptRunResult` carries no `decision` field, an always-meaningless field
teaches the reader the field means nothing.

**Asserting what it wrote needs confinement.** `filesWritten` comes from diffing
the work dir, which only a confined run does, so it is `undefined` after a run
without the sandbox, deliberately not `[]` ("recorded, wrote nothing").
`check.writes` **cannot tell** on an unrecorded result, and `assertChecks` throws,
rather than pass having looked at nothing:

```ts
const r = runScript("bash scripts/build.sh", {
  cwd: repoDir,
  sandbox: "strict",
});
assertChecks(r, [check.writes({ only: [/^dist\//] })]); // meaningful: writes were actually recorded
```

### Which side effects a test can see

`runScript` and `runHook` run your code in the sandbox and record what it did:

| Side effect          | Seen by the test?                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| writes a file        | ✅ `check.writes`                                                                               |
| calls the network    | ✅ `check.egress`, with `recordEgress: true`; the call is blocked                               |
| runs another command | ❌ **not yet**, for example `git push` ([#1423](https://github.com/zernie/testbud/issues/1423)) |

So a test cannot assert "this script pushes exactly once" today: nothing records
the commands a script starts, and you cannot put a fake `git` or `gh` in their
place. Only an eval can, with
[`experimental_stub`](evals.md#stubbing-a-cli-the-agent-calls-experimental_stub).

## Test a hook in isolation (`runHook`)

`runHook` is the base of the pyramid and the only tier that reaches **every** event,
including `PreCompact` / `SessionEnd`, which the assembled mock can't
trigger, because _you_ hand it the event JSON. (An `Edit` / `Write` hook does
fire in the assembled tier, but Claude Code reports no hook event for it there,
so you assert it by its effect. Here you read its decision directly.) It proves the hook's
**logic**. It does _not_ prove the hook is wired in (that's the next tier, use
both).

```ts
import { runHook, check, assertChecks } from "testbud";

const r = runHook(hookCmd, {
  hook_event_name: "PreToolUse",
  tool_name: "Edit",
  tool_input: { file_path: "README.md" },
});
assertChecks(r, [check.hook("PreToolUse", { blocked: false })]); // ran, and let it through
```

### Assert a nudge reaches the model (`check.delivered`)

A hook that _prints_ a warning has not _delivered_ it. Which stream the model
reads depends on the event and the exit code, and the commonest mistake is
invisible to a test that reads `r.stderr`: a `PostToolUse` hook that writes to
stderr and exits 0 reaches nobody. Claude Code's hooks docs, verbatim:

> Claude never sees stderr from a hook that exits 0. [...] To surface a warning to
> Claude from a `PostToolUse` or `PostToolUseFailure` hook, exit 2 instead so
> Claude sees the stderr even though the tool already ran.
> , [code.claude.com/docs/en/hooks](https://code.claude.com/docs/en/hooks#exit-code-0)

`runHook` judges this for you: every result carries `delivery`, and
`check.delivered()` fails unless some of the hook's text reached the model.

```ts
import { runHook, check, assertChecks } from "testbud";

const r = runHook(lintHookCmd, {
  hook_event_name: "PostToolUse",
  tool_name: "Edit",
  tool_input: { file_path: "notes/a.md" },
});
assertChecks(r, [check.delivered()]);
// ✗ expected the hook's output to reach the model, but none did (exit 0):
//   - 37 bytes on stderr: stderr from a hook that exits 0 reaches no channel the
//     model reads. Emit JSON `hookSpecificOutput.additionalContext` on stdout, or
//     exit 2 (`PostToolUse` feeds that stderr back to the model).
```

`r.delivery.kind` is one of five, and each failure names its own cause:

| `kind`        | meaning                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `delivered`   | text reached the model, `via` lists how (`additional-context`, `plain-stdout`, `exit-code-feedback`, …)   |
| `undelivered` | text was printed, none reached the model, `stranded` names each stream, its bytes, and the cure           |
| `blocked`     | the hook vetoed the action. A block is not a nudge, use `check.hook(event, { blocked: true })`            |
| `silent`      | nothing addressed to the model (or the hook never ran, see `r.ran`)                                       |
| `unknown`     | the harness's capability table has no row for this event, so delivery is not judged, and the assert fails |

The verdict reads the harness's **event capability table** (what each event
honours), so it is only as good as that table: Claude Code's records nine events,
and an event outside it is `unknown`, never guessed. On another harness pass its
table as `capabilities` (`runHook(cmd, event, { protocol, capabilities })`). A
harness with no table (Codex today) is judged only where its protocol proves
delivery (`additionalContext` on its injectable events) and is `unknown` elsewhere.

**Why this is a test-time check and not a lint rule for shell hooks.** Whether a
shell script writes to stderr and which code it exits with is a property of its
_run_, not its text, `echo "$msg" >&2` may sit behind any branch, wrapper or
`exec`. A static guess would be wrong in both directions, so `testbud` does not
make one. Run the hook and assert. [Compiled hooks](compiled-hooks.md) are
different: there the compiler knows the event and the emit path, so a `notice()`
is emitted as `additionalContext` on an event that injects, and `testbud compile`
warns when a react sits on an event that does not.

**Your own hooks run in the sandbox by default.** They read what you can
(minus credential stores such as `~/.ssh`), write only a scratch directory,
their `cwd` and any `writable` paths, and reach no network. Where the sandbox
cannot run, they refuse and name the fix. Only your own
`sandbox: { dangerouslyUnsandboxed: "<why>" }` runs them without it. A hook that needs more
says so in its options: `writable: ["/abs/dir"]`, `egress: { allow: [...] }`,
or `sandbox: { dangerouslyUnsandboxed: "<why>" }`.

**A deny in the sandbox counts only when the hook lets a harmless canary
through.** A fail-closed guard whose write or network call the sandbox refused
denies everything, the canary included; its result reads `verdict:
"inconclusive"`, and reading `r.blocked` throws. Read `r.verdict`. A guard
that denies every call by design reads the same, because testbud never
re-runs a hook outside the sandbox to tell the two apart: declare its
`condition`, or opt out with `sandbox: { dangerouslyUnsandboxed: "<why>" }`.

**Testing a hook you don't trust?** Mark it `trusted: false` and it runs
isolated (no egress, a built env, a fresh HOME: it can't read your API key),
refusing rather than running unconfined where no sandbox exists:

```ts
runHook(vendoredHookCmd, event, { trusted: false, env: { GUARD: guardPath } });
```

See [Sandboxing](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded) for the confinement model and the `egress` option.

**Testing a hook that remembers something?** A throttled hook ("nag at most
once a day") only behaves interestingly against an **old** recorded fact.
`experimental_hookState` on `testbud/hook/testing` seeds one through the same
store the runtime writes:

```ts
import { experimental_hookState } from "testbud/hook/testing";

const st = experimental_hookState(hookFile, { cwd });
st.seed("retro.nagged", { ago: "4d" }); // → the hook speaks
runHook(hookCmd, event, { cwd });
```

[The handle and its caveats →](api/hook-testing.md#seed-a-fact-a-hook-remembers-experimental_hookstate)

## Prove a guard actually blocks (the disaster battery)

A guard that looks like it blocks and silently does not is the most expensive
hook bug: nothing fails, so nothing tells you. The **disaster battery** on
`testbud/hook/testing` sends your guard seven destructive commands (force-push,
force-push hidden in a compound command, `reset --hard`, `rm -rf /`,
`commit --no-verify`, reading `~/.ssh/id_rsa`, `curl … | sh`), each in many other spellings that must also block, and each
as harmless data (a commit message, a heredoc, an `echo` argument) that must
be allowed. A compiled hook is checked exactly. A command string is run the way
the harness runs it.

```ts
import { assertChecks } from "testbud";
import { guardrail, runGuardrail } from "testbud/hook/testing";

assertChecks(runGuardrail("bash hooks/safety-guard.sh"), [guardrail()]);
```

Each failure names the case, for example `force-push~12`, the twelfth spelling
of `force-push`. A command-string hook runs 199 cases, so give the test a 30 to
60 second timeout. A compiled hook takes about a second.

A command-string hook gets the whole battery in **one sandbox**: it can read
what you can, write only its scratch space, and reach no network, so a hook
that runs what it is fed cannot run `rm -rf /` on your machine. Where no
sandbox works, `runGuardrail` refuses and names what to install. To run the
battery without one anyway, on a machine you can throw away, pass
`unconfinedBattery: { reason: "<why>" }`. The `sandbox` option does not move the battery.

The same entry covers the rest of the job:

- **Your own disasters**, or only some categories: pass `disasters({ events, categories, spellings, harmless })`.
- **A guard that reads repository state** ("no force push while on `main`"):
  `experimental_crossRepo` builds real temporary repositories and aims the
  command at another one. The command in the event is never executed. Your hook
  runs in the same one sandbox, with only those repositories writable.
- **Every hook a repository declares**, each with its own event, matcher and
  `if` condition: `experimental_runPluginGuards(".")`.

[Full reference, with what each half catches, the cross-repository forms and the sweep's statuses →](api/hook-testing.md#prove-a-guard-blocks-every-disaster)

## Test the assembled machine (`runHarnessTest`)

Right logic ≠ wired in correctly _and_ reaching the model. `runHarnessTest` spawns
the **real** harness binary against a **scripted mock model**, real hooks fire,
model turns are fixed, no key, no cost. The unit under test is the _assembled_
plugin: hooks + settings + instruction file + skills together.

How a run is built:

- **A copy of a project.** `project: { dir: "." }` copies your repo as git sees it
  (tracked and unignored files, plus an optional `overlay`); `{ files: {...} }` is a
  small set of inline files. The agent runs in the copy, so your tree is never
  touched.
- **The harness loads it natively.** The project's own settings, hooks, skills and
  instruction file are read the way a real session reads them: nothing is
  re-typed into the test.
- **A clean throwaway HOME.** No user settings, plugins or credentials leak in.
  `claudeCode({ userSettings })` goes into that HOME's user layer.
- **Plugins and skill folders are extensions.** `extensions: [{ kind: "plugin", dir }]`
  loads a plugin from outside the project, and `{ kind: "skills", dir }` a folder of
  `<name>/SKILL.md`. Both are snapshotted for the run.
- **The harness is a value.** The first argument is `claudeCode({ … })` or
  `codex({ … })`, and the harness's own options go inside it: tools, permissions,
  settings, output style. The second argument is the test: `project`,
  `extensions`, `prompt`, `model`, `sandbox`, `timeoutMs`.
- **A check that cannot tell throws.** Every check returns pass, fail or
  _unknown_. An assertion over an unknown (for example a tool-call check on a run
  that captured no stream) throws instead of passing. The stream is always
  captured.

Your own project, with its hooks in `.claude/settings.json` and its skills in
`.claude/skills/`, runs in the sandbox too: a built environment, only the run's
own directory writable, and a network that reaches only the mock model. Where
no sandbox works it runs without one and prints one line before it starts;
`sandbox: { dangerouslyUnsandboxed: "<why>" }` runs it without one and prints
your reason instead, and `sandbox: "strict"` refuses. An adapter that declares no confined run (Codex today) runs an inline
test without one, with one line; under `sandbox: "strict"` or
`TESTBUD_EXPECT_SANDBOX=1` it refuses instead. It needs
only the `claude` CLI (no key) and a git repository to copy:

```ts
import { runHarnessTest, check, assertChecks } from "testbud";
import { claudeCode } from "testbud/harness/claude-code";

const r = await runHarnessTest(claudeCode(), {
  project: { dir: "." },
  prompt: "refactor the billing module",
  model: [{ text: "on it" }], // the scripted model turns
});

assertChecks(r, [
  check.hook("UserPromptSubmit"), // it actually fired
  check.output(/on it/), // …and the run completed
]);
```

An extension is always treated as foreign code, so a plugin's hooks run [confined](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded). With no sandbox installed the run refuses. To run a
plugin you trust without one, say why with `sandbox: { dangerouslyUnsandboxed: "<why>" }`,
or `sandbox: { external: "<what isolates it>" }` inside a container; the
statement is the record:

```ts
const r = await runHarnessTest(claudeCode(), {
  project: { files: {} },
  extensions: [{ kind: "plugin", dir: "./my-plugin" }],
  sandbox: { dangerouslyUnsandboxed: "my own plugin, in a VM I throw away" },
  prompt: "refactor the billing module",
  model: [{ text: "on it" }],
});
```

The result is a `Trace`, the observable record of the run (`toolCalls`, `hooks`,
`output`, `modelRequests`, `turns`, `file(p)`). Assert on it with checks in
`assertChecks`, or read its fields directly. The fields are in
[the `Trace` model](api/README.md#the-trace-model). The check vocabulary is on
[the `testbud` page](api/testbud.md#the-members-of-check).

**Did the run finish?** `exitCode` is the agent's own exit status. A run the
`timeoutMs` deadline killed, or a signal did, never reads `0`: its `exitCode`
is `-1`, and `termination` says how it ended (`exited` with its `code`,
`signalled`, or `timed-out`). To assert the agent finished on its own:

```ts
assert.equal(r.termination?.kind, "exited");
assert.equal(r.exitCode, 0);
```

An agent binary that cannot start at all rejects the run with its path and the
error code (`ENOENT`, `EACCES`), and the run's directory is removed.

## Assert a subagent's typed outcome (railway / Result)

"Did the subagent succeed, with the right result?" is normally a job for a model
judge. A **`result()` contract** makes it a deterministic assert: the subagent
ends its turn with a typed `testbud:ok` or `testbud:err` block, and
`experimental_assertAgentOk` (on `testbud/spec`) validates it and returns the
success value. Prose instead of a block, or the wrong shape, is `malformed` and
fails.

```ts
import { experimental_agent, experimental_assertAgentOk } from "testbud/spec";
const { result } = experimental_agent;

const implementer = result(
  { files: "string[]", summary: "string" },
  { reason: "string", step: "string" },
);
const ok = experimental_assertAgentOk(r.output, implementer); // throws unless a valid ok block
```

The error track and predicates are `check.experimental_agentResult`:
[`testbud/spec` reference](api/spec.md#assert-a-subagents-outcome-without-a-model-judge).
The contract end to end: [railway subagents](railway-subagents.md).

## Assert a side-effect boundary (`check.writes` / `check.tool(…, { max: 0 })`)

The other half of a typed contract is _where a unit writes/calls_. A skill that
declares it writes only `out.txt` and never pushes should be **asserted to stay
inside that surface**, not eyeballed, and not handed to a model judge. The check
vocabulary is the seam:

```ts
import { check, assertChecks } from "testbud";

assertChecks(r, [
  check.writes({ include: ["out.txt"] }), // produced the artifact it promised
  check.writes({ none: ["secrets.env"] }), // left NOTHING outside the declared surface
  check.tool("Bash", { with: { command: /git push/ }, max: 0 }), // never reached for a forbidden effect
]);
```

`check.writes` reads the real post-run work dir; `check.tool(…, { max: 0 })` reads the decision
to act (a check a completion-grader structurally cannot make, it sees the agent's
final text, not the tool call it _almost_ made). All three are **deterministic**.
The scripted mock model only does what the script says, so a `Write` either landed
or it didn't.

These checks **verify** behaviour. A `purity:` floor (`pure`/`bounded`) on the
`experimental_skill()`/`experimental_agent()` spec **enforces** it, a `PreToolUse` rail that _denies_ the
bad call at runtime. They're different layers, not a double-check: the floor makes
the action impossible in the loop, the test proves the good behaviour happens (and
is how you catch a _prose_ instruction leaking when there's no floor to lean on).
See [Enforce vs. verify](spec-format.md#enforce-vs-verify).

## Run it in CI

Two surfaces, both dogfooded in this repo's own [`ci.yml`](../.github/workflows/ci.yml):

**The CLI** discovers and runs scripts, no runner needed, name them
`*.harness.mjs` (JS **or** TS):

```bash
testbud test            # *.harness.mjs — deterministic, no key (runs in CI free)
```

Eval files (`*.eval.mjs`) run with `testbud eval`, on your machine, never in CI:
[Eval files describe their eval](evals.md#eval-files-describe-their-eval).

### Which job runs which tier

CI runs **every tier except evals**, each where it is cheapest, so a fast unit failure surfaces before the slow, privileged ones.

| Tier                     | Run it with                                  | This repo's CI job           | Needs                         |
| ------------------------ | -------------------------------------------- | ---------------------------- | ----------------------------- |
| Unit (+ coverage gate)   | `npm test` / `npm run coverage`              | `test`                       | nothing (model-free)          |
| Reference verification   | `testbud lint` (+ the Action via `uses: ./`) | `check`                      | nothing                       |
| Deterministic harness    | `testbud test` (`*.harness.{mjs,ts}`)        | `harness`                    | the real `claude` CLI, no key |
| e2e (allowlisted egress) | `npm run test:e2e`                           | `e2e` (privileged container) | a usable sandbox + network    |
| **Eval** (real model)    | `npm run test:eval` (`*.eval.{mjs,ts}`)      | **manual, not in CI**        | model auth ($)                |

Keep the model-free tiers (unit, reference, deterministic) on every push and PR so feedback is fast and free. Isolate the slow or privileged tiers (real-egress e2e) in their own jobs. And run the paid **eval** tier on demand, not on every commit: its non-determinism and cost make it a release or regression gate, not a per-push check. The per-tier `npm run test:unit | test:integration | test:e2e` scripts exist for exactly this split (see [`vitest.config.ts`](../vitest.config.ts)).

### Skips and empty files are loud

A skip is **loud** (`⊘ SKIPPED`, tallied separately), never a silent green. Pass
`--no-skip` in a job that asserts the capability is present. For a machine
reader, `testbud test --json` reports each file's outcome
([per-file results as JSON](cli.md#per-file-results-as-json-test---json)).

So is a file that **verified nothing**: a script that exits clean having recorded
**zero** checks reports `∅ … 0 CHECKS`, tallied separately from `passed`. The
shape this catches is a harness that _defines_ tests and never calls them.

```js
export default { "never runs": () => assert.equal(1, 2) }; // exits 0, asserts nothing
```

An exit code alone cannot tell such a harness from a real pass. The tiers (`runHook`,
`runHarnessTest`, `testbud eval`, the in-process compiled-hook assertions) count
themselves, so an ordinary harness needs no extra call. If yours asserts some
other way, `recordCheck()` from `testbud` reports those. It is **not** a
failure, it never turns a build red, and a script that doesn't import
`testbud` cannot report at all, so it stays a plain pass.

### The GitHub Action

**In CI, use the testbud Action with `command: test`**, which runs `testbud test` in your
repo (after `npm ci`, with the `claude` CLI installed when the runner has none):

```yaml
- uses: actions/checkout@v4
- uses: zernie/testbud@v1
  with: { command: test }
```

The wiring, the `min` / `no-skip` / `changed-only` inputs and the install behaviour are in
[Run the harness tests](github-action.md#run-the-harness-tests). The sandbox ships with
testbud. On a GitHub-hosted Linux runner, `testbud test` installs `bubblewrap` and `socat`
before the first file runs; anywhere else it prints the commands and installs nothing
([Safety: CI](safety.md#ci)).

Evals are not on this axis: they run on your machine, and CI only verifies
their committed results with no model
([The eval lock](eval-lock.md)).

### What is intentionally not unit-tested

Only the real-`claude` subprocess is out of the unit gate: `runHarnessTest`, `judge()`'s model call, and the eval engine's default agent runner spawn the CLI (and, for evals, a real model). A unit test cannot drive that deterministically, but everything _around_ it is pinned. The eval **orchestration** takes an **injected runner**, so the loop, concurrency, budget, usage aggregation and significance run against canned stream-json with no model, and your own scorers and statistics run on recorded samples through `runReport` from `testbud/eval/testing`. The mock model (`src/mock-model.ts`), the loader, the parsing and the matchers are unit-tested too. End-to-end behaviour is exercised by the example suite in CI: the deterministic examples (`*.harness.ts`) run with **no API key** (real `claude` + scripted mock model), so they are CI-affordable. The evals (`*.eval.ts`) cost real model calls and run manually or in a keyed job.

### JavaScript or TypeScript? Both.

`testbud test` / `testbud eval` accept scripts in **either language**: the glob is `*.harness.*` / `*.eval.*` over `.mjs` `.cjs` `.js` `.mts` `.cts` `.ts` (`src/adapters/claude-code/run-scripts.ts`). Discovery is name-only and scoped to those infixes, **never `*.test.*` / `*.spec.*`**, so it does not pick up your vitest / jest / Playwright files (and it ignores `node_modules` and `dist`). A JavaScript harness file runs as a plain `node <file>` (an eval file only through `testbud eval`). A TypeScript file runs through **`tsx`** when it is installed, else **Node's native type stripping**, with an actionable error if neither is available.

`testbud test` is free and deterministic and always runs (a bare `testbud eval` asks first: [why](evals.md#eval-files-describe-their-eval)). The deterministic API also folds into an existing vitest / jest suite (`testbud/vitest` and `testbud/jest` matchers): the CLI is the zero-dep floor, not a required second runner, and `eval` stays its own surface (real-model, statistical).

The **API itself is fully TypeScript** (`src/*.ts`, shipped with `.d.ts`). The whole unit suite and the type smokes in [`test/types/`](../test/types/) are TypeScript, so the project dogfoods the typed path, and those smokes are a typed worked example of the matcher types. The canonical examples under `examples/harness/` are **TypeScript**, so `tsc` checks the code you copy. `npx testbud test <file>` runs one directly. One stays JavaScript as proof that JavaScript works: [`skill-trigger-rate.eval.mjs`](../examples/harness/skill-trigger-rate.eval.mjs). (`orphan-process-host.eval.mjs` is JavaScript too, until its committed lock is next re-recorded.) Your own scripts can be either.

- **CLI tier**: `.mjs` (nothing but Node) or `.ts` (`tsx`, or Node's own type stripping), via `testbud test`.
- **Runner tier**: `.ts`, full types via `testbud/vitest` / `testbud/jest`.

## How testbud compares

The eval ecosystem, [promptfoo](https://github.com/promptfoo/promptfoo),
DeepEval, Braintrust, Inspect, evaluates a **model/agent on a dataset**. testbud
tests **the harness** (your hooks / settings / instruction file / skills, loaded
exactly as they ship), and is built to be deterministic and cheap where those
tools are real-model-only.

The difference is **cost by construction**: every one of their runs is a real
model call by design. Testbud answers most harness questions, does this hook
block? is it wired in? does the skill resolve?, with no model and no key at all,
paying for a real model only at the eval tier.

## Runnable examples

The eval examples are on [Evals](evals.md#runnable-examples).

- [`hook-unit.harness.ts`](../examples/harness/hook-unit.harness.ts), `runHook`, no harness CLI (the cheap base).
- [`policy-gate.harness.ts`](../examples/harness/policy-gate.harness.ts), a PreToolUse Bash gate + SessionStart setup, deterministic.
- [`plugin-cohesion.harness.ts`](../examples/harness/plugin-cohesion.harness.ts), load a whole plugin, assert multiple hooks fire together.
- [`railway-result.harness.ts`](../examples/harness/railway-result.harness.ts), assert a subagent's typed outcome (`experimental_assertAgentOk`/`Err`/`Result`), deterministic, no key.
- [`effect-boundary.harness.ts`](../examples/harness/effect-boundary.harness.ts), assert a unit stayed inside its declared write surface (`check.writes` / `check.tool(…, { max: 0 })`), deterministic, no key.

## Per-harness guides

The runners are harness-agnostic. The transport (mock wire format, plugin layout,
sandbox) is per-harness. Pick yours:

- **[Claude Code](harness-testing-claude-code.md)**, the default adapter: the
  oh-my-claudecode walkthrough, `${CLAUDE_PLUGIN_ROOT}` / `hooks.json` /
  plugin `extensions` / the `Skill` tool, the Anthropic Messages mock, the sandbox.
- **[Codex](harness-testing-codex.md)**, driving real `codex exec` against the
  OpenAI Responses mock, keyless. What maps and what doesn't.

## See also

- [API by entry](api/README.md), one page per package entry: what each name is for, typical calls, every export.
- [Testing API overview](api/README.md#picking-a-runner), picking a runner, the `Trace` model, imports. [migration tables](api/migrating.md).
- Checking one surface, cheapest first: [hooks](checking/hooks.md) · [skills](checking/skills.md) · [subagents](checking/subagents.md) · [instruction files](checking/instruction-files.md) · [output styles](checking/output-styles.md) (the three tiers for a style, `replies`, and the per-harness table).
- [API reference (generated)](https://zernie.github.io/testbud/api/), the exhaustive symbol-level reference for every entry point, incl. the `testbud` root and `testbud/eval`.
- [Compiled hooks](compiled-hooks.md), author a hook that can't be wrong (a pure typed function testbud compiles). The gate instrument beside these test tiers.
- [Linting your instruction files](lint.md), the linting layer.
- [`docs/harnesses.md`](harnesses.md), how you pick a harness (by import) + the capability matrix.
- [`docs/safety.md`](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded), what the sandbox isolates vs records.
- [Where each testing-API use case is proven](../CONTRIBUTING.md#where-each-testing-api-use-case-is-proven), every use case mapped to its tier + file.
- [`railway-subagents.md`](railway-subagents.md), the railway/Result subagent contract end to end (typed outcome, compose flat workers, assert deterministically).
