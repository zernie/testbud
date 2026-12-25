---
title: "How to test Claude skills: lint, unit, integration, eval"
description: "Test Claude Code skills cheapest first: lint, a unit test of its scripts, an integration test with no API key, then an eval on a real model."
---

# How to test Claude skills

Test a Claude skill cheapest first. **Lint** needs nothing. A **unit** test runs one of its scripts alone. An **integration** test runs the real `claude` CLI against a scripted model, with no API key. An **eval** runs a real model on your Claude subscription. Only the eval shows whether the skill fires and whether its output is right. This is the short version. Every option is in [Checking skills](../checking/skills.md).

## How do I check a skill without running it?

`npx testbud lint` (the CI check) and `npx testbud audit` (a graded report) read your files and run nothing. They catch a missing [`---` fence](../rules/skill-missing-fence.md), [invalid YAML](../rules/frontmatter-valid.md), a missing [`name` or `description`](../rules/skill-frontmatter.md), [near-identical descriptions](../rules/description-overlap.md), a [description too long to trigger](../rules/skill-description-budget.md), an [over-budget skill listing](../rules/context-creep.md) and a [skill with no test or eval](../rules/untested-skill.md). Skill never fires? See [Claude skill not triggering?](claude-skill-not-triggering.md)

## How do I test a skill without a model?

Does the skill run a script? Unit-test that script with [`runScript`](../harness-testing.md#test-a-plain-program-runscript).

Then write an integration test: `runHarnessTest` starts the real `claude` CLI with your skill loaded and a script in place of the model, so the run is free and repeatable. Adapted from testbud's own tests:

```js
import { runHarnessTest, skip } from "testbud";
import {
  scriptModel,
  claudeAvailable,
  claudeCode,
} from "testbud/harness/claude-code";

if (!claudeAvailable()) skip("`claude` CLI not found");

const r = await runHarnessTest(
  claudeCode({ allowedTools: ["Skill", "Read"] }),
  {
    project: { files: {} },
    extensions: [{ kind: "plugin", dir: "." }],
    sandbox: { dangerouslyUnsandboxed: "my own plugin" },
    prompt: "I am adding a new export.",
    model: scriptModel([
      { tool: "Skill", input: { skill: "my-plugin:my-skill" } },
      { text: "done" },
    ]),
  },
);
const call = r.toolCalls.find((c) => c.name === "Skill");
r.cleanup();
if (call?.outcome.state !== "succeeded")
  throw new Error(`my-skill never activated (${call?.resultText})`);
```

Save it as `my-skill.harness.mjs` and run `npx testbud test`.

- **Proves** the skill resolves under its namespaced id. [`readSkillContract`](../api/testbud.md#check-a-skill-against-its-own-allowed-tools) adds a check against its `allowed-tools:`.
- **Does not prove** it fires: the script calls `Skill` because you wrote it to.
- **Needs** the `claude` CLI, no key. Without it, `skip()` makes `testbud test` report the file skipped and exit `0`. `--no-skip` turns that into a failure. On Codex a test can prove [the skill was listed](../harness-testing-codex.md#load-a-plugin-or-a-folder-of-skills), not that it fired.
- **A plugin runs sandboxed** (on Linux that needs `bubblewrap` and `socat`) unless you set `dangerouslyUnsandboxed` for one you trust.

## How do I evaluate a skill on a real model?

An eval runs the model several times and reports a rate, so judge the rate, never one run. One API per question:

- Does it fire on the right prompts? `triggerRate`
- Is its output right? `abTest` + `score`
- What does it cost? `cost()` + `usage()`
- Does it steal a sibling's prompts? `experimental_selectionMatrix` (experimental: its report may change)
- What does it try to do? `interceptTools` on the run request + a scorer over `run.toolCalls`

Examples: [Checking skills](../checking/skills.md#4-eval-real-model). A trigger-rate eval with real numbers: [Claude skill not triggering?](claude-skill-not-triggering.md#how-do-i-measure-whether-a-skill-fires)

## How is this different from Claude's own tools?

Anthropic has two of its own: [skill-creator](skill-creator-vs-testbud.md) helps you write and improve a skill, and [`claude plugin eval`](claude-plugin-eval-vs-testbud.md) scores a plugin with and without it. testbud adds the free checks and tests your project's whole setup.

## What should run on every commit?

`npx testbud lint` and `npx testbud test`. When a description or prompt changes, run `npx testbud eval <file> --update` locally and commit the lock. In CI, `npx testbud eval --check` verifies it with no model or key and fails if a prompt, the skill or the eval's options changed ([locks](../eval-lock.md)). `npx testbud init` sets this up ([what it writes](../install.md#what-init-writes)).
