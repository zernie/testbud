# CI speed

How long a push waits for its verdict, what that time is made of, and the levers that cut it. The goal is the [`test-time-goal`](rules.md#test-time-goal) rule, and this page holds its numbers.

**Keep it current.** A change to `.github/workflows/**`, `eslint.config.mjs`, `vitest.config.ts` or a test's cost (a new spawn of the CLI or a hook, a confined run, a real binary) updates the numbers below in the same pull request, measured, with the date.

## The goal

Every required check of a push finishes in **5 minutes** wall-clock, ideally. It is a goal: below the job ceiling, nothing fails on it. A pull request that moves a job's time says so, with the measured before and after.

Every job also has a hard ceiling, `timeout-minutes: 8`, which kills a run gone slow instead of waiting for it. The target ceiling is 5, once every job finishes in about 3.5 minutes ([#1137](https://github.com/zernie/testbud/issues/1137)).

## Where the time goes

Measured 2026-12-09 on one pull request head (d3511be, #1128), one run per job:

| job                               | workflow       |     wall-clock | against the goal |
| --------------------------------- | -------------- | -------------: | ---------------- |
| `macos-unit`                      | `platform.yml` |       17.5 min | over the ceiling |
| `test`                            | `ci.yml`       |       13.5 min | over the ceiling |
| `check`                           | `ci.yml`       |        6.5 min | over the ideal   |
| `sandbox-scenarios` (×2)          | `platform.yml` |        3.1 min | within           |
| `e2e`, `harness`, `macos-harness` | both           | 2.4 to 2.9 min | within           |

```
macos-unit       █████████████████▌   17.5
test (linux)     █████████████▌       13.5
check            ██████▌               6.5
goal ceiling     ██████████           10
```

`macos-unit` ran vitest for 900 s over 9,222 tests. `test` was 8 min 49 s on 2026-11-17. The umbrella issue is [#438](https://github.com/zernie/testbud/issues/438).

Sharded on 2026-12-20: the `macos-unit` row above is out of date. On the 2026-12-19/20 pull request runs it took 15 to 22 min unsharded. It now runs as `macos-unit-shard` (three jobs) and a `macos-unit` job that merges their blob reports and runs the skip check. Measured on two `workflow_dispatch` runs of `platform.yml` on the branch, one run each:

| layout   | run         | slowest shard | shard setup | tests per shard | merge job | wall-clock, first shard start to merge end |
| -------- | ----------- | ------------: | ----------: | --------------: | --------: | -----------------------------------------: |
| 4 shards | 50607827430 |       7.2 min |    ~2.3 min |  3.4 to 4.5 min |   1.5 min |                                   13.3 min |
| 3 shards | 50609302443 |       9.1 min |    ~2.7 min |  3.9 to 6.2 min |   1.2 min |                                   13.2 min |

Both wall-clock numbers include queueing: a dispatch run also starts the two macOS sandbox rows (`sandbox-on-change` since 2026-12-25), and the account runs at most five macOS jobs at once. With four shards a pull request starts six macOS jobs (the shards, `macos-harness`, `macos-quickstart`), so one shard always waits. With three it starts five, so none waits by construction. Without a queue, three shards come to about 10 min: the slowest shard plus the merge job. That is still over the 5-minute goal. The remaining levers are the toolchain setup each shard repeats, and the uneven split (vitest shards by file, so one shard ran 6.2 min of tests and another 3.9).

On 2026-12-10 the `e2e` job set `TESTBUD_EGRESS_E2E_STRICT=1` ([#904](https://github.com/zernie/testbud/issues/904)): the two egress allowlist tests in `src/run-hook.e2e.test.ts`, skipped on every run before, now run or fail. Locally, outside a container, they took 2.5 s together (vitest's `tests` time, one run), so the job stays within the goal.

Added after that run, not yet measured in CI: `src/quickstart.e2e.test.ts`, the README Quick start walked on the packed tarball. Locally (Linux container, 2026-12-10) the file took 58 to 72 s wall-clock: one `npm pack`, one `npm install` of the fixture, then six walks at once, each with its own npx install. It adds that to the `e2e` job, and it is the whole test step of the new `macos-quickstart` job (`platform.yml`), estimated at ~4.5 min with `npm ci` and the build.

Added on 2027-01-01: `src/unattended.test.ts`, which runs the built CLI at a terminal about 25 times to see that `--no-interactive` asks nothing, that leaving at a question fails and that an answer is remembered. It takes about 13 s on a dev container (Linux) and runs in the Linux and macOS unit shards.

Added on 2026-12-11 for [#743](https://github.com/zernie/testbud/issues/743), measured locally (Linux container, vitest's per-test time, one run): the eight fake-agent tests in `src/harness-test.test.ts` (four per harness, each spawning a `/bin/sh` script as the agent) took 1.6 s together, 1.35 s of it the two runs the 500 ms timeout kills. That file stays under its 70 s ceiling in `test/file-budget.json`. The new `src/host/child-run.io.test.ts` took 3.8 s (3.1 s is the two late-close races, where a grandchild holds stdout for 1.5 s), and `src/run-script.spawn-errors.test.ts` 0.15 s. `vitest.config.ts` gained two files on the 100% coverage list, which adds no run time.

Added on 2026-12-13 for [#1215](https://github.com/zernie/testbud/issues/1215): the `types:test-ts7` check of `npm run check` type-checks the published declarations under TypeScript 7.0.2 (`npx -p typescript@7.0.2 tsc --noEmit -p test/types/tsconfig.json`, the project `types:test` already compiles). Measured locally (Linux container, one run): 0.65 s for the compile including the npx start, 0.22 s with the compiler already on disk. The same project under TypeScript 5.9 took 1.75 s. It adds no new job, no checkout and no `npm ci`. Until 2026-12-23 it was a step of its own in `ci.yml`, so a local `npm run check` passed code that CI then refused.

Changed on 2026-12-27: that one check became two, `types:test-ts6.0.3` and `types:test-ts7.1.2`, so the published types are checked on every TypeScript line with a large share of downloads. Measured locally (Linux container, one run each, compiler already on disk): 7.3 s and 2.7 s. No new job.

Added on 2026-12-17: the `api-breaking` gate (`scripts/check-api-breaking.ts`), one more command in the parallel stage of `npm run check` in the `check` job, plus the `PR_TITLE` variable on that step. Measured locally (Linux container, three runs against `origin/main`): 0.67 to 0.80 s wall-clock, all of it parsing 14 reports twice with markdown-it and the TypeScript parser. Its test, `scripts/lib/api-breaking.test.ts`, took 2.8 s in vitest (1.5 s of it the one CLI run over a temporary git repository) and lands in one `test-shard`. No new job, no checkout, no `npm ci`: the `check` job already fetches full history for `check-budget-shrink.mjs`.

Moved on 2026-12-17: the `api-breaking` gate left `npm run check` (and the `check` job lost its `PR_TITLE` variable) for a step of its own in the `validate` job of `.github/workflows/pr-title.yml`, which re-runs when a pull request's title is edited, so adding a `!` re-runs it with no push. That job's checkout now fetches full history (`fetch-depth: 0`, the repository's pack is about 52 MiB locally) to find the merge-base; the step itself measured 0.62 to 0.66 s locally (three runs against `origin/main`). No new job: the `validate` job already runs `npm ci`. The full-history fetch is not yet measured on a runner; the job's `timeout-minutes: 5` bounds it.

Added on 2026-12-24 for [#1438](https://github.com/zernie/testbud/issues/1438): four test files that run the built CLI over whole repositories, `src/cli-shared-files.test.ts`, `src/cli-sync-tools.test.ts`, `src/cli-unread-surface.test.ts` and `src/cli-copied-skills.test.ts`. The second runs the real `skills`, rulesync and Ruler from pinned dev dependencies, offline. Measured locally (Linux container, one run, nothing else running): 72 tests in 11.9 s wall-clock for the four together. They add no job and no install step, but `npm ci` now fetches three more packages, and that cost is not measured. The newest floor among those packages is Node 22.22.2 (rulesync), above this package's own 22.12: a contributor on an older Node 22 can use testbud but not run that one file.

Moved on 2026-12-25: sandbox scenarios 8, 9, 10-bounds and 10-noexec left the nightly `sandbox-nightly` job for `sandbox-on-change`, which runs when a pull request is opened or marked ready and changes what they test (`platform-changes` decides, with the same path-filter action as `ci.yml`). A breakage of ours now shows in the pull request, not the night after the merge. Job durations on two nights, checkout, `npm ci` and build included:

Added on 2026-12-30: the `sync` job in `.github/workflows/labels.yml`, which syncs `.github/labels.yml` to the repository's labels. It runs only when one of those two files changes (a dry run on a pull request, the real sync on a push to `main`), has no checkout or install, and measured 6 s on its first pull request run (one run). No required check waits on it, and `timeout-minutes: 3` bounds it.

| scenario  | runner       | run 51482763678 (2026-12-24) | run 51700939782 (2026-12-25) |
| --------- | ------------ | ---------------------------: | ---------------------------: |
| 8         | ubuntu-24.04 |                         91 s |                        156 s |
| 8         | macos-15     |                        150 s |                        180 s |
| 9         | ubuntu-24.04 |                        185 s |                        185 s |
| 10-bounds | ubuntu-24.04 |                        138 s |                        128 s |
| 10-bounds | macos-15     |                        152 s |                        171 s |
| 10-noexec | ubuntu-24.04 |                        103 s |                        131 s |

|                                           |  before |               after |
| ----------------------------------------- | ------: | ------------------: |
| `sandbox-nightly`                         | 12 jobs |              6 jobs |
| pull request that changes what they test  |  0 jobs | 6 jobs + the filter |
| any other pull request                    |  0 jobs |          the filter |
| runner time added to a pull request (sum) |     0 s |        819 to 951 s |

The six run side by side, so a pull request waits at most for the slowest (185 s), and none is a required check. By the file lists of the last 40 commits on `main`, 30 would have run them. The two macOS rows are the sixth and seventh macOS jobs of such a pull request, over the account's five at once. They wait for the filter first, so they queue behind the required ones. The time of `sandbox-on-change` in a real pull request is not measured yet.

Added on 2026-12-25: `nightly-issue`, one Linux job after the nightly rows, on the schedule only, that opens or updates the issue about a red night. A few API calls, no checkout, not measured yet. No push waits for it.

Changed on 2026-12-27 for [#1554](https://github.com/zernie/testbud/issues/1554): the wait for a macOS machine, which no `timeout-minutes` limits because it counts from the moment a job starts. Over the finished macOS jobs of `platform.yml` and `macos-probe.yml`:

| days                     | median wait | longest wait |
| ------------------------ | ----------: | -----------: |
| 2026-12-18 to 2026-12-26 |       0 min |       10 min |
| 2026-12-27               |      33 min |       98 min |

Sixteen Dependabot security pull requests arrived within minutes and filled the account's macOS slots. Security updates now come as one pull request, a pull request with only prose or site files starts no macOS job (unless the prose is a page whose commands those jobs run), and the two macOS sandbox rows run only when the sandbox itself changes. The new filter output adds no job. The wait after this change is not measured yet.

Changed on 2026-12-29 for [#1554](https://github.com/zernie/testbud/issues/1554): `platform.yml` runs on every push to a ready pull request, not only when one is opened or marked ready. GitHub counts a skipped required check as passed, so two existing jobs now also fail unless the required jobs of their workflow passed: `check` in `ci.yml` and `alpine` in `platform.yml`. No job was added.

|                                       | before |                            after |
| ------------------------------------- | -----: | -------------------------------: |
| macOS jobs on a push to a ready PR    |      0 | 6, or 8 when the sandbox changes |
| macOS jobs on a push of prose or site |      0 |                                0 |

The six are the three shards, `macos-unit` after them, `macos-harness` and `macos-quickstart`. The account runs five macOS jobs at once, so two pull requests pushed together wait for each other. A new push cancels the older run. `alpine` (143 s on 2026-12-28) starts when the required macOS jobs end, so it adds its own time to `platform.yml`. `check` now ends with the slowest job of `ci.yml`, not with `check-suite`.

Changed on 2026-12-31: every test that starts a real agent is in a `*.real-agent.test.ts`, a vitest project of its own, and `loading-nightly` is now `real-agent-nightly`. It builds the CLI first (about 30 s), because several of its tests run it, and sets up the sandbox, and runs that project (80 s on a dev container) and then the 14 older files whole (38 s). The pull request jobs run the same tests as before, so a push costs the same.

Changed on 2026-12-31: `loading-nightly` selects by the tag `testWithBinary` puts on every test it gates, not by file name. It runs 396 tests in 48 files instead of the 28 files named `*.real-agent.test.ts`. That takes 162 s on a dev container (Linux) with `claude` and `codex` installed, against 65 s, and the limit goes from 5 to 8 minutes. A push costs the same.

Added on 2026-12-31: `src/agent-facts.real-agent.test.ts`, one session of the real `claude` and one of the real `codex` for each of two probes, 2 s on a dev container (Linux). It runs in the unit shards and in `loading-nightly`.

Changed on 2026-12-31: `skill-listing-delivery` (Claude Code and Codex) and Codex's `model-request` are now `*.real-agent.test.ts`, so `loading-nightly` asks the newest agents too. The three take 7 s on a dev container (Linux). All 28 files take 65 s there with `claude` and `codex` installed. They already ran in the Linux and macOS unit jobs, so a push costs the same.

Added on 2026-12-30: `src/planted-problems.real-agent.test.ts`, which starts the real `claude` and `codex` on every mistake that costs points and on the same repository without it, 9 to 17 s on a dev container (Linux), and `src/adapters/claude-code/session-agent.real-agent.test.ts`. Both run in the unit shards and in `loading-nightly`.

Added on 2026-12-30: `src/adapters/claude-code/trifecta-advice.real-agent.test.ts`, eight sessions of the real `claude` on a scripted model, 5 s on a dev container (Linux). It runs in the same places.

Added on 2026-12-30: two steps in `loading-nightly`. `scripts/check-skill-pin.ts` is one `npm view` and one Node start, under 3 s on a dev container (Linux). `scripts/check-download-age.ts` asks npm twice about each of three packages, 2 s in all on the same container. No push waits for it.

Changed on 2026-12-29: `loading-nightly` runs every `*.real-agent.test.ts` by a name filter, not a hand-kept list. Four older files (`intercept`, `run-report`, `served-model`, `started-with`) join it. The 18 files take 46 s on a dev container (Linux) with claude 2.1.358 and codex 0.180.0, against a limit of 5 minutes for the job. No push waits for it.

Added on 2026-12-30 for [#1126](https://github.com/zernie/testbud/issues/1126): the `real-repos` job, which runs `audit` on the 104 whole repositories of `test/real-repos/repos.json` and holds every charge to its checked answer. It is a new job because it needs a download and a cache no other job has. It is not a required check, and `check` does not wait for it. Measured on a dev container only (Linux, 4 cores, two vitest workers, one run each):

| `npm run test:real-repos` | build | download | audits | in all |
| ------------------------- | ----: | -------: | -----: | -----: |
| nothing downloaded yet    |  15 s |     21 s |   28 s |   64 s |
| everything in the folder  |  10 s |      0 s |   27 s |   37 s |

The download is about 810 MB over the network and 2.1 GB on disk, 0.9 GB once compressed. Not measured, because only a runner can: the job's own time, and whether restoring the cache is faster than the 21 s download. The offline half, `src/real-repos.test.ts` over the stored slices, takes 6 s; the tests of the download and of the answers take 1 s, and `hook-matchers.real-agent.test.ts` and three more rows of `unit-approvals.real-agent.test.ts` 3 s. They run in the unit shards.

Added on 2026-12-29: `agent-fields`, `manifest-folder` and `mcp-run-names` (`.real-agent.test.ts`, Claude Code) and `agent-files`, `manifest-folder` and `mcp-run-names` (Codex), 4 to 9 s together on a dev container (Linux), and the two `audit-charges.test.ts`, 4 s. They run in the unit shards, the binary ones in `loading-nightly` too.

Added on 2026-12-28: `src/adapters/claude-code/mcp-loading.real-agent.test.ts` (34 starts of the real `claude`) and `src/adapters/codex/mcp-loading.real-agent.test.ts` (`codex mcp list` in fourteen repositories), 29 s together on a dev container (Linux), in the same two places as the next one.

Added on 2026-12-29: `src/planted-problems.test.ts`, one planted problem for each charged row and agent, 114 cases, 36 of them through `testbud audit` in-process, 6 s on a dev container (Linux). It runs in the unit shards.

Added on 2026-12-29 for [#681](https://github.com/zernie/testbud/issues/681): the tests of the one module that starts git, which run real git on small repositories. Measured locally (Linux container, one run each): `src/host/git-submodules.io.test.ts` 11.7 s, `src/host/git.io.test.ts` 7.1 s, `src/host/git-callers.io.test.ts` 1.2 s and `src/host/git-results.io.test.ts` 0.9 s. They land in the test shards; not yet measured on a macOS runner, where starting a process costs more. The new lint rule, `local/one-git-door`, adds about 0.6 s to an ESLint run over `src/`. No new job.

Added on 2026-12-28: `src/core/shell-syntax-oracle.test.ts`, 5,000 generated command lines read by one real `bash` process, and `src/core/bash-effects-fuzz.test.ts`, 3,000 generated commands, 0.9 s together on a dev container (Linux). They run in the unit shards.

Added on 2026-12-28: `src/audit-syscalls.test.ts`, three traced Node starts, 2.5 s on a dev container (Linux). It runs in the unit shards.

Added on 2026-12-28: `src/adapters/claude-code/mcp-audit.test.ts` and `src/adapters/codex/mcp-audit.test.ts`, 33 runs of the built `testbud audit`, 5 s together on a dev container (Linux). They run in the unit shards.

Added on 2026-12-28: `src/adapters/claude-code/surface-loading.real-agent.test.ts`, seven starts of the real `claude`, 4 s on a dev container (Linux), in the same two places as the next one.

Added on 2026-12-29: `src/adapters/claude-code/hook-block.real-agent.test.ts`, which runs nine blocking hooks in the real `claude` and takes 6 to 10 s on a dev container (Linux). It runs in the unit shards and in `loading-nightly`.

Added on 2026-12-27: `src/adapters/claude-code/hook-loading.real-agent.test.ts`, which starts the real `claude` nine times to see which hook files run and takes 4.4 s on a dev container (Linux). It runs beside the test below, in the unit shards and in `loading-nightly`.

Added on 2026-12-26: `src/loading-oracle.real-agent.test.ts`, which starts the real agents five times and takes 2.3 to 3.1 s on a dev container (Linux). It runs in the Linux and macOS unit shards on the pinned versions, and in `loading-nightly`, one Linux job on the schedule only, on the newest ones. That job is not measured in CI yet. No push waits for it.

## The per-file budget

The `test` job prints every test file that ran longer than the budget in [`test/file-budget.json`](../../test/file-budget.json), as a warning annotation on that file. `scripts/test-file-budget.ts` reads vitest's JSON report. The workflow only passes it the report path.

- **Threshold: 30 s per file**, measured in the full, contended coverage run. With one file per worker at a time, a file over 30 s is a long pole in its worker's lane: 13 files were over it in a full local run on 2026-12-10, and they held a third of the suite's file-seconds.
- **Exceptions** are the files over the threshold when the budget was set. Each names its issue and a ceiling (1.5× its measured time), so an excepted file cannot grow unseen either.
- **The list only shrinks.** An exception whose file now meets the threshold, or that the report no longer lists, is printed as stale: remove it in the pull request that made the file fast. Add an exception only for a file whose cost is the subject of an open issue.
- **It warns and never fails on a duration**, because a file's seconds move with the runner's load and the rule is a goal. It exits 1 only when it cannot read the report or the budget.

## Levers and known issues

### Tests

| lever                                                                                                                                                                                                                                                                                                                                                                               | measured or estimated saving                                                                                                                                                                          | issue                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| **Run lint, audit and compile in process.** `runCliInProcess` (`src/host/cli-in-process.io.ts`) skips the Node start. Keep one real spawn per verb per file family, to prove argv, the exit code and the output. A case that asserts a warning, or the absence of output, stays a spawn: warn-once flags and the spec host outlive one in-process run.                              | `lint` 684 ms spawned vs 229 ms in process; `audit` 399 ms vs 7 ms (idle, one call). A cold first in-process `lint` in a fresh worker costs ~7 s, so a file with one or two lint calls gains nothing. | [#438](https://github.com/zernie/testbud/issues/438) |
| **Run our own hooks unconfined where the decision is the subject.** `runHook(..., { sandbox: { dangerouslyUnsandboxed: "<why>" } })`, or `unconfinedBattery` for a battery. Keep one confined deny per file (it runs the canary second run) and keep confinement wherever the sandbox, the safety battery, or written files are the subject: `filesWritten` reads empty unconfined. | ~1.1 s confined vs 0.15 s unconfined per call. `src/hook.test.ts` 40.5 s → 20.3 s                                                                                                                     | [#438](https://github.com/zernie/testbud/issues/438) |
| **Compile once per file, copy per test.** A compiled pair's bytes do not depend on the repo they land in.                                                                                                                                                                                                                                                                           | part of `src/lint-contract.test.ts` 39.1 s → 28.0 s                                                                                                                                                   | [#438](https://github.com/zernie/testbud/issues/438) |
| **The e2e floor.** `src/init-install.e2e.test.ts` installs the packed tarball with npm: ~151 s, in the `e2e` job, outside the coverage run.                                                                                                                                                                                                                                         | a cache of the install, not yet built                                                                                                                                                                 | [#440](https://github.com/zernie/testbud/issues/440) |

Before and after the first round of these levers, on the files it changed (idle, one file at a time, 2026-12-10): 17 files went from 371.2 s to 239.8 s in all (−35%). The largest:

| file                                                  | before |  after |
| ----------------------------------------------------- | -----: | -----: |
| `src/hook.test.ts`                                    | 40.5 s | 20.3 s |
| `src/adapters/claude-code/always-loaded-lint.test.ts` | 39.8 s | 20.1 s |
| `src/adapters/codex/config-comments.test.ts`          | 16.6 s |  3.6 s |
| `src/hook-runtime-graph.test.ts`                      | 26.4 s | 12.7 s |
| `src/hook-lazy-providers.test.ts`                     | 21.4 s | 11.3 s |
| `src/guardrail-check.test.ts`                         | 41.7 s | 32.5 s |
| `src/lint-contract.test.ts`                           | 39.1 s | 28.0 s |

What remains slow in `src/guardrail-check.test.ts` is `disasters()` spelling generation and the Python guard spawns, not confinement.

### ESLint (`check` job)

Measured 2026-12-10 on 4 cores, `src/` and `packages/report-view/src`: **254.8 s before, 214 s after** turning the rules below off, one process. **132.7 s** with `--concurrency=auto` and the immutability cache off (below), the setting `npm run lint` uses.

- **sonarjs is most of the rule time.** With `TIMING=all` its rules took 99.5 s of the 152.2 s of rule time reported, about 48% of the whole run. The costliest were `sonarjs/deprecation` 11.2%, `no-redundant-assignments` 8.7%, `aws-restricted-ip-admin-access` 7.9% and `no-dead-store` 7.2%.
- **Off for cost ([#1133](https://github.com/zernie/testbud/issues/1133)):** `sonarjs/deprecation`, every `sonarjs/aws-*` rule and `sonarjs/sql-queries`. With every suppression lifted, `sonarjs/deprecation` reported 23 lines and `@typescript-eslint/no-deprecated` reported the same use sites. The one line only sonarjs reported was the `import` of a deprecated function whose two calls both rules reported. The repo has no AWS infrastructure code and no SQL. `sonarjs/no-dead-store` stays on: a planted dead store still fails `npm run lint`.
- **The immutability cache is off, so verdicts do not depend on file order ([#1143](https://github.com/zernie/testbud/issues/1143)).** `is-immutable-type` caches a type's immutability per process, keyed by the type alone, and `functional/prefer-immutable-types` then reuses a value computed for another call. With the cache on, a file's findings depended on which files the same process linted first. A single-process run missed 6 real findings that the file linted alone reports, and a `--concurrency=auto` run disagreed with it. `eslint.config.mjs` sets `NODE_ENV=test`, the plugin's only switch for its cache. With it, a single-process run (234.9 s) and a `--concurrency=auto` run (151.9 s, 132.7 s with the switch in the config) report the same 9,335 findings, compared finding by finding. A full program per worker (`parserOptions.project`) was tried first and did not remove the difference: the cache, not the program, was the cause. A changed-files local lint (#1140) still has to be compared against a full run the same way before it can replace one.
- **The ESLint 10.16 and typescript-eslint 8.75 bump is not a speed lever.** Measured 2026-12-10 with the settings above, 130.3 s against 132.7 s, and it changes about 100 verdicts (new `@typescript-eslint/no-deprecated` and `no-unnecessary-type-assertion` findings, `max-lines-per-function` reported at another column). It ships on its own, with its findings triaged.
- **`local/no-hand-rolled-guard` costs nothing measurable.** Measured 2026-12-19 on 4 cores, one process with `TIMING=all` over `src/` and `packages/report-view/src`: 34.6 ms of 155.1 s of rule time (wall clock 3 min 15 s, a busier machine than the run above). It asks the type checker only for the named type of a type predicate, which few functions have.
- **`local/growth-promise` costs nothing measurable.** Measured 2026-12-20 on 4 cores, one process with `TIMING=all` over `src/core`: 35.4 ms, 0.1% of rule time. It reads the doc comment above each type alias, property, method and function, and asks the type checker nothing.
- **`sonarjs/no-os-command-from-path` costs nothing measurable.** On for shipped code since 2026-12-27. One process with `TIMING=all` over `src/core`: 34.2 ms, 0.1% of rule time.
- **The fence on opening a compile result ([#1763](https://github.com/zernie/testbud/issues/1763))** is one more path in an import ban that already ran on every file. Its cost was not measured on its own.
- **`--cache` is unsafe here.** The cache is keyed on one file's content, while typed rules read types from other files: a change in an imported file leaves a stale verdict. No saving until ESLint keys the cache on the type graph.

### GitHub Actions

| lever                                                                                                                                                                                                                                                                 | measured or estimated saving                                   | issue                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| **Shard `test`** (done, [#1132](https://github.com/zernie/testbud/issues/1132)): six `test-shard` jobs and a merge job named `test`. See [Sharding the test job](#sharding-the-test-job).                                                                             | wall-clock only; billed minutes go up                          | [#439](https://github.com/zernie/testbud/issues/439) |
| **`npm ci` in every job** (done, [#1133](https://github.com/zernie/testbud/issues/1133)): `.github/actions/node-deps` restores `node_modules` from a cache keyed on the OS, CPU architecture, Node version and `package-lock.json`, and runs `npm ci` only on a miss. | `npm ci` took 63 s in `check`; a restore is ~141 MB compressed | [#440](https://github.com/zernie/testbud/issues/440) |
| **`platform.yml` triggers.** It runs on every push to a ready pull request, on dispatch, and nightly. Which of its jobs run on each event decides what a push waits for.                                                                                              | not measured                                                   | [#438](https://github.com/zernie/testbud/issues/438) |
| **Fewer jobs.** Each job repeats checkout, `npm ci` and build. Merging small jobs removes the repeats.                                                                                                                                                                | one setup per merged job                                       | [#902](https://github.com/zernie/testbud/issues/902) |

### Other

| lever                                                                                                                                       | measured or estimated saving | issue                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------- |
| **vitest import time.** Each test file imports its module graph fresh in its worker. A file that imports the CLI barrel pays for all of it. | not measured per file        | [#634](https://github.com/zernie/testbud/issues/634) |

## Sharding the test job

`ci.yml` runs the vitest suite in six `test-shard` jobs and merges them in one job named `test`, the required check ([#1132](https://github.com/zernie/testbud/issues/1132)). It cuts the wait, not the bill: every shard repeats the ~100 s toolchain setup, so a run bills more minutes than one unsharded job did (the shard jobs alone: 27 minutes with four on 3c903ef5, 25 with six on 98d37461). This repo is public, so the minutes are free.

**Why the gate moved to the merge job.** A shard loads only the files its own tests import, so its coverage is partial by construction. A shard runs with coverage collected and the thresholds set to 0, and writes a blob report; `test` downloads the blobs and runs `vitest --merge-reports --coverage`, where the thresholds in `vitest.config.ts` apply once, to the union. A gate relaxed inside a shard and still printing green would be the failure this repo exists to catch.

**Why it stays honest.** Each was run locally:

- **Faithful** (2026-08-12, three shards): the merged report and an unsharded run had the same 3,509 coverage hit-bits (statements, branches per path, functions), compared one by one, with 0 mismatches. Compare hit bits, not counts: each side sums over a different set of tests.
- **Still bites** (2026-08-12): with `src/share-link.test.ts` removed, every shard exits 0 and the merged report shows `share-link.ts` at 0% and fails. Each shard records the whole include list and zero-fills what it never loaded. Again on 2026-12-10 with two shards: an uncovered function planted in `src/share-link.ts` fails the merged lines, functions and statements thresholds.
- **Fails closed** (2026-12-10): merging one blob of two reports 85.91% of the same 3,734 statements and fails, so a lost or empty artifact turns the gate red rather than shrinking it.

**Details that matter.** `.vitest/blob` sits under a dotdir, so the upload needs `include-hidden-files: true` or the artifact is silently empty. The merge needs no build: the v8 remap reads the TypeScript sources. `--coverage.reporter=none` on a shard drops only the partial table, not the blob. `test` runs whenever the shards ran (`!cancelled()`) and fails when any shard did not succeed, so a red shard never leaves the required check `skipped`, which a ruleset reads as a pass. vitest shards by a hash of the file path, not by duration, so the slowest shard carries more than its share of the time.

**Six shards since 2026-12-25.** With four, two jobs on that day were stopped at the 8-minute limit with every finished test green, and passed on a re-run or another commit. Job durations in seconds, setup included:

| commit   | shard 1 | shard 2 | shard 3 |                         shard 4 |
| -------- | ------: | ------: | ------: | ------------------------------: |
| 4f3c48d0 |     302 |     304 |     305 | stopped at 481, re-run took 400 |
| 5290fe6b |     265 |     364 |     310 |                             284 |
| be7a7392 |     347 |     392 |     259 |                             280 |
| 7d99e578 |     350 |     295 |     301 |                             385 |
| 3c903ef5 |     364 |     288 |     323 |                  stopped at 493 |

With six shards, on 98d37461: 226, 197, 200, 225, 200 and 249 seconds.

The `check` job was stopped at the same limit on 7d99e578. It built `dist/` twice, once in its own step and once inside `npm run check`, 42 s each. CI now passes `--skip-build` to the second. Its longest command is `lint`, 223 s on that run. On 98d37461 the job took 286 s.

It was stopped at 480 s again on 03a0b669. That pull request changed `package.json`, so its first run had no cached `node_modules`: `npm ci` took 74 s, against 4 s with a cache on a76452b8. `lint` took 234 s, inside its range on `main` (188 to 235 s over three runs that day). A push after such a run finds the cache.

**ESLint in a job of its own since 2026-12-28** ([#1572](https://github.com/zernie/testbud/issues/1572)). A changed lockfile stopped `check` at the limit three more times in two days, with nothing failed: 488 s on #1564, 486 s on `main` right after it, 496 s on #1578 (`lint` 228 s of it). `check-lint` now runs ESLint beside `check-suite`, which runs the rest, and `check` is the summary of the two, so the branch ruleset is unchanged. It cuts the wait, not the bill, and this repo's minutes are free.

Measured with cached `node_modules`, one run each:

| commit   | `check` before | `check-lint` | `check-suite` | wait for `check` after |
| -------- | -------------: | -----------: | ------------: | ---------------------: |
| 9b4bdf3a |          416 s |              |               |                        |
| 690a9e30 |                |        163 s |         288 s |                  299 s |

A cold `npm ci` adds about 60 s to each part, which leaves the longer one near 350 s of its 480. That is an estimate: no pull request has changed the lockfile since the split.
