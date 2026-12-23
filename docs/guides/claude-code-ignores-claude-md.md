---
title: "Claude Code ignores CLAUDE.md? What a linter can and cannot fix"
description: "Claude Code ignores CLAUDE.md or your rules? Check whether the text reached the model, then move rules that must hold into a hook or a lint rule."
---

# Claude Code ignores CLAUDE.md?

Two problems look alike. Either the text never reached the model, which you can check, or the model read it and did something else, which no linter can fix. `CLAUDE.md` is prose the model weighs, so a rule that must always hold belongs in a hook or a lint rule. testbud finds the first problem, shows which rules could move, and measures the second.

## Why does Claude Code not read my CLAUDE.md?

- **It is in a subfolder.** A folder's own `CLAUDE.md` loads only when the agent reads a file in that folder. Anthropic's [memory docs](https://code.claude.com/docs/en/memory): "Files in subdirectories load on demand."
- **It was cut.** A file loaded after launch stops at 150,000 characters on a 1M-window model and 40,000 on a 200K one. Rules past the cut never arrive. [`context-truncation`](../rules/context-truncation.md)
- **An import loads nothing.** `@docs/Testing.md` for a file named `docs/testing.md` loads on macOS and not on Linux or in CI. [`instruction-import-resolves`](../rules/instruction-import-resolves.md)
- **It is an `AGENTS.md`.** Claude Code skips it when a `CLAUDE.md` exists ([AGENTS.md vs CLAUDE.md](agents-md-vs-claude-md.md)).
- **A rule points at a file that moved.** The agent follows it and gets nothing. `lint` checks the files, scripts and linter rules you mark ([Lint CLAUDE.md](lint-claude-md.md)).

To prove the text arrives, `runHarnessTest` runs the real `claude` CLI against a scripted model, with no key:

```ts
const r = await runHarnessTest(claudeCodeAdapter, {
  project: { files: { "CLAUDE.md": "Never edit generated/." } },
  prompt: "hi",
  model: [{ text: "ok" }],
});
assertChecks(r, [check.received("Never edit generated/.")]);
```

It proves the file is present, not that it is followed.

## Why does Claude ignore rules it did read?

Following prose is a matter of degree. The same memory docs say longer files "consume more context and reduce adherence", and they advise under 200 lines per file ([size limits](claude-md-size-limit.md)). A rule that must hold every time needs something the harness runs:

- **An action** (`git push`, `rm -rf`, "before you commit") belongs in a `PreToolUse` hook that blocks it ([hooks not working?](claude-code-hooks-not-working.md)).
- **A code rule** (`no console.log`) belongs in your linter config, with a `testbud:enforce` mark so `lint` fails if the rule is renamed or turned off.

## Which of my rules could a hook or linter enforce?

`npx testbud audit --preset=experimental` adds a rule map. It is an experimental preview, never graded, and its own output calls it heuristic and says it misses some rules. It sorts the rules it detects into enforceable by an off-the-shelf lint rule, hook, custom, judgment and agent-note. For ESLint it can also say whether the matching rule is on, but it loads your config only after you say yes at the terminal prompt. Treat its output as candidates.

## Does my rule change what Claude does?

Measure it. An `abTest` eval runs the same task with and without the rule on a real model, over several trials, on your Claude subscription. [The eval example](../checking/instruction-files.md#3-eval-real-model) uses an invented rule that no model could follow unasked.

To see whether a hook does better than the line in `CLAUDE.md`, compare the two: [a rule or a hook?](../eval-measurements.md#recipe-a-rule-or-a-hook) is one file to copy.

**Related:** [Checking instruction files](../checking/instruction-files.md) · [AGENTS.md vs CLAUDE.md](agents-md-vs-claude-md.md) · [CLAUDE.md size limit](claude-md-size-limit.md)
