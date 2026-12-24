# unread-surface

Flag a **folder of skills, subagents or commands that none of your harnesses
reads**. A Claude Code repository whose skills sit in `.agents/skills` has skills
Claude Code never loads: nothing fails, the skills just never fire. The detector
is `unclaimedSurfaceFindings` in `src/core/surface-discovery.ts`, shared by
`lint` and `audit`.

"Your harnesses" are the ones this run is for: the `harnesses` key in
`.testbudrc.json`, or what testbud detected.

## On by default, as a warning

This rule is in the **`nudge`** group: `testbud lint` reports it at **`warn`**
and still exits 0, with or without `testbud:recommended`. The folder may belong
to another tool, which reads it well.

In the `audit` grade it costs points only when your harnesses read nothing else.
Beside a skill they do read, the folder is shown and not charged.

Turn it off for the repository, in both commands:

```json
{ "rules": { "unread-surface": "off" } }
```

## What it flags

A `skills/`, `agents/` or `commands/` folder at the repository root, or one level
down inside a folder whose name starts with a dot. One line per folder:

```
⚠ [unread-surface] .agents/skills: 2 skills: none of your agents (claude-code) reads them. Add codex beside claude-code to `harnesses` in .testbudrc.json, or move them to `.claude/skills/`.
```

## What it does not flag

- **A folder another harness owns**, such as `.claude/` in a repository only
  Codex is declared for. It is that harness's own.
- **A folder of an agent testbud does not support yet**, such as
  `.github/skills/` of GitHub Copilot. `audit` and `lint` count its files as
  skipped instead. [Which agents](../harnesses.md#agents-testbud-does-not-support-yet).
- **A skill your harness loads through a link.** `.claude/skills` linked to
  `.agents/skills`, as a whole or skill by skill, is read.
- **A copy of a skill your harness loads**, with the same name and the same text
  below the frontmatter, as a
  [sync tool](../harnesses.md#with-rulesync-ruler-or-npx-skills) writes it. If
  the text differs, the edit has not reached your agent, and the line says so.
- **A folder deeper in the tree**, such as `packages/x/skills`. Those are mostly
  vendored.

When only some of a folder's skills are linked or copied, the line counts the
rest.

## Cure

Do one of these; the line lists the ones that work for the folder:

- **A tool copies the folder to your agents**: run the tool. This is the usual
  cause in a fresh clone whose copies are git-ignored.
- **You also use the harness that reads it**: add it to
  [`harnesses`](../configuration.md) in `.testbudrc.json`.
- **You want it graded where it is**: declare the folder's parent as a root of
  your harness, `{ "harnesses": { "claude-code": { "roots": [".ai"] } } }`. This
  tells testbud to read it. It does not make the harness load it.
- **You want your agent to load it**: move it, or link it, to the folder your
  harness reads, such as `.claude/skills/`.

## See also

- [skill-frontmatter](skill-frontmatter.md): what a skill needs to be found once
  its folder is read.
- [Which files each harness reads](../harnesses.md).
