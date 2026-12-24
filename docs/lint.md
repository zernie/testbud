# Linting your instruction files

**`testbud lint` checks every reference you mark in your CLAUDE.md against reality.** A dead file path, a missing script, a renamed symbol, or a linter rule that doesn't exist (or exists but is disabled) is caught before the agent trusts a stale claim and acts on it. A reference left as plain prose is not checked: a rule or script named in a sentence may be an example, a plan or another package's, so testbud checks only what you [mark](#inline-marks) or declare in a spec.

> The [README](../README.md) has the 30-second pitch. This is the full guide to `lint`. Where it sits beside a test and an eval of the same file: [Checking instruction files](checking/instruction-files.md). For the testing layer, see [Testing your harness](harness-testing.md).

## Lint a plain CLAUDE.md

**Add a comment to your existing CLAUDE.md and lint it.** A comment needs no new file and no TypeScript.

```md
<!-- testbud:enforce eslint/no-console "Route output through logger.ts" -->
```

```bash
npx testbud lint CLAUDE.md --harness=claude-code
```

`--harness=` names your agent for one run. To drop the flag, list your agents in [`.testbudrc.json`](configuration.md#harnesses).

Each rule is checked against your real linter config. Typos get closest-match suggestions. Disabled rules are flagged. `testbud lint` enforces them in CI. Zero install commitment.

Under GitHub Actions `lint` emits `::error` annotations, and it exits code 2 on any failed rule, so CI fails fast.

The markdown you edit stays the source of truth. For rules that compose and are type-checked, a [typed spec](spec-format.md) is an optional layer your agent writes, and `testbud eject` hands it back to plain markdown anytime.

## Inline marks

You verify a reference by writing a **mark** next to it in the markdown. `testbud lint` finds the marks and checks each one. A `<!-- testbud:… -->` comment it cannot parse is an error, so a typo in a comment mark fails `lint`. Three limits: `lint` reads one comment mark per line and only comments on one line, and a span mark that does not match its syntax is read as plain text, not reported. Five marks verify a reference, three opt a block or a file out of a check.

| Mark                                         | Written as   | Verifies                                                    |
| -------------------------------------------- | ------------ | ----------------------------------------------------------- |
| [`testbud:enforce`](#testbudenforce)         | HTML comment | the linter rule exists and is enabled                       |
| [`testbud:file`](#testbudfile)               | HTML comment | the file exists                                             |
| [`testbud:cmd`](#testbudcmd)                 | HTML comment | the npm script exists                                       |
| [`testbud:symbol`](#testbudsymbol)           | code span    | the file defines the symbol                                 |
| [`testbud:mcp`](#testbudmcp)                 | code span    | the MCP server has the tool                                 |
| [`testbud:ignore`](#testbudignore)           | HTML comment | opt-out: the next block or this line                        |
| [`testbud:ignore-file`](#testbudignore-file) | HTML comment | opt-out: the whole file                                     |
| [`testbud:ignore-test`](#testbudignore-test) | HTML comment | opt-out: this skill, subagent or output style needs no test |

A comment mark sits on its own line, under the rule it backs. A span mark is the text of an inline code span, so it reads as code in the rendered page. Marks inside code are examples, not marks, and are skipped: a fenced or indented code block (also inside a list item or a quote) and any other code span, even one that wraps onto the next line.

### `testbud:enforce`

```text
<!-- testbud:enforce <linter>/<rule> "<why>" -->
```

All three pieces are required. There is no inline `guidance` mark: the prose around the comment _is_ the guidance, so one would be a tautology. `<linter>/<rule>` is the same reference format as `enforce()` in spec mode: all eleven linters, scoped plugin names (`eslint/@typescript-eslint/...`) and the testbud-internal namespace (`testbud/orphan-docs`) work here. `"<why>"` is a double-quoted string shown to the agent as context, with no newlines or embedded quotes. If you need either, move to a spec.

Binds a prose rule to the linter rule that enforces it. `lint` resolves the name against that linter's own rule catalog and reads your config to check the rule is turned on, so a typo or a disabled rule fails.

What `lint` does with each answer about the config:

| What the config says                                                    | Result                          |
| ----------------------------------------------------------------------- | ------------------------------- |
| the rule is on                                                          | ✓ pass                          |
| the rule is set to `off`                                                | ✗ fails: disabled               |
| ESLint: the whole config was read and no block sets the rule            | ✗ fails: exists but not enabled |
| no config found from where `lint` runs (it lives in a package, or `-c`) | `?` could not check, no failure |
| the linter's config could not be read, or only in part                  | `?` could not check, no failure |

A rule `lint` could not check never prints a ✓, and never fails your CI.

```markdown
- Always await promises.
<!-- testbud:enforce eslint/no-floating-promises "An unawaited promise loses its error" -->
```

With a typo in the rule name, `lint` prints:

```text
✗ line 9: Rule "no-floating-promisez" not found in eslint.
```

### `testbud:file`

```text
<!-- testbud:file <path> -->
```

Binds a rule to a file it names, most often the script or hook that enforces it. The path is relative to the repository root. Rename or delete the file and `lint` fails, so a rule never points at a script that is gone.

```markdown
- Never add a Co-Authored-By trailer; a hook blocks it.
<!-- testbud:file hooks/git/pr-comment-block.sh -->
```

When the file is missing, `lint` prints:

```text
✗ line 4: File not found: "hooks/git/pr-comment-block.sh"
```

A hook line in `.claude/settings.json` that testbud did not write is reported by [`hand-written-hook`](rules/hand-written-hook.md). This mark is how the rule that relies on that hook keeps its script path checked.

### `testbud:cmd`

```text
<!-- testbud:cmd "<command>" -->
```

Binds a rule to a command. For `npm run <script>`, `npm test` and the other npm forms, `lint` checks the script exists in `package.json`. The quotes are required, because a command has spaces.

```markdown
- Run the suite before pushing.
<!-- testbud:cmd "npm test" -->
```

With `npm run tset` instead, `lint` prints:

```text
✗ line 6: Script "tset" not found in package.json
```

### `testbud:symbol`

```text
`testbud:symbol <file>#<name>`
```

Binds a mention of a function, class, method or constant to its definition. `lint` parses the file with [ast-grep](https://ast-grep.github.io) (JS/TS, Python, Ruby, Rust, CSS) and fails when the file no longer defines the name. `<file>::<name>` works too. In markdown mode the `refs-hook` asks for the mark when an edit leaves a code reference bare.

```markdown
- Compile specs with `testbud:symbol src/core/compile.ts#compileInstructionFile`.
```

When the symbol is gone, `lint` prints:

```text
✗ CLAUDE.md:7 "realFun" is not defined in util.ts
```

### `testbud:mcp`

```text
`testbud:mcp <server>#<tool>`
```

Binds a mention of an MCP tool to the server that serves it. `lint` reads `.mcp.json`, starts the server, lists its tools and fails on a renamed or removed one with a suggestion. This catches, for example, the GitHub MCP server renaming `create_issue` to `issue_write`, which otherwise fails silently.

If `.mcp.json` does not parse, `lint` cannot know which servers to start, so it fails instead of passing over the marks:

```text
✗ The testbud:mcp marks in CLAUDE.md were not checked: .mcp.json does not parse.
```

```markdown
- File bugs with `testbud:mcp github#create_issue`.
```

With a typo in the tool name, `lint` prints:

```text
✗ CLAUDE.md:10 MCP tool "github#create_isue" not found — did you mean "create_issue"?
```

### `testbud:ignore`

Written as `<!-- testbud:ignore -->`. Opts one place out of a check. On its own line right before a fenced code block, it skips the references in that block (an illustrative typo, a placeholder). Anywhere on a line of an instruction file, it silences [`unmarked-refs`](rules/unmarked-refs.md) for that line.

### `testbud:ignore-file`

Written as `<!-- testbud:ignore-file -->`. Opts the whole file out of the reference checks, for a page that is entirely illustrative. The doc-reference check honours it only on a line of its own, and there even inside a code block. [`unmarked-refs`](rules/unmarked-refs.md) honours it anywhere in the file, a code span included.

### `testbud:ignore-test`

Written as `<!-- testbud:ignore-test -->`. Marks a skill, subagent or output style as deliberately untested. The coverage rules ([`untested-skill`](rules/untested-skill.md) and its siblings) report it as `exempt`, so the skip stays visible instead of silent.

Four more marks are written by `testbud compile`, never by hand: `testbud:gate` and `testbud:result` in a skill's `SKILL.md` (see [skills](skills.md)), `testbud:effect` around an `effect()` block, and `testbud:purity:<level>` on a compiled agent or skill.

**Nothing to install for any language.** JS/TS and CSS use the grammars built into `@ast-grep/napi`; Python, Ruby and Rust use WebAssembly builds of their tree-sitter grammars that ship with testbud (`@vscode/tree-sitter-wasm`). No install scripts run, so a default `npm install`, `pnpm add` or `yarn add` needs no approval, and those three languages need no platform-specific binary.

## The validation rules

The full list of rules is in [docs/rules](rules/README.md).

## The marking nudge: what happens on every file save

**Verification only works on references that are marked.** `enforce()`, `file()`, `cmd()`, a `testbud:symbol` span, or an inline `<!-- testbud:enforce -->` are all marks. An agent could write a reference as plain prose, which nothing can verify. To close that gap, the plugin ships a **PostToolUse hook that nudges the agent to mark references, in the loop**, the moment it edits an instruction file.

The flow, from save:

1. **The agent edits** `CLAUDE.md` / `AGENTS.md` / `SKILL.md`.
2. **The refs-hook fires** (the post-edit hook, from the plugin or the hook rows `init` writes) and scans the saved file for **unmarked linter-rule references**: a slash-scoped name with no file extension, like `` `eslint/no-console` ``, and for `testbud:symbol` marks whose target is missing. (Deliberately narrow: bare identifiers like `` `runHook` `` and file paths are **not** flagged, too noisy.)
3. **It reacts by the `unmarked-refs` severity** (`.testbudrc.json`):
   - **`"warn"` (default) → a non-blocking nudge.** The hook injects a message into the agent's context. The agent, still editing that file, can fix the references on the spot. Nothing is blocked.
   - **`"error"` → block.** The hook returns a block decision to the agent until the references are marked or ignored.
   - **`false` → off.**
4. **The deterministic backstop:** on commit (a git pre-commit hook) and in CI, `testbud lint` / `testbud refs` re-run the same check: the floor that catches anything the in-loop nudge didn't.

⚠️ **What it deliberately does not do:** it can't force a _plaintext_ reference (no backticks, pure prose) to become a mark. Distinguishing a load-bearing reference from ordinary prose is undecidable. The hook catches the high-signal, low-noise case (a backticked linter-rule name). Bare identifiers, paths, and prose are left to the shipped instructions, not the hook.

ℹ️ **Harness note:** the in-loop nudge is a hook. It works on **Claude Code**. On Codex it is wired but **silent** today, because Codex edits through `apply_patch`, which carries no `file_path` for the hook to read ([#936](https://github.com/zernie/testbud/issues/936), [every Codex gap](harnesses.md#every-known-gap-on-codex)). A harness without hooks doesn't get the per-save nudge, it falls back to the always-loaded instructions plus the `testbud lint` CI floor. See the [`unmarked-refs` rule](rules/unmarked-refs.md).

## What changes with testbud

The before/after table for Claude Code and Codex, and the split between what is deterministic and what an agent skill does, are in [What testbud catches](what-testbud-catches.md#what-changes-with-testbud).

## See also

- [Checking instruction files](checking/instruction-files.md): static check, test and eval, cheapest first.
- [Linter support](linter-support.md): the 11 linters + `generate-types` / `generate-schema`.
- [CLI & CI reference](cli.md) · [Installing testbud](install.md).
- [Compiled hooks](compiled-hooks.md): the deterministic **gate** instrument: author a hook that can't be wrong.
- [Skills monorepo adoption](install.md#adopting-in-a-skills-monorepo-no-pluginjson): a CI-tested skill library or a plain `.claude/` repo (no `plugin.json`).
- [Testing your harness](harness-testing.md): Layer 2.
