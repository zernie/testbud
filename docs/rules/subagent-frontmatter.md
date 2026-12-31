# subagent-frontmatter

Flag a **subagent** (`agents/*.md`) with no `name` or no `description`. The
[subagent docs](https://code.claude.com/docs/en/sub-agents) call both required, but
what happens without them depends on whose file it is. Measured on Claude Code
2.1.187 and 2.1.358:

| The file has      | A project's `.claude/agents/`    | A plugin's `agents/`      |
| ----------------- | -------------------------------- | ------------------------- |
| no `name`         | documentation, [not loaded][doc] | loads under its file name |
| no `description`  | **skipped**                      | loads                     |
| only spaces there | loads                            | loads                     |

**A project's agent with a `name` and no `description` costs points.** The `name` is
what makes the file an agent to Claude Code: with none it is a page. An agent it then
leaves out is broken, whatever else reads the file. There are two ways out:

- it is an agent: add the `description`;
- it was never one: remove its `name`, and Claude Code reads it as documentation.

Every other row is shown and costs nothing.

[Other agents answer differently](#what-each-agent-does).

An agent that loads without a field is still named here: the model has nothing that
says when to use it. For a harness whose adapter does not say what it does without
them, the finding says that and costs nothing. `testbud audit` uses the same
detector (`frontmatterIssues`).

[doc]: #files-the-harness-reads-as-documentation

## Skills are deliberately NOT checked

A `SKILL.md` requires **no** frontmatter: per the
[skills docs](https://code.claude.com/docs/en/skills) every field is optional —
`name` falls back to the **directory name** and `description` to the **first
paragraph of the body**. So a frontmatter-less skill still loads and can fire;
flagging it would be a false positive. (Whether its fallback description is a
_good_ trigger surface is a behavioral question — measure it with
the `audit` trigger-rate check / the `triggerRate` eval, don't assert it structurally.)

## What it flags

Two kinds of subagent-frontmatter defect, one rule:

| Kind          | Surface          | Example failure                                                                                   |
| ------------- | ---------------- | ------------------------------------------------------------------------------------------------- |
| Missing field | `agents/**/*.md` | no `description` in a project's agent → skipped; no `name` in a plugin's → loads as its file name |
| Invalid value | `agents/**/*.md` | `model: sonet` / `color: yelow` → the agent fails / ignored                                       |

The **invalid-value** half cross-references the `model:` against the alias set
(`inherit`/`sonnet`/`opus`/`haiku`) and `color:` against the color enum, flagging
only a **close typo** (≤2 edits) — a full/dated model id (`claude-sonnet-4-5`) is
an explicit form and left alone, and an unrecognized far-off value is suppressed
(high-precision, no cry-wolf).

A mistyped `model` costs points: Claude Code sends the name to the provider as
written, and the agent fails when there is no such model. A mistyped `color` is
shown and costs nothing, because its effect is only what a person sees.

> **Correction, 2026-09-08.** This read "matches Anthropic's own `claude plugin
validate` + cclint." **Measured:** `node tools/measure-validate-overlap.mjs`
> against Claude Code 2.1.263 plants `model: sonnnet` in a subagent and
> `claude plugin validate` passes it — repo-local `.claude/` and packaged plugin,
> default and `--strict`. The **missing-field** half above IS shared (it warns on
> a subagent with no description); the **invalid-value** half is not. cclint was
> never run by anything in this repo, so it should not have been named at all.
> **What would invalidate this:** a new Claude Code minor. Re-run the probe.

This is the rule that catches the real bug the plugin sweep found: a marketplace
shipping subagents (`changelog-generator`, `content-creator`, …) with **no
frontmatter at all**. In a plugin such a file still loads, under its file name,
but with no `description` there is nothing for the model to dispatch on.

## Configuration

```json
{ "rules": { "subagent-frontmatter": "warn" } }
```

### Severity

| Value              | Behavior                                       |
| ------------------ | ---------------------------------------------- |
| `"error"`          | `testbud lint` exits non-zero (2) on a finding |
| `"warn"` (default) | Prints a warning, exits 0                      |
| `false`            | Skip the check                                 |

**A file that loads without the field, or whose harness is not known to need it,** stays a warning even at `"error"`: `testbud lint` prints ⚠ and does not
fail on it. That holds for an `"error"` you wrote yourself too, because by the time
a rule runs testbud cannot tell yours from the one the `testbud:recommended` preset
sets. `false` still hides it.

### What each agent does

Does the file in a project's agents folder become an agent?

| The file has                         | Claude Code | Codex              | Copilot   | Cursor    |
| ------------------------------------ | ----------- | ------------------ | --------- | --------- |
| a `name` and no `description`        | no          | no                 | no        | yes       |
| `description:` with nothing after it | no          | not a Codex format | no        | yes       |
| `description: ""`                    | no          | not measured       | yes       | yes       |
| a description of spaces only         | yes         | no                 | yes       | yes       |
| no `name`                            | no: a page  | no                 | file name | file name |
| neither                              | no: a page  | not measured       | no        | file name |
| no header at all                     | no: a page  | not a Codex format | no        | no        |

- "File name": it is an agent, called what the file is called.
- Codex keeps its agents in `.toml` files that need `name`, `description` and
  `developer_instructions`. testbud does not judge them yet.
- `audit` and `lint` do not read Copilot or Cursor yet. Their columns are kept so
  that this rule is right on the day they do.

Each answer comes from the real program, on 2026-12-31: Claude Code 2.1.187 and
2.1.358, Codex 0.153.0, Copilot 1.0.129, Cursor 2026.12.23.

## Scope

`agents/**/*.md` + `.claude/agents/**/*.md` — **recursively**, because the harness
reads them that way: _"Plugin `agents/` directories are also scanned recursively …
a file at `agents/review/security.md` in plugin `my-plugin` registers as
`my-plugin:review:security`"_
([sub-agents docs](https://code.claude.com/docs/en/sub-agents)). A subagent in a
subfolder is reported under that scoped name (`review:security`); a top-level one
keeps its bare filename.

Two dirs that merely _contain_ the word are excluded, since the harness does not
load subagents from either: `skills/<x>/agents/…` (skill-internal worker docs) and
`commands/**/agents/…` (a command namespaced `/agents:…`).

### Files the harness reads as documentation

Not every `.md` in an agents directory is a subagent. Which ones are depends on
where the directory is:

| Where                             | A file with no `name`                    |
| --------------------------------- | ---------------------------------------- |
| a project's own `.claude/agents/` | documentation: skipped, never registered |
| a plugin's `agents/`              | registered, under its file name          |

So a `README.md` or an `ATTRIBUTION.md` in a project's `.claude/agents/` is not
an agent: it draws no finding here, is not counted in the agent inventory or the
Safety ring, and is listed under **Not loaded (doesn't change your grade)** with the reason. A
file there with a `name` and no `description` is a finding: the harness skips it.
The rule is the harness's own, recorded in its adapter
(`HarnessDialect.experimental_agentFiles`), from the
[sub-agents docs](https://code.claude.com/docs/en/sub-agents) ("Subagent files
Claude Code skips") and a live probe of the agents a session registers.

Deterministic, model-free.

## Why

A project's subagent with no `description` never registers, and nothing says so: the
work its author gave it is simply not done. A plugin's still loads, but the model
picks a subagent by its description, so one without it is rarely started.
