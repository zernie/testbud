<!--
  README DIRECTION — read before editing.
  GLANCEABLE (founder direction 2026-12-14): a reader decides in one screen. The first screen is
  the tagline, ONE picture of the real `npx testbud audit` output, three ✓ lines and two links.
  Everything below it is short sections that LINK to docs/; depth lives there, never here. Body
  under ~130 lines (docs/contributing/rules.md#readme-brevity).
  ONE PICTURE: testbud-audit-terminal.png is the plain audit's first screen (scores + Fix first),
  rendered from a real run by tools/render-audit-image.ts; a test fails when it goes stale. Never a
  second picture of the same report, never hand-typed findings above it.
  AI IS OPT-IN, SAID PLAINLY: audit, lint and test are deterministic (no model, no key); a model runs
  only for what the reader starts (eval, the skill-firing check audit asks about). Never lead with
  money or warnings, never name ANTHROPIC_API_KEY or per-token billing (that is docs/evals.md).
  AGENTS: the README links ONE agent doc, docs/for-agents.md (also served as testbud.dev/llms.txt).
  The agent path lives there, not here (docs/contributing/rules.md#great-agent-flow).
  The "Quick start" heading, its bash fences, `--ci-only`, the FAQ's `eject` and `npx testbud lint`
  and the "A rule nothing enforces" code span are READ by src/quickstart.e2e.test.ts.
  Body copy says CLAUDE.md or AGENTS.md. Catches are anonymised and trace to real dogfood runs.
-->

<p align="center">
  <img src="logo.png" width="140" alt="testbud logo" />
</p>

<h1 align="center">testbud</h1>

<p align="center">
  <strong>Lint your CLAUDE.md. Test your skills, subagents and hooks.</strong>
</p>

<!-- Rendered from a real run by `node tools/render-audit-image.ts`; a test fails when the audit's output no longer matches it. -->
<p align="center">
  <img src="testbud-audit-terminal.png" width="584" alt="Terminal output of npx testbud audit on a test project: grade D, 67 out of 100. Integrity 77, 1 hook never fires. Safety 90, 2 skills can leak data. Fix first: a hook matcher Wrte matches no tool, use Write, at .claude/settings.json line 4, rule hook-matcher." />
</p>

✓ **Deterministic:** `audit` and `lint` read your files, and `test` runs your hooks and skills against a scripted model. No AI, no key.<br>
✓ **AI only when you ask:** `eval`, and "does my skill fire?", run on your own Claude or Codex subscription.<br>
✓ **Optional Claude Code plugin:** hooks that check your files while your agent edits. It installs the same hooks as `init`, so use one, not both. [Plugin →](docs/cli.md#claude-code-plugin)

<p align="center">
  <a href="https://testbud.dev"><strong>▶ Try any public repo at testbud.dev</strong></a> · 🤖 AI agent? <a href="docs/for-agents.md"><strong>docs/for-agents.md</strong></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/testbud"><img src="https://img.shields.io/npm/v/testbud?color=orange" alt="npm version" /></a>
  <a href="https://github.com/zernie/testbud/actions"><img src="https://img.shields.io/github/actions/workflow/status/zernie/testbud/ci.yml?branch=main" alt="CI" /></a>
  <a href="https://github.com/zernie/testbud/blob/main/LICENSE"><img src="https://img.shields.io/github/license/zernie/testbud" alt="License" /></a>
</p>

---

## Quick start

**1. See what's wrong.** Reads your files, needs no setup or config:

```bash
npx testbud audit
```

**2. Set it up.** Adds testbud as a dev dependency, a CI workflow, a starter test, its hooks and skills, and an optional typed spec beside your CLAUDE.md, which itself stays as it is. `--dry-run` lists every file first. You commit all of it:

```bash
npx testbud init
```

**3. Ask your agent.** _"test my skills"_, _"harden my rules"_: the skills `init` installed do the work.

Only want the CI check? `npx testbud init --ci-only`. Runs on macOS and Linux, Node 22.12+. [How the install works →](docs/install.md)

## Four commands

| Command | What it answers                                           | AI?                    | More                                        |
| ------- | --------------------------------------------------------- | ---------------------- | ------------------------------------------- |
| `audit` | How healthy is my setup? A to F                           | No                     | [audit](docs/audit.md)                      |
| `lint`  | Is everything my files name real?                         | No                     | [lint](docs/verifying-instruction-files.md) |
| `test`  | Does my CLAUDE.md, skill, subagent or hook work as built? | No                     | [test](docs/harness-testing.md)             |
| `eval`  | Is it actually followed, and does it help?                | Yes, your subscription | [eval](docs/evals.md)                       |

CI runs `lint` and `test`. `audit` is your local report, and evals run on your machine: CI only checks their saved results. [How they fit together →](docs/cli.md#how-the-commands-relate) · [What tests and evals cover today →](docs/harness-testing.md#whats-covered-today)

## What it caught

Real problems in public Claude Code plugins. Every file was valid markdown.

- **A tool your agent doesn't have.** A subagent lists a tool it can't use. Claude Code drops it without a word.
- **Two skills that look the same.** Near-identical descriptions, so the agent picks the wrong one. One plugin has 45 such pairs.
- **A rule nothing enforces** _(experimental)_. Your CLAUDE.md says "always use `eqeqeq`". Your ESLint config has it off.
- **A helper that can leak your secrets.** A subagent can read files, read the web and send data out: one poisoned page posts your `.env`.

[Everything it checks →](docs/what-testbud-catches.md)

## FAQ

<details>
<summary><strong>Does anything leave my machine?</strong></summary>

No. There is no testbud server: no upload, no account, no telemetry, and `audit`, `lint` and `test` never call a model. Your own tools still run: `lint` loads your linter configs, and `test` may `git fetch` your remote (`--changed`) or install its sandbox on a CI runner. AI runs only when you say yes, through your own `claude` or `codex` CLI. [What is and isn't sent →](docs/safety.md#does-testbud-send-my-code-anywhere)

</details>

<details>
<summary><strong>Isn't this just a markdown linter?</strong></summary>

No. A markdown linter checks style. testbud checks that what your file says is true (every marked path, script and linter rule exists and is on), then tests what your hooks and skills actually do.

</details>

<details>
<summary><strong>What do I have to change?</strong></summary>

Almost nothing. Your CLAUDE.md or AGENTS.md works as it is, and your rules run in the linter you already have. The typed spec is optional, like TypeScript's `strict`, and `npx testbud eject` turns a spec back into plain markdown. [Why →](docs/faq.md#why-are-the-strongest-guarantees-opt-in-not-the-default)

</details>

<details>
<summary><strong>Which agents does it work with? Not a JavaScript repo?</strong></summary>

- **Claude Code:** everything.
- **Codex:** in progress. `lint` and `audit` read AGENTS.md today. Hooks and some skill fields don't work yet. [What works on Codex →](docs/harnesses.md#what-works-on-codex)
- **Cursor, Gemini, OpenCode and others:** not yet. The core isn't tied to one agent, so each needs one adapter. [Write one →](docs/authoring-an-adapter.md)
- **A local model:** `audit`, `lint` and `test` use no model at all, so whatever model your agent runs doesn't matter. Only `eval` runs a model, through your `claude` or `codex` CLI.

Not JavaScript? `npx testbud lint` needs no install and knows 11 linters across Python, Rust, Go, Kotlin, Java, Ruby and CSS.

</details>

[Full FAQ →](docs/faq.md)

## Docs

[Docs index](docs/README.md) · [CLI](docs/cli.md) · [configuration](docs/configuration.md) · [every check](docs/rules/README.md) · [API](docs/api/README.md) · [Stability](STABILITY.md) · [Contributing](CONTRIBUTING.md) · [The 7-of-10 run](examples/evals/repo-root.eval.ts)

A name that starts with `experimental_` can change in any release. [Stability →](STABILITY.md)

## License

[MIT](LICENSE)
