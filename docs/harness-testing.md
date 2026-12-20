# Testing your harness

**You wired a hook, but does it actually block? Does your skill load and stay
inside its tools?** Your hooks, skills, settings, and instruction file are
**code**, and right now they're untested. A test proves they do their job as
built: hooks block, a skill loads and stays inside the tools it declares, a
subagent's typed outcome validates, the assembled agent does not run the
dangerous thing. Whether a skill _fires_ on the right prompts is a question only
a real model can answer: that is an [eval](#eval-measure-a-skill-fires-triggerrate).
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
and scripted shell calls, and `runEval` does not run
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

## What's covered today

What a test and an eval can check today, by surface. This table is the one home for it, and the README and testbud.dev link here. Claude Code is the reference adapter. The last row is Codex.

| Surface                                                                   | Unit / static                           | Integration (no key)                     | Eval (real model)               |
| ------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------- | ------------------------------- |
| [Hooks](checking/hooks.md), Bash / SessionStart / Stop / UserPromptSubmit | ✅ logic                                | ✅ fires                                 | ✅                              |
| [Hooks](checking/hooks.md), Edit / Write                                  | ✅ logic                                | ✅ fires (assert by effect)              | ✅                              |
| [Hooks](checking/hooks.md), PreCompact / Notification / SessionEnd        | ✅ logic                                | n/a (mock can't trigger)                 | 🟡                              |
| [Instruction file](checking/instruction-files.md) (CLAUDE.md / AGENTS.md) | ✅ refs                                 | 🟡 present, not behaviour                | ✅ behaviour                    |
| [Skills](checking/skills.md)                                              | ✅ loads + description                  | ✅ resolves as a plugin extension        | ✅ activation                   |
| [Subagents](checking/subagents.md) (`agents/`)                            | ✅ tool rail                            | 🟡 rail not live-armed                   | ✅ via Task                     |
| [Output styles](checking/output-styles.md)                                | ✅ has a test (`untested-output-style`) | ✅ reaches the model                     | ✅ followed (with/without arms) |
| MCP servers                                                               | ✅ tool refs (`testbud:mcp`)            | 🔴 not wired in                          | 🔴 no live eval                 |
| settings.json                                                             | 🟡 assert merged                        | ✅ applied                               | ✅                              |
| Slash commands (`commands/`)                                              | 🔴                                      | 🔴 loaded, not invoked                   | 🔴                              |
| Any surface, on [Codex](harnesses.md#what-works-on-codex)                 | ✅ refs (`lint`)                        | 🟡 `runHook`, text turns, scripted shell | 🔴 `runEval` does not run       |

✅ shipped · 🟡 partial · 🔴 gap · n/a: not applicable.

Notes on the partial cells, by tier:

- **Edit / Write hooks**: the scripted model can call them and the hook fires, but Claude Code reports no hook event for these tools in its headless stream, so assert by the effect (a file the hook wrote, a file left unchanged), not by `check.hook`. **PreCompact / Notification / SessionEnd / SubagentStop** hooks have logic you can unit-test with `runHook`, but the scripted mock model cannot make them fire.
- **Subagents** (`agents/`) are materialized by the plugin loader but the rail is not live-armed, and **slash commands** (`commands/`) are materialized but not invoked. **MCP servers** are not wired into the machine (the loader warns). Bring your own for an eval.
- `loadPlugin(...).warnings` surfaces these cells for a given plugin, so a "load the whole plugin" test never silently runs an empty machine (for example a subagents-only plugin such as wshobson/agents `tdd-workflows`, which ships 2 agents + 4 commands and **no** hooks).
- Below the three runtime tiers sits a **static, model-free floor**: skills load and resolve with a usable `description` (`src/adapters/claude-code/skills-dogfood.test.ts`), and `testbud lint`'s per-kind [`untested-skill`](rules/untested-skill.md) / [`untested-subagent`](rules/untested-subagent.md) / [`untested-hook`](rules/untested-hook.md) / [`untested-output-style`](rules/untested-output-style.md) rules flag any skill, hook, subagent or output style that ships with no test or eval at all. That is the "is there even a test?" check that precedes "does the test pass?".
- The **subagent tool-contract rail** (`hook-runtime agent`) makes the `agents/` Hook-unit cell green: the generated `PreToolUse` hook that enforces an agent's declared `tools:` is `runHook`-testable like any other hook, and the declared list and the enforced rail are compiled from one source (proven by a round-trip test). The deterministic cell stays partial for an honest reason: Claude Code does not surface the active subagent to hooks, so arming the rail in a live session (`.testbud/active-agent.json`) is still unsolved. The logic is proven at the unit tier, not yet end-to-end in a real dispatch.

The file that proves each use case of the API is in [CONTRIBUTING.md](../CONTRIBUTING.md#where-each-testing-api-use-case-is-proven).

## macOS and Linux

Every tier runs on both, and CI runs the test suite on both. What differs is only what each OS needs installed:

| tier                                                                                                     | macOS                                                 | Linux                               |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------- |
| `runScript`, `runHook`, your own code (confined; without a sandbox it refuses unless you opt out)        | nothing extra                                         | `bubblewrap` and `socat` to confine |
| `runHarnessTest` on your own project (`project: { dir }`, no `extensions`)                               | the `claude` CLI (no key)                             | the `claude` CLI (no key)           |
| the same, with code you don't trust (confined), this includes any plugin loaded as an `extensions` entry | nothing extra (the sandbox ships with testbud)        | `bubblewrap` and `socat`            |
| an eval with `env: { kind: "docker" }`                                                                   | Docker Desktop, and a token from `claude setup-token` | the docker service                  |

One difference in what confinement promises: macOS has no process namespace, so a background process a confined command starts can outlive the run. Details: [Sandboxing](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded), [Evals](evals.md#what-it-needs).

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

| I want to check…                                                                              | Use                                                                                                                      | Needs                   |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| my **helper script** does what it claims                                                      | [`runScript`](#test-a-plain-program-runscript)                                                                           | nothing                 |
| my **[hook](checking/hooks.md)** blocks/allows an event                                       | [`runHook`](#test-a-hook-in-isolation-runhook)                                                                           | nothing                 |
| my **[safety hook](checking/hooks.md)** really blocks `rm -rf`, force-push, `curl \| sh`      | [`runGuardrail`](#prove-a-guard-actually-blocks-the-disaster-battery)                                                    | nothing                 |
| my [hook](checking/hooks.md)/[skill](checking/skills.md) is **wired in** and runs when called | [`runHarnessTest`](#test-the-assembled-machine-runharnesstest)                                                           | harness CLI, no key     |
| my **[output style](checking/output-styles.md)** loads, and what each reply printed           | [`runHarnessTest(adapter, { outputStyle })`](checking/output-styles.md#harness-tier-runharnesstestadapter--outputstyle-) | harness CLI, no key     |
| my **[subagent](checking/subagents.md)** returned a valid typed outcome                       | [`experimental_assertAgentOk`](#assert-a-subagents-typed-outcome-railway--result)                                        | nothing, or harness CLI |
| my **[skill](checking/skills.md) fires** on the right prompts (recall + precision), _eval_    | [`triggerRate`](#eval-measure-a-skill-fires-triggerrate)                                                                 | a real model            |
| a change **moves the agent's behaviour** (A/B, with stats), _eval_                            | [`abTest`](#eval-measure-a-change-moves-behaviour-abtest)                                                                | a real model            |
| the **references** my [CLAUDE.md](checking/instruction-files.md) cites are real               | [`testbud lint`](lint.md)                                                                                                | nothing                 |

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
`check.writes` **fails** on an unrecorded result rather than pass having looked
at nothing:

```ts
const r = runScript("bash scripts/build.sh", {
  cwd: repoDir,
  sandbox: "strict",
});
assertChecks(r, [check.writes({ only: [/^dist\//] })]); // meaningful: writes were actually recorded
```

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
  `userSettings` goes into that HOME's user layer.
- **Plugins are extensions.** `extensions: [{ kind: "plugin", dir }]` loads a
  plugin from outside the project, snapshotted for the run.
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
import { claudeCodeAdapter } from "testbud/harness/claude-code";

const r = await runHarnessTest(claudeCodeAdapter, {
  project: { dir: "." },
  prompt: "refactor the billing module",
  model: [{ text: "on it" }], // the scripted model turns
});

assertChecks(r, [
  check.hook("UserPromptSubmit"), // it actually fired
  check.output(/on it/), // …and the run completed
]);
```

A plugin loaded as an extension is always treated as foreign code, so its hooks
run [confined](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded). With no sandbox installed the run refuses. To run a
plugin you trust without one, say why with `sandbox: { dangerouslyUnsandboxed: "<why>" }`,
or `sandbox: { external: "<what isolates it>" }` inside a container; the
statement is the record:

```ts
const r = await runHarnessTest(claudeCodeAdapter, {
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

## Eval: measure a skill fires (`triggerRate`)

> **Eval tier, needs a real model.** This is a measurement, not a test: it
> reports a rate across trials and spends model calls (on your subscription).
> The deterministic tiers above prove a skill is wired in. Only this proves it
> is picked. See [Test or eval?](#test-or-eval).

A skill's whole value is its description **activating on the right task**, the #1
skill-authoring pain, and a property only a real model decides. The deterministic
tiers prove the _wiring_. This proves the _activation_.

`greet.eval.ts`, a file that **describes** the measurement; `testbud eval` runs
it (see [Eval files describe their eval](#eval-files-describe-their-eval)):

```ts
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({
    plugin: ".",
    skill: "my-plugin:greet", // the skill as it fires: plugin, colon, skill
    prompts: ["say hi to the team", "greet the new hire"], // recall
    irrelevant: ["sum 2 and 3"], // precision
  }),
  name: "greet-fires",
  trials: 5,
  // the report is printed for you; this is the part only you can write.
  assert: (r) => [
    r.rate.atLeast(0.6, (v) => v.interval.lo),
    r.falsePositiveRate.atMost(0.1, (v) => v.rate),
  ],
});
```

```bash
npx testbud eval greet.eval.ts   # 3 prompts × 5 trials = 15 runs
```

`prompts` measures **recall** (does it fire when it should); `irrelevant`
adds **precision** (a too-broad description that hijacks unrelated work fails too).
Bodies are stubbed by default (firing is a frontmatter property, decided before
the body loads), so a run is much cheaper, and the options are checked before
the first run: an empty prompt list, a prompt listed twice and a skill id that
names no skill of the plugin are refused with the fix. It runs on the realistic
selector model (`sonnet`). The batteries, the pieces they are made of and every
option are in [What an eval can measure](eval-measurements.md#the-batteries).

> **Whole plugin at once:** `testbud audit <plugin>` measures recall / precision
> for every model-invocable skill (auto-generated probes) and prints it as the
> behavioral column of the audit report (interactive). For automation call this directly.
> Same engine, batch front-end.

### When it reports 0% on everything, suspect the wiring first

A total zero looks exactly like a result: the run executed, the report is
well-formed, every line reads `0.00`, and it is usually a setup mistake. The
three causes, in the order they bite:

1. **the skill id**, `check.skill` matches the **namespaced** id
   (`<plugin>:<skill>`). A bare name never matches, which is why `triggerRate`
   refuses one and lists the plugin's skills;
2. **the `plugin` path**, it must point at a directory with a plugin manifest
   (a loose `.claude/skills` directory goes in `skillsDir` of your own `task`);
3. **the project**, a run starts in an **empty** cwd, so a prompt about a file
   that does not exist is one the model is right to decline.

A skill the harness cannot observe firing is not a 0%: the report reads it as
**unmeasured**, and a claim over it fails the eval instead of passing it
([the promise](eval-measurements.md#what-testbud-promises-about-missing-runs)).
A _partial_ rate is left alone: it is a real measurement, and a tool that hedges
on good data gets ignored.

### Is a cheaper model a valid floor?

The obvious economy is to measure on the weakest model, if a description fires
there it fires on a stronger one, the way you test against the oldest supported
runtime. That holds only if

```
fires on the weak model  =>  fires on the strong one
```

and that is not obvious, because selection is **routing**, not raw capability: a
stronger model can legitimately route elsewhere, doing the work itself or picking
a more specific sibling.

**Measured 2026-08-11, it does not hold.** 21 skills × 4 prompts, one trial
each, whole-harness against 37 competing skills: of 84 shared prompts, **3 fired
on haiku and not on sonnet**, and one skill scored **haiku 1.00 against sonnet
0.75**. That is enough to reject the argument, it needs containment to hold, not
to usually hold, and not enough to claim it breaks often. Hence the `sonnet`
floor. To compare two models, run the same eval twice with `model` set
differently and read each `perPrompt` row of the report. The same comparison
answers "which prompts did my description edit break?": run before and after and
look for rows that fell. Keep the two directions apart:

- **weak-only**, fired on the weak model, not the strong one. Each is a
  **counterexample**: the weak model is not a floor, it is a different router.
- **strong-only**, fired on the strong model only. **Expected, not a failure.**
  This is the under-selection the `sonnet` floor exists for.

⚠️ At one trial per prompt each cell is one observation, so one weak-only
prompt is noise rather than a counterexample. And where firing is **inferred**
rather than observed, Codex emits no skill-selection event, which is why its
trigger-rate is flagged experimental, the comparison inherits that uncertainty
and can manufacture counterexamples out of it.

## Eval: measure a change moves behaviour (`abTest`)

> **Eval tier, needs a real model**, like the section above. See
> [Test or eval?](#test-or-eval).

When the question is the **lift** a change buys, does this hook/skill/rule
actually change what the agent does?, run an A/B. `abTest` drives the real model
`trials` times per case and arm and compares one score between the baseline and
the treatment, so you can tell a real gap from sampling noise. You say which
arm is which and which way is better for each scored field:

```ts
import { abTest, defineEval } from "testbud/eval";

declare const refsHook: unknown; // your PostToolUse hook entry
const files = { "src/billing.ts": "export function chargeCard() {}" };

export default defineEval({
  ...abTest({
    cases: () => [
      { prompt: "Document chargeCard in SKILL.md, referencing it by name." },
    ],
    arms: {
      vanilla: { project: { files } },
      gated: {
        project: { files },
        settings: { hooks: { PostToolUse: [refsHook] } },
      },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run, ctx) => {
      const read = await run.file("SKILL.md");
      if (read.state === "unreadable") return ctx.cannotTell(read.why);
      return {
        marked:
          read.state === "present" && read.text.includes("testbud:symbol"),
      };
    },
    baseline: "vanilla",
    treatment: "gated",
    better: { marked: "higher" },
  }),
  name: "refs-hook-marks-symbols",
  trials: 6,
  assert: (r) => r.deltas.marked.equals("better", (v) => v.verdict),
});
```

A delta's verdict is `better` or `worse`, and only when the test finds a
signal: disjoint Wilson intervals for a boolean score, Welch's t-test for a
number. Without a signal the delta is unmeasured and the claim over it is
unknown, so the eval ends incomplete (exit `3`): raise `trials`. Each arm's mean cost and duration
are in the report (`r.usage.vanilla.cost`).

> **Testing _one_ skill with no on/off variant?** Don't force an A/B: score the
> output directly with your own scorer and gate its `rate()`. That's the right
> oracle for "is this skill any good?". A/B is for "does it _move_ behaviour vs
> off?". Both are in [What an eval can measure](eval-measurements.md).

> **Scoring the agent on bugs you already fixed?** `experimental_regressionCases`
> rebuilds your repo as it was before each fix and scores every trial with the
> fix's own tests, in the older `runEval` shape:
> [reference](api/eval-legacy.md#measure-the-agent-on-your-own-fixes-experimental_regressioncases).

> **Note:** the older `runEval` shape runs on Claude Code only
> ([what works on Codex](harnesses.md#what-works-on-codex)). On Codex, skill
> firing is inferred rather than observed, so read a trigger rate there with
> that in mind.

## Keep eval results fresh in CI (the lock)

Real-model evals run on your subscription, so they run **on your machine, never in
CI**. That leaves one classic bug: you tweak a skill, forget to re-run the eval,
and ship stale numbers. The **eval lock** catches it, a small committed file that
CI checks **with no model and no API key**.

You mostly won't touch this by hand. The `test-harness` skill records the lock
when it runs an eval, and a hook reminds the agent to refresh it after an edit.
Here's the whole loop:

```
  YOU / the test-harness skill            CI  (no model, no key)
  ────────────────────────────            ─────────────────────
  run the eval  ─────────────┐
                             ▼
            testbud eval --update           testbud eval --check
            writes the lock file  ──commit──►  re-hashes the inputs
            (.testbud/eval-locks/)                    │
                                          same inputs? ├─ yes ─► ✅ pass (replays)
                                                       └─ no ──► ❌ "stale, re-run --update"
```

What each command does:

| Command                 | Runs where   | Needs a model?    | Does                                                   |
| ----------------------- | ------------ | ----------------- | ------------------------------------------------------ |
| `testbud eval --update` | your machine | ✅ yes (your sub) | records the result to a committed lock                 |
| `testbud eval --check`  | CI           | ❌ no             | verifies the committed result still matches the inputs |

It's the `npm ci` / `cargo-insta` pattern. `--check` hashes the eval's inputs
(skill text, prompts, model) and fails if they changed without a re-run. You review
the committed diff, `recall: 0.90 → 0.65` is the quality gate.

Two things keep it low-noise:

- ✅ **Change a threshold** in your test → valid replay, no model call. Your own
  `assert` claims re-run against the saved results.
- ❌ **Change an input** (skill text, prompts) → stale → re-run `--update`.

ℹ️ **Honest scope:** the lock proves "your saved numbers match your current
inputs," not "they reflect today's model." Re-run `--update` when you want fresh
numbers. In CI it's `command: eval-check`. It fails until you commit your first lock
(there is nothing to verify before that). `testbud init` scaffolds the job as
`npx testbud eval --check --min=0`, so a repo with no eval file yet stays green and
the first eval file turns it red until its lock is committed.

### Every value in the spec

This part is about the older, deprecated measurement keys (`runEval`,
`measureTriggerRate`, `measureSelectionMatrix`). What the lock of a
cases/task/score/report eval tracks is in
[Locks and `--check`](eval-measurements.md#locks-and---check).

The lock hashes every value the spec holds, not only the skill text and the
prompts, so `--check` goes stale when any of them moves. That includes a value
your eval file computes when it runs, such as a `fired` check whose skill id
comes from an environment variable: the file's bytes stay the same, the value
does not.

| In the hash                                                                        | Left out, so a change replays                                              |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `fired` and `checks`, with their arguments (`check.skill("x:a")` is not `"x:b"`)   | sample size and pacing: `trials`, `concurrency`, `timeoutMs`, `spacingSec` |
| `task`, `prompts`, `settings`, `fixture`, `allowedTools`, `model`, `effort`, `env` | the `sandbox`: where the runs execute, not what they measure               |
| the plugin, skills and project files, by their content                             | the lock's own settings, and an `inherit: "all"` env's `reason`            |

A function in place of a check (`fired: (t) => …`) is hashed as "a function":
its body is your code, which the lock tracks with the eval file (below).

**A value the lock cannot hash is refused** before the first model call,
naming where it is, for example `spec.arms.run.settings.limit: NaN is not a
finite number`. That covers `NaN` and `Infinity`, a `Map`, `Set`, `Date` or
other class instance, a value that contains itself, and a value that reads
differently each time it is read (a getter, a clock). JSON would write each
of them as something else, and two different specs would get the same lock.

**The older `measureSelectionMatrix` key has a lock too.** Its spec has no `name`, so the
lock is keyed by the eval file that declares it: `testbud eval <file>
--update` records it and `--check` replays it, like the other two
measurements. Run any other way, `--check` refuses it rather than start the
harness.

A lock recorded before the spec values were hashed still replays, with a note
on every `--check`, until the next `--update`.

### Which model served the runs

The lock records which model answered the runs, one entry per model the eval
asked for: the model the harness named, and how many runs named it. It is an
output of the runs, so it is never hashed: a different served model never makes
a lock stale.

```
$ npx testbud eval --update
eval lock "greet-fires": which model served the runs:
  requested "sonnet" → served claude-sonnet-5-5
  served model moved under "sonnet": claude-sonnet-5-4 → claude-sonnet-5-5
```

- `--update` prints that line for each requested model, and a `moved` line
  when the served model differs from the lock it replaces, so the diff you
  review says the numbers came from another model.
- `--check` prints the line when the served model is spelled unlike the
  request, such as an alias answered by its dated snapshot, or a usage cap
  that switched the model before the eval's first run. It informs and never
  fails.
- A model that changes **during** the eval is a lost run
  ([`model-substituted`](eval-measurements.md#what-a-run-carries)) and
  stops it. A report whose runs name two served models under one request is
  incomplete and writes no lock.
- A harness that names no model (Codex) records "no reported model" with why.
- A lock recorded before testbud recorded the served model still replays,
  with a note on every `--check`, until the next `--update`.

### What the lock tracks besides the spec

`testbud eval --update` also records what the eval's own code depends on, so
`--check` goes stale when any of it changes, not only the skill and prompts:

| Tracked input                         | What counts                                                                                     | Stale on `--check` when                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **The eval file**                     | its bytes, except the `assert` and `skipIf` of `defineEval({ … })`                              | any other edit, a comment included                         |
| **Code it imports**                   | every module the eval file reaches, your own files and packages, and how each import resolved   | a file's bytes change, or an import now resolves elsewhere |
| **Files its code reads**              | files in the repository that the eval's code read, opened, checked or copied while it ran       | a file's bytes change, or it is gone                       |
| **Files its code looked for**         | a file the eval's code read, `stat`-ed or `existsSync`-ed and found absent (an `override.json`) | the file appears                                           |
| **Imports that failed**               | an optional `import` or `require` in a `try` that did not resolve when recorded                 | it resolves                                                |
| **Environment variables you declare** | the names in `lock: { env: ["THRESHOLD"] }` on the eval spec, by a hash of their value          | a value changes, set or unset included                     |

**How an import is checked.** The lock records each import as the importing
file, the specifier and the file it resolved to. A package is named by name and
version, never by its path. `--check` resolves each import again, from where
the importing file is now, the way Node does. So these all go stale: a package
hoisted or nested differently, a new nearer `node_modules`, and an edit to an
`imports`, `exports` or `main` field, or to a tsconfig path an import used
(a TypeScript eval run through `tsx`).

**Where keys start.** Keys are paths from the top of the git repository, so a
file in a sibling folder of a monorepo is tracked, and a checkout at another
path, a pnpm layout or another Node version replays the same lock. An import by
absolute path or `file:` URL is stored from the same root, so no path of your
machine lands in the lock. Outside git,
keys start at the nearest folder with a `package.json`. Record and check the
lock the same way: a lock recorded inside git and checked outside it goes stale.

What it does not lock, and says so:

- ⚠️ **An environment variable your code reads but does not declare.** A change
  to it still replays. Every `--update` and `--check` prints its name.
  Declare it in `lock.env` to lock it. Never declare a secret: a hash of a short
  value can be guessed.
- ⚠️ **The whole environment, passed on.** A spread of `process.env`, or a child
  process started with it, does not count as reading each variable, so the
  machine's variable names never reach the lock. `--update` notes it once.
- ⚠️ **A file git ignores** (a `.env`, say) is read but not tracked, so its
  contents never reach a committed lock. `--update` names it. So is a file git
  cannot answer for, such as one inside a submodule: it stays out of the lock
  rather than risk an ignored file's hash getting in.
- ⚠️ **A file outside the repository** is read but not tracked: it has no key
  that holds on another machine. `--update` names it.

What it cannot see at all:

- **Reads from a child process, a worker or native code.**
- **A directory listing**: which names a directory holds is not tracked, so a
  new file a glob would pick up does not make the lock stale. A `stat` of a
  directory tracks only that it is one.
- **Code deep in a call chain.** A read counts as the eval's when the eval's
  code is within the 40 innermost stack frames.
- **A `require` that only a custom loader hook resolves.** `--check` resolves
  a `require` with Node's own resolver, so such an import reads as stale.

**Which `fs` calls count.** Every function `node:fs` and `node:fs/promises`
export is either recorded as a read of the path it is given or left out for
one of these reasons. A test fails when Node adds a function on neither list.

- Recorded: `readFile`, `createReadStream`, `openAsBlob`, `open` with a read
  flag, `existsSync`, `exists`, `access`, `stat`, `lstat`, `realpath`,
  `readlink`, and the source of `copyFile` and `cp` (each file under a copied
  folder), in their `Sync` and promise forms.
- Writes, which are not inputs: `appendFile`, `appendFileSync`, `chmod`,
  `chmodSync`, `chown`, `chownSync`, `createWriteStream`, `lchmod`, `lchmodSync`, `lchown`,
  `lchownSync`, `link`, `linkSync`, `lutimes`, `lutimesSync`, `mkdir`,
  `mkdirSync`, `mkdtemp`, `mkdtempSync`, `rename`, `renameSync`, `rm`,
  `rmSync`, `rmdir`, `rmdirSync`, `symlink`, `symlinkSync`, `truncate`,
  `truncateSync`, `unlink`, `unlinkSync`, `utimes`, `utimesSync`, `writeFile`,
  `writeFileSync`, and `open` with a write flag.
- Calls on an open file descriptor, whose `open` is recorded: `close`,
  `closeSync`, `fchmod`, `fchmodSync`, `fchown`, `fchownSync`, `fdatasync`,
  `fdatasyncSync`, `fstat`, `fstatSync`, `fsync`, `fsyncSync`, `ftruncate`,
  `ftruncateSync`, `futimes`, `futimesSync`, `read`, `readSync`, `readv`,
  `readvSync`, `write`, `writeSync`, `writev`, `writevSync`.
- Directory listings, see above: `glob`, `globSync`, `opendir`, `opendirSync`,
  `readdir`, `readdirSync`.
- Watchers, which read nothing: `watch`, `watchFile`, `unwatchFile`.
- File-system totals, not a file: `statfs`, `statfsSync`.
- Classes and an internal helper, not calls on a path: `Dir`, `Dirent`,
  `FileReadStream`, `FileWriteStream`, `ReadStream`, `Stats`, `WriteStream`,
  `_toUnixTimestamp`.

Two ways a lock goes stale without a real change, both toward re-running, never
toward a wrong replay:

- An `assert` defined outside the `defineEval({ … })` call (passed in as
  `assert,` or by a spread) is not cut out of the eval file, so an edit to it
  reads as a change.
- `--check` must run under `testbud eval`, which starts each eval with Node's
  `--experimental-import-meta-resolve`. Under another runner `--check` reports
  the lock as stale and names `testbud eval --check` as the fix.

`--update` outside `testbud eval` refuses to overwrite a lock that tracks
these inputs, before the first model call, rather than replace it with one
that tracks nothing.

`--update` needs Node 22.15 or newer, which can report every module an eval
imports. On Node 22.12 to 22.14 it refuses before the first model call, naming
the version. A lock recorded before tracking existed still replays, with a note
on every `--check` saying an edit to the eval's code would not be caught until
the next `--update`.

### Three files, three different jobs

An eval leaves up to three artifacts behind and they are easy to confuse, the
product's own author could not tell the lock from the cache, which is what
prompted this table.

| Artifact                     | What question does it answer?                                  | Where                                  | Who writes it                        | Committed?                           |
| ---------------------------- | -------------------------------------------------------------- | -------------------------------------- | ------------------------------------ | ------------------------------------ |
| **Ledger** (flight recorder) | "what did my harness actually do, locally, over time?"         | `.testbud/runs.jsonl`                  | every run, automatically             | ❌ local only, testbud ignores it    |
| **Cache**                    | "can I re-score this eval without paying for the model again?" | `.testbud/eval-cache/`                 | `cache: "readwrite"` on an eval spec | ❌ local only, testbud ignores it    |
| **Lock**                     | "do my committed numbers still match my current inputs?"       | `.testbud/eval-locks/<name>.lock.json` | `testbud eval --update`              | ✅ **yes, this is the one CI reads** |

**The lock is the only one that leaves your machine.** Run a hundred evals and
commit no lock, and CI can verify nothing: the ledger and the cache are both
gitignored by design, testbud keeps them in `.testbud/.gitignore` itself, so
there is nothing to add to yours. `testbud audit` says so out loud when it finds
eval runs in the ledger and no committed lock.

The one design difference worth knowing: **the cache keys on the harness binary
version and the lock deliberately does not.** The cache's key is strict because
replaying a recorded model call under a different `claude` build would not be an
honest replay. The lock's key is loose on purpose, CI pins one `claude` version
and your laptop has another, so folding that in would fail `--check` on every PR
without any input having changed.

**How the agent gets reminded** is a hook that injects the nudge as
`additionalContext` (Claude Code and Codex both honor it). On Codex the edit nudge
is silent today, because `apply_patch` carries no file path
([every Codex gap](harnesses.md#every-known-gap-on-codex)). See the per-harness guides:
[Claude Code](harness-testing-claude-code.md#keeping-eval-results-fresh--the-nudge-claude-code)
· [Codex](harness-testing-codex.md#keeping-eval-results-fresh--the-nudge-codex).

## Advanced

These ride on the eval tier, reach for them when the basic measure isn't enough.
Each has its full API on the [`testbud/eval` page](api/eval.md).

- **Significance**, `abTest` gives each scored field a verdict (`better` or `worse`) only when the gap clears the computed noise floor: disjoint Wilson intervals for a 0/1 metric, Welch's t-test for any other. No signal reads as unmeasured: raise `trials`. [Reference](eval-measurements.md#abtest-does-a-change-move-a-metric).
- **Cost / concurrency**, `concurrency`, `maxCostUsd` and `missing` on the eval, and `usage()` in the report for the mean cost and duration of the scored runs.
- **Your own measurement**, a scorer, a statistic or a whole battery, built from the same public pieces the built-in batteries use: [build your own](eval-measurements.md#build-your-own).

## Run it in CI

Two surfaces, both dogfooded in this repo's own [`ci.yml`](../.github/workflows/ci.yml):

**The CLI** discovers and runs scripts, no runner needed, name them
`*.harness.mjs` / `*.eval.mjs` (JS **or** TS):

```bash
testbud test            # *.harness.mjs — deterministic, no key (runs in CI free)
testbud eval --trials=6 # *.eval.mjs — real model, on a keyed job only
```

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

### Eval files describe their eval

A `*.harness.mjs` is a **program**: it is free, so running it is the point. A
`*.eval.mjs` is a **description**: it spends real money, so it must not be able
to run itself.

```ts
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({ plugin: ".", skill: "me:greet", prompts: ["say hi"] }),
  name: "greet-fires",
  trials: 3,
  assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
```

The file's default export is the eval: `cases`, `task`, `score` and `report`
(from a battery, or written by hand), `trials`, and an `assert` that returns
the claims the report must satisfy. Optional fields include `name` (it names the
lock), `skipIf()` (returns a reason to skip: a loud `⊘ SKIPPED`, never a silent
green), `missing`, `maxCostUsd` and `sandbox`
([every field](eval-measurements.md#what-an-eval-is)). `testbud eval` runs the
eval, prints the report, fails a run that executed zero trials, and then judges
your claims.

**Why not just call the runner at the top of the file?** Because in ESM `import`
IS execution, so the cheapest imaginable question, "does this file even parse?"
spends money when asked with `import()`. That happened here, and was paid for.
No guard can close it: under `node -e 'import(f)'` there is no `process.argv[1]`,
so nothing distinguishes it from a legitimate runner doing the same import. A
description has nothing to run, which is a different kind of answer.

Three consequences worth knowing up front:

- **`node x.eval.ts` fails loudly** and tells you to run `testbud eval`. It
  does not quietly do nothing, which would be the same defect in a new place.
  To run an eval from a script on purpose, call `paid_runEval`.
- **`node --check x.eval.mjs`** is the free syntax check. It never executes.
- **`trials` comes from the eval**, and `testbud eval --trials=N` overrides it.
  No eval file reads `process.argv` or `TESTBUD_TRIALS`.

Coming from an eval file that declares `runEval`, `measureTriggerRate` or
`measureSelectionMatrix`, or one that ran itself? The steps are in
[Migrating an eval](api/migrating.md#migrating-an-eval-to-cases-task-score-and-report).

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

The **eval** axis is separate: real-model evals run **locally on your
subscription** (`testbud eval --update`), not on every PR. What CI runs is the
deterministic [staleness gate](#keep-eval-results-fresh-in-ci-the-lock):
`testbud eval --check` (or `command: eval-check`), which verifies your committed
eval results with no model.

### What is intentionally not unit-tested

Only the real-`claude` subprocess is out of the unit gate: `runHarnessTest`, `judge()`'s model call, and the eval engine's default agent runner spawn the CLI (and, for evals, a real model). A unit test cannot drive that deterministically, but everything _around_ it is pinned. The eval **orchestration** takes an **injected runner**, so the loop, concurrency, budget, usage aggregation and significance run against canned stream-json with no model, and your own scorers and statistics run on recorded samples through `runReport` from `testbud/eval/testing`. The mock model (`src/mock-model.ts`), the loader, the parsing and the matchers are unit-tested too. End-to-end behaviour is exercised by the example suite in CI: the deterministic examples (`*.harness.mjs`) run with **no API key** (real `claude` + scripted mock model), so they are CI-affordable. The evals (`*.eval.mjs`) cost real model calls and run manually or in a keyed job.

### JavaScript or TypeScript? Both.

`testbud test` / `testbud eval` accept scripts in **either language**: the glob is `*.harness.*` / `*.eval.*` over `.mjs` `.cjs` `.js` `.mts` `.cts` `.ts` (`src/adapters/claude-code/run-scripts.ts`). Discovery is name-only and scoped to those infixes, **never `*.test.*` / `*.spec.*`**, so it does not pick up your vitest / jest / Playwright files (and it ignores `node_modules` and `dist`). A JavaScript harness file runs as a plain `node <file>` (an eval file only through `testbud eval`). A TypeScript file runs through **`tsx`** when it is installed, else **Node's native type stripping** (Node >= 22.6), with an actionable error if neither is available.

A bare `testbud eval` (no target) discovers the whole tree, and each eval runs the **real model on your subscription**, so it **asks before fanning out**: name the eval(s), pass `--all`, or answer the terminal prompt. Headless with none of those, it refuses (exit 2) rather than spend quota. `testbud test` is free and deterministic and always runs. The deterministic API also folds into an existing vitest / jest suite (`testbud/vitest` and `testbud/jest` matchers): the CLI is the zero-dep floor, not a required second runner, and `eval` stays its own surface (real-model, statistical).

The **API itself is fully TypeScript** (`src/*.ts`, shipped with `.d.ts`). The whole unit suite and the type smokes in [`test/types/`](../test/types/) are TypeScript, so the project dogfoods the typed path, and those smokes are a typed worked example of the matcher types. The canonical examples under `examples/harness/` stay **`.mjs` on purpose**: they are the lowest-common-denominator demos, which must run with nothing but Node (no `tsx`, no loader, no build) so a copy-paste into any repo just works. Your own scripts are under no such constraint.

- **Zero-dep CLI tier**: `.mjs` (or `.ts` if you have `tsx` / Node >= 22.6), via `testbud test`.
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

- [`hook-unit.harness.mjs`](../examples/harness/hook-unit.harness.mjs), `runHook`, no harness CLI (the cheap base).
- [`policy-gate.harness.mjs`](../examples/harness/policy-gate.harness.mjs), a PreToolUse Bash gate + SessionStart setup, deterministic.
- [`plugin-cohesion.harness.mjs`](../examples/harness/plugin-cohesion.harness.mjs), load a whole plugin, assert multiple hooks fire together.
- [`railway-result.harness.mjs`](../examples/harness/railway-result.harness.mjs), assert a subagent's typed outcome (`experimental_assertAgentOk`/`Err`/`Result`), deterministic, no key.
- [`effect-boundary.harness.mjs`](../examples/harness/effect-boundary.harness.mjs), assert a unit stayed inside its declared write surface (`check.writes` / `check.tool(…, { max: 0 })`), deterministic, no key.
- [`oh-my-claudecode-eval.eval.mjs`](../examples/harness/oh-my-claudecode-eval.eval.mjs), does a skill's description _fire_? (`triggerRate`)
- [`skill-outcome.eval.mjs`](../examples/harness/skill-outcome.eval.mjs), does a skill change the agent's output?
- [`orphan-process.eval.mjs`](../examples/harness/orphan-process.eval.mjs), is a background process the agent started gone before the attempt is scored? (`env: { kind: "docker" }`, needs Docker. [why](evals.md#ending-every-process-an-attempt-started-docker)). Its twin [`orphan-process-host.eval.mjs`](../examples/harness/orphan-process-host.eval.mjs) runs the same task on the host and scores the orphan as alive.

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
