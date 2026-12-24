---
title: "claude plugin eval vs testbud: which one to use"
description: "claude plugin eval scores a plugin with and without it. testbud also tests CLAUDE.md, hooks and settings, with free checks for CI. When to use each."
---

# claude plugin eval vs testbud

Use `claude plugin eval` to measure what one plugin adds: it is built into Claude Code and needs no code. Use testbud when you want free checks on every commit, or when what you are testing is your project's own setup: `CLAUDE.md`, hooks, settings and skills together. They can live in one repository.

The `claude plugin eval` facts are from [its documentation](https://code.claude.com/docs/en/plugin-evals), read on 2026-12-24. Recheck them if your version is newer.

## What is the difference?

|                              | `claude plugin eval`                                    | testbud                                                            |
| ---------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ |
| **What it tests**            | a plugin                                                | a plugin, loose skills, or your whole project                      |
| **Project `CLAUDE.md`**      | does not load                                           | loads                                                              |
| **Checks without a model**   | none: every run calls one                               | [`lint`](../lint.md) and [tests](../harness-testing.md)            |
| **How you write a case**     | Markdown and YAML, or let Claude write them             | TypeScript or JavaScript                                           |
| **How a result is judged**   | six grader types, including an AI judge; no custom code | your own code, or an AI judge                                      |
| **Compares with a baseline** | with and without the plugin                             | any versions you name: no skill, an old version, another model     |
| **In CI**                    | runs the model, so it needs credentials                 | [checks a committed result](../eval-lock.md), with no model or key |
| **MCP servers**              | built-in mocks, one Markdown file per tool              | starts the real server; no built-in mocks                          |
| **Setup**                    | Claude Code 2.1.269 or later                            | `npx testbud init`                                                 |

## When is claude plugin eval enough?

- You ship a plugin and want one number: how much better Claude does with it.
- You would rather describe a good answer in words than write a check in code.
- Your plugin calls MCP servers and you want them faked with little work.

Start with `claude plugin eval init`. It asks what a good result looks like, then writes and tries the cases.

## When do I need testbud?

**To test your project, not a plugin.** Each `claude plugin eval` run is isolated on purpose: no `CLAUDE.md`, `.claude/` directory or `.mcp.json` from your project loads. That gives a clean score for the plugin, but it cannot tell you whether Claude follows your `CLAUDE.md`, or whether a skill still fires beside your other skills. A testbud eval can load the project as it is.

**To check every commit for free.** Whether a hook blocks `git push --force` has one right answer, so it needs no model. testbud runs [the hook itself](claude-code-hooks-not-working.md) and compares.

**To keep results honest in CI.** You run the eval on your machine and commit the result. If someone then edits the skill, `npx testbud eval --check` fails until the eval is run again. It proves the result matches your files, not that a newer model would score the same.

## What does each one cost?

A case in `claude plugin eval` is six runs by default: three with the plugin and three without. An AI judge adds its own calls. `--ablation none` skips the runs without the plugin, and `--max-cost-usd` sets a ceiling.

testbud's `lint` and tests call no model. Its evals do, and you choose the number of runs. Both tools use your own Claude login, so runs count against your plan or your API bill.

## Can I use both?

Yes. Keep `claude plugin eval` for the plugin's score and add testbud's free checks to CI:

```bash
npx testbud lint
npx testbud test
```

Both look in `evals/`, but for different files: `claude plugin eval` reads folders with a `prompt.md` or `case.yaml`, and testbud reads `*.eval.ts` and `*.eval.mjs`.

**Related:** [skill-creator vs testbud](skill-creator-vs-testbud.md) · [How to test Claude skills](how-to-test-claude-skills.md) · [Evals](../evals.md)
