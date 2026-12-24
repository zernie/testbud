---
title: "skill-creator vs testbud: write a skill, then keep it working"
description: "Anthropic's skill-creator helps you write and improve a Claude skill. testbud checks it on every commit. What each one does, and how to use both."
---

# skill-creator vs testbud

Use Anthropic's skill-creator while you are writing a skill: Claude drafts it, tries the same tasks with and without it, and improves it with your feedback. Use testbud after that, so the skill still works next month: free checks on every commit, and a saved eval result that CI can verify. They do different jobs, and most people can use both.

The skill-creator facts are from [its source](https://github.com/anthropics/skills/tree/main/skills/skill-creator), read on 2026-12-24.

## What is the difference?

|                              | skill-creator                                     | testbud                                                                                          |
| ---------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **What it is**               | a skill: you talk to Claude and it runs the steps | a command-line tool and a library                                                                |
| **Best for**                 | writing and improving one skill                   | catching what breaks later                                                                       |
| **Writes the skill for you** | yes                                               | no                                                                                               |
| **What it covers**           | one skill                                         | skills, hooks, subagents, `CLAUDE.md`, MCP servers                                               |
| **Your project's setup**     | whatever loads in the session you run it from     | the project you name, or an empty one                                                            |
| **Checks the output**        | Claude grades it, then you review it in a browser | your own code, or an AI judge                                                                    |
| **Checks that it fires**     | yes, and it rewrites the description for you      | yes, with [`triggerRate`](claude-skill-not-triggering.md#how-do-i-measure-whether-a-skill-fires) |
| **Checks without a model**   | a short check of the skill's `---` header         | [`lint`](../lint.md) and [tests](../harness-testing.md)                                          |
| **In CI**                    | no CI step in its instructions                    | `lint`, `test` and `eval --check`, all without a key                                             |

## When is skill-creator enough?

- You are writing a new skill and do not yet know what good output looks like.
- You want to read the answers yourself and say what to change.
- Claude does not pick your skill and you want a better description. Its optimizer runs each of about 20 prompts three times, rewrites the description up to five times, and picks the best one on prompts it held back.

testbud does not write or rewrite a skill, so start with skill-creator for those.

## When do I need testbud?

**When the skill is finished and other things change.** Someone edits the description, adds a second skill that sounds the same, or renames a file the skill links to. `npx testbud lint` finds [near-identical descriptions](../rules/description-overlap.md) and [links to missing files](../rules/skill-resource-resolves.md) without calling a model.

**When a teammate needs to trust the number.** An eval result is saved in a small file you commit. If the skill changes afterwards, `npx testbud eval --check` fails in CI until someone runs the eval again.

**When it is not only a skill.** Hooks, subagents and `CLAUDE.md` break too, and skill-creator is not about them.

## How do I use both?

1. Write the skill with skill-creator until you like the output.
2. Run `npx testbud init` to add the checks to your project.
3. Turn the prompts you tried into a `triggerRate` eval, so a later edit cannot quietly stop the skill from firing.
4. Run it once with `npx testbud eval <file> --update` and commit the result.

skill-creator keeps its cases in `evals/evals.json`. testbud does not read that file, so you copy the prompts over by hand.

If you ship the skill as a plugin and want its score with and without it, look at [`claude plugin eval`](claude-plugin-eval-vs-testbud.md) too.

**Related:** [claude plugin eval vs testbud](claude-plugin-eval-vs-testbud.md) · [How to test Claude skills](how-to-test-claude-skills.md) · [Claude skill not triggering?](claude-skill-not-triggering.md)
