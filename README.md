<!--
  README DIRECTION — read before editing.
  GLANCEABLE (founder direction 2026-12-14): a reader decides in one screen. The first screen is
  the tagline, ONE picture of the real `npx testbud audit` output, three ✓ lines and two links.
  Everything below it is short sections that LINK to docs/; depth lives there, never here. Body
  under ~130 lines (docs/contributing/rules.md#readme-brevity).
  ONE PICTURE: testbud-audit-terminal.png is the plain audit's first screen (scores + Fix first),
  rendered from a real run by tools/render-audit-image.ts; a test fails when it goes stale. Never a
  second picture of the same report, never hand-typed findings above it.
  AI IS OPT-IN, SAID PLAINLY: audit, lint and test call no model; a model runs only for what the
  reader starts (eval, the skill-firing check audit asks about). WHAT RUNS IS SAID ONCE, in Quick
  start: audit reads, lint loads the linter configs, test runs hooks in a sandbox, eval runs a model.
  The one money fact is said once, under the commands table: eval is on the subscription, and an
  ANTHROPIC_API_KEY in the environment bills per token. Never lead with it.
  ONE SAMPLE RUN: the picture, the site hero and docs/audit.md all show the acme-app fixture.
  THE COMMANDS TABLE is the site's wording too (the lead under each section's command).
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
  <strong>A linter and test runner for your Claude Code setup: CLAUDE.md, skills, subagents and hooks.</strong><br>
  Codex support is in progress.
</p>

<!-- Rendered from a real run by `node tools/render-audit-image.ts`; a test fails when the audit's output no longer matches it. -->
<p align="center">
  <img src="testbud-audit-terminal.png" width="584" alt="Terminal output of npx testbud audit on a sample project, acme-app: grade B, 84 out of 100. Integrity 84, 1 import names a missing file. Safety 100, with a warning that 1 skill could leak data without asking. Fix first: subagent reviewer asks for Bassh, which is not a real tool, use Bash, rule subagent-tool-contract." />
</p>

✓ **No model unless you say yes:** `lint` and `test` never call one, and `audit` asks first. `test` uses a scripted model instead.<br>
✓ **A real model when you ask:** `eval`, and "does my skill fire?", run on your own Claude subscription.<br>
✓ **Optional Claude Code plugin:** the same hooks and skills `init` commits to your repo, installed once for your user instead. Pick the plugin or `init`: with both, every hook runs twice. [Plugin →](docs/cli.md#claude-code-plugin)

<p align="center">
  <a href="https://testbud.dev"><strong>▶ Try any public repo at testbud.dev</strong></a> · 🤖 AI agent? <a href="docs/for-agents.md"><strong>docs/for-agents.md</strong></a> · 🧩 Shipping a plugin? <a href="docs/for-plugin-authors.md"><strong>The plugin guide</strong></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/testbud"><img src="https://img.shields.io/npm/v/testbud?color=orange" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/testbud#provenance"><img src="https://img.shields.io/badge/npm-signed_build-brightgreen" alt="Signed build: npm shows the commit each release was built from" /></a>
  <a href="https://www.bestpractices.dev/projects/18916"><img src="https://www.bestpractices.dev/projects/18916/badge" alt="OpenSSF Best Practices: passing" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/zernie/testbud"><img src="https://api.scorecard.dev/projects/github.com/zernie/testbud/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://github.com/zernie/testbud/actions"><img src="https://img.shields.io/github/actions/workflow/status/zernie/testbud/ci.yml?branch=main" alt="CI" /></a>
  <a href="https://github.com/zernie/testbud/blob/main/LICENSE"><img src="https://img.shields.io/github/license/zernie/testbud" alt="License" /></a>
</p>

---

## Quick start

**1. See what's wrong.** Reads your files, needs no setup or config:

```bash
npx testbud audit
```

Or paste this to Claude Code:

```text
Run `npx testbud@latest audit --no-open` in this repo and explain the three
most important problems in plain words, with a fix for each. Don't change any
files until I say so.
```

**2. Set it up.** Adds testbud as a dev dependency, a CI workflow, a starter test, its hooks and skills, and an optional typed spec beside your CLAUDE.md, which itself stays as it is. `--dry-run` lists every file first, and you commit all of it ([what it writes, and what its hooks cost per edit](docs/install.md#what-init-writes)):

```bash
npx testbud init
```

**3. Ask your agent.** _"test my skills"_, _"harden my rules"_: the skills `init` installed do the work.

Only want the CI check? `npx testbud init --ci-only`. Runs on macOS and Linux, Node 22.12+. [How the install works →](docs/install.md)

**What runs on your machine:**

- `audit` reads your files and writes its report to `.testbud/report/`. At a terminal it asks before it starts your MCP servers or runs a model.
- `lint` loads your linter configs to see which rules are on, which runs their JavaScript.
- `test` runs your hooks in a sandbox: built into macOS, `bubblewrap` and `socat` on Linux. Where no sandbox works, it refuses to run them ([one exception](docs/safety.md#when-there-is-no-sandbox)). [Sandbox →](docs/safety.md)
- `eval` runs a real model through your `claude` CLI.

## Which command catches what

| Command | What it checks                                                                                                                                 | Where                                                      | Model?                                   |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------- |
| `audit` | Grades Integrity (tools, imports, skills, hooks) and Safety (data-leak risk) A to F, with a fix for each. Tests & evals is shown, never graded | your machine                                               | no, and it asks before an optional check |
| `lint`  | Every file, script and linter rule your CLAUDE.md marks is real and on, plus most `audit` checks                                               | CI, fails the build                                        | no                                       |
| `test`  | Runs your hooks on a sample event, and loads your skills and CLAUDE.md                                                                         | CI, fails the build                                        | no, a scripted one                       |
| `eval`  | How often a real model fires your skill or follows your rule                                                                                   | your machine; [CI checks saved results](docs/eval-lock.md) | yes                                      |

Does Claude Code follow your rules? In [one study](https://arxiv.org/abs/2611.04367), Opus 5 broke one added rule in up to 36% of sessions, depending on how it was worded. `eval` measures yours. testbud's benchmark, under its old name vigiles, ran in a [peer-reviewed study](https://doi.org/10.1145/3843282.3844423): two popular token-saving tools did not lower the bill.

Evals run on your own Claude subscription and count as your normal usage, which some company plans bill for. If `ANTHROPIC_API_KEY` is set, an eval bills that key per token instead, and each run prints which it used. A plugin's hook script that is missing is caught only by `test`, which runs the hook: `lint` and `audit` check the files of hooks testbud compiled, not what a hand-written hook line runs. [Every check, side by side →](docs/audit.md#audit-vs-lint-gate-vs-report) · [What tests and evals cover today →](docs/harness-testing.md#whats-covered-today)

## What it caught

Real problems in public Claude Code plugins. Every file was valid markdown.

- **A tool your agent doesn't have.** A subagent lists a tool it can't use. Claude Code drops it without a word.
- **Two skills that look the same.** Near-identical descriptions, so the agent picks the wrong one.
- **A rule nothing enforces** _(experimental)_. Your CLAUDE.md says "always use `eqeqeq`". Your ESLint config has it off.
- **A helper that can leak your secrets.** A subagent can read files, read the web and send data out: one poisoned page posts your `.env`.

[Everything it checks →](docs/what-testbud-catches.md)

## FAQ

<details>
<summary><strong>Does anything leave my machine?</strong></summary>

There is no testbud server: no upload, no account, no telemetry. In CI, the Action's pull request comment shows your scores as images from img.shields.io, so the score names and numbers are in the image links (`audit-summary: false` turns it off). A model runs only when you say yes, through your own `claude` CLI. `test` may `git fetch` your remote (`--changed`) or install its sandbox on a CI runner. [Is testbud safe to run? →](https://testbud.dev/guides/is-testbud-safe/)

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
- **GitHub Copilot, Cursor, Gemini, OpenCode and others:** not yet. `audit` and `lint` count such files as skipped, never as problems ([how](docs/harnesses.md#agents-testbud-does-not-support-yet)). Each needs one adapter. [Write one →](docs/authoring-an-adapter.md)
- **rulesync, Ruler, `npx skills`:** yes. A skill synced to several agents is checked once. [How →](docs/harnesses.md#with-rulesync-ruler-or-npx-skills)
- **A local model:** `lint` and `test` use no model at all, so whatever model your agent runs doesn't matter. Only `eval`, and the check `audit` asks about, run a model, through your `claude` CLI.

Not JavaScript? `npx testbud lint` (after `init`, or with `--harness=`) needs no install and knows 11 linters across Python, Rust, Go, Kotlin, Java, Ruby and CSS.

</details>

[Full FAQ →](docs/faq.md)

## Guides

[Test Claude skills](https://testbud.dev/guides/how-to-test-claude-skills/) · [A skill that doesn't fire](https://testbud.dev/guides/claude-skill-not-triggering/) · [Hooks that don't run](https://testbud.dev/guides/claude-code-hooks-not-working/) · [Claude ignores CLAUDE.md](https://testbud.dev/guides/claude-code-ignores-claude-md/) · [testbud or `claude plugin eval`?](https://testbud.dev/guides/claude-plugin-eval-vs-testbud/) · [testbud or skill-creator?](https://testbud.dev/guides/skill-creator-vs-testbud/) · [All guides](https://testbud.dev/guides/)

## Docs

[Docs index](docs/README.md) · [CLI](docs/cli.md) · [configuration](docs/configuration.md) · [every check](docs/rules/README.md) · [API](docs/api/README.md) · [Stability](STABILITY.md) · [Contributing](CONTRIBUTING.md)

A name that starts with `experimental_` can change in any release. [Stability →](STABILITY.md)

## License

[MIT](LICENSE)
