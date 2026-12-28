# For AI agents: install testbud and test the user's skills

This page is for an AI coding agent handed "install testbud and test my skills". A person can follow it too. The same text is served at [testbud.dev/llms.txt](https://testbud.dev/llms.txt).

testbud checks a repository's agent harness: the `CLAUDE.md` or `AGENTS.md` rules, skills, subagents and hooks. Every command below is deterministic. None of them calls a model or needs an API key.

## The path

Run these from the repository root, in this order:

```bash
npx testbud audit --json --no-open   # the grade as JSON; exit 0 even on a bad grade, 2 if there is nothing to audit
npx testbud init --yes               # adds the package to devDependencies and installs it
npx testbud lint                     # the CI check; exit 2 on a finding at error
npx testbud test                     # runs every *.harness.* file; exit 0 = all passed, 1 = a failure, no test found, or no sandbox (it prints the fix), 2 = a bad flag
```

Between `lint` and `test`, write one `*.harness.ts` test for a hook or skill of the user's (start from the `testbud.harness.ts` that `init` writes).

If a command exits `2` saying it cannot tell which harness the repository targets (only an `AGENTS.md`, say), run `npx testbud init --harness=<name>` for the harness you are, then go on; to read the grade without writing anything, use `npx testbud audit --json --no-open --harness=<name>`.

`lint` reads the `harnesses` list in `.testbudrc.json`, which `init` writes. If `lint` still says it needs to know which agents the repository uses (testbud was set up before without the list), add it: `{"harnesses": {"<name>": {}}}`.

`init` ends by suggesting `npx testbud compile`. Skip it unless the user wants the typed spec: `lint` and `test` work without it.

## Exit codes

Every step exits `0` when it ran and found nothing blocking:

| Command  | Non-zero exit                                                             |
| -------- | ------------------------------------------------------------------------- |
| `audit`  | `0` whatever the grade; with `--json`, `2` when there is nothing to audit |
| `lint`   | `2` on a finding at `error`                                               |
| `test`   | `1` on a failing test, no `*.harness.*` file, or no sandbox               |
| any verb | `2` on a bad flag, or when no harness is named and none can be told       |

The full table, including `init`, is [Exit codes](cli.md#exit-codes).

## What to know

- **Ask the user before `npx testbud eval`.** It runs a real model on the user's Claude subscription (on Codex, the skill-firing check runs on their Codex login), and it uses their quota. Its own guard is narrow: with no file named, a headless run refuses (exit `2`) only when two or more `*.eval.*` files match; one match runs, and `--yes` or `--all` skips the guard. So the user's yes is yours to get. [Evals](evals.md).
- **Asked only to explain the grade?** Run `npx testbud@latest audit --no-open` (the text report names the first fixes), explain them, and change nothing until the user says so. After `init`, the `audit-harness` skill does this: [Let your agent run it](audit.md#let-your-agent-run-it).
- **No separate install after `init`.** `init` runs the package manager's install (`npm install --save-dev testbud@latest`) itself, so a test can `import { runHook } from "testbud"` right away. In a fresh clone of a repo already set up, run `npm install` first: the linked skills point into `node_modules`. With `--no-install`, install it yourself.
- **`init` never asks a question** when an agent or CI runs it. **What it writes** goes into the repository and is listed in [Installing testbud](install.md#what-init-writes).
- **Tests run in a sandbox.** macOS has one built in. On Linux, `bubblewrap` and `socat` must be installed, or `npx testbud test` exits `1` and prints the install command. [Set up the sandbox](safety.md#set-up-the-sandbox).
- **Testing a skill** (does it load, does it stay inside its tools) drives the real `claude` CLI against a scripted model, so it needs `claude` installed but no key. It is not available on Codex. Without `claude` the test is reported as [skipped](checking/skills.md#no-claude-cli-the-test-is-skipped), not failed. Whether a skill fires on a prompt is an eval. Every way to test a skill: [Checking skills](checking/skills.md).
- **On Codex**, the checks on `AGENTS.md` are the same as on `CLAUDE.md`. Checks for things Codex doesn't have (`@` imports, subagents) don't run, testing works differently, and a few gaps are silent. [What works on Codex](harnesses.md#what-works-on-codex).
- **A repo that only wants the CI check**, or isn't JavaScript: `npx testbud init --ci-only` adds the check and installs nothing. [Which one to pick](install.md#non-interactive-setup-agents--ci).

## Guides

- [Is testbud safe to run?](guides/is-testbud-safe.md): what each command reads, runs, writes and sends, and how to check it.
- [Claude skill not triggering?](guides/claude-skill-not-triggering.md): every static cause of a skill that never fires, then how to measure its trigger rate.
- [How to test Claude skills](guides/how-to-test-claude-skills.md): lint, unit, integration, eval, and what each needs.
- [claude plugin eval vs testbud](guides/claude-plugin-eval-vs-testbud.md): what each one loads, costs and does in CI, and when the built-in one is enough.
- [skill-creator vs testbud](guides/skill-creator-vs-testbud.md): writing a skill with one, keeping it working with the other.
- [AGENTS.md vs CLAUDE.md](guides/agents-md-vs-claude-md.md): which file Claude Code and Codex read, and when Claude Code skips `AGENTS.md`.
- [Claude Code hooks not working?](guides/claude-code-hooks-not-working.md): why a hook never fires or never blocks, and how to test it with no model.
- [CLAUDE.md size limit](guides/claude-md-size-limit.md): the limits Claude Code and Codex apply to instruction files, and how to measure them.
- [Claude Code ignores CLAUDE.md?](guides/claude-code-ignores-claude-md.md): checking the file reached the model, and moving rules that must hold into a hook or a lint rule.
- [Lint CLAUDE.md and AGENTS.md](guides/lint-claude-md.md): what `lint` checks in an instruction file, with marks and without.
