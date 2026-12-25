# API by entry

testbud ships one npm package with several **entries** (the `exports` of `package.json`). Each entry serves one audience, and each public name lives in exactly one entry, so you can pick the page by what you are doing and every name on it is imported from the path in the first column.

This table is the one list of entries. The Stability column is the entry's own ([STABILITY.md](../../STABILITY.md) says what each level promises): **stable** (depend on it) or **experimental** (usable, may change in any release). A name that starts with `experimental_` can change in any release, whatever its entry. Anything you cannot import from an entry in this table is not public and may change at any time.

For signatures and option types, see the generated [API reference](https://zernie.github.io/testbud/api/). These pages say what each name is for and show the typical calls. What belongs to no single entry (picking a runner, the `Trace` model, imports and harness selection) is in the sections [below](#picking-a-runner), and the migration tables for renamed names are in [Migrating between versions](migrating.md). The task-first how-to is [Testing your harness](../harness-testing.md).

| Entry                            | Who it is for                                                                | Page                                             | Stability |
| -------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------ | --------- |
| `testbud`                        | anyone testing a harness: run a hook, script or agent, assert with `check`   | [testbud.md](testbud.md)                         | stable    |
| `testbud/eval`                   | measuring on a real model: A/B runs, skill trigger rates, reading the report | [eval.md](eval.md)                               | stable    |
| `testbud/eval/score`             | the scorers, statistics and combinators an eval reduces runs with            | [eval-score.md](eval-score.md)                   | stable    |
| `testbud/eval/testing`           | unit-testing an eval's own statistics on recorded runs, no model             | [eval-score.md](eval-score.md)                   | stable    |
| `testbud/spec`                   | authors of a `.spec.ts` instruction-file spec                                | [spec.md](spec.md)                               | stable    |
| `testbud/hook/testing`           | proving a guard blocks, and testing a compiled hook in process               | [hook-testing.md](hook-testing.md)               | stable    |
| `testbud/harness/claude-code`    | tests that drive or read Claude Code specifically                            | [harness-claude-code.md](harness-claude-code.md) | stable    |
| `testbud/vitest`, `testbud/jest` | registering the testbud matchers in vitest or jest (no names exported)       | [matchers.md](matchers.md)                       | stable    |

## Experimental entries

Usable, but they may change in any release. Each page says so under its title.

| Entry                   | Who it is for                                                     | Page                                 | Stability    |
| ----------------------- | ----------------------------------------------------------------- | ------------------------------------ | ------------ |
| `testbud/hook`          | authors of a compiled hook                                        | [hook.md](hook.md)                   | experimental |
| `testbud/fixtures`      | what a test runs against: tool stubs on PATH, disposable services | [fixtures.md](fixtures.md)           | experimental |
| `testbud/rule-proof`    | proving a linter rule actually fires on a planted pair            | [rule-proof.md](rule-proof.md)       | experimental |
| `testbud/harness/codex` | tests that drive or read Codex                                    | [harness-codex.md](harness-codex.md) | experimental |
| `testbud/harness/kit`   | authors of a new harness adapter                                  | [harness-kit.md](harness-kit.md)     | experimental |

## Which entry do I import from?

- **"Does my hook block?"** `testbud` (`runHook`, `check`, `assertChecks`).
- **"Does my skill fire, does my change help?"** declare it with `defineEval` from `testbud/eval`, run it with `npx testbud eval`, or call the runners from `testbud/eval`.
- **"I write the spec for my CLAUDE.md."** `testbud/spec`.
- **"I write a hook that must not be wrong."** `testbud/hook`, and test it with `testbud/hook/testing`.
- **"Does my safety guard really block `rm -rf` and force-push, in every spelling?"** `testbud/hook/testing` (`runGuardrail`, `guardrail`).
- **"I am teaching testbud a new harness."** `testbud/harness/kit`.

## Picking a runner

Four runners, keyed on the question you actually have. The first three are free
and deterministic; only the last needs a model.

| Your question                                          | Runner                                                      | Result              | Cost                |
| ------------------------------------------------------ | ----------------------------------------------------------- | ------------------- | ------------------- |
| does my **helper script** do what it claims?           | `runScript`                                                 | `ScriptRunResult`   | free                |
| does my **hook** block what it says it blocks?         | `runHook`                                                   | `HookRunResult`     | free                |
| does the **whole setup** work (hooks+settings+skills)? | `runHarnessTest`                                            | `HarnessTestResult` | free, needs the CLI |
| does the **real model** pick my skill / do the job?    | `defineEval` with `triggerRate` / `abTest` (`testbud eval`) | reports             | **paid**            |

`runHarnessTest` is deterministic and **free** despite its `model:` field — those
are _scripted_ turns (`ModelTurn[]`) served by a mock. Nothing reaches a real
model there. Which runner is at which level: [the three levels](../harness-testing.md#the-three-levels-unit-integration-eval).

**`runScript` is the primitive; `runHook` is it plus the hook protocol** (event →
stdin, exit code → allow/deny). A **hook** has a _decision_; a **script** has
_effects_ — so `ScriptRunResult` deliberately carries no `decision` field.

**Both streams, always.** `ScriptRunResult`, `HookRunResult` and
`HarnessTestResult` all carry `stdout` **and** `stderr`. That matters more than
it looks: advisory output — including testbud's own compiled-hook `notice()` —
goes to **stderr**, so a hand-rolled `execFileSync` runner (which returns stdout
alone on success) silently deletes it and reports a healthy react hook as dead.

**`filesWritten` is `undefined` until something records it.** Writes are captured
by diffing the work dir, which only a confined run does. `undefined` means
"nobody looked"; `[]` means "looked, wrote nothing" — `check.writes` cannot tell
on the former, and `assertChecks` throws instead of passing vacuously.

## The `Trace` model

A `runHarnessTest` result is a **`Trace`**: the observable record of a run. An eval's `score` gets a `Run` instead
([what a run carries](../eval-measurements.md#what-a-run-carries)). Its fields:

| Field           | What it holds                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------- |
| `toolCalls`     | every tool the agent invoked: name, input, result, `outcome`                                    |
| `hooks`         | each `HookFire` — `name`, `event`, `exitCode`, `blocked`, `output`                              |
| `output`        | the agent's final answer                                                                        |
| `modelRequests` | what actually reached the model (did injected context land?)                                    |
| `turns`         | number of agent turns                                                                           |
| `file(p)`       | read a file from the post-run filesystem                                                        |
| `sh(cmd)`       | run a shell command in the trial's sandbox (eval ctx; see Safety)                               |
| `usage`         | `{ costUsd, durationMs, tokens, cacheTokens }` (eval); each but `durationMs` is reported or not |

`trace.hooks` is **recorded**, not inferred: each `HookFire` comes from the CLI's
stream events, so a test asserts a hook _actually_ fired and blocked — no marker
file the hook had to write. The stream is always captured, in an integration test and an eval alike; a check
over a run that captured nothing throws instead of passing.

## Where the reference lives

Each part of the testing reference sits on the page of the entry its names are
imported from:

| Topic                                                         | Page                                                                          |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| assertions, the `check` vocabulary, `assertChecks`            | [`testbud`: how checks work](testbud.md#how-checks-work)                      |
| testing a compiled hook in process                            | [`testbud/hook/testing`](hook-testing.md#test-a-compiled-hook-in-process)     |
| the guard battery (`runGuardrail`, `disasters`, …)            | [`testbud/hook/testing`](hook-testing.md#prove-a-guard-blocks-every-disaster) |
| a subagent's typed outcome                                    | [`testbud/spec`](spec.md#assert-a-subagents-outcome-without-a-model-judge)    |
| vitest / jest matchers                                        | [matchers](matchers.md)                                                       |
| an eval's parts: `cases`, `task`, `score`, `report`, `assert` | [`testbud/eval`](eval.md#defineeval-fields)                                   |
| `triggerRate` and `abTest` options                            | [`testbud/eval`](eval.md#triggerrate-options)                                 |
| statistics, claims and missing runs                           | [`testbud/eval`](eval.md#stat-and-the-claims)                                 |
| the selection-collision matrix (experimental)                 | [`testbud/eval`](eval.md#experimental_selectionmatrix-options)                |

## Results that may grow

A minor release may add to what testbud hands you. Two habits keep your code
compiling.

**Keep a `default` branch in a `switch` over a kind.** Some unions may gain a
kind, such as a new way an eval can end (`EvalOutcome`) or a new reason a run was
lost (`RunLoss`). Each has one extra arm no value can hold, `"~future"`, so a
`switch` with no `default` fails to compile now and not on the upgrade that adds
a kind. A kind that exists is removed or changed only in a major release.

**Do not write a result by hand.** Results such as `Run`, `Sample`, `Stat` and a
judge's verdict are sealed: a literal of one does not compile, so a release can
add a field to them. In a test, build one with `fakeRun`, `fakeTrace`,
`fakeSample`, `fakeContext`, `fakeIo` or `fakeJudgeResult` from
[`testbud/eval/testing`](eval-score.md). Each gives a default to every field a
release adds.

## Imports &amp; harness selection

**One door per reader.** Every public name lives behind exactly one entry; the
[API by entry](#api-by-entry) index lists them, each with its page.

**In a `*.eval.mjs` file the runners below are DECLARED, not called** —
`export default defineEval({ cases, task, score, report })` — because importing a file that
calls one spends real money. See
[eval files describe their eval](../evals.md#eval-files-describe-their-eval).

**The testing surface splits by reader, not by level.** The package root is
the free testing surface; there is no `testbud/test` — the bare package name _is_
the testing surface — and the old `testbud/unit` / `testbud/integration` /
`testbud/e2e` / `testbud/testing` barrels are gone. Levels were never a property
of the module graph: express them where they belong, in test-file naming and
runner config (`vitest --project integration`), the way `@playwright/test` does.

**Every runtime export on `testbud/eval` that can call a model is named `paid_`.** The import path
warns once, at the top of the file; the name warns at every call site, which is
where the money is spent. Same device the package already uses for
`experimental_` on every call site. `metered_` would be exact but reads a beat slower, and a warning
that isn't absorbed at a glance isn't a warning. Types are **not** prefixed: a
type cannot be called, so it cannot bill.

Two consequences worth stating plainly:

- **Free is not fast.** `runHarnessTest` spawns a real `claude` under the sandbox
  and can take ~40 seconds. It bills nothing, so it is on the free root, and the
  import no longer warns you about the wall clock.
- **The eval pieces are free and unprefixed, on `testbud/eval`.** `defineEval`,
  `triggerRate`, `abTest` and the scorers describe an eval without running
  anything, so they sit beside the runners.
  To forbid spending in CI, match the `paid_*` names, not the door.

**Selecting a harness.** The runners (`runHook`, `runHarnessTest`) are
harness-agnostic, and `testbud eval` runs an eval on the repository's harness; `runHarnessTest` takes the harness as its first argument, and the harness's own options go inside it:

```ts
import { runHarnessTest } from "testbud";
import { claudeCode } from "testbud/harness/claude-code";
import { codex } from "testbud/harness/codex";

const spec = { project: { dir: "." }, model: [{ text: "done" }] };
await runHarnessTest(claudeCode({ allowedTools: ["Read"] }), spec);
await runHarnessTest(codex(), spec); // the same test on a second harness
```

`codex` comes from `testbud/harness/codex`. Nothing in `testbud` changes
when the harness changes; unused adapters tree-shake out. The CLI can't take an
import, so it **auto-detects** the harness from the repo. For the full
adapter/import model and the capability matrix, see
[`docs/harnesses.md`](../harnesses.md).

## See also

- [Testing your harness](../harness-testing.md): the task-first how-to guide.
- [`docs/harnesses.md`](../harnesses.md): harness selection and the capability matrix.
- [Migrating between versions](migrating.md): the migration tables for renamed names.
