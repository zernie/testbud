# Verifying your instruction files

**`testbud lint` checks every reference you mark in your CLAUDE.md against reality.** A dead file path, a missing script, a renamed symbol, or a linter rule that doesn't exist (or exists but is disabled) is caught before the agent trusts a stale claim and acts on it. A reference left as plain prose is not checked: a rule or script named in a sentence may be an example, a plan or another package's, so testbud checks only what you [mark](#inline-marks) or declare in a spec.

> The [README](../README.md) has the 30-second pitch. This is the full guide. For the testing layer, see [Testing your harness](harness-testing.md).

## Two ways to lint: plain markdown or a typed spec

**Write a rule as a comment in your CLAUDE.md, or as a typed spec your agent writes.** Both are checked by the same engine. A comment needs no new file and no TypeScript, and gives up nothing on reference verification. A typed spec is what `init` adopts your existing CLAUDE.md into; the `edit-spec` and `strengthen` skills keep it current, so you rarely hand-write a `.spec.ts`.

### Markdown mode: the zero-setup floor

Add a comment to your existing CLAUDE.md and lint it:

```md
<!-- testbud:enforce eslint/no-console "Route output through logger.ts" -->
```

```bash
npx testbud lint CLAUDE.md
```

Each rule is checked against your real linter config. Typos get closest-match suggestions. Disabled rules are flagged. `testbud lint` enforces them in CI. Zero install commitment, zero new files.

Under GitHub Actions `lint` emits `::error` annotations, and it exits code 2 on any failed rule, so CI fails fast.

Markdown mode is one of **two on-ramps**, and each adds value without requiring the other:

| On-ramp            | Where rules live                            | Build step        | When                                             |
| ------------------ | ------------------------------------------- | ----------------- | ------------------------------------------------ |
| **Plain markdown** | `<!-- testbud:enforce ... -->` in the prose | none              | Try a rule on any `CLAUDE.md`, zero ceremony     |
| **Typed spec**     | `CLAUDE.md.spec.ts` → compiled markdown     | `testbud compile` | You want compiler-grade guarantees + enforcement |

The markdown you edit stays the source of truth. The [typed spec](spec-format.md) is an optional authoring layer for full type checking, programmatic rule composition and `generate types`. Your agent writes the spec, and `testbud eject` hands it back to plain markdown anytime, so graduating to a spec is never a one-way door.

#### What it does _not_ do (vs a typed spec)

- **No edit-time type safety.** A `.spec.ts` gets editor squiggles because rules are a type union. Inline strings surface typos only at `testbud lint` time (still before CI).
- **No programmatic composition**: each comment stands alone.
- **No NCD duplicate detection**: that runs on spec-mode files.

That is fine for the adoption on-ramp. When you outgrow it, graduate to a spec.

#### Mixing with a spec: don't

Inline marks are checked in **every** instruction file, hand-written or spec-managed. When `init` adopts a file into a spec, its marks travel verbatim into the spec and back into the compiled markdown, so they are still checked; a finding in a compiled file names the spec, which is where you fix it. A mark you write outside a raw section of a spec does not survive the next compile, so keep marks in one place per file.

#### Graduating to a spec

When a dozen inline rules start crowding the prose:

```bash
npx testbud init --target=CLAUDE.md
```

That scaffolds a `CLAUDE.md.spec.ts` beside your `CLAUDE.md`. Copy the enforce rules into the `rules:` block, delete the inline comments, and run `testbud compile`, the markdown is rebuilt with a `sha256` header, and future edits flow through the spec. `testbud eject` reverses it anytime.

#### `require-instructions-spec`

The built-in [`require-instructions-spec`](rules/require-instructions-spec.md) rule asks for a `.spec.ts` sibling for every `CLAUDE.md` / `AGENTS.md`. It is **narrow**: only a `.spec.ts` satisfies it. Inline `<!-- testbud:enforce -->` comments are still a valid plain-markdown on-ramp, but they do **not** satisfy `require-instructions-spec`. The rule is off by default, so a markdown-mode repo with no config never sees it. `testbud:recommended` turns it on at `error`. A markdown-mode repo that extends the preset turns the rule off for the files it keeps in markdown, per folder with an [`overrides`](configuration.md#overrides) entry, or for the whole repository with `"rules": { "require-instructions-spec": "off" }`, or puts `<!-- testbud-disable require-instructions-spec -->` at the top of one file.

### Typed spec

**You rarely hand-write one.** The `edit-spec` and `strengthen` skills write and update the spec from a plain-English ask. A hook recompiles it on save. The spec is what `init` sets up, and the agent manages it, not a chore. The deeper **compiler-grade guarantees** are gradual and opt-in, like TypeScript's `strict`, [why opt-in?](faq.md#why-are-the-strongest-guarantees-opt-in-not-the-default)

**Markdown mode is not a lesser tier for verification.** Its [inline marks](#inline-marks), `testbud:file`, `testbud:cmd`, `testbud:symbol`, `testbud:enforce`, `testbud:mcp`, verify file paths, scripts, symbols, and linter rules woven into the prose, exactly like the spec. If you have one instruction file and don't need to generate or share rules, stay in markdown. You give up nothing on reference verification.

**A typed spec adds one thing markdown can't: rules and instructions become composable, type-checked code.**

- **Compose and reuse.** Share a rule-set across many files or repos, generate rules programmatically, and let `tsc` make a stale reference _unrepresentable_ as you author: not just flagged on `lint`.
- **One hashed source.** `compile` stamps the emitted CLAUDE.md with an integrity hash, so agent edits to the spec and hand-edits to the artifact are caught. (This only matters once you've chosen the spec-as-source model. In markdown the file _is_ the source, so there's no drift to detect.)
- **Monotonicity proofs.** A rule can be strengthened (`guidance` → `enforce`) but never silently weakened or removed, gated by the proof system.

The spec is the clear choice once you're standardizing rules across a codebase, generating them, or wanting the integrity hash. For one instruction file, markdown is a fully capable floor you can stay on.

```typescript
// CLAUDE.md.spec.ts
import { instructionFile, enforce, guidance, file, prose } from "testbud/spec";

export default instructionFile({
  commands: {
    "npm run build": "Compile TypeScript to dist/",
    "npm test": "Build and run all tests",
    // ✗ "npm run typecheck" → compile error: script not in package.json
  },

  sections: {
    types: prose`Type guards live in ${file("src/utils/narrowing.ts")}.`,
    // ✗ file("src/utils/type-helpers.ts") → compile error: file not found
  },

  rules: {
    "no-explicit-any": enforce(
      "@typescript-eslint/no-explicit-any",
      "Use unknown and narrow with type guards.",
    ),
    // ✗ if rule is disabled in config → compile error

    "research-first": guidance("Google unfamiliar APIs first."),
  },
});
```

`npx testbud compile` turns that into CLAUDE.md. From there the loop runs itself: the agent edits the spec, hooks auto-compile, types catch typos in the editor, and CI catches drift.

## Three rule types

**`enforce()`**, delegated to a linter. testbud verifies the rule exists in that linter AND is enabled in your project config. A disabled rule is a compile error, and so is an ESLint rule that no block of a config read whole sets, since ESLint runs it nowhere.

<!-- testbud:ignore -->

```typescript
"no-any":    enforce("@typescript-eslint/no-explicit-any", "Use unknown and narrow."),
"no-print":  enforce("ruff/T201", "Use logging module."),
"no-unwrap": enforce("clippy/unwrap_used", "Use expect() with context."),
```

Supports ESLint, Stylelint, Ruff, Clippy, Pylint, RuboCop, Cedar, detekt, ktlint, Checkstyle, and golangci-lint. [Full linter support details →](linter-support.md)

**`guidance()`**, prose advice with no mechanical enforcement. Not untracked, though: guidance rules join the monotonicity proof system, so a rule can be strengthened (`guidance` → `enforce`) but never silently weakened or removed without an explicit allowlist.

**`guard()`**, reactive: runs a command when watched files change (e.g. `*.spec.ts` → `npx testbud compile`). One declaration emits the hook for every supported system, Claude Code PostToolUse, husky pre-commit, CI, with no copy-pasting the trigger across each. [Full spec format →](spec-format.md)

## Verified references

`file()`, `cmd()`, `symbol()`, and `ref()` catch stale references at compile time:

```typescript
import { instructionFile, file, cmd, symbol, ref, prose } from "testbud/spec";

export default instructionFile({
  sections: {
    architecture: prose`
      Core engine in ${file("src/core/compile.ts")}.
      Compile specs with ${symbol("src/core/compile.ts", "compileInstructionFile")}.
      Run ${cmd("npm test")} to verify.
      See ${ref("skills/strengthen/SKILL.md")} for the strengthen skill.
    `,
    // If any path / script / symbol is stale → compile error
  },
  // ...
});
```

### Inline marks

Without a spec, you verify a reference by writing a **mark** next to it in the markdown. `testbud lint` finds the marks and checks each one. A `<!-- testbud:… -->` comment it cannot parse is an error, so a typo in a comment mark fails `lint`. Three limits: `lint` reads one comment mark per line and only comments on one line, and a span mark that does not match its syntax is read as plain text, not reported. Five marks verify a reference, three opt a block or a file out of a check.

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

#### `testbud:enforce`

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

#### `testbud:file`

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

#### `testbud:cmd`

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

#### `testbud:symbol`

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

#### `testbud:mcp`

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

#### `testbud:ignore`

Written as `<!-- testbud:ignore -->`. Opts one place out of a check. On its own line right before a fenced code block, it skips the references in that block (an illustrative typo, a placeholder). Anywhere on a line of an instruction file, it silences [`unmarked-refs`](rules/unmarked-refs.md) for that line.

#### `testbud:ignore-file`

Written as `<!-- testbud:ignore-file -->`. Opts the whole file out of the reference checks, for a page that is entirely illustrative. The doc-reference check honours it only on a line of its own, and there even inside a code block. [`unmarked-refs`](rules/unmarked-refs.md) honours it anywhere in the file, a code span included.

#### `testbud:ignore-test`

Written as `<!-- testbud:ignore-test -->`. Marks a skill, subagent or output style as deliberately untested. The coverage rules ([`untested-skill`](rules/untested-skill.md) and its siblings) report it as `exempt`, so the skip stays visible instead of silent.

Four more marks are written by `testbud compile`, never by hand: `testbud:gate` and `testbud:result` in a skill's `SKILL.md` (see [skills](skills.md)), `testbud:effect` around an `effect()` block, and `testbud:purity:<level>` on a compiled agent or skill.

**Nothing to install for any language.** JS/TS and CSS use the grammars built into `@ast-grep/napi`; Python, Ruby and Rust use WebAssembly builds of their tree-sitter grammars that ship with testbud (`@vscode/tree-sitter-wasm`). No install scripts run, so a default `npm install`, `pnpm add` or `yarn add` needs no approval, and those three languages need no platform-specific binary.

**Typo-safe at authoring time, too.** `testbud generate types` emits a `.testbud/generated.d.ts` so `enforce("eslint/no-consolee")` red-squiggles in your editor, with a `--check` CI freshness mode. In markdown mode a typo shows up at `testbud lint` time. [How it works →](linter-support.md#generate-types)

## From prose to enforced: the rule map (experimental)

> **Off by default.** The rule map is one of the experimental sections, which don't change your grade (see [Experimental rules](configuration.md#experimental-rules)), so a plain `audit` does not print it and `audit --json` has no `ruleRouting` field. Turn it on the same way as the other experimental rules: `--preset=experimental` for one run, `"extends": "testbud:experimental"` for the repository, or one experimental rule in `rules`. It never counts toward the score. Its "⚙ custom" lane means "no off-the-shelf lint rule matched", **not** "this rule is unenforced", a hand-written hook can enforce it.
>
> **Experimental / preview.** The rule map is a **heuristic, precision-first** read, genuinely useful, but it **won't catch every rule**, so treat it as a preview, not a settled report. That's why it sits low in the terminal + HTML report and is badged _experimental_. The reference checks above (files / scripts / symbols) and the [validation rules](rules/README.md) are the settled, deterministic gates.

`testbud audit` reads the prose rules in your instruction file and **maps** each one to how it could be enforced. This is a **read-only, deterministic** step, no model runs, nothing executes, and it's identical on every machine. It sorts your rules into these lanes (a fifth, ☰ **agent-note**, marks an agent instruction like "read X first" that isn't a code rule at all):

| Lane                  | Meaning                                                                                                                                             | The honest next step (opt-in)                                                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ✓ **Enforceable now** | matches an off-the-shelf linter rule (ESLint or Pylint), and the map shows whether it's already on, one line away, or **documented but turned off** | enable it in your lint config (one line), or ask your agent to run the **`strengthen`** skill                                                                                                                           |
| ⛓ **Hook**            | an action a linter can't see (`git push`, "run tests before commit")                                                                                | author a [compiled hook](compiled-hooks.md), then `testbud compile` wires it into your settings                                                                                                                         |
| ⚙ **Custom rule**     | no off-the-shelf rule fits, but a **custom one CAN** enforce it ("wrap API calls in a retry", "validate the input schema"), doable, not a dead end  | an **experimental** rule-**synthesis** step (not yet generally available) writes + gates a custom rule from codebase context, abstaining rather than shipping a checker it can't prove sound. Opt-in and never auto-run |
| ✎ **Judgment call**   | genuinely undecidable, no checker can decide it ("keep it readable", "write idiomatic code")                                                        | stays prose                                                                                                                                                                                                             |

**How sure is it? Three tiers, shown separately, nothing is silently dropped.** Because detection is precision-first, `audit` doesn't force every bullet into a lane. It reports three sets:

- **Confident**: cleared the precision bar. These get a lane in the table above.
- **Possible (review)**: rule-ish, but below the bar. A review list, so a declarative rule the confident tier misses (e.g. "Every function must have a docstring") is still surfaced for you to promote or ignore, not lost.
- **Skipped**: decided _not_ a rule, each with a one-word reason (setup step / description / index entry / no norm signal), so a wrong drop is eyeball-able.

The terminal shows the counts + a precision-first caveat. `audit --json` carries all three sets in full for a machine reader.

**Which linters, and what about a project with several?** The Enforceable-now lane matches against **two linters today: ESLint (JS/TS) and Pylint (Python)**. For both it reads your **live** rule set, installed **plugins** included, and tells a rule that's on from one you documented but left **off**.

A project can use **several linters at once** (a monorepo with JS _and_ Python). testbud enumerates each linter it finds and **merges them into one map**, tagging every matched rule with its linter, so you see `eslint:no-floating-promises` ✓ on right next to `pylint:invalid-name` ⛔ off, never an ambiguous match, and nothing is dropped for being "the other language".

If no off-the-shelf rule fits, the **custom-rule** lane can synthesize a checker for **both** JS/TS (an ESLint rule) and Python (an ast-grep rule), gated so it abstains rather than ship a checker it can't prove sound. Ruff and more linters are on the roadmap. Everything the map still can't match gets a lane, hook or judgment call, so nothing is silently dropped.

> **Two different "which linters?" answers, don't conflate them.** The **rule map** (this feature) _suggests_ how prose could be enforced, and routes to **2** linters (ESLint, Pylint). Separately, [`enforce("eslint/no-console")`](#verified-references), the reference-verification engine, _verifies_ a rule **you already named** exists and is enabled, across **11** linters (ESLint, Stylelint, Ruff, Clippy, Pylint, RuboCop, Cedar, detekt, ktlint, Checkstyle, golangci-lint). The map is discovery. `enforce()` is verification.

**What runs a model is always a skill _you_ invoke**, on your own subscription, behind consent. `audit` maps and reports. It never rewrites your config, compiles a rule, or calls a model on its own. Installing testbud does **not** start compiling anything.

> **"Compile" means one thing here.** `testbud compile` builds your `CLAUDE.md` and hooks from typed sources, it is unrelated to the rule map above. The map's **custom-rule** lane hands off to a _synthesis_ skill, never to `testbud compile`.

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

## Frontmatter mode (parked)

`testbud:` YAML frontmatter mode is disabled in `lint` (`FRONTMATTER_MODE_ENABLED = false` in `src/cli-main.ts`): a `testbud:` block is inert, never read, never verified, never a failure. The parser and `testbud generate schema` are kept. The original frontmatter guide, with its schema and YAML language-server setup, is preserved in the comment at the end of this file.

## See also

- [Spec format reference](spec-format.md): every section and rule kind.
- [Linter support](linter-support.md): the 11 linters + `generate-types` / `generate-schema`.
- [CLI & CI reference](cli.md) · [Installing testbud](install.md).
- [Compiled hooks](compiled-hooks.md): the deterministic **gate** instrument: author a hook that can't be wrong.
- [Skills monorepo adoption](install.md#adopting-in-a-skills-monorepo-no-pluginjson): a CI-tested skill library or a plain `.claude/` repo (no `plugin.json`).
- [Testing your harness](harness-testing.md): Layer 2.

<!-- PARKED FOR LAUNCH (moved here from the former Markdown mode page), the old "Level 0/1/2" ladder framing + the full YAML
`testbud:` FRONTMATTER ("Level 1") mode docs. Frontmatter mode is now DISABLED in
lint (2026-06-28): the parser/code is KEPT (src/core/frontmatter.ts,
examples/frontmatter-CLAUDE.md, `testbud generate schema`) but lint GATES it off
via `FRONTMATTER_MODE_ENABLED = false` in src/cli-main.ts, a `testbud:` block is INERT
(not read, not verified, never fails a build). This is the two-on-ramp collapse taken
all the way (un-marketed → disabled), because a working-but-undocumented mode muddied
the spec-first story. NOT deleted: flip the flag to re-enable. To un-park the
DOCS: lift this content back above, re-enable the flag,
and restore the inner `<!~~ … ~~>` markers to real HTML comment markers (they are
written with `~~` here ONLY so a nested comment-close doesn't close this parked
comment).

=== Original three-rung ladder ===

There are three commitment levels. Each adds value without requiring the
next, like TypeScript's `any` → typed migration path.

| Level                   | Where rules live                             | Editor feedback                       | Build step        |
| ----------------------- | -------------------------------------------- | ------------------------------------- | ----------------- |
| **0, inline comments** | `<!~~ testbud:enforce ... ~~>` in the prose  | none                                  | none              |
| **1, frontmatter**     | `testbud:` YAML block at the top of the file | autocomplete + squiggles via YAML LSP | none              |
| **2, typed spec**      | `CLAUDE.md.spec.ts` compiled to markdown     | full TypeScript type checking         | `testbud compile` |

Levels 0 and 1 are _markdown mode_, the subject of this doc. Level 2 is
spec mode. See the main README.

=== Original "Level 1, YAML frontmatter" section ===

When a handful of inline comments start to clutter the prose, or you want
**editor autocomplete and typo squiggles** without a TypeScript build,
promote your rules into a `testbud:` block in the file's YAML frontmatter.

Format, rules are a list of `{ rule, why }` entries under `testbud.enforce`:

```yaml
---
testbud:
  enforce:
    - rule: "@typescript-eslint/no-explicit-any"
      why: "Use unknown and narrow"
    - rule: eslint/no-console
      why: "Route output through logger.ts"
    - rule: ruff/F401
      why: "No unused imports"
---
```

- `rule`: a `<linter>/<rule>` reference. All eleven linters (ESLint,
  Stylelint, Ruff, Clippy, Pylint, RuboCop, Cedar, detekt, ktlint, Checkstyle,
  golangci-lint), scoped plugin names,
  and the testbud-internal namespace (`testbud/orphan-docs`) work here, same
  as spec mode. Scoped ESLint plugin rules may be written bare
  (`@typescript-eslint/no-explicit-any`) or prefixed
  (`eslint/@typescript-eslint/no-explicit-any`).
- `why`: free text shown to the agent as context. Unlike the inline
  `"..."` string, frontmatter `why` can be any YAML scalar, including
  multi-line block scalars.

Both `rule` and `why` are required. Like inline mode, only `enforce` is
supported, the file body is the guidance.

Editor autocomplete and typo squiggles, generate a JSON Schema from your
project's _actual_ enabled rules:

```bash
npx testbud generate schema
```

This writes `.testbud/schema.json` with the `rule` field populated as an
enum of every enabled rule across your detected linters. Point your editor's
built-in YAML language server at it with a modeline as the first line of the
frontmatter:

```yaml
---
# yaml-language-server: $schema=./.testbud/schema.json
testbud:
  enforce:
    - rule: eslint/no-consolee # red squiggle: not in the enum
      why: "..."
---
```

Now VS Code, JetBrains, and neovim, all of which ship a YAML LSP, give you
autocomplete on rule names and a red squiggle on typos, at edit time, with
no TypeScript in the project. Re-run `generate schema` when your linter
config changes (or wire it into CI with `--check`).

What `testbud lint` catches on a file with a `testbud:` frontmatter block:

- Verify each `rule` reference against your real linter config.
- Emit closest-match suggestions on typos:
  `"no-consol"` → `did you mean "eslint/no-console"?`
- Flag rules that exist but are disabled in your linter config.
- Report malformed YAML frontmatter as an error (with a line number) rather
  than crashing, a broken block never silently drops your rules.
- Emit `::error` annotations under GitHub Actions.
- Exit with code 2 (hard error) on any failed rule, so CI fails fast.

Frontmatter findings appear in `--json` output too, as `findings` whose `rule`
is [`mark-refs`](rules/mark-refs.md). A complete, runnable file lives at
examples/frontmatter-CLAUDE.md.

=== Original "Combining levels in one file" ===

A file is checked for inline + frontmatter rules **only when it is not
managed by a spec**. When a file uses both inline comments and frontmatter,
both are verified. A rule that appears in **both** the frontmatter and an
inline comment is verified once, not twice (the inline declaration wins as the
first source), so lint never double-reports it.

=== Original "Choosing a level" ===

- Inline comments when you want to try a single rule with zero ceremony.
- Frontmatter when you have several rules and want editor feedback without a
  TypeScript build, the sweet spot for non-TS projects.
- Typed spec when you want the strongest guarantees: full type checking at
  authoring time, programmatic rule composition, NCD duplicate detection,
  and `generate types` type generation. Scaffold with `npx testbud init`,
  then copy your rules in.
-->
