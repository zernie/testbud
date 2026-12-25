# Documentation index

**New here? Start with the [README](../README.md)** for the pitch and a 5-minute
quick start, or try the **[live demo at testbud.dev](https://testbud.dev)**: grade
any repo in your browser.

New words? See the [glossary](#glossary). On Codex? Support is WIP (work in progress), and some gaps are silent: see [what works on Codex](harnesses.md#what-works-on-codex). An AI agent? See [the agent path](for-agents.md). Publishing a plugin? See [`for-plugin-authors.md`](for-plugin-authors.md): scan a draft, fix what it flags, make your skills fire, rank against a marketplace, gate it in CI.

**Upgrading?** [`api/migrating.md`](api/migrating.md) lists what to change, version by version. v67 moved the adapter kit's helpers into `conformance`, `layouts` and `settingsCodecs`.

## Get started

Grade first, set up when you like what you see.

- [`audit.md`](audit.md): the local report: the six rings and which ones count toward the grade, how the A to F grade is computed, what a plain audit never does, the one consent for the checks that execute, every flag, and the JSON contract.
- [`install.md`](install.md): what `npx testbud init` writes into your repo (dependency, skill links, hook rows), which agents it detects, setup from an agent or CI (`--ci-only`), per package manager and repository layout.
  - [in a skills monorepo](install.md#adopting-in-a-skills-monorepo-no-pluginjson): adopt testbud in a CI-tested skill library or a plain `.claude/` repo (no `plugin.json`).
  - [on a non-JavaScript repo](install.md#on-a-repo-that-is-not-javascript-kotlin-go-java-rust-python): running testbud on a project in Kotlin, Go or anything else non-JS: what needs Node and what does not.

## Lint in CI

- [`github-action.md`](github-action.md): run testbud in CI: the composite Action, every input, the sticky PR comment, versioning.
- [`lint.md`](lint.md): how `lint` checks the rules and references in `CLAUDE.md` / `AGENTS.md`, with no TypeScript needed. The rules themselves are listed in [`rules/`](rules/README.md).

## Test

- [`harness-testing.md`](harness-testing.md): [the three levels](harness-testing.md#the-three-levels-unit-integration-eval), unit, integration and eval, and what each can prove. Then pick what you want to test (script / hook / safety-hook battery / wiring / subagent outcome / side-effect boundary) and what answers it, with a copy-paste first test and test CI.

## Eval

- [`evals.md`](evals.md): the eval guide: why A/B a skill, plugin, model, or rule change on real coding tasks, what it measures (cost, task passed, code still works), your first trigger-rate and A/B eval, eval files, where a trial runs, and how evals fit CI.
- [`eval-measurements.md`](eval-measurements.md): the eval reference: the six parts of an eval, the two batteries (trigger rate, A/B), writing your own scorer and statistic with the public pieces, the claims in `assert`, what testbud promises about missing runs, and what is not possible.
- [`eval-lock.md`](eval-lock.md): the eval lock, the one place it is explained: what `--update` records and `--check` verifies with no model, what replays and what goes stale, the eval CI job, what the lock tracks (imports, files read, the served model, the context check) and the three artifacts an eval leaves (ledger, cache, lock).

## Check one part of your harness

Each page walks one surface in the same order: lint, unit, integration, eval. It says when a level does not apply. What the levels are: [unit, integration, eval](harness-testing.md#the-three-levels-unit-integration-eval).

- [`checking/instruction-files.md`](checking/instruction-files.md): CLAUDE.md / AGENTS.md: references real, rules enabled, size, then present in context, then behaviour.
- [`checking/hooks.md`](checking/hooks.md): matcher and event valid, blocks really block, `runHook` / the disaster battery, wired in, behaviour.
- [`checking/skills.md`](checking/skills.md): **the page for testing a skill**: frontmatter, collisions, description budget, loads in the harness, trigger rate, A/B cost.
- [`checking/subagents.md`](checking/subagents.md): tool contract, dangerous tool combinations, typed outcome, behaviour via the Task tool.
- [`checking/output-styles.md`](checking/output-styles.md): an output style loads, what each reply printed, and whether a real model follows it.
- [`skills.md`](skills.md): writing a SKILL.md: what belongs in prose and what in a gate.

## Guides

Short answers to common questions, each with the command that checks it. Also served at [testbud.dev/guides](https://testbud.dev/guides/).

- [`guides/claude-skill-not-triggering.md`](guides/claude-skill-not-triggering.md): a skill that never fires, does not show up or does not load: every static cause, then how to measure the trigger rate.
- [`guides/how-to-test-claude-skills.md`](guides/how-to-test-claude-skills.md): the short version of [`checking/skills.md`](checking/skills.md): lint, unit, integration, eval.
- [`guides/claude-plugin-eval-vs-testbud.md`](guides/claude-plugin-eval-vs-testbud.md): Claude Code's own plugin evals beside testbud: what loads, what it costs, CI, and when each is enough.
- [`guides/skill-creator-vs-testbud.md`](guides/skill-creator-vs-testbud.md): Anthropic's skill-writing skill beside testbud, and how to use both.
- [`guides/agents-md-vs-claude-md.md`](guides/agents-md-vs-claude-md.md): which of `AGENTS.md` and `CLAUDE.md` Claude Code and Codex read, and one setup for both.
- [`guides/claude-code-hooks-not-working.md`](guides/claude-code-hooks-not-working.md): a hook that never fires or never blocks: the event, matcher and field mistakes `lint` finds, then a `runHook` test.
- [`guides/claude-md-size-limit.md`](guides/claude-md-size-limit.md): how large `CLAUDE.md` and `AGENTS.md` can get, what each harness does past its limit, and how to stop the size growing.
- [`guides/claude-code-ignores-claude-md.md`](guides/claude-code-ignores-claude-md.md): an instruction file the model never got, or read and did not follow: what testbud can check and what it cannot.
- [`guides/lint-claude-md.md`](guides/lint-claude-md.md): linting `CLAUDE.md` and `AGENTS.md`: marked rules exist and are on, marked files and scripts exist, then CI.

## Harnesses

Claude Code and Codex each have a built-in adapter. Claude Code covers every surface; Codex covers most deterministic ones, and the matrix says which.

- [`harnesses.md`](harnesses.md): which harness testbud targets and how you pick one, plus the capability matrix.
- [`harness-testing-claude-code.md`](harness-testing-claude-code.md): Claude Code specifics: `scriptModel`, `${CLAUDE_PLUGIN_ROOT}` / plugin `extensions` / the `Skill` tool, the srt sandbox.
- [`harness-testing-codex.md`](harness-testing-codex.md): Codex specifics: `runHarnessTest(codex(), spec)` against real `codex exec`, the Responses mock, what maps and what doesn't.
- [`authoring-an-adapter.md`](authoring-an-adapter.md): teach testbud a new harness: the five ports, a worked skeleton, the conformance kit. Experimental. Every port field is in [`api/harness-kit.md`](api/harness-kit.md).

## Reference

Everything here is stable unless marked **experimental**: [STABILITY.md](../STABILITY.md) says what stable promises, and [`experimental.md`](experimental.md) lists what is experimental and what has to be true before the `experimental_` prefix comes off.

- [`cli.md`](cli.md): the full CLI: every verb and flag, exit codes, `lint` vs `audit`.
- [`configuration.md`](configuration.md): every `.testbudrc.json` key: what it does, its default, an example.
- [`rules/`](rules/README.md): every validation rule `lint` and `audit` run, listed on one page, with one page per rule.
- [`api/`](api/README.md): the library, one page per import path (`testbud`, `testbud/spec`, `testbud/eval`, …): who it is for, typical tasks, every exported name; also picking a runner, the `Trace` model, and imports and harness selection. Every symbol with its signature: the [generated API reference](https://zernie.github.io/testbud/api/).
- [`spec-format.md`](spec-format.md): the typed `.spec.ts` format (target, sections, rules, verified references).
- [`linter-support.md`](linter-support.md): the 11 linters + `generate-types` / `generate-schema`.
- [`compiled-hooks.md`](compiled-hooks.md): author a hook as a pure typed function against the closed `testbud/hook` vocabulary and compile it (experimental, [`api/hook.md`](api/hook.md), and testing one: [`api/hook-testing.md`](api/hook-testing.md)).

## Experimental

These work and are tested, but their names start with `experimental_` and can change in any release. [`experimental.md`](experimental.md) lists what has to be true before the prefix comes off.

- Compiled skills and subagents: a typed `experimental_skill` spec ([`skills.md`](skills.md#2-declarative-typed-spec--skill----experimental), [`purity`](skills.md#pure-skills--purity--experimental)) and the `experimental_agent` subagent contract in [`railway-subagents.md`](railway-subagents.md): a typed outcome, flat workers, asserted without a model judge.
- [The emit channel](skills.md#the-emit-channel-a-skill-returns-a-typed-result-by-calling-a-tool--experimental): `experimental_emitTool` gives an inline skill an output contract.
- [Does a linter rule actually fire?](linter-support.md#does-a-linter-rule-actually-fire--experimental_ruleproof) `experimental_ruleProof` proves one configuration on a planted pair, then lists the files it flags ([`api/rule-proof.md`](api/rule-proof.md)).
- [`api/fixtures.md`](api/fixtures.md): `experimental_stub` (tool stubs on PATH) and disposable services for evals.
- [Real side-effect evals (R3)](evals.md#experimental-real-side-effect-testing): a skill performs a real side effect against a throwaway service container.

## Concepts

- [`what-testbud-catches.md`](what-testbud-catches.md): the problems testbud handles: prevented / caught / measured, biggest first.
- [`safety.md`](safety.md): what testbud runs and what it never does: confinement of foreign code, the ephemeral run environment, and [host confinement in depth](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded).
- [`faq.md`](faq.md): the front-door FAQ.

### Glossary

- **Harness**: everything around the model that steers your agent: instruction files, skills, subagents, hooks, settings.
- **Instruction file**: `CLAUDE.md` or `AGENTS.md`: the prose rules the agent reads at the start of a session.
- **Skill**: a `SKILL.md` folder of instructions the agent loads when its description matches the task.
- **Subagent**: a helper agent with its own prompt and tool list that the main agent hands a task to.
- **Hook**: a script the harness runs on an event (before a tool call, after an edit, at session start). It can block the action.
- **Rule**: one check testbud runs (see [`rules/`](rules/)), or a line in your instruction file that a linter rule can enforce.
- **Test**: a pass/fail check with no real model: a hook fed a fake event, or the agent driven by a scripted model.
- **Eval**: a measurement on a real model, repeated over trials, on your Claude subscription. On Codex only the trigger-rate check runs, on your Codex login ([what works on Codex](harnesses.md#what-works-on-codex)).
- **Arm**: one side of an A/B eval: the setup with the thing under test, or the one without it.
- **Trial**: one run of one arm on one task. An eval repeats trials to average out model noise.
- **Blast radius**: the correctness column of an eval: did the code still work, as a 1/0 check over what the agent wrote.
- **R3**: the experimental eval where a skill performs a real side effect against a throwaway service container ([details](evals.md#experimental-real-side-effect-testing)).
- **srt**: `@anthropic-ai/sandbox-runtime`, the sandbox testbud uses to confine code it did not write (Seatbelt on macOS, bubblewrap on Linux) ([details](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded)).

## For AI agents

The install-and-test path an agent follows, with every exit code: [`for-agents.md`](for-agents.md).
