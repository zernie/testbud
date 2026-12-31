# Harnesses — which one testbud targets, and how to pick

An agent is **Model + Harness**. The _harness_ is the machine around the model: the CLI, the hook protocol, the plugin layout, the instruction-file dialect. testbud keeps its **core harness-agnostic** — harness-specific pieces live behind a swappable **adapter**.

> **Claude Code and Codex each have a built-in adapter.** Claude Code covers every surface. Codex support is **WIP (work in progress)**. Reference verification, compile, `runHook` and integration tests (text turns and scripted shell calls) work. Of the known gaps, some are refused by name, some do not apply, and **some are silent or wrong**: testbud hooks do not run on Codex yet: the TOML shape testbud writes is ignored ([#1040](https://github.com/zernie/testbud/issues/1040)), Codex skips any hook until you approve it ([#1070](https://github.com/zernie/testbud/issues/1070)), and edit hooks get no file path ([#936](https://github.com/zernie/testbud/issues/936)). Also, a skill's `disallowedTools` and `allowedTools` are ignored, the safety ring and the mirrored instruction budget give wrong answers, and more. [Every gap, and how each one fails](#what-works-on-codex). Adding a harness never touches the core. **WIP** means testbud is built and tested on Claude Code, Codex works for what the gap table marks as working, and everything else is listed in that table.

## You pick the harness by which subpath you import

**Select the harness at author time, by your import** — not by a config setting. Two surfaces:

```ts
// Core — harness-agnostic. The stable API you write tests/evals against.
import { runHarnessTest, check, assertChecks } from "testbud";

// Adapter — the Claude Code-specific pieces, named explicitly.
import { claudeCode, scriptModel } from "testbud/harness/claude-code";
```

The `testbud` root (plus `testbud/eval` for the model-calling half) is the part that never changes when the harness changes. It includes `runHarnessTest`, `runHook`, the `check` vocabulary over a `Trace`, and its assertions.

`testbud/harness/claude-code` is the adapter. It reads real Claude Code layouts (`.claude-plugin/plugin.json`, `.claude/settings.json`, `${CLAUDE_PLUGIN_ROOT}`, `.claude/skills/`, `skills/`, `agents/`) and provides the scriptable Anthropic Messages mock you point `claude` at.

A second harness sits **beside** the first — same core, a different import. Codex already ships this way:

```ts
import { codex } from "testbud/harness/codex";
```

`claudeCode({ … })` and `codex({ … })` each return the harness of a run, with that
harness's own options already checked. It is the first argument of `runHarnessTest`:

```ts
import { runHarnessTest } from "testbud";
import { claudeCode } from "testbud/harness/claude-code";
import { codex } from "testbud/harness/codex";

const spec = { project: { dir: "." }, model: [{ text: "done" }] };
await runHarnessTest(claudeCode({ permissionMode: "plan" }), spec);
await runHarnessTest(codex({ settings: { hide_agent_reasoning: true } }), spec);
```

| Option                                                   | `claudeCode()`           | `codex()`                         |
| -------------------------------------------------------- | ------------------------ | --------------------------------- |
| `tools`, `allowedTools`, `permissionMode`, `outputStyle` | yes                      | no such option                    |
| `settings`, above the project's own                      | a `settings.json` object | `config.toml` keys                |
| `userSettings`, below them                               | a `settings.json` object | `config.toml` keys, in tests only |

Nothing in `testbud` or `testbud/eval` changes, and unused adapters tree-shake out. Importing the adapter (rather than a `harness:` config key) means the bundle carries only what you use, and the choice is type-checked where you write it.

## How the CLI picks a harness

**Name your agents once, in `.testbudrc.json`.** `npx testbud init` writes the list, also on a repo set up before the list existed. You can also add it by hand.

```json
{ "harnesses": { "claude-code": {} } }
```

A declared list beats what the files suggest:

1. **`--harness=<name>`** on the command line, for one run.
2. **The `harnesses` key in `.testbudrc.json`**: `{ "codex": {} }`, or `{ "claude-code": {}, "codex": {} }` for a multi-harness repo. All of them apply, and the order of the keys means nothing. Each value may declare that harness's own extra surface `roots` (see `docs/cli.md`).

Every run says which one decided, such as `Harness: codex (from .codex/config.toml)`. `audit --json` carries the same answer as `basis` in `meta.harnesses`.

### Without a list

| Command                                  | What it does                                                                                                                                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint` (and the GitHub Action's default) | exits `2`, printing the harnesses it found and the line to add (`lint --summary` prints it and exits `0`)                                                                                             |
| `audit`                                  | reads every harness that has its own files here. With only shared files or none, it asks at a terminal and exits `2` with the fix when headless. With only an unsupported agent's files it never asks |
| `init`                                   | uses the own files and records them. At a terminal it asks first. With none, headless exits `2` and writes nothing; `--yes` never picks a harness                                                     |
| `compile`, `generate types`              | never refuse for want of a harness. `compile` stops only where it would write harness-specific files (a hook's wiring, an opted-in `harness.gen.ts`) and cannot tell                                  |
| `eval`                                   | exits `2` with the fix when it cannot tell, unless the eval names its `targets`                                                                                                                       |

```
✗ lint needs to know which agents this repo uses. Found: claude-code (CLAUDE.md).
  Add to .testbudrc.json:  {"harnesses": {"claude-code": {}}}
```

**Why `lint` is strict and `audit` is not:** `lint` is the CI gate, and a gate that picks the harness itself can silently skip half a repo. `audit` is a local report you read, and it says what it read, so it doesn't need setup.

`audit` asks once at a terminal (Enter accepts the only possible harness) and writes your answer to `.testbudrc.json`, only when you audit the directory you run it from. `audit ../other` never asks: an answer written to your current directory's config would not be read when you run testbud there. Its fix commands enter that directory first; to read it without writing there, pass `--harness=<name>`.

The compiled hook runtime never asks and never refuses, so it cannot lock a session.

### Agents testbud does not support yet

testbud knows where these agents keep their files. It does not check them, and it says so instead of calling them broken:

| Agent                      | Files it is recognised by                                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GitHub Copilot**         | `.github/copilot-instructions.md`, `.github/instructions/`, `.github/agents/`, `.github/skills/`, `.github/prompts/`                                             |
| **Cursor**                 | `.cursorrules`, `.cursor/rules/`, `.cursor/agents/`, `.cursor/skills/`, `.cursor/commands/`                                                                      |
| **Gemini CLI**             | `GEMINI.md`, `.gemini/agents/`, `.gemini/skills/`, `.gemini/commands/`                                                                                           |
| **OpenCode**               | `opencode.json`, `opencode.jsonc`, `.opencode/skills/`, `.opencode/skill/`, `.opencode/agents/`, `.opencode/agent/`, `.opencode/commands/`, `.opencode/command/` |
| **Windsurf**               | `.windsurfrules`, `.windsurf/rules/`, `.windsurf/skills/`, `.windsurf/workflows/`                                                                                |
| **Devin**                  | `.devin/rules/`, `.devin/skills/`                                                                                                                                |
| **JetBrains Junie**        | `.junie/guidelines.md`, `.junie/AGENTS.md`, `.junie/playbook.md`, `.junie/guidelines/`, `.junie/rules/`, `.junie/skills/`, `.junie/agents/`, `.junie/commands/`  |
| **JetBrains AI Assistant** | `.aiassistant/rules/`                                                                                                                                            |
| **Google Antigravity**     | `.agent/rules/`, `.agent/skills/`                                                                                                                                |
| **Kiro**                   | `.kiro/steering/`, `.kiro/skills/`, `.kiro/agents/`                                                                                                              |
| **Amazon Q Developer**     | `.amazonq/rules/`                                                                                                                                                |
| **Cline**                  | `.clinerules` (a file or a folder), `.cline/rules/`, `.cline/skills/`                                                                                            |
| **Roo Code**               | `.roorules`, `.roo/rules/`, `.roo/skills/`, `.roo/commands/`                                                                                                     |
| **Kilo Code**              | `.kilo/rules/`, `.kilo/skills/`, `.kilo/agents/`, `.kilo/commands/`, `.kilocode/rules/`, `.kilocode/workflows/`                                                  |
| **Augment Code**           | `.augment-guidelines`, `.augment/rules/`, `.augment/skills/`                                                                                                     |
| **Continue**               | `.continue/rules/`, `.continue/skills/`                                                                                                                          |
| **Factory Droid**          | `.factory/skills/`, `.factory/droids/`, `.factory/commands/`                                                                                                     |
| **Qwen Code**              | `QWEN.md`, `.qwen/skills/`, `.qwen/agents/`, `.qwen/commands/`                                                                                                   |
| **Trae**                   | `.trae/rules/`, `.trae/skills/`                                                                                                                                  |
| **Warp**                   | `WARP.md`, `.warp/skills/`                                                                                                                                       |

An agent is recognised only by files that belong to it alone. `AGENTS.md` and `.agents/` are read by many agents, so they point to none of them, and these have no row:

- **Zed and Amp** read the shared files and have no folder of their own for them.
- **T3 Code** starts other agents and has no agent files itself.

`audit` and `lint` count them and give the reason:

```
ℹ checked 2 files, skipped 5:
  5 GitHub Copilot files: not supported yet
```

A checked file is any file `audit` reads for your agent: instructions, skills, subagents, commands, rules, output styles, settings, hooks, a plugin manifest or an MCP config.

Skipped files are never a finding and never cost points. A skill that is a link to, or a copy of, one your supported agent loads was checked there, so it is not counted as skipped.

A repo with **only** such files has nothing testbud can check. Both commands say that in one line and exit `2`, without asking which harness to use:

```
✗ GitHub Copilot is not supported yet (.github/copilot-instructions.md), and there are no other agent files here, so nothing was checked. Supported: claude-code, codex (`npx testbud init --harness=<name>` sets one up)
```

### Own files count, shared files never do

An **own file** is one that belongs to exactly one harness. A path has one named owner or none:

| Owner       | Its own paths                                   |
| ----------- | ----------------------------------------------- |
| claude-code | `CLAUDE.md`, `.claude/`, `.claude-plugin/`      |
| codex       | `.codex/`, `AGENTS.override.md`                 |
| opencode    | `opencode.json`, `opencode.jsonc`, `.opencode/` |
| nobody      | `AGENTS.md`, `.agents/`, `.mcp.json`            |

A folder counts only when it holds a file. Generic plugin directories (`skills/`, `hooks/`, `commands/`) belong to nobody either. The plugins a marketplace lists are read as that marketplace's harness.

**Why:** many tools read the shared files, so they do not say which harness a repo targets. `lint` never proposes a harness from them. Registering another adapter only adds its own evidence: it never changes what an existing repo is read as.

### A repo several harnesses read

No command quietly takes the first harness:

| Verb                                       | Both declared in `.testbudrc.json`                                                       | Files of both, none declared                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `lint`                                     | reads both, and says which one each finding is about                                     | exits `2`, printing the line to add             |
| `audit`                                    | reads both, and says which one each finding is about                                     | same                                            |
| `compile`                                  | each spec for the harnesses that load it ([how](cli.md#compile-files-harness-selection)) | exits `2`, naming the key to write and the flag |
| `eval`                                     | exits `2` unless the eval names its `targets`: a run drives one harness                  | same                                            |
| `init`                                     | sets up each                                                                             | sets up each                                    |
| `test` records, the reminder after an edit | read both                                                                                | read both                                       |
| the `context-creep` baseline               | a number for each                                                                        | a number for each                               |

`--harness=<name>` settles every one of these for one run.

A repo declaring several harnesses gets a byte-identical `CLAUDE.md`⇄`AGENTS.md` mirror on compile when no sync tool already fans it out.

### With rulesync, Ruler or npx skills

These tools write one source out to every agent. testbud checks what they wrote, and needs no setup for them beyond your `harnesses` list.

| Tool                                                                                                  | What it writes                                              | How testbud reads it                                         |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| [`npx skills`](https://github.com/vercel-labs/skills)                                                 | one folder per skill, and a link to it for each other agent | a skill and its links are one skill                          |
| [rulesync](https://github.com/dyoshikawa/rulesync), [Ruler](https://github.com/intellectronica/ruler) | a copy of each skill for each agent                         | copies with the same files in the skill folder are one skill |

- **One problem, one line.** A mistake in a synced skill is reported once, not once per agent.
- **Copies that differ are separate skills.** That is so if someone edited one copy by hand, if a script is missing from one, or if the tool writes different frontmatter for each agent. Each is checked on its own.
- **Fix the source, then sync again.** The line names a file the tool wrote, so an edit there is lost on the next sync.
- **Put tests beside the source too**, such as `.ruler/skills/invoice/invoice.harness.mjs`. The tool copies the test along with the skill. One you put beside a copy can be deleted by the next sync.
- **Sync before `lint` in CI** if the copies are not committed. Without them your agents have no skills there, and testbud reports the source folder as [`unread-surface`](rules/unread-surface.md).
- **A rule turned off for one agent's folder stays on for the other.** To turn it off for a copied skill, list both folders in [`overrides`](configuration.md#overrides).

testbud's tests run all three tools on Claude Code and Codex. Two cases still count a skill twice: a copy in a plugin's own `skills/` folder, and one in an extra folder you declared in `roots`.

### Outside your list

- **Another harness's own files.** `lint` and `audit` print a note that never fails the run:
  `ℹ this repo also has codex files (.codex/config.toml), but .testbudrc.json doesn't list codex`
- **Skills in a folder none of the run's harnesses read.** `lint` and `audit` report it as [`unread-surface`](rules/unread-surface.md), a warning.

## What's actually harness-specific (the two axes)

Not everything labelled "Claude Code" is coupled the same way. There are two independent axes, and a new harness might share one but not the other:

| Axis                    | What it covers                                                                                                                               | Example difference for Codex                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| **Format / dialect**    | the instruction-file format and plugin layout: `CLAUDE.md` vs `AGENTS.md`, `SKILL.md` frontmatter, the `tools:` contract, `${…_PLUGIN_ROOT}` | emits/verifies `AGENTS.md` instead of `CLAUDE.md` |
| **Runtime / transport** | the binary that runs the model, the hook event protocol, the model mock                                                                      | spawns `codex` with a different hook JSON shape   |

The reference-verification engine — does this linter rule exist and is it enabled, does this path/script/symbol resolve — is **the same across harnesses**. Only the format it reads/writes and the runtime it drives differ.

## What works on Codex

Read from the adapter record (`src/adapters/codex/adapter.ts`) and its driver. Codex support is **WIP**. The first table lists what works. The second lists every known gap, and the gaps are tracked in [#781](https://github.com/zernie/testbud/issues/781).

A gap fails in one of four ways, and the table uses exactly these words:

- **loud**: the run or command refuses by name, or prints a caveat on every run.
- **n/a**: the surface does not exist on Codex, so there is nothing to check.
- **silent**: testbud does nothing and says nothing.
- **wrong**: testbud gives a wrong answer, such as a pass that should fail.

You can read "supported" and still have a hole. The **silent** and **wrong** rows are the dangerous ones: 9 silent and 12 wrong, against 17 loud and 2 n/a.

| Surface                                                                    | Codex | What the code shows                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lint` / `compile` / deterministic `audit` on `AGENTS.md`, `SKILL.md`      | works | `lint` verifies the marked references in `AGENTS.md` against the Codex dialect. `audit` reads and grades the Codex surfaces but does not check marked references (no harness does in `audit`). Skills compile to the minimal `name`/`description` form.                                    |
| `init` (skills in `.agents/skills/`, hook rows in `.codex/config.toml`)    | gaps  | Works, with the gaps below for harness detection. Writing into an existing `.codex/config.toml` keeps its comments, or refuses and writes nothing. The hook rows it writes are never run by Codex, and `init` says so ([#1040](https://github.com/zernie/testbud/issues/1040)).            |
| `runHook` (hook as a shell process, veto by exit 2)                        | works | `shellHooks: true`. It runs the hook itself, so a pass does not mean Codex runs it.                                                                                                                                                                                                        |
| `runHarnessTest` (text turns and scripted calls against real `codex exec`) | gaps  | Keyless, against the Responses mock. `scriptedToolCalls: true`: a scripted `shell` call really runs, and the run reports it in `toolCalls` with the hooks that fired around it. The gaps, some of them silent or wrong, are below ([what the probes cover](#what-the-codex-probes-cover)). |

### Every known gap on Codex

| Gap                                                                      | How it fails | What happens                                                                                                                                                                                                                                                                                                         | Issue                                                                                                          |
| ------------------------------------------------------------------------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Safety ring (lethal trifecta)                                            | **wrong**    | Reads a clean 100 on a Codex repo with model-invocable skills, because nothing is evaluated yet the skills count as assessable.                                                                                                                                                                                      | [#543](https://github.com/zernie/testbud/issues/543), [#461](https://github.com/zernie/testbud/issues/461)     |
| Instruction budget of a mirrored `AGENTS.md`                             | **wrong**    | A 34,814 byte mirror reads "under every limit" because only the Claude Code budget is applied. Codex cuts at 32,768 bytes.                                                                                                                                                                                           | [#324](https://github.com/zernie/testbud/issues/324), [#329](https://github.com/zernie/testbud/issues/329)     |
| `project_doc_max_bytes`                                                  | **wrong**    | The value in `.codex/config.toml` is not read, so a repo that raised it is told its instructions are truncated.                                                                                                                                                                                                      | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| `audit --compare`                                                        | **wrong**    | `--harness` and `--single` are not forwarded to the base audit, so head and base can use different harnesses.                                                                                                                                                                                                        | [#484](https://github.com/zernie/testbud/issues/484)                                                           |
| Capability-diff gate (`--capability-diff --fail-on-widen`)               | **wrong**    | The head picks the harness. A head that resolves to Codex reads nothing, so a real widening exits 0. Not Codex-only, and off by default.                                                                                                                                                                             | [#747](https://github.com/zernie/testbud/issues/747)                                                           |
| Unknown scripted tool in `runHarnessTest`                                | **wrong**    | Codex answers `unsupported call: <name>` and exits 0, so a misspelled tool in a test script is a green run.                                                                                                                                                                                                          | [#1020](https://github.com/zernie/testbud/issues/1020)                                                         |
| `cleanup()` after a run                                                  | **wrong**    | Throws `ENOTEMPTY` while a background plugin clone is still writing, which fails the calling test.                                                                                                                                                                                                                   | [#1030](https://github.com/zernie/testbud/issues/1030)                                                         |
| Skill-read detection (`check.skill`, trigger-rate)                       | **wrong**    | A failed read inside `sh -c 'cat skills/x/SKILL.md'` still counts as the skill firing, which is a pass that should fail.                                                                                                                                                                                             | [#511](https://github.com/zernie/testbud/issues/511)                                                           |
| Harness detection in `init`                                              | **wrong**    | `init` uses a different detector from `lint` and `audit`. A repo with only `.codex/config.toml` and a `CLAUDE.md` is set up as Claude Code and checked as Codex.                                                                                                                                                     | [#919](https://github.com/zernie/testbud/issues/919)                                                           |
| Prompt and stop gate failure policy                                      | **wrong**    | Wired as `... \|\| exit 2` with a cwd-relative path, so a fresh clone without `node_modules` blocks every prompt or stop. Inferred from the exit-code protocol.                                                                                                                                                      | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Hook matcher advice                                                      | **wrong**    | A typo in a tool name is caught only as a bare token (`bash`), not inside the anchored form (`^bash$`).                                                                                                                                                                                                              | [#1021](https://github.com/zernie/testbud/issues/1021)                                                         |
| Folder `AGENTS.md` chain                                                 | **silent**   | An oversized root-to-folder chain gets no finding. `audit` says "not modelled".                                                                                                                                                                                                                                      | [#561](https://github.com/zernie/testbud/issues/561), [#572](https://github.com/zernie/testbud/issues/572)     |
| Codex plugin repo (`.codex-plugin/plugin.json` plus `skills/`)           | **silent**   | Audits as "nothing to audit", and auto-detect picks Claude Code.                                                                                                                                                                                                                                                     | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Path-scoped instructions (`rules`)                                       | **silent**   | The layout field is shaped like Claude Code, so Codex path-scoped instructions cannot be expressed.                                                                                                                                                                                                                  | [#261](https://github.com/zernie/testbud/issues/261)                                                           |
| A skill's `disallowedTools` in `compile`                                 | **silent**   | Compiles to a `SKILL.md` with no deny list and no warning.                                                                                                                                                                                                                                                           | [#715](https://github.com/zernie/testbud/issues/715)                                                           |
| Per-run `allowedTools`                                                   | **loud**     | Not an option of `codex()`: `codex exec` runs with approvals bypassed, so the list would change nothing.                                                                                                                                                                                                             | [#1037](https://github.com/zernie/testbud/issues/1037), [#1019](https://github.com/zernie/testbud/issues/1019) |
| Same instruction file on both harnesses                                  | **silent**   | No eval mode runs one task set on Claude Code and Codex and diffs the result.                                                                                                                                                                                                                                        | [#883](https://github.com/zernie/testbud/issues/883)                                                           |
| Authoring skills installed by `init --harness=codex`                     | **silent**   | All six are written for Claude Code and carry no Codex steps.                                                                                                                                                                                                                                                        | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Hook role and event compatibility check                                  | **silent**   | `codexDialect` has no `eventCapabilities`, so a prompt gate on `PreToolUse` compiles and is wired.                                                                                                                                                                                                                   | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Hooks testbud writes (`init` rows, compiled hooks)                       | **loud**     | Written in the flat `[[hooks.X]] command=` TOML shape, which real Codex ignores (measured on codex-cli 0.153.0 and 0.174.0), so no hook testbud writes ever runs. Codex also skips any hook until you approve it. `init` and `compile` print this after they write one.                                              | [#1040](https://github.com/zernie/testbud/issues/1040), [#1070](https://github.com/zernie/testbud/issues/1070) |
| Edit hooks (`refs`, `eval-lock-nudge`) and `apply_patch`                 | **silent**   | The payload has no `tool_input.file_path`, so the nudges `init` wires into `.codex/config.toml` see no path and check nothing.                                                                                                                                                                                       | [#936](https://github.com/zernie/testbud/issues/936)                                                           |
| Your own `~/.codex` in an eval                                           | **silent**   | `codex exec` starts with testbud's environment, so every arm of an eval also reads your own `~/.codex/AGENTS.md` and `config.toml`. A comparison still compares like with like, but the numbers are not those of a clean machine.                                                                                    | [#1406](https://github.com/zernie/testbud/issues/1406)                                                         |
| `codex` binary missing                                                   | **loud**     | Refused: `codex --version` gives no version. A binary that passes that and cannot start rejects the run, naming it and the error. No public probe.                                                                                                                                                                   | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Skill fence (`access: "read-only"`)                                      | **loud**     | A skill file that Codex also reads is refused, because Codex has no fence port.                                                                                                                                                                                                                                      | [#665](https://github.com/zernie/testbud/issues/665)                                                           |
| Eval permission mode and tool lists; plugin parts that are no skills     | **loud**     | Each is refused before any run (the request fields while the eval is planned, plugin parts before the first spawn), so no rate and no lock describes another configuration. A part declared inline in the plugin manifest is not seen. [What each request field means](#what-an-eval-request-means-on-each-harness). | [#593](https://github.com/zernie/testbud/issues/593)                                                           |
| Eval `env.home`                                                          | **loud**     | Refused before any run, in an eval of behaviour or of triggering: Codex would read your own home, not the declared files.                                                                                                                                                                                            | [#1406](https://github.com/zernie/testbud/issues/1406)                                                         |
| Turns of an eval run (`run.turns`)                                       | **loud**     | Not reported, with the reason: `codex exec --json` prints one `turn.completed` per run, however many times the model was asked.                                                                                                                                                                                      | [#1406](https://github.com/zernie/testbud/issues/1406)                                                         |
| Tokens of an eval run that started a subagent                            | **loud**     | Not reported, with the reason: Codex counts only the tokens of the run's own agent. Every other run reports its fresh input, without the cached part.                                                                                                                                                                | [#1406](https://github.com/zernie/testbud/issues/1406)                                                         |
| Per-run `tools` list                                                     | **loud**     | Not an option of `codex()`: a type error, and in JavaScript it throws before the run. Refused in an eval too.                                                                                                                                                                                                        | [#1019](https://github.com/zernie/testbud/issues/1019)                                                         |
| Plugin parts that are not skills (`extensions` in a test)                | **loud**     | A plugin or a folder of skills loads. A plugin that also holds hooks, agents, commands or an MCP file is refused before the run.                                                                                                                                                                                     | [#1015](https://github.com/zernie/testbud/issues/1015)                                                         |
| Confined runs (`sandbox: "auto"` with an extension, or `"strict"`)       | **loud**     | The codex adapter declares no `confinedRun`: refused, and an inline run goes unconfined with one line. A run with an extension needs `sandbox: { dangerouslyUnsandboxed: "<why>" }`.                                                                                                                                 | [#1014](https://github.com/zernie/testbud/issues/1014)                                                         |
| `env: { kind: "docker" }` in evals                                       | **loud**     | Refused before any run, on every harness: a docker env "is not supported here". Use `env: { kind: "local", inherit: "none" }`, the default.                                                                                                                                                                          | [#1343](https://github.com/zernie/testbud/issues/1343)                                                         |
| Skill firing in `runHarnessTest`                                         | **loud**     | Not observable in an integration test (`codex exec` runs without `--json`). The run says so instead of reporting a miss.                                                                                                                                                                                             | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Subagents in an eval (`run.experimental_subagents`)                      | **loud**     | Not observable: testbud reads no subagent from `codex exec --json` yet. The run says so instead of reporting that none ran.                                                                                                                                                                                          | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Per-reply checks (`check.output(m, { eachReply: true })`, `check.turns`) | **loud**     | The verdict is `unknown`, with "replies are not observable on codex".                                                                                                                                                                                                                                                | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Trigger-rate (`triggerRate` with `--harness=codex`)                      | **loud**     | Experimental. Firing is inferred from a `SKILL.md` read, so the number can be wrong in both directions. A caveat is printed on every run.                                                                                                                                                                            | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| `tools("Bash")` in a hook react                                          | **loud**     | Refused with "not in testbud's codex subagent tool catalog", although a Bash gate compiles. The wording says subagent, not hook.                                                                                                                                                                                     | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Output styles, `if:` prefilter                                           | **n/a**      | Codex has no such concept in the docs testbud reads.                                                                                                                                                                                                                                                                 | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Subagent files (`.codex/agents/*.toml`)                                  | **wrong**    | Not linted, and not compiled from `agent()`. `lint` prints "n/a: no selected agent has subagents (codex)", although Codex has them.                                                                                                                                                                                  | [#781](https://github.com/zernie/testbud/issues/781)                                                           |
| Browser demo on the site                                                 | **n/a**      | Grades Claude Code only and says so. Run `npx testbud audit` for a Codex repo.                                                                                                                                                                                                                                       | [#781](https://github.com/zernie/testbud/issues/781)                                                           |

Tracked in [#781](https://github.com/zernie/testbud/issues/781).

### What an eval request means on each harness

An eval's task returns a request (`RunRequest`). Every field has one of three meanings, and a field added later must declare its own before it compiles:

- **neutral**: the same on every harness.
- **translated**: testbud maps it into the harness's own shape, and refuses a part with no counterpart there.
- **harness vocabulary**: passed as written, never translated. A harness that takes no such value refuses it before any run, and the lock records nothing for it.

A field that is not neutral is also refused, by name, on a third-party adapter that does not declare it (`runDefaults`), so no result records a value the run dropped.

| Field                                 | Meaning            | Claude Code                     | Codex                                                                                     |
| ------------------------------------- | ------------------ | ------------------------------- | ----------------------------------------------------------------------------------------- |
| `prompt`                              | neutral            | the task                        | the task                                                                                  |
| `project`                             | neutral            | laid out in the run             | laid out in the run                                                                       |
| `harness`                             | neutral            | `claudeCode({ … })`             | `codex({ … })`; a run that names another harness than the eval's is refused               |
| `timeoutMs`                           | neutral            | honoured                        | honoured                                                                                  |
| `extensions`, `kind: "skills"`        | translated         | installed as a plugin           | installed as project skills                                                               |
| `extensions`, `kind: "plugin"`        | translated         | loaded whole                    | its skills only; hooks, agents, commands or an MCP file are refused before spawn          |
| `model`                               | harness vocabulary | passed                          | passed (`-m`)                                                                             |
| `effort`                              | harness vocabulary | passed                          | passed (`model_reasoning_effort`)                                                         |
| `allowedTools` in the harness value   | harness vocabulary | passed                          | no such option of `codex()`                                                               |
| `tools` in the harness value          | harness vocabulary | passed; needs `allowedTools`    | no such option of `codex()`                                                               |
| `permissionMode` in the harness value | harness vocabulary | passed when named               | no such option of `codex()`                                                               |
| `settings` in the harness value       | harness vocabulary | passed                          | passed (`-c` for each key); keys the approvals bypass makes idle are refused              |
| `stubSkillBodies`                     | harness vocabulary | honoured                        | honoured                                                                                  |
| `interceptTools`                      | translated         | a deny hook in its settings     | refused when planned: Codex reads only its own config                                     |
| `experimental_stubs`                  | translated         | first on the run's `PATH`       | refused when planned: testbud starts `codex exec` with its own environment, not the run's |
| `experimental_workspace`              | translated         | copied into the run's directory | refused when planned: not supported on Codex yet                                          |

A field that reaches a harness can still be ignored there: Claude Code drops a mistyped tool name without a word, and a project's settings file can name another permission mode. So testbud compares what the harness says it started with against what the run asked for, and a difference stops the eval as a setup failure. This is what each harness reports:

| Field                                  | Claude Code                                                                              | Codex                                                                                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `tools`                                | compared with its start event; MCP tools are left out, since `tools` does not limit them | no such option                                                                                                                       |
| `permissionMode`                       | compared at the start, also when nobody named one; a later change of mode is not seen    | no such option                                                                                                                       |
| `allowedTools`, `settings` or `effort` | **not reported**: testbud passes the value and cannot see whether Claude Code obeyed it  | no `allowedTools` option; `settings` and `effort` are passed and **not reported**, but Codex refuses a settings key it does not know |

The [context check](eval-measurements.md#the-context-check) is not a field: it is on for every request. Claude Code runs are checked against the request it sent the model; Codex runs are not checked, because its adapter cannot read that request.

### What the Codex probes cover

`testbud/harness/codex` is **WIP**. Its surfaces marked "works" above and the text and scripted-call turns of `runHarnessTest` are what it is built and tested for. Each capability the adapter declares absent is proven absent by a capability probe (`experimental_runCapabilityProbe` in `testbud/harness/kit`), which runs in testbud's own suite on every registered adapter (where the probe needs a binary, it runs only where that binary is installed). A probe passes only when the runner refuses the feature by name. That covers the two rows below and nothing else. The **silent** rows in [every known gap](#every-known-gap-on-codex) are not covered by a probe:

| You ask a Codex run for                                                        | What you get                                                                        |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| a `tools` list, from an adapter that offers it                                 | refused before spawn: `tools-not-supported`. `codex({ tools })` never gets that far |
| a per-reply check (`check.output(m, { eachReply: true })`, `check.turns(...)`) | verdict `unknown`: "cannot tell … replies are not observable on codex"              |

**Confined runs do not exist on Codex.** A confined run (`sandbox: "auto"` with an extension, or `"strict"`) is refused on Codex, whose adapter declares no `confinedRun`, and an inline run there goes unconfined with one line (refused under `TESTBUD_EXPECT_SANDBOX=1`). `paid_runEval` drives Claude Code unless you pass `{ adapter: codexAdapter }`.

## Adapter capability matrix

Not every harness can reach every level. Pretending otherwise produces adapters that hang or no-op. Each adapter declares an `AdapterCapabilities` descriptor (`src/core/adapter.ts`). The conformance kit **requires a transport port only for the capability the adapter claims** — so a reference-only harness is a first-class adapter, not a broken one.

| Capability                                  | Descriptor flag                         | Needs ports             | What it unlocks                                                          |
| ------------------------------------------- | --------------------------------------- | ----------------------- | ------------------------------------------------------------------------ |
| **Lint** (layer 1) — reference verification | `referenceVerification` (always `true`) | `dialect`, `layout`     | `compile` / `scan` / `lint` — verify refs, tools, paths                  |
| **Integration tests**                       | `harnessTesting`                        | `runtime` + `modelMock` | `runHarnessTest` (spawn binary, mock model)                              |
| **Unit tests of shell hooks**               | `shellHooks`                            | `hookProtocol`          | `runHook` (hooks as shell processes)                                     |
| **Subagents**                               | `subagents`                             | —                       | the subagent lint rules (`subagent-tool-contract`, …); n/a where `false` |

Where the harnesses land (✅ shipped · 🧪 internal prototype · ⛔ **blocked**, with why):

| Harness         | Lint | MCP servers⁴                         | Skills left out⁵    | Integration       | Shell hooks              | Status                                                                          |
| --------------- | ---- | ------------------------------------ | ------------------- | ----------------- | ------------------------ | ------------------------------------------------------------------------------- |
| **Claude Code** | ✅   | ✅ tested in CI                      | ✅ tested in CI     | ✅ Anthropic SSE  | ✅ exit 2 / decision     | ✅ **shipped** — the reference adapter                                          |
| **Codex**       | ✅¹  | ✅ tested in CI                      | ✅ tested in CI     | ✅ Responses SSE  | ✅ veto (exit 2)         | **WIP** (`testbud/harness/codex`) — see [what works](#what-works-on-codex)²     |
| **OpenCode**    | 🧪   | 🧪 compared by hand                  | 🧪 compared by hand | 🚧 openai-compat³ | ⛔ **code-module hooks** | 🧪 prototype (`src/adapters/opencode/`), not selectable yet. `shellHooks:false` |
| **Copilot**     | no   | not checked                          | 🧪 tested nightly   | no                | 🧪                       | 🧪 test adapter, not selectable                                                 |
| **Cursor**      | no   | 🧪 compared by hand, not its plugins | 🧪 tested nightly   | no                | 🧪                       | 🧪 test adapter, not selectable                                                 |

Every other agent is not built yet: testbud [counts its files as skipped](#agents-testbud-does-not-support-yet). Some can only ever reach Lint, because their model runs on a closed backend that a test cannot replace: Devin, Amp and Amazon Q.

### The four agents a port is tested on

A port (the interface an adapter fills in) is hard to change once strangers have written adapters for it. So every port that reads or writes hooks is tried on four agents that differ a lot, and CI runs all four:

| Agent              | Used in the past year¹ | In testbud                                                                     | Its shell tool, to a hook | Its hook file                            |
| ------------------ | ---------------------- | ------------------------------------------------------------------------------ | ------------------------- | ---------------------------------------- |
| **Claude Code**    | 65.5%                  | adapter                                                                        | `Bash`                    | `.claude/settings.json`, nested entries  |
| **GitHub Copilot** | 58.7%                  | test adapter (`src/testing/copilot-prototype.test-support.ts`), not selectable | `Bash`²                   | `.github/copilot/settings.json`, nested  |
| **Codex**          | 29.5%                  | adapter, WIP                                                                   | `Bash`                    | `.codex/config.toml`, flat entries       |
| **Cursor**         | 25.5%                  | test adapter (`src/testing/cursor-prototype.test-support.ts`), not selectable  | `Shell`                   | `.cursor/hooks.json`, flat, `version: 1` |

The two test adapters import `testbud/harness/kit` and nothing else, as yours would. You cannot select them, and they promise no release.

¹ Developers who use AI agents, [Stack Overflow Developer Survey 2026](https://survey.stackoverflow.co/2026/ai/data/ai-code-agent). The figures cover the whole product, not only its command line. The line is drawn at 20%; the next agent, Antigravity, has 16.0%.

² On events spelled `PreToolUse`. Copilot also has `preToolUse`, where the same tool is `bash`. Copilot runs a repository's hooks only after the user trusts the folder.

¹ **Codex Lint is format-correct for the surfaces that map.** References are verified against the Codex dialect, and `compile` emits Codex-shaped output — `AGENTS.md` (plain markdown) and minimal `SKILL.md` (`name`/`description` only, driven by `dialect.skillFrontmatterKeys`), with Claude Code output byte-identical (the dogfood integrity hash is the guardrail).

**Codex subagents are not covered.** Codex has subagents (`.codex/agents/<name>.toml`), and a test sees their descriptions in what the model received. testbud does not lint those files and does not compile `agent()` to them: the subagent rules and tool contracts read Claude Code's format. The loader reads Codex's TOML manifest format-aware, so its `[mcp_servers]` table is detected like CC's JSON `mcpServers`.

² **Codex is registered and WIP** ([what the probes cover](#what-the-codex-probes-cover)): registered in the CLI's adapter registry (the CLI picks it for a repo with a `.codex/config.toml`; an `AGENTS.md` alone is shared and does not decide; see [How the CLI picks a harness](#how-the-cli-picks-a-harness)) and exported as `testbud/harness/codex`. **An integration test runs text turns and scripted shell calls through the public API** (see the table above) — `runHarnessTest(codex(), spec)` drives real `codex exec` against the OpenAI Responses mock (`src/adapters/codex/mock-model.ts`), keylessly. The request shape and SSE were captured from live traffic, not guessed. **Trigger-rate IS usable** through the public API: `defineEval({ ...triggerRate({ plugin: ".agents", skill, prompts }) })` run with `testbud eval --harness=codex` — but the number is **experimental** (`CODEX_TRIGGER_RATE_EXPERIMENTAL`, carried on every run): Codex has no skill-selection event, so firing is inferred from a `SKILL.md` read, which is wrong in both directions (a cached skill is not re-read → false negative; an exploratory read is not a fire → false positive). Treat it as directional, not a measurement. `paid_runEval(def, { adapter: codexAdapter })` runs an eval on Codex.

³ OpenCode's integration tests are **declared but not yet built**: they need the openai-compat (Chat Completions) SSE renderer, and the `opencode` binary isn't wired here yet. The Codex path proves the same work generalizes.

⁴ Which files the agent starts its MCP servers from: [the table](rules/mcp-config.md#scope). "Tested in CI" means the real program and testbud give the same answer on every repository of the test tables. "Compared by hand" means they did on 42 public repositories on 2026-12-28, and CI tests testbud's side only.

⁵ Which skills the model never hears of, because the file has no header or no usable description: [the table](rules/skill-frontmatter.md#what-each-agent-does). "Tested nightly" means the newest real program is asked every night, not on a pull request. Cursor's program reports its skills to its server, and that report is what the test reads: the list the server then shows the model cannot be seen from outside. Which agent files each program loads: [the other table](rules/subagent-frontmatter.md#what-each-agent-does).

**The key discriminator is integration tests, not Lint.** Everyone converges on Lint (AGENTS.md is becoming universal). The gate is _mockability_. OpenCode is the case that splits the matrix mid-row: mockable (integration tests are reachable) but with in-process plugin hooks instead of shell processes (`shellHooks:false`, no `hookProtocol`).

## How this is kept honest

The core staying harness-agnostic isn't a convention you have to remember — it's enforced, in `eslint.config.mjs`:

```text
src/cli.ts, src/cli-main.ts   composition root   may import anything, wires an adapter in
src/*.ts                      app                 → core
src/adapters/<harness>/       one adapter each    → core, never another adapter
src/core/                     domain              → nothing outside itself
```

- `boundaries/dependencies` (eslint-plugin-boundaries) allows imports only in the direction of the arrows. Every file must belong to one of these layers, so a new file cannot sit outside the rule.
- `local/no-harness-names` forbids every file outside an adapter, tests included, to spell a harness: its name (`"claude-code"`), its directory (`.claude/`) or its environment variables (`ANTHROPIC_`). Inside `src/adapters/codex/`, only Claude Code and OpenCode are forbidden.

Code written before these rules is listed in `eslint-suppressions.json` as a count per file and rule. A count may only go down, so a file cannot gain a violation without losing one of the same rule. (ESLint counts; it does not track lines, so a swap inside one file passes.)

testbud also **dogfoods** that rule: `CLAUDE.md.spec.ts` carries `enforce("boundaries/dependencies")`, so `testbud compile` checks the boundary rule is present and enabled. The architecture invariant is a verified reference, not a comment.

What an adapter **declares** it can run is held the same way. Each key of its `harnessTest` record (`scriptedToolCalls`, `toolSelection`, `extensionKinds`, `replies`) has a capability probe, and the contract suite runs every probe on every registered adapter: a capability declared present must show up in a real run, and one declared absent must be refused by name. A declaration that drifts from the binary fails the suite. A probe that needs a binary is skipped, by name, where that binary is not installed.

## See also

- [`docs/harness-testing.md`](harness-testing.md) — the three levels, unit, integration and eval, on `testbud` / `testbud/eval`. Per-harness specifics: [`harness-testing-claude-code.md`](harness-testing-claude-code.md) · [`harness-testing-codex.md`](harness-testing-codex.md).
- [`docs/install.md`](install.md#on-a-repo-that-is-not-javascript-kotlin-go-java-rust-python) — using testbud on a Kotlin/Go/Java repo with no `package.json` or Node toolchain (which checks work with zero setup, JVM/Go linter cross-referencing).
