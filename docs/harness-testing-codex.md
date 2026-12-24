# Harness testing — Codex specifics

The [harness-testing guide](harness-testing.md) is the harness-agnostic core: the
levels, the `Trace` model, the runners, evals. This page is the **OpenAI Codex
adapter** (`testbud/harness/codex`) — how you point the deterministic tier at real
`codex exec`, what maps from the agnostic API, and what doesn't.

Codex support is **WIP (work in progress)** ([what works on Codex](harnesses.md#what-works-on-codex)):
the CLI reads a repo as Codex's when `.testbudrc.json` or `--harness=codex` says so
(`audit` also takes a `.codex/config.toml`), and the adapter is
exported as `testbud/harness/codex`. The layer-2 **deterministic** path —
`runHarnessTest(codex(), spec)` — runs against the real `codex` binary for
**text turns and scripted shell calls**: a `{ tool: "shell", input: { command } }`
turn runs as Codex's own shell command, and the run reports the call and the hooks
that fired around it. Skill firing is not observable on this tier, so a "does my
skill fire" check is not testable here yet. See the capability matrix in
[`docs/harnesses.md`](harnesses.md) for where Codex sits relative to Claude Code.

## Contents

- [Select Codex with `codex()`](#select-codex-with-codex)
- [Settings](#settings)
- [Load a plugin, or a folder of skills](#load-a-plugin-or-a-folder-of-skills)
- [A worked deterministic example](#a-worked-deterministic-example)
- [The OpenAI Responses mock (`startCodexMock`)](#the-openai-responses-mock-startcodexmock)
- [What maps, and what doesn't](#what-maps-and-what-doesnt)
- [Authenticating Codex (for the eval tier)](#authenticating-codex-for-the-eval-tier)
- [Keeping eval results fresh + the nudge (Codex)](#keeping-eval-results-fresh--the-nudge-codex)
- [See also](#see-also)

## Select Codex with `codex()`

`runHarnessTest` has no default harness: its first argument is the harness, and
it is required. Pass `codex()` to run on Codex:

```ts
import { runHarnessTest } from "testbud";
import { codex } from "testbud/harness/codex";

const r = await runHarnessTest(codex(), {
  project: { dir: "." },
  model: [{ text: "done" }],
});
```

## Settings

`codex()` takes two options. Both are records of `config.toml` keys:

| Option         | Where it stands                              | How it reaches Codex                                                                         |
| -------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `settings`     | above the project's own `.codex/config.toml` | `-c key=value` for each key, with `--strict-config`, so Codex refuses a key it does not know |
| `userSettings` | below it; tests only                         | the `config.toml` of a throwaway `CODEX_HOME`                                                |

```ts
import { runHarnessTest, check, assertChecks } from "testbud";
import { codex } from "testbud/harness/codex";

const r = await runHarnessTest(
  codex({
    settings: {
      model_reasoning_effort: "low",
      developer_instructions: "Answer in one line.",
    },
  }),
  { project: { files: {} }, prompt: "hi", model: [{ text: "ok" }] },
);
assertChecks(r, [check.received("Answer in one line.")]);
```

The `model` of the spec is the script. To name the model Codex believes it runs
on, use `settings: { model: "…" }`; a test that names none runs as `gpt-5-codex`.

Codex would ignore some keys, or testbud sets them itself. Those are refused
before the run, with the reason:

| Key                                                                                 | Why                                                                                      |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `approval_policy`, `sandbox_mode`, `sandbox_workspace_write`, `default_permissions` | testbud runs Codex with its approvals and sandbox bypassed, so they would change nothing |
| `model_provider`, `model_providers.mock`, `projects`                                | testbud sets them, to reach the scripted model and to trust the copy                     |
| `features.plugins`, unless it is `false`                                            | testbud turns it off                                                                     |
| `userSettings.model`                                                                | a model named above the project's config wins, so put it in `settings`                   |
| a value TOML cannot hold (`null`, `NaN`)                                            | leave the key out                                                                        |
| a dotted key (`"tools.web_search"`)                                                 | write a nested record                                                                    |

`tools`, `allowedTools`, `permissionMode` and `outputStyle` are not options of
`codex()`: Codex has no counterpart testbud can pass. Each is a type error, and in
JavaScript it throws `codex has no option "tools"; it takes settings, userSettings`.

## Load a plugin, or a folder of skills

```ts
import { runHarnessTest, check, assertChecks } from "testbud";
import { codex } from "testbud/harness/codex";

const r = await runHarnessTest(codex(), {
  project: { files: {} },
  extensions: [{ kind: "skills", dir: "./my-skills" }],
  sandbox: { dangerouslyUnsandboxed: "my own skills" },
  prompt: "hi",
  model: [{ text: "ok" }],
});
assertChecks(r, [check.received("Says hello to the team")]); // the skill's description
if (r.loaded.skills.observable) console.log(r.loaded.skills.items);
```

- **Kinds.** `{ kind: "skills", dir }` is a folder of `<name>/SKILL.md`.
  `{ kind: "plugin", dir }` is a plugin, and only its skills can load.
- **Where they go.** testbud copies each skill into the project copy, at
  `.agents/skills/<name>/`. A skill keeps its bare name.
- **`sandbox` is required.** An extension is foreign code, and testbud has no sandbox for
  Codex yet ([#1014](https://github.com/zernie/testbud/issues/1014)), so the run is refused until you write
  `dangerouslyUnsandboxed` (or `external`) with the reason.
- **Refused before the run:** a plugin that also holds hooks, agents, commands or an
  MCP file; a source with no skill; a skill name the project or another source
  already has.
- **What a test can prove.** That Codex offered the skill to the model. No event
  says a skill fired.

## A worked deterministic example

Codex's non-interactive `codex exec` runs the scripted mock to completion, and the
final assistant text lands in the trace's `output`. The script is text turns
(`{ text }`) and scripted tool calls (`{ tool, input }`) — there's no `scriptModel`
wrapper on the Codex side; you pass the `ModelTurn[]` directly. The example below mirrors the Claude Code "fired and
landed" shape: assert the scripted reply reached the agent's output **and** that
the mock recorded the prompt (so the request actually reached the model):

```ts
import { runHarnessTest } from "testbud";
import { codex } from "testbud/harness/codex";

const r = await runHarnessTest(codex(), {
  project: { files: {} },
  prompt: "say exactly HELLO_CODEX and nothing else",
  model: [{ text: "HELLO_CODEX" }],
  // The codex adapter declares no confined run, so the default "auto" runs
  // an inline spec direct and prints one line saying so (TESTBUD_EXPECT_SANDBOX=1
  // refuses it instead). Say it yourself and the line names your reason.
  sandbox: { dangerouslyUnsandboxed: "a scripted reply, no tools" },
  timeoutMs: 60_000,
});

r.output.includes("HELLO_CODEX"); // the scripted reply reached the output
r.termination?.kind === "exited" && r.exitCode === 0; // it finished on its own
r.modelRequests.length >= 1; // …and the mock recorded the request
// the prompt reached the model:
r.modelRequests.flatMap((q) => q.messages.map((m) => m.text)).join("\n");
```

It needs the `codex` CLI on `PATH`, and no key.

### What the model received

`modelRequests` holds each whole request, so `check.received` finds text from any
file Codex sent:

| Where to look                      | What is there                                                              |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `system`                           | Codex's own built-in prompt                                                |
| a message of role `user`           | `AGENTS.md`, your prompt                                                   |
| a message of role `developer`      | `developer_instructions`, the list of skills                               |
| a message of role `tool`           | what a tool call returned                                                  |
| the first message, of role `tools` | the descriptions of your subagents and of your MCP servers and their tools |

The descriptions of Codex's built-in tools are left out, so a check cannot pass on
them. A test starts at the project root, where Codex does not load a subfolder's
`AGENTS.md`.

### A scripted shell call, and a hook that blocks it

Script the call as `{ tool: "shell", input: { command } }`, the name the Codex
dialect gives its shell. Codex really runs the command, and the run reports it in
`toolCalls` under the name you scripted, with the result Codex sent back to the
model. A Codex hook sees the same call as the tool `Bash`, so a hook on it matches
`^Bash$`:

```ts
import { runHarnessTest } from "testbud";
import { codex } from "testbud/harness/codex";

const r = await runHarnessTest(
  codex({
    userSettings: {
      hooks: {
        PreToolUse: [
          {
            matcher: "^Bash$",
            hooks: [{ type: "command", command: "echo no >&2; exit 2" }],
          },
        ],
      },
    },
  }),
  {
    project: { files: {} },
    sandbox: { dangerouslyUnsandboxed: "my own hook, in a VM I throw away" },
    model: [
      { tool: "shell", input: { command: "touch DENIED" } },
      { text: "done" },
    ],
  },
);

r.toolCalls[0]?.outcome.state; // "denied": the hook blocked the call
r.toolCalls[0]?.resultText; // "Command blocked by PreToolUse hook: no. …"
r.hooks.observable && r.hooks.fired.map((h) => h.event); // ["PreToolUse"]
```

The hook runs because you wrote it in the shape Codex reads. The hook rows testbud
writes into a project do not run yet
([#1040](https://github.com/zernie/testbud/issues/1040),
[#1070](https://github.com/zernie/testbud/issues/1070)).

A call to a name Codex does not offer is still sent: Codex answers it with
`unsupported call: <name>`, and the run records that call as `failed`.

`outcome.state` tells a refused call (`denied`) from one that ran and failed
(`failed`). Codex reports this only in the text it hands the model, so some calls
are `unknown`, with the reason in `outcome.why`:

- a command still running when Codex read its result
- an MCP tool's result: Codex 0.153.0 prints an error in the same form as a success
- a refusal in wording testbud does not know yet

A PostToolUse hook replaces a call's result text, so one that writes Codex's own
refusal text is read as a refusal. A sandbox that stops a command from inside is
`failed`, because the command ran: assert on the file that must not exist.

In an eval on a real model, `codex exec --json` prints no item for a call a hook
or a rule refused, so that call is missing from `run.toolCalls`.

**Keyless.** `codex exec` is pointed at the in-process Responses mock via the
keyless `-c model_providers.mock.*` flag recipe (`codexMockArgs` / `codexMockEnv`
in the Codex runtime) — no `OPENAI_API_KEY`, no network. The driver places the
mock-wiring `-c` flags **after** `exec` (before it they're parsed as global flags
and ignored), runs `--ephemeral` +
`--dangerously-bypass-approvals-and-sandbox` so the turn runs unattended,
`--skip-git-repo-check` so it works in a bare temp dir, and
`--dangerously-bypass-hook-trust` so the copy's hooks run without an approval. HOME
and `CODEX_HOME` are the run's own, so your `~/.codex` stays out.

## The OpenAI Responses mock (`startCodexMock`)

Where Claude Code scripts the **Anthropic Messages** SSE, Codex speaks the OpenAI
**Responses API**: a turn-consuming request hits `POST /v1/responses` with
`Accept: text/event-stream`, and the mock answers with the proven
`response.created → … → response.completed` SSE sequence that makes `codex` emit
one assistant text message. A scripted tool turn is answered with a
`function_call` item instead, which `codex` executes; a `shell` turn goes out as
the `exec_command` function every Codex model declares, with the command as its
`cmd`. Codex sends each call's result back in its next request, and the mock
joins it to the call it served: that is the run's `toolCalls`. There is no
count-tokens endpoint.

`runHarnessTest` starts and stops the mock for you via the driver. To drive it
directly — or to assert over the captured requests — use `startCodexMock` from
`testbud/harness/codex`:

```ts
import { startCodexMock } from "testbud/harness/codex";

const mock = await startCodexMock([{ text: "HELLO_CODEX" }]);
try {
  // point a `codex exec` at mock.url via the keyless -c recipe…
  // mock.requests → each { prompt, model, toolNames } the mock received
} finally {
  await mock.close();
}
```

The wire format is **not guessed** — `renderResponsesSSE` emits the exact 9-event
sequence captured from live `codex` traffic (codex-cli 0.139.0), and a gated test
drives real `codex exec` against it.

## What maps, and what doesn't

| Surface               | Codex                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instructions          | `AGENTS.md` (plain markdown) — Lint compiles + verifies it; CC output byte-identical                                                                                                                                                                                                                                                                                                                                              |
| Skills                | minimal `SKILL.md` (`name`/`description`, via `dialect.skillFrontmatterKeys`)                                                                                                                                                                                                                                                                                                                                                     |
| Deterministic harness | ✅ `runHarnessTest(codex(), spec)` against real `codex exec` (keyless)                                                                                                                                                                                                                                                                                                                                                            |
| Hook veto             | ✅ same wire level as CC — block via exit 2                                                                                                                                                                                                                                                                                                                                                                                       |
| Plugin/MCP manifest   | TOML (`config.toml` + `[mcp_servers]`), read format-aware by the loader                                                                                                                                                                                                                                                                                                                                                           |
| Subagents             | 🟡 a test sees a subagent's description; no lint, no compile, no tool contract                                                                                                                                                                                                                                                                                                                                                    |
| Evals                 | ✅ a cases/task/score/report eval runs on Codex (`testbud eval --harness=codex`, or `paid_runEval(def, { adapter: codexAdapter })`).                                                                                                                                                                                                                                                                                              |
| Trigger-rate          | 🧪 **EXPERIMENTAL — the number can be wrong** (Codex has no skill-selection event, so "did it fire?" is inferred from a `SKILL.md` read). Wired (`audit --harness=codex`, and `defineEval({ ...triggerRate({ extensions: [{ kind: "skills", dir: ".agents/skills" }], ... }) })` run with `testbud eval --harness=codex`), but do **not** treat the number as a measurement. See [below](#trigger-rate-on-codex-is-experimental). |

**Subagents.** Codex has subagents (`.codex/agents/<name>.toml`). A test shows
that a subagent's description reached the model, with `check.received`. testbud does
not lint those files, does not compile `agent()` to them, and has not run one in a
test. The tool contracts and the typed result of a subagent
([railway](railway-subagents.md)) are Claude Code only.

**Tool calls are read differently by tier.** The deterministic driver
(`(await codexAdapter.harnessTestDriver()).parseRun`) reads `output` and the
hooks from `codex exec`'s plain text, and the tool calls from the mock: plain
output prints a call only as prose, and `codex exec --json` leaves out a call a
hook blocked and prints no hook lines. The **eval** tier has no mock, so it
reads `codex exec --json` and parses tool calls + usage via `parseCodexEvalRun`.

### Trigger-rate on Codex is EXPERIMENTAL

**The deterministic `testbud audit` runs on Codex** — refs, rings, MCP, hooks —
with the gaps listed in [every known gap on Codex](harnesses.md#every-known-gap-on-codex), some of them silent
(Codex subagent files are not linted). This section is only about the **behavioral
trigger-rate** tier ("does this skill actually fire?"), which is **experimental on
Codex — and Codex only.** On Claude Code it's a supported measurement.

**Why — the number can be wrong in both directions.** Claude Code emits a discrete
skill-selection event, so "did the skill fire?" is a fact. **Codex emits no such
event.** So the Codex adapter infers firing from whether the model _read_ the
skill's `SKILL.md` (a `command_execution`) and puts that in the trace — which is
what `check.skill(name)` and `codexSkillFired` read, so `fired: check.skill(name)` works on
Codex. The command is read with the compiled-hook shell parser: a `SKILL.md`
printed by `cat`, `sed`, `head` and the like counts; writing it, grepping it,
listing it, or reading a sibling skill whose name ends the same way does not. On
the deterministic tier (`codex exec` without `--json`) no command is captured, so
`check.skill()` fails there saying skill activations are not observable on codex,
rather than reporting a miss. The inference still fails two ways:

- **False negative** — the skill's content is already in context (cached), so the
  model doesn't re-read `SKILL.md` → counted as "didn't fire" when it did → recall
  reads **too low**.
- **False positive** — the model reads `SKILL.md` while just listing/exploring,
  without using the skill → counted as "fired" → recall reads **too high**.

Because the number can be off either way, presenting it as a measurement would
violate testbud's whole precision premise (_a wrong number is worse than no
number_). So we don't. Concretely:

- `testbud audit --harness=codex` prints a loud `⚠ EXPERIMENTAL` line above
  its behavioral column. `testbud eval` prints the same `⚠ EXPERIMENTAL` line
  once above a `triggerRate` eval's report, and each run carries the caveat on
  its skills (`run.skills.inferred`).
- It is **refused by default**: `codex exec` runs with Codex's own sandbox
  bypassed and outside testbud's sandbox. On a machine you can throw away, set
  `TESTBUD_UNCONFINED_CODEX_EVAL="<why>"` and put `sandbox: { dangerouslyUnsandboxed: "<why>" }`
  in the eval to run it ([Safety](safety.md)).
- Treat any Codex trigger-rate as **directional only**, and pair it with a judged
  check rather than gating on the rate.

**What would promote it to supported:** a **live run that measures the oracle's
own accuracy** — drive real `codex exec --json` over skills with known
ground-truth firing, and compare `codexSkillFired` against it. That result decides:
promote to supported, keep experimental, or drop Codex to deterministic-only. It's
gated on having `codex` on `PATH` + Codex quota (**pin codex 0.139.0** — 0.141
regressed the keyless mock; real eval turns need auth + egress).

(Matches the [`docs/harnesses.md`](harnesses.md) matrix footnote ².)

**Which model served a run.** `codex exec --json` names no model in its output,
so a Codex run reports none: the eval lock records "no reported model" with
why, and a model that changes during the eval cannot be caught on Codex. On
Claude Code it stops the eval, as
[which model served the runs](eval-lock.md#which-model-served-the-runs)
explains.

## Authenticating Codex (for the eval tier)

The **deterministic** tier (`runHarnessTest`) is **keyless** — it points `codex
exec` at the in-process Responses mock, so it needs no login. Only the **eval**
tier (real model) needs Codex auth. Three ways, in order of fit:

1. **Device-code flow — best for a headless / remote / sandbox env** (no browser
   on the box, no `localhost` callback to forward):

   ```bash
   codex login --device-auth
   ```

   It prints a URL (`https://auth.openai.com/codex/device`) and a one-time code.
   Open the URL on **any** device, enter the code, and the CLI — which is polling
   — completes the login; the token is written to `~/.codex` on the box running
   the command. This is the flow to use when an agent/CI sets Codex up for you.
   Verify with `codex login status`.

2. **Browser flow — local dev only:** plain `codex login` opens a browser and
   redirects to `http://localhost:1455`. Fine on your laptop; it does **not** work
   in a remote sandbox (the callback hits the sandbox's loopback, not yours) —
   use `--device-auth` there.

3. **API key (no browser):** pipe a key in —

   ```bash
   printenv OPENAI_API_KEY | codex login --with-api-key
   ```

   Use this when you have a key and want a non-interactive setup, or when the
   ChatGPT plan on the account doesn't include Codex.

The eval tier also needs **network egress** to the Codex/OpenAI backend (the
deterministic tier doesn't — it only talks to the in-process mock). Install the
CLI with `npm i -g @openai/codex` (pin the version — the `codex exec --json`
event schema can shift between releases; validated against `codex-cli` 0.141.0).

## Keeping eval results fresh + the nudge (Codex)

The eval lock works on Codex exactly as on Claude Code — `--check` just hashes your
eval's inputs, so it needs no harness binary. See the [agnostic
guide](eval-lock.md) for how it works.

What's different on Codex is **how the reminder reaches the agent.** Here's the
honest status of each channel:

| Channel                                       | On Codex?                                                                                                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eval --check` staleness gate (CI)            | ✅ identical — the hard gate is fully there                                                                                                                                                                                                           |
| `test-harness` **skill** (documents the lock) | ✅ installs via the cross-agent skills CLI                                                                                                                                                                                                            |
| `AGENTS.md` one-line note (opt-in)            | ✅ idiomatic on Codex — it's the normal place for tool guidance (not written for you)                                                                                                                                                                 |
| The PostToolUse **nudge hook**                | ❌ not today: Codex ignores the hook shape testbud writes, so the nudge never runs ([#1040](https://github.com/zernie/testbud/issues/1040)). Codex itself honours `additionalContext` on `PostToolUse`, so it will reach the agent once that is fixed |

So on Codex today: the **skill** and the optional **`AGENTS.md` note** work; the
**hook-delivered nudge** does not run yet ([#1040](https://github.com/zernie/testbud/issues/1040)). The CI gate (`eval --check`) is unaffected — it
works the same everywhere.

## See also

- [`docs/harness-testing.md`](harness-testing.md) — the harness-agnostic core: levels, the `Trace` model, the runners, evals, vitest/jest, CLI, CI.
- [`docs/harness-testing-claude-code.md`](harness-testing-claude-code.md) — the Claude Code parallel (`scriptModel` + the Anthropic mock, `${CLAUDE_PLUGIN_ROOT}`, the srt sandbox).
- [`docs/harnesses.md`](harnesses.md) — the adapter/import model + the capability matrix (where Codex sits, with the subagent footnotes).
