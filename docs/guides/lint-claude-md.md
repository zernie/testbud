---
title: "Lint CLAUDE.md and AGENTS.md: check every reference is real"
description: "Lint CLAUDE.md and AGENTS.md: each linter rule you mark must exist and be turned on, each marked file and npm script must exist. No model, ready for CI."
---

# Lint CLAUDE.md and AGENTS.md

`npx testbud lint` checks that every linter rule your `CLAUDE.md` or `AGENTS.md` marks exists in that linter's own catalog and is turned on in your config, and that every marked file and npm script exists. Unmarked prose is not checked, because a name in a sentence can be an example or a plan. It runs no model and exits 2 on a finding at `error`, so it fits CI.

## How do I mark a rule?

Put a one-line comment under the rule it backs:

```markdown
- Always await promises.
<!-- testbud:enforce eslint/no-floating-promises "An unawaited promise loses its error" -->

- Never add a Co-Authored-By trailer. A hook blocks it.
<!-- testbud:file hooks/git/pr-comment-block.sh -->

- Run the suite before pushing.
<!-- testbud:cmd "npm test" -->
```

Then run `npx testbud lint CLAUDE.md --harness=claude-code` (drop the flag once [`.testbudrc.json` lists your agents](../configuration.md#harnesses)). A typo in the rule name prints `Rule "no-floating-promisez" not found in eslint.` A rule set to `off` fails as disabled. In ESLint, a rule that no config block sets fails as "exists but not enabled". When `lint` cannot read your config, it prints `?` and never fails CI on that rule.

`testbud:enforce` works for 11 linters: ESLint, Ruff, Pylint, Clippy, Stylelint, RuboCop, detekt, ktlint, Checkstyle, golangci-lint and Cedar. Two span marks cover code: `testbud:symbol path.ext#symbol` (the file defines the symbol) and `testbud:mcp server#tool` (the server lists the tool). [Every mark](../lint.md#inline-marks)

## What does it check without marks?

- **`@` imports.** A missing file, or a wrong letter case that loads on macOS and not on Linux or in CI. [`instruction-import-resolves`](../rules/instruction-import-resolves.md)
- **Size.** What loads at session start against the harness's limit and a recorded baseline. [`context-creep`](../rules/context-creep.md)
- **Files loaded later.** A folder's `CLAUDE.md` or a path-scoped rule over the per-file cut. [`context-truncation`](../rules/context-truncation.md)

A backticked rule name left unmarked, such as `eslint/no-console`, draws a nudge to mark it from the post-edit hook `init` wires in ([`unmarked-refs`](../rules/unmarked-refs.md)). A path in plain prose is checked only by the experimental [`instruction-reference-resolves`](../rules/instruction-reference-resolves.md). It is off by default and measured 56% precision on public repositories, so use it to find candidates, not as a gate.

## Does it work on AGENTS.md and Codex?

Yes. On Codex the checks on `AGENTS.md` are the same as on `CLAUDE.md`, and the import check finds nothing, since Codex has no `@` imports. One gap: an `AGENTS.md` mirrored from `CLAUDE.md` is held to the Claude Code size limit, not Codex's 32,768 bytes ([gaps on Codex](../harnesses.md#every-known-gap-on-codex)).

## How do I run it in CI?

`npx testbud init --ci-only` writes a workflow and `.testbudrc.json` and leaves `package.json` and your lockfile alone. It keeps your markdown hand-written: the rule that asks for a typed spec stays off. Under GitHub Actions, findings appear as `::error` annotations. [The GitHub Action](../github-action.md)

For a local report with an A to F grade, run `npx testbud audit`.

**Related:** [Checking instruction files](../checking/instruction-files.md) · [Claude Code ignores CLAUDE.md?](claude-code-ignores-claude-md.md) · [CLAUDE.md size limit](claude-md-size-limit.md)
