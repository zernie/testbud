# Contributing to testbud

Thanks for your interest in contributing! This guide covers everything you need to get started.

## Prerequisites

- **Node.js**, a [supported version](docs/faq.md#which-node-versions-does-it-support)
- **npm** 10+
- For full test coverage, you'll also need these linter CLIs on your PATH:
  - `ruff` and `pylint` (Python)
  - `rubocop` (Ruby)
  - `cargo` with `clippy` (Rust)

## Setup

```bash
git clone https://github.com/zernie/testbud.git
cd testbud
npm install
npm run build
```

## Project structure

```
src/
  types.ts          Type definitions (interfaces, type aliases)
  validate.ts       Core validation engine (parsing, config, linter checks)
  action.ts         GitHub Action wrapper (reads env vars, calls validatePaths)
  cli.ts            CLI entry point (arg parsing, output formatting)
  validate.test.ts  Test suite (node:test)
src/schemas/        DEPRECATED mdschema YAML presets (parked; require-structure rule never built — see src/schemas/DEPRECATED.md)
skills/             Shipped consumer skills (audit-harness, test-harness, adopt-spec, strengthen, edit-spec, debug-my-harness, linter-docs)
.claude/skills/     This repo's OWN harness — contributor-only, NOT shipped (auto-loads in-repo): generate-logo, pr-to-lint-rule, enforce-rules-format, audit-feedback-loop, audience-check, code-quality + vendored deep-research, review-docs
dist/               Compiled JavaScript output (git-ignored)
```

## Development workflow

### Build

```bash
npm run build        # Compile TypeScript → dist/
```

### Test

This repo has **twelve** test tiers, not one. `npm test` (build + `vitest run`)
is the vitest suite — the first four rows below — and the rest need a binary, a
container, or money. Which tier a NEW check belongs in is decided by the
`pick-the-test-tier` rule in `CLAUDE.md`; this table is where each one LIVES and
who runs it.

| Tier                   | Lives in                                                                     | Run it with                                                              | Needs                                                                                                        | In CI                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **unit**               | `src/**/*.test.ts`, `scripts/`, `eslint-rules/`                              | `npm run test:unit`                                                      | nothing to start — individual suites gate on a binary (`ruff`, `pylint`, `rubocop`, `bwrap`) and skip loudly | yes, job `test` runs it via `npm run coverage`                                                         |
| **real agent**         | `src/**/*.real-agent.test.ts` ([how](docs/contributing/real-agent-tests.md)) | `npm run test:real-agent`                                                | the real `claude`, `codex`, `copilot`, `cursor-agent`: no key, no model. Skips loudly without them           | yes, inside `npm run coverage` on fixed versions, and every night on the newest (`real-agent-nightly`) |
| **integration**        | `src/**/*.integration.test.ts`                                               | `npm run test:integration`                                               | a reachable Docker daemon (the R3 disposable-service tier); skips loudly without one                         | yes, inside `npm run coverage`                                                                         |
| **e2e (vitest)**       | `src/**/*.e2e.test.ts`                                                       | `npm run test:e2e`                                                       | real network; the egress half also wants bwrap + slirp4netns + nftables and a privileged container           | yes, job `e2e` — where it actually routes                                                              |
| **real repositories**  | `src/real-repos.whole.test.ts`                                               | `npm run test:real-repos`                                                | network (about 800 MB the first time); each charge of `audit` against `test/real-repos/answers.json`         | yes, job `real-repos`, not required; the stored slices run in **unit**                                 |
| **cross-runner**       | `test/runners/*.vitest.mjs`, `*.jest.cjs`, `checks.node-test.mjs`            | `npm run test:vitest` / `npm run test:jest` / `npm run test:node-runner` | a built `dist/` (they load the published matcher entries)                                                    | yes, reached as `vitest run`, `npx jest` and `npm run check` (`node-runner`)                           |
| **type-level**         | `test/types/`                                                                | `npm run test:types`                                                     | `tsc` only                                                                                                   | yes, inside `npm run check`                                                                            |
| **harness**            | `examples/harness/**/*.harness.ts` (15)                                      | `npm run test:harness`                                                   | the real `claude` binary — **no API key, no model, no cost**                                                 | yes, job `harness`, with `--min=15` as a floor                                                         |
| **eval**               | `**/*.eval.{ts,mjs}` (20)                                                    | `npm run test:eval`                                                      | a real model — real money                                                                                    | **no, deliberately**                                                                                   |
| **rule-enforcer gate** | `rule-enforcer/gate.js`                                                      | `npm run check`                                                          | its own `node_modules` (`npm ci --prefix rule-enforcer`, which `check` does)                                 | yes, inside `npm run check`                                                                            |
| **bench self-checks**  | `bench/corpus/verify*.mjs`                                                   | `npm run check`                                                          | nothing                                                                                                      | yes, inside `npm run check`                                                                            |
| **bench (paid)**       | `bench/**`                                                                   | by hand (`bench/run.sh` and friends)                                     | a real model — real money                                                                                    | no                                                                                                     |
| **dogfood corpus**     | `test/dogfood/<plugin>@<sha>/`                                               | consumed by the unit tier, never run on its own                          | nothing, offline                                                                                             | yes, through the unit tier                                                                             |

Unit tests live beside their source. Assertions come from `node:assert/strict`
or vitest's `expect`; the optional `vitest` / `jest` matcher adapters
(`testbud/vitest`, `testbud/jest`) ship for CONSUMERS and are exercised by the
cross-runner row, not by this repo's own suites.

Every `test:*` script above is checked into the map by
`src/doc-test-script-coverage.test.ts` — add a script without a row here and
that test fails, the same way a CLI verb without a doc home fails
`src/doc-command-coverage.test.ts`.

#### A hook reminds you which tier you landed in

Edit a test-shaped file in a Claude Code session and you will see a one-screen
note naming its tier and pointing back at this table. That is
`.testbud/hooks/test-tier-nudge.hook.mjs` — this repo's own compiled hook, and
the first one it ships for itself. It never blocks (it is a `react`, whose return
type has no `deny`), and it throttles itself with testbud' named state: at most
once an hour, and again immediately when the tier changes.

**To silence it**, delete its entry from `.claude/settings.json` — the one whose
command is `testbud hook-runtime run-program .testbud/hooks/test-tier-nudge.hook.mjs`
— and don't commit that. `npx testbud compile .testbud/hooks/test-tier-nudge.hook.mjs`
puts it back, in place, without touching any other hook. It only speaks in a
session where Claude Code loads this repo's settings; it is not part of CI, and it
is not shipped to users of the plugin.

#### Where each testing-API use case is proven

The tier table above is about how _this repository_ is tested. This one is about the harness-testing **API**: every use case _you_ test in _your_ harness, mapped to the tier that tests it and the file in this repo that proves it. Two kinds of coverage:

- **Unit** is deterministic and model-free, and runs in `npm test` / `npm run test:vitest` / `npm run test:jest` / `npm run test:types`. These are the contract.
- **Integration (CI)** needs the real `claude` CLI and/or a model, so it cannot be a unit test. It is covered by the canonical examples run in the `harness` CI job (deterministic tier, no API key) or by `bench/` and the `examples/` evals (real model).

| Use case                                                                                                                                                                                                      | Tier                     | Where                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------- |
| Hook unit tier — `runHook` (exit codes / stdin event / env / JSON decision)                                                                                                                                   | unit                     | `src/run-hook.test.ts`                                                                 |
| Hook decision logic (`parseHookOutput` / `decideHook`)                                                                                                                                                        | unit                     | `src/run-hook.test.ts`                                                                 |
| Subagent PreToolUse tool-contract rail — `hook-runtime agent` (parse contract / allow-deny / hook ⇄ allowlist agree / real built-CLI hook via `runHook`; grounded on the vendored `ui-visual-validator`)      | unit                     | `src/adapters/claude-code/agent-runtime.test.ts`                                       |
| Plugin loader — inline `plugin.json` hooks                                                                                                                                                                    | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — `hooks` string-path                                                                                                                                                                           | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — `hooks/hooks.json` convention                                                                                                                                                                 | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — repo `.claude/settings.json`                                                                                                                                                                  | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — manifest-wins precedence                                                                                                                                                                      | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — bare dir (no hooks)                                                                                                                                                                           | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — `agents/` + `commands/` materialized + surface warnings                                                                                                                                       | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — empty-machine + MCP warnings                                                                                                                                                                  | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Plugin loader — in-repo dogfood                                                                                                                                                                               | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Vendored **real-plugin** conformance (`loadPlugin` invariants, pinned + offline)                                                                                                                              | unit                     | `src/adapters/claude-code/vendor.test.ts`                                              |
| Dogfood conformance over testbud's **own** skills (every `SKILL.md` loads + has `name` + non-empty `description`; hook scripts resolve at the plugin root)                                                    | unit                     | `src/adapters/claude-code/skills-dogfood.test.ts`                                      |
| What an agent loads: every folder a layout or an unsupported tool names, in a repository the real `claude` and `codex` start in (no model call; the newest versions nightly)                                  | real agent               | `src/loading-oracle.real-agent.test.ts`                                                |
| What testbud states about an agent: the real `claude` and `codex` answer what is recorded, and the adapter says the same (the newest versions nightly)                                                        | real agent               | `src/agent-facts.real-agent.test.ts`, `src/agent-facts.test.ts`                        |
| Untested-surface detector (`untested-skill`/`untested-subagent`/`untested-hook`/`untested-output-style` rules: colocation + content-reference coverage, `testbud:ignore-test` opt-out, hook-script discovery) | unit                     | `src/test-coverage.test.ts`                                                            |
| `resolveHarness` — merge / passthrough / undefined                                                                                                                                                            | unit                     | `src/adapters/claude-code/plugin-loader.test.ts`                                       |
| Eval statistics (mean / sd / n / intervals) + report formatting                                                                                                                                               | unit                     | `src/core/eval-kit/statistics.test.ts`, `src/core/eval-kit/run-report.test.ts`         |
| Eval usage capture + totals (cost / latency / tokens)                                                                                                                                                         | unit                     | `src/core/eval-kit/ledger.test.ts`, `src/core/eval-kit/engine.test.ts`                 |
| Eval concurrency + `maxCostUsd` stop                                                                                                                                                                          | unit                     | `src/core/eval-kit/execute.test.ts`                                                    |
| The `triggerRate` battery                                                                                                                                                                                     | unit                     | `src/eval-trigger-rate.test.ts`                                                        |
| Significance stats (`welchTTest` / two-arm delta / t-table)                                                                                                                                                   | unit                     | `src/core/eval-kit/welch.test.ts`, `src/core/eval-kit/ab-delta.test.ts`                |
| 0/1-metric verdict (`wilson` / `normalQuantile` / disjoint-interval rule, 3/3 vs 0/3 stays `no-signal`)                                                                                                       | unit                     | `src/core/evidence.test.ts`                                                            |
| Checks over a run (writes/turns/hook; tool with bounds and `with`/toolSequence; skill; output/received; agentResult) and their messages; the uncovered assertions (delivered, egress, writes)                 | unit                     | `src/check-object.test.ts` · `src/check-parity.test.ts` · `src/harness-assert.test.ts` |
| Matchers register + pass under **vitest** (via the `testbud/vitest` entry)                                                                                                                                    | unit                     | `test/runners/matchers.vitest.mjs`                                                     |
| Matchers register + pass under **jest** (via the `testbud/jest` entry)                                                                                                                                        | unit                     | `test/runners/matchers.jest.cjs`                                                       |
| Matcher **types** augment vitest/jest `expect`                                                                                                                                                                | unit                     | `test/types/smoke.vitest.ts`, `smoke.jest.ts`                                          |
| CLI runner (`discoverScripts`/`runScripts`/summary)                                                                                                                                                           | unit                     | `src/adapters/claude-code/run-scripts.test.ts`                                         |
| Judge verdict parsing and no-verdict causes (`readJudgeReply`, `judgeWith`)                                                                                                                                   | unit                     | `src/judge.test.ts`                                                                    |
| `runHarnessTest` end-to-end, incl. a plugin extension                                                                                                                                                         | integration (CI)         | `examples/harness/policy-gate.harness.ts`, `plugin-cohesion.harness.ts`                |
| run disposal (`cleanup()` / `await using`)                                                                                                                                                                    | integration (CI)         | `examples/harness/plugin-cohesion.harness.ts`                                          |
| `abTest` end-to-end, incl. a plugin arm                                                                                                                                                                       | integration (real model) | `bench/evals/refs-hook.eval.mjs`, `examples/harness/skill-outcome.eval.ts`             |
| `triggerRate` end-to-end (skill activation via `plugin`)                                                                                                                                                      | integration (real model) | `examples/harness/skill-trigger-rate.eval.mjs`                                         |
| Dogfood trigger-rate on testbud's **own** model-invocable skills (recall + precision via `irrelevant`)                                                                                                        | integration (real model) | `examples/harness/dogfood/{test-harness,generate-logo}.trigger.eval.ts`                |
| `judge()` model call                                                                                                                                                                                          | integration (real model) | (parsing is unit-tested; the spawn is not)                                             |

### Format

```bash
npm run fmt          # Auto-format with Prettier
npm run fmt:check    # Check formatting (CI uses this)
```

### Type check

```bash
npx tsc --noEmit     # Type-check without emitting
```

### Run locally

```bash
node dist/cli.js audit .     # The zero-config report (build first)
node dist/cli.js lint .      # The deterministic gate CI runs
node dist/cli.js --help      # Every verb and its flags
```

There is no bare `npx testbud <file>` form — the CLI dispatches on a VERB, and an
unknown one exits 2.

## TypeScript conventions

This project uses **TypeScript strict mode** with these compiler options enabled:

- `strict: true` (includes `strictNullChecks`, `noImplicitAny`, etc.)
- `noUncheckedIndexedAccess: true`
- `noUnusedLocals: true`
- `noUnusedParameters: true`

### Guidelines

- **Explicit types** on all exported function signatures (parameters and return types).
- **No `any`** — use `unknown` and narrow with type guards when the type is truly unknown.
- Import types with `import type { ... }` when only used in type positions.
- Use `.js` extensions in import paths (required by Node16 module resolution).
- Respect the hexagonal boundary: `src/core/` is the harness-agnostic domain,
  `src/adapters/<harness>/` holds per-harness facts, and core must never import an
  adapter (enforced by `eslint-plugin-boundaries`, not by convention).

## Adding a new validation rule

Every step below names a file that exists; the previous version of this section
pointed at `src/types.ts`, `src/validate.ts` and a `validate()` function, none of
which have existed for a long time (reported in #176).

A rule is a PURE DETECTOR plus registrations. The detector has ONE home and is
reused by both `lint` (the gate) and `audit` (the report), so the two can never
disagree — see the `one-detector-no-drift` rule in `CLAUDE.md`.

1. Write the detector in `src/core/<name>.ts` — pure, IO injected, no `node:fs`
   import, no Claude Code literals (the core is harness-agnostic; read tool and
   event catalogs from the injected dialect). Unit-test it beside itself.
2. Add the rule name to `RulesConfig` in `src/core/types.ts`.
3. Add its default severity to the rule GROUPS in `src/setup-plan.ts`
   (`STRUCTURAL_RULES` / `WORKFLOW_RULES` / `NUDGE_RULES`) — severity tracks
   CONFIDENCE, not importance.
4. Declare it in `src/core/rule-meta.ts` with its decidability bucket, surface and
   detector. `Record<RuleName, RuleMeta>` makes a missing entry a `tsc` error, and
   `src/core/rule-meta.test.ts` binds the registry to `docs/rules/*.md` as an exact
   set match.
5. Call the same detector from `src/scan.ts` and wire the severity in `src/cli.ts`.
6. Write `docs/rules/<name>.md` and add its row to the table in
   `docs/rules/README.md`.

For a rule that can be wired at `error`, a FALSE POSITIVE is worse than a miss: a
miss costs a detection, a false positive costs the build — and a rule that fails
correct code gets switched off rather than fixed. Err toward silence.

## Adding a new linter

A linter is ONE `LinterAdapter` in the `LINTERS` registry (`src/linters/registry.io.ts`) —
a `Record<BuiltinLinter, LinterAdapter>`, so a missing linter is a `tsc` error and
`src/linters/linter-contract.test.ts` catches any docs/site drift. The full
step-by-step lives in the `add-a-linter` contributor skill
(`.claude/skills/add-a-linter/SKILL.md`); in short:

1. Add the lowercase name to `BUILTIN_LINTERS` in `src/core/spec.ts`.
2. Register it in `LINTERS` via `nodeApiAdapter` (Node-API linter) or `cliAdapter`
   (CLI linter), writing its `checkExists` / `configEnabled` / rule-enumerator
   functions inline; `cedar` is a filesystem literal.
3. Add a `docs/linter-support.md` row + section, and (for a CLI linter) install it
   in the CI `test` job so its gated tests run.
4. Add tests covering both existing and nonexistent rules.

## Before you open a pull request

- **A bug fix, or a small docs or test change:** just open the PR.
- **A change to what a rule, a file kind, a command or a config key _means_:**
  comment on the issue (or open one) first, with a line on your approach. It
  saves a rewrite if the maintainer wants it shaped differently.
- **Fix the class, not only the instance.** When a defect could recur elsewhere,
  say what allowed it to be written. A fix that adds one more case to a list will
  usually be asked to be reshaped so the same mistake cannot be written again.
- **Breaking changes are allowed.** They ship as a major version. They are rare and
  collected into one version: see
  [API stability](docs/contributing/api-stability.md) for what counts as one, and
  for how a public name is chosen. Put `!` in the PR title (`feat!:`), and list the
  changes in the PR description. The description
  becomes the commit on `main`, and the changelog is written from that list, so
  the `PR Title` check refuses a list that would not publish as written:

  ```text
  BREAKING CHANGE: `lint` needs the list of agents. Run `npx testbud init`.

  BREAKING CHANGE: `audit --json` is schema 8.

  Closes #123
  ```

  One paragraph per change: who is affected and what to do. No bullets. The
  `Closes` line ends the list. Name no other issue in an entry by its number: the
  changelog would stop there. Without a `Closes` line everything below would be
  published too.

- **Credit.** Your commit keeps your authorship. Maintainers build on top of it
  rather than rewrite it, and the PR description names you.

## Pull requests

- Keep PRs focused — one feature or fix per PR.
- Run `npm run check` — ONE command for the whole gate list (build, both
  type-checks, lint, format, the API surface, the unit suite, and the rest), so
  nobody retypes a list that goes stale. It PRINTS the CI jobs it does NOT cover;
  run the ones your change touches (the tier map above says what each needs).
  `--skip-unit` gives a fast pass without the unit suite, and its last line says so.
- Update `CLAUDE.md` if you change exported APIs or add new rules.
- Write descriptive commit messages explaining _why_, not just _what_.

## Architecture decisions

- **Hexagonal core**: the domain (`src/core/`) knows nothing about how an agent runs;
  every harness-specific fact sits behind one of five injectable ports. Adding a
  harness is writing one adapter object, not editing the core.
- **Zero config by default**: `audit` and `compile` work out of the box. `lint`, the CI gate, needs the repo's harnesses named; other config exists only for overrides.
- **Two rule packs**: `"recommended"` (permissive defaults) and `"strict"` (tighter constraints).
- **Linter auto-detection**: No need to declare which linters you use — testbud discovers them.
- **Agent auto-discovery**: Detects AI coding tools by their config directories and validates their instruction files exist.
