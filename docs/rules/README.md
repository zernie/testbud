# Lint rules

Every check `testbud lint` and `testbud audit` run, one page each.

Beyond [reference checks](../lint.md#inline-marks), `testbud lint` runs a set of **deterministic validation rules** over your instruction files, skills, subagents, and hooks. Each has a default severity (`"warn"` / `"error"` / `false`) and is configured in `.testbudrc.json`. Every rule is **deterministic**, no model, no API key, and links to its own reference doc.

**Not every rule applies to every harness.** A rule is scoped to the _surface_ it checks and runs only where the active harness has that surface. Where the surface doesn't exist, `testbud lint` reports the rule as **n/a**, loud, never a silent pass or failure. That's what lets one config target Claude Code _and_ Codex without duplicating rules per harness.

| Surface (the gate)             | Rules                                                                                                                                                                                                                                                                                             | Applies to                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Instruction file &amp; Docs    | `require-instructions-spec`, `mark-refs`, `symbol-refs`, `mcp-refs`, `coverage`, `unmarked-refs`, `orphan-docs`, `context-creep`, `context-truncation`, `compile-budget`, `deprecated-key-files`, `instruction-import-resolves`, `instruction-reference-resolves`, `instruction-command-resolves` | all harnesses                                             |
| Skills                         | `untested-skill`, `skill-frontmatter`, `description-overlap`, `skill-description-budget`, `frontmatter-valid`, `skill-resource-resolves`, `skill-missing-fence`                                                                                                                                   | all with skills                                           |
| Skill `allowed-tools`          | `skill-allowed-tools-typo`, `skill-allowed-tools-irreversible`                                                                                                                                                                                                                                    | harnesses whose skills read `allowed-tools` (Claude Code) |
| Skills, subagents and commands | `unread-surface`                                                                                                                                                                                                                                                                                  | all harnesses                                             |
| Plugin layout                  | `plugin-dir-layout`                                                                                                                                                                                                                                                                               | all with a plugin manifest                                |
| MCP                            | `mcp-config`                                                                                                                                                                                                                                                                                      | all with MCP                                              |
| Shell hooks                    | `untested-hook`, `hook-script-exists`, `hand-written-hook`, `hook-events`, `hook-matcher`, `hook-block-ineffective`, `hooks-switched-off`                                                                                                                                                         | Claude Code, Codex                                        |
| Subagents                      | `subagent-tool-contract`, `subagent-frontmatter`, `untested-subagent`, `mcp-tool-resolves`                                                                                                                                                                                                        | Claude Code (n/a on Codex, no subagents)                  |
| Output styles                  | `untested-output-style`                                                                                                                                                                                                                                                                           | Claude Code (n/a on Codex, no styles)                     |
| Safety (skills + subagents)    | `lethal-trifecta`, `delegation-trifecta`                                                                                                                                                                                                                                                          | all (subagent half n/a on Codex)                          |

The per-family tables below give each rule's default severity and what it checks.

**Experimental rules** are marked as such: checks testbud ships but has not measured as reliable enough to grade you on. They are off by default, report at `warn` when you turn them on (`--preset=experimental`, or `"extends": "testbud:experimental"`), and never count toward the `audit` score, see [experimental rules](../configuration.md#experimental-rules).

## Spec &amp; references

A compiled file edited by hand is not in this table: [integrity](../spec-format.md#hash-verification) is a fixed check that always fails `lint`, not a rule you configure.

| Rule                                                            | Default                                         | What it checks                                                                                                                  |
| --------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [`require-instructions-spec`](require-instructions-spec.md)     | `false`; `"error"` under `testbud:recommended`  | Every CLAUDE.md / AGENTS.md, nested ones included, has a `.spec.ts` behind it (narrow, inline/frontmatter don't count)          |
| [`mark-refs`](mark-refs.md)                                     | `"error"`                                       | A `testbud:enforce` / `testbud:file` / `testbud:cmd` mark in an instruction file names something that exists                    |
| [`symbol-refs`](symbol-refs.md)                                 | `"error"`                                       | A `testbud:symbol path.ext#symbol` mark names a file that defines that symbol                                                   |
| [`mcp-refs`](mcp-refs.md)                                       | `"error"`                                       | A `testbud:mcp server#tool` mark names a tool its declared MCP server lists                                                     |
| [`coverage`](coverage.md)                                       | `false`                                         | The spec covers enough of the project surface                                                                                   |
| [`spec-refs`](spec-refs.md)                                     | `"error"`                                       | A compiled instruction file whose spec is gone, or references a file, script or symbol that no longer exists                    |
| [`duplicate-rules`](duplicate-rules.md)                         | `"warn"`                                        | Two rules **within one spec** saying the same thing (deterministic NCD similarity, no model)                                    |
| [`require-skill-spec`](require-skill-spec.md)                   | `false`                                         | Every SKILL.md has a `.spec.ts` (the consistent parallel. Off by default)                                                       |
| [`compile-budget`](compile-budget.md)                           | `"warn"`                                        | A compiled instruction file stays within its size budgets; `error` under `testbud:recommended`                                  |
| [`deprecated-key-files`](deprecated-key-files.md)               | `"warn"`                                        | A spec still uses the deprecated `keyFiles` map (loaded every request), with the migration                                      |
| [`instruction-import-resolves`](instruction-import-resolves.md) | `"warn"`; `"error"` under `testbud:recommended` | An `@path` import in a loaded instruction file names a file that exists, in the same letter case, reported at its file and line |

## Test coverage

| Rule                                                | Default  | What it checks                                   |
| --------------------------------------------------- | -------- | ------------------------------------------------ |
| [`untested-skill`](untested-skill.md)               | `"warn"` | Every skill (`SKILL.md`) ships with a test/eval  |
| [`untested-subagent`](untested-subagent.md)         | `"warn"` | Every subagent (`agents/*.md`) ships a test/eval |
| [`untested-hook`](untested-hook.md)                 | `"warn"` | Every compiled hook program ships a test/eval    |
| [`untested-output-style`](untested-output-style.md) | `"warn"` | Every output style ships a test/eval             |

## Reference marking

| Rule                                | Default  | What it checks                                                                                                                             |
| ----------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [`unmarked-refs`](unmarked-refs.md) | `"warn"` | Code-shaped references are marked (verifiable). Drives the [refs-hook nudge](../lint.md#the-marking-nudge-what-happens-on-every-file-save) |

## Subagent contracts

| Rule                                                        | Default  | What it checks                                                                                             |
| ----------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| [`subagent-tool-contract`](subagent-tool-contract.md)       | `"warn"` | A subagent's `tools:` are real (catalog cross-ref, never-available / typo)                                 |
| [`disallowed-tools-contract`](disallowed-tools-contract.md) | `"warn"` | A subagent's `disallowedTools:` are real tools (a typo blocks nothing)                                     |
| [`subagent-frontmatter`](subagent-frontmatter.md)           | `"warn"` | A subagent has the fields its harness needs to load it (`name`, `description`); `model`/`color` not a typo |

## Hooks &amp; MCP

| Rule                                                      | Default  | What it checks                                                                                                                                                                                                                                                       |
| --------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`hook-events`](hook-events.md)                           | `"warn"` | A hook registers under a real event name (a typo never fires)                                                                                                                                                                                                        |
| [`hook-matcher`](hook-matcher.md)                         | `"warn"` | A hook `matcher` fires as written (typo · uncompilable · a permission rule like `Bash(git commit*)` · a character no tool name holds · an MCP pattern reaching nothing or missing real server names · a server by a name its tools do not carry · undeclared server) |
| [`hook-block-ineffective`](hook-block-ineffective.md)     | `"warn"` | A hook that looks like it blocks actually can (right event + right deny field)                                                                                                                                                                                       |
| [`hook-script-exists`](hook-script-exists.md)             | `"warn"` | A file a compiled hook line needs (runtime, program, stamp) exists                                                                                                                                                                                                   |
| [`hooks-switched-off`](hooks-switched-off.md)             | `false`  | **Experimental**, off, never graded. On with `--preset=experimental`. No committed setting switches off a hook the repository declares                                                                                                                               |
| [`hand-written-hook`](hand-written-hook.md)               | `false`  | Every hook line testbud did not write is named, so it can be compiled                                                                                                                                                                                                |
| [`mcp-config`](mcp-config.md)                             | `"warn"` | A declared MCP server can start (has a `command` or `url`)                                                                                                                                                                                                           |
| [`mcp-tool-resolves`](mcp-tool-resolves.md)               | `"warn"` | A subagent's `mcp__server__tool` names a declared (or built-in) server                                                                                                                                                                                               |
| [`mcp-hook-target-resolves`](mcp-hook-target-resolves.md) | `"warn"` | A `type: mcp_tool` hook has a server + a tool, and names the server as it runs                                                                                                                                                                                       |

## Skill triggers

| Rule                                                                      | Default  | What it checks                                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`skill-frontmatter`](skill-frontmatter.md)                               | `"warn"` | Recommend explicit skill `name`+`description` (reliable trigger)                                                                                                                                               |
| [`description-overlap`](description-overlap.md)                           | `false`  | **Experimental**, off, never graded. On with `--preset=experimental`. No two model-invocable skills have near-identical descriptions                                                                           |
| [`skill-description-budget`](skill-description-budget.md)                 | `"warn"` | A model-invocable skill's description isn't so long the trigger is buried                                                                                                                                      |
| [`frontmatter-valid`](frontmatter-valid.md)                               | `"warn"` | A skill/agent `---` block is valid YAML; a block the harness still reads only warns                                                                                                                            |
| [`skill-resource-resolves`](skill-resource-resolves.md)                   | `false`  | **Experimental**, off, never graded. On with `--preset=experimental`. A SKILL.md body's bundled-file refs (`scripts/`/`references/`) exist on disk                                                             |
| [`instruction-reference-resolves`](instruction-reference-resolves.md)     | `false`  | **Experimental**, off, never graded. On with `--preset=experimental`. A path an instruction file, skill, subagent or command names in its prose (a link, a path-shaped code span) exists in the repository     |
| [`instruction-command-resolves`](instruction-command-resolves.md)         | `false`  | **Experimental**, off, never graded. On with `--preset=experimental`. A command an instruction file, skill or subagent tells the agent to run names a package script, make target or project that exists       |
| [`skill-allowed-tools-typo`](skill-allowed-tools-typo.md)                 | `"warn"` | A SKILL.md `allowed-tools` entry is not a one-character typo of a real tool (`Bsh` for `Bash`)                                                                                                                 |
| [`skill-allowed-tools-irreversible`](skill-allowed-tools-irreversible.md) | `false`  | **Experimental**, off, never graded. On with `--preset=experimental`. A SKILL.md `allowed-tools` entry pre-approves a command that cannot be undone (`rm -rf`, `git push --force`, `git reset --hard`, `DROP`) |
| [`unread-surface`](unread-surface.md)                                     | `"warn"` | A folder of skills, subagents or commands is read by at least one harness this repository is for                                                                                                               |
| [`skill-missing-fence`](skill-missing-fence.md)                           | `"warn"` | A SKILL.md opens with a `---` fence (else its header is read as text)                                                                                                                                          |

## Structure

| Rule                                        | Default  | What it checks                                                                                                |
| ------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| [`plugin-dir-layout`](plugin-dir-layout.md) | `"warn"` | No surface dir (skills/agents/commands) sits inside the `.claude-plugin/` manifest dir where nothing loads it |

## Safety

| Rule                                            | Default  | What it checks                                                                                                                    |
| ----------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [`lethal-trifecta`](lethal-trifecta.md)         | `"warn"` | No unit (subagent / model-invocable skill) holds all three lethal-trifecta legs (read-private + ingest-untrusted + send-data-out) |
| [`delegation-trifecta`](delegation-trifecta.md) | `"warn"` | No subagent's _effective_ capability (own ∪ delegated-to) forms a lethal trifecta that no one unit shows                          |

## Instruction weight

| Rule                                          | Default   | What it checks                                                                                                                                                                                                                                            |
| --------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`context-creep`](context-creep.md)           | `"error"` | Everything the harness loads at session start (instructions with the selected output style, the skill listing) is within the harness's own limits. Over a limit, it is no larger than the size `.testbud/baseline.json` accepted (no entry → a note only) |
| [`context-truncation`](context-truncation.md) | `"error"` | Each file the harness loads after launch (a folder's own `CLAUDE.md`, a path-scoped or folder rule) is within the harness's per-file cut, so no rule after the cut is lost. No baseline accepts one over it (n/a where the cut is not modelled)           |

## Docs hygiene

| Rule                            | Default  | What it checks                                                                                                                                                                                           |
| ------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`orphan-docs`](orphan-docs.md) | (opt-in) | A doc in a configured dir (default `docs/`) that no other `.md` references. Opt in via the `orphans` config block (instruction files exempt)                                                             |
| [`doc-refs`](doc-refs.md)       | `false`  | `enforce()`/`file()`/`cmd()`/`ref()` quoted in a markdown ```ts fence resolves for real; **off by default**, measured 0 true positives over 2 582 files, because a fence in prose is a drawing of config |

## Configure

Set severities in `.testbudrc.json`:

```json
{
  "rules": {
    "require-instructions-spec": "error",
    "mark-refs": "warn",
    "coverage": ["warn", { "scripts": 50, "linterRules": 5 }]
  }
}
```

Disable a rule for one file with `<!-- testbud-disable require-instructions-spec -->` at the top of the markdown, or for a folder with an [`overrides`](../configuration.md#overrides) entry.

`testbud init` groups rules by confidence:

- **`structural`**: FP-safe correctness rules (broken tools / dead hooks / broken MCP / collisions), plus `require-instructions-spec`. `init` gates them at `error` by writing `"extends": "testbud:recommended"` ([the preset](../configuration.md#extends)). Each rule's own default stays `warn`, except `require-instructions-spec`, which is off until a repo opts in.
- **`workflow`**: opinionated rules a clean repo can still fail because the work isn't done yet (`untested-*`). On by default at `warn`, so they report and never fail CI. `--strict` writes them at `error`.
- **`nudge`**: recommendations / acknowledged-noisy (`frontmatter-valid`, `skill-frontmatter`, `unmarked-refs`). Stays `warn` and never gates.

`--warn-only` writes the whole gate at `warn` (nothing fails CI). See [the CLI guide](../cli.md#init-flags).
