---
title: "Claude skill not triggering? Find the cause, then measure it"
description: "Why a Claude Code skill is not triggering or not loading: the file causes testbud lint finds with no model, and how to measure whether the skill fires."
---

# Claude skill not triggering?

Either Claude Code never sees the skill, or it sees it and picks something else. The first is a file problem (frontmatter that does not parse, a wrong folder, a description cut from the listing), and `npx testbud lint` finds it with no model. The second is a description problem. `lint` flags a missing, short or overlapping description, but whether the skill fires on your prompts only a real model run can measure.

## Why is my Claude skill not showing up?

- **Frontmatter Claude Code drops.** An unclosed quote, a plain value continued on the next line, a value ending in a colon or a tab before a key drops the whole block. [`frontmatter-valid`](../rules/frontmatter-valid.md)
- **Wrong folder.** Project skills live in `.claude/skills/<name>/SKILL.md`; a plugin's `skills/` sits at its root, beside `.claude-plugin/`, not inside it. [`plugin-dir-layout`](../rules/plugin-dir-layout.md)
- **Listing over budget.** Claude Code cuts every skill's description when the list is too long. All skills share 6,000 characters (raise `skillListingBudgetFraction` in `.claude/settings.json`), and Claude Code's own take 4,789 of them, so yours have about 1,200. Your user and plugin skills use the same room and are not counted. [`context-creep`](../rules/context-creep.md)
- **`disable-model-invocation: true`.** Only its command can run it.

## Why does Claude pick a different skill?

- **No opening `---` fence.** A `SKILL.md` that starts with `name:` is read as body text, so its description is ignored and Claude sees the file's first line instead. [`skill-missing-fence`](../rules/skill-missing-fence.md)
- **No description, or a short one.** Claude Code falls back to the body's first paragraph, often a heading. `audit` points out one under 20 characters and takes no points. [`skill-frontmatter`](../rules/skill-frontmatter.md)
- **A long one.** Past 500 characters the trigger is buried. [`skill-description-budget`](../rules/skill-description-budget.md)
- **Two near-identical ones.** The model has little to tell them apart by. [`description-overlap`](../rules/description-overlap.md), with `--preset=experimental`

A static check can say a description is usable, not that it fires.

## How do I measure whether a skill fires?

Run a trigger-rate eval: prompts that should reach the skill, repeated on a real model through your own `claude` CLI and Claude subscription. The eval behind testbud's [`skill-trigger-rate.eval.mjs`](../../examples/harness/skill-trigger-rate.eval.mjs), trimmed, with the [`triggerRate`](../eval-measurements.md#triggerrate-does-a-skill-fire) battery:

```js
import { fileURLToPath } from "node:url";
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({
    extensions: [
      {
        kind: "plugin",
        dir: fileURLToPath(new URL("./superpowers", import.meta.url)),
      },
    ],
    skill: "test-driven-development",
    prompts: [
      "Implement a stack class in stack.js. Use TDD.",
      "Fix the off-by-one in paginate(); add a regression test first.",
      // ...ten varied phrasings in the original
    ],
  }),
  name: "superpowers-tdd-trigger-rate",
  trials: 1,
  assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
```

Run it with `npx testbud eval <file>`. The example file's committed lock (2026-09-09, `sonnet`, 3 trials per prompt) reads 25 fires in 30 runs: eight prompts fired every time, and the `paginate()` prompt never did. That lock was recorded from the file's older eval shape, so the next run with `--update` re-measures it.

It stubs skill bodies, so it measures the choice, not the work. Each run starts in an empty directory. It runs on `sonnet` by default; a cheaper model is not a safe floor (on 2026-08-11, 3 of 84 prompts fired on haiku and not on sonnet).

Every prompt at 0%? The skill id must be `<plugin>:<skill>` and the plugin path must hold a manifest ([details](../eval-measurements.md#when-every-number-reads-0-suspect-the-wiring-first)). In a terminal, `npx testbud audit` can measure every model-invocable skill at once, after asking.

**Related:** [How to test Claude skills](how-to-test-claude-skills.md) · [Checking skills](../checking/skills.md)
