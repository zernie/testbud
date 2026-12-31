---
title: "CLAUDE.md size limit, and the AGENTS.md limit in Codex"
description: "Is there a CLAUDE.md size limit? Claude Code warns past 40,000 characters, Codex cuts AGENTS.md at 32 KiB. How to measure yours and stop it growing."
---

# CLAUDE.md size limit

Claude Code does not cut the `CLAUDE.md` it loads at session start. It warns when one file passes 5% of the model's context window in characters, never below 40,000, and the text still reaches the model. Codex cuts `AGENTS.md` at 32,768 bytes without saying so, and the rules past the cut never reach the model. `npx testbud audit` measures what your repository loads, in each harness's own unit.

## Is there a CLAUDE.md size limit?

Not at session start, but every request pays for it. Anthropic's [memory docs](https://code.claude.com/docs/en/memory) advise: "target under 200 lines per CLAUDE.md file. Longer files consume more context and reduce adherence."

The weight is everything loaded unasked: `CLAUDE.md`, its `@` imports, `.claude/rules/*.md` files without `paths:`, the selected output style and the skill listing. Moving text from `CLAUDE.md` into `.claude/rules/` saves nothing, because the harness loads both.

Files loaded later are cut. A folder's own `CLAUDE.md` loads the first time the agent reads a file in that folder, and a rule with `paths:` loads when a matching file is read. Since Claude Code 2.1.309 such a file is cut at 150,000 characters on a model with a 1M window and at 40,000 on a 200K one. The model gets the start and a note to read the rest. [`context-truncation`](../rules/context-truncation.md) fails `lint` on a file over 150,000.

## What is the AGENTS.md size limit?

Codex joins the `AGENTS.md` files from the project root down to your working directory and cuts the result at `project_doc_max_bytes`, 32,768 bytes by default ([openai/codex#7138](https://github.com/openai/codex/issues/7138)). It counts bytes, so a file in Cyrillic or Chinese reaches the cut with fewer characters.

testbud has two gaps here. It does not read a raised `project_doc_max_bytes` from `.codex/config.toml`, and an `AGENTS.md` mirrored from `CLAUDE.md` is checked against the Claude Code limit only ([gaps on Codex](../harnesses.md#every-known-gap-on-codex)).

## How do I measure mine?

`npx testbud audit` prints what loads before the first decision, from its docs:

```
Always-loaded instructions: 24,665 chars (budget 40,000)
  + output style:  8,366 chars  .claude/output-styles/terse.md
  + skill listing: 5,031 chars  12 skill(s) listed
  = always loaded: 38,062 chars loaded at session start before any decision (instructions + output style + skill listing)
```

The skill listing has its own limit. Claude Code gives all skills 6,000 characters and its own take 4,789 of them, so past about 1,200 it cuts every description to fit. Codex lists a skill by its name alone, and past 8,000 leaves skills out. Your user and plugin skills are not counted. [Details](../rules/context-creep.md#a-skill-listing-over-its-budget-is-a-behaviour-problem)

## How do I stop it growing?

Under every limit, [`context-creep`](../rules/context-creep.md) stays silent. Over one, record today's size once:

`npx testbud lint --update-baseline`, then commit `.testbud/baseline.json`.

From then on `lint` fails the day the total grows past that number, and a smaller total asks you to record the cut. Growth you want is the same command, reviewed as a diff of a committed file. Folder files and `paths:` rules are not in the total, so moving folder-specific rules there, as the memory docs suggest, lowers it.

**Related:** [AGENTS.md vs CLAUDE.md](agents-md-vs-claude-md.md) · [Claude Code ignores CLAUDE.md?](claude-code-ignores-claude-md.md) · [Checking instruction files](../checking/instruction-files.md)
