# Stability

> testbud's **major version is high and still climbing** — read that as _"still
> moving fast,"_ not _"battle-hardened."_ `semantic-release` cuts a **new major on
> every breaking API change**, and there have been a lot of them. The number is an
> artifact of how it ships, not a claim of maturity, so this page names no version:
> the badge on the README is always the current one. What follows is what I try
> hardest not to break, and what's still in motion.

The steadiest contract is the **CLI** — the commands you run, their flags, and
their exit codes. Most of the churn is in the library API underneath it.

## What's stable — depend on it

- **The CLI** — the verbs (`init`, `compile`, `eject`, `migrate`, `lint`, `test`, `eval`,
  `audit`, `generate`), their flags, and their **exit codes**
  ([the table](docs/cli.md#exit-codes)). This is the narrowest, steadiest contract
  and the surface almost everyone touches — including the GitHub Action, which wraps it.
- **The authoring + testing library entry points:**
  - `testbud/spec` — what a spec author imports: the core builders (`enforce`,
    `guidance`, `instructionFile`, `file`, `cmd`, `ref`, `dir`, `glob`, `prose`),
    the verified-reference types, and `experimental_assertAgentOk` (the error
    track and predicates are `check.experimental_agentResult` on the root since
    v52). Skill authoring is **not** on this list — see
    `experimental_skill` below, and neither is subagent authoring (`result`,
    `delegate`, `railway` hang off `experimental_agent`). **Not the compiler** —
    compile with the CLI (`testbud compile`). (`testbud/linting`, a strict subset
    of this door, was removed in v50.)
  - `testbud` (the package root) — the free harness-test + check vocabulary
    and the report types. Its copy of `defineEval` is deprecated: import it from
    `testbud/eval`.
    **`*.eval.*` FILE SHAPE IS A CONTRACT** and it changed in a major release —
    an eval file DESCRIBES its eval, it does not run one; see
    [eval files describe their eval](docs/harness-testing.md#eval-files-describe-their-eval)
    for the migration.
  - `testbud/eval` — the measurement API. Stable: `defineEval` in its
    cases/task/score/report form, the builders `scorer`, `aggregator` and
    `stat`, the batteries `triggerRate` and `abTest`, the runners
    `paid_runEval` (which takes the description and, with `{ adapter }`, the
    harness it runs on), `paid_judge` and `paid_judged`, and the types they
    speak (`Run`, `RunRequest`, `Stat`, `EvalOutcome`, …). Each battery may
    set a default model (`defaultModel`): `triggerRate` and
    `experimental_selectionMatrix` measure on Sonnet, everything else on the
    harness's default; the eval's own `model`, and a task's request, win.
    **Deprecated, removed in the major that removes the older eval shape:** the
    `runEval` / `measureTriggerRate` / `measureSelectionMatrix` keys and the
    `defineEval` / `paid_runEval` overloads that take them, the report readers
    (`compare`, `assertRates`, `assertImproves`, `assertNoRegression`) and
    their gate types, `AnyReport`, the drivers `paid_claudeEvalDriver` and
    `paid_codexEvalDriver`, and the older shape's types on the root
    ([what leaves, and what replaces it](docs/api/eval-legacy.md#what-leaves-with-the-older-shape)).
    `assertTriggerRate` folded into `assertRates` and `readBaseline` /
    `writeBaseline` into `assertNoRegression`'s `baseline` option in v52 (see the
    [migration table](docs/api/migrating.md#migrating-to-v52)); the two
    checks-scored runners folded into `paid_runEval` in v55
    ([migration](docs/api/migrating.md#migrating-to-v55)); a model spawns only inside
    a testbud runner since v57 ([migration](docs/api/migrating.md#migrating-to-v57)).
  - `testbud/eval/score` and `testbud/eval/testing` — the scorers, statistics
    and combinators an eval reduces its runs with, and `runReport` to test them
    on recorded runs ([the page](docs/api/eval-score.md)).
  - `testbud/hook/testing` — everything for testing a hook: prove a guard
    blocks (`runGuardrail` with its check `guardrail`, the case sets
    `disasters` / `experimental_crossRepo`, `DISASTER_CATALOG`; v53, see the
    [migration table](docs/api/migrating.md#migrating-to-v53)) and test a
    compiled hook in process (`experimental_loadHook`, `runHookProgram`,
    `experimental_decision`).
    The `experimental_*` names are not stable. Two earlier entries merged into this
    one in v51 (see the [migration table](docs/api/migrating.md#migrating-to-v51)).
  - `testbud/fixtures` — what a test runs against: `experimental_stub` (tool
    stubs on PATH) and `experimental_startServices` / `experimental_dockerRuntime`
    (disposable services). All experimental; nothing here is stable yet.
  - `testbud/harness/claude-code`, `testbud/harness/codex` — the per-harness surfaces.
    `testbud/harness/codex` is a beta entry, and its names carry no
    `experimental_` prefix: the whole entry may change in a minor release
    until the Codex gaps below are closed or written down as permanent. It is built and tested for what the capability probes prove:
    text turns and scripted shell calls through `runHarnessTest`, with `tools`,
    `extensions` and per-reply checks refused by name
    ([what the probes cover](docs/harnesses.md#what-the-codex-probes-cover)).
    Codex support is experimental: confined runs and `runEval` have no Codex parity,
    and some gaps are silent ([every known gap](docs/harnesses.md#every-known-gap-on-codex)).
  - `testbud/harness/kit` — the adapter-authoring kit. This is a **deliberate
    extension point**: third-party harness adapters are an intended use, so the
    kit is public before a named external adapter exists.
- **Hook and provider file names.** `testbud compile` compiles a file in
  `.testbud/hooks/` only if its name carries `.hook.` before the extension
  (`guard.hook.mjs`), and one in `.testbud/providers/` only with `.provider.`. This
  **changed in a major release**, and an unmarked file now makes `compile` exit `1`
  and print the rename; see
  [what counts as a hook](docs/compiled-hooks.md#what-counts-as-a-hook-the-hook-name)
  and [upgrading](docs/compiled-hooks.md#upgrading-from-a-testbud-that-compiled-every-file).
- **`purity` on a compiled skill or subagent.** A skill or subagent spec that
  compiles to a file must declare `purity` wherever the harness reads that
  surface. This **changed in a major release**: a spec without it now makes
  `compile` exit `1` and print the line that keeps today's behaviour,
  `purity: "dangerously-unrestricted",`. See
  [purity on a compiled file](docs/spec-format.md#required-on-a-compiled-file).
- **Compiled output contracts** — the `testbud:sha256` integrity header and the
  emitted markdown/settings shapes a hook or spec compiles to.
- **The `testbud:recommended` preset** — the rules a `.testbudrc.json` with
  `"extends": "testbud:recommended"` gates at `error`. **Adding a rule to it is a
  breaking change** (a new major), because it can turn your CI red with no change
  on your side; removing one is not. See
  [`extends`](docs/configuration.md#extends).

A breaking change to any of the above is signalled with a Conventional-Commit
`!` and reflected in the version.

**What earns a public export.** A symbol is public only if (a) a named external
consumer uses it, or (b) it is a deliberate extension point listed above (the
adapter kit is the example). Everything else is internal by default; the
compiler (`compileClaude` & co.) left the spec door on that rule, and v50 hid
the report formatters, the hook compiler's internals and the adapter registry on
it. Four mechanical gates keep the surface from growing back; a new export must
clear all of them:

1. **Its audience's entry, and only that one.** Each name lives behind exactly one
   entry point (a test over every entry's runtime and type exports); a
   `@deprecated` copy left at an old door is the one exception
   ([naming](#naming)).
2. **A release tag.** Every exported declaration carries `@public`, `@beta` or
   `@alpha` (an `experimental_*` name is `@beta`, see [naming](#naming)); `@internal` is for what we do
   not export, and is stripped from the published `.d.ts`. API Extractor fails on
   a missing tag, and the built `.d.ts` must type-check without the stripped names.
3. **It fits the budget, if it is stable.** `api-surface/budget.json` caps the
   stable runtime functions per entry. An `experimental_` export is opt-in and
   outside the budget; it counts once it is renamed to its stable name.
   Entries above ten functions have a ceiling below today's count and a
   grandfather list that can only shrink.
4. **A row in the [entry table](docs/api/README.md)** for any new entry.

The per-entry reports in `api-surface/` are the review point: `npm run api:check`
fails when the public surface changes without its report.

**The stable API only grows.** A pull request that removes or changes a stable
declaration (`@public`, not `@deprecated`, not `experimental_`) in those reports
fails CI unless its title is a breaking Conventional Commit: `feat!:` or
`fix(scope)!:`, which cuts a major. The check runs with the title check, so
editing the title re-runs it. Breaking means what
[semver-ts](https://www.semver-ts.org/) says: an export removed or moved to another
entry, a member removed or changed, an optional field made required, a required
field added, a parameter list changed other than by appending optional
parameters, or a return type changed. Any other change to a stable declaration,
such as a union widened, counts as breaking too, because the report cannot show
whether a type is read or written. Adding exports, optional fields and optional
parameters passes, an optional field added to an inline object type (an options
parameter, or one arm of a union) included, and so does changing or removing a `@beta`, `@deprecated` or
`experimental_` declaration.

### The entries

The list of entries lives in one place: the table in
[`docs/api/README.md`](docs/api/README.md), one row per subpath in
`package.json` `exports`, with who it is for, its page and its stability. A
test fails if that table and `exports` disagree. _Stability_ is the entry's
own: `stable` (depend on it), `beta` (usable, may change in a minor release;
its `experimental_*` names carry no promise at all) or `internal` (published
for our own tooling, not for you). A beta entry's own page also says so under
its title.

## What's still evolving — pin if you rely on it

- **Only the entries are public.** Anything reached by a deep import (the
  internal modules under `dist/core/…`, or any symbol not exported from an
  [entry](docs/api/README.md)) may change in any release, minor or patch.
  Import from the published subpaths.
- **`testbud/hook`** (compiled hooks) is exported and usable but **not yet
  frozen**. Testing a hook is stable: `testbud/hook/testing` (`runGuardrail`,
  `guardrail`, `disasters`, which take any hook command, compiled or not) is a
  stable entry, and only its `experimental_` names (the in-process compiled-hook
  tests, `experimental_crossRepo`) carry no promise. The compiled hooks' long-standing delivery caveat
  ([#34692](https://github.com/anthropics/claude-code/issues/34692) — a subagent's
  tool calls never reaching `PreToolUse`) is **fixed** as of Claude Code 2.1.241,
  measured on a stock install — headless `claude -p`, so interactive sessions are
  unmeasured — and pinned by a test that goes red if it regresses.
  A gate is still a strong default rather than an unbypassable wall, because a
  model can route around a tool entirely.

## Naming

Four rules decide what a public name looks like. The first three are checked;
the fourth is guidance.

1. **Unstable means `experimental_` and `@experimental`.** An exported value
   that is not stable is named `experimental_…` and its declaration carries the
   `@experimental` TSDoc tag, plus `@beta`, the release tag API Extractor reads.
   The three go together, in both directions: a prefix without the tag, the tag
   without the prefix, or `@beta` on a plain name all fail CI (the ESLint rule
   `local/experimental-name`, on every exported declaration, internal ones
   included). A stable export carries `@public` and neither tag. Types are
   exempt: a type annotation is not a call site.
2. **One name, one entry.** A value or type name is exported by exactly one
   entry of `package.json` `exports`. The one exception is a copy left at an
   old door and tagged `@deprecated` on its own declaration (a tag on a bare
   re-export reaches no editor), such as `defineEval` on the root. A test over
   every entry's exports fails on any other duplicate.
3. **`paid_` marks the last name you write before money is spent:** a call that
   spends, or a value that spends when a free, unprefixed evaluator reads it
   (`paid_runEval`, `paid_judge`, `paid_judged`). Every runtime export of
   `testbud/eval` either carries it or is on a closed list of free names, which
   a build-time check holds.
4. **The word says what the name does** (guidance, no check):
   - a **verb** acts when called: `runHook`, `paid_runEval`, `makeTmpDir`;
   - a **noun** describes something run later: `triggerRate`, `scorer`,
     `guardrail`;
   - a **combinator** (takes a piece, returns a changed piece) keeps the name
     of its SQL or Remeda operation: `where`, `groupBy`, `cross`;
   - **`define…`** only for the value a file default-exports: `defineEval`.

## Experimental — no stability promise

These are kept and worked on, but a launch user never needs them and they may
change or be removed **without** a major bump.

### The one rule

**If we export it and it isn't stable, its name starts with `experimental_`**:
the first clause of [naming](#naming), which says how it is declared and checked.

`@internal` no longer means "unstable". It answers a different question —
_is this part of the API at all_ — and it is only correct on something we do
**not** export. An `@internal` symbol that appears in `api-surface/*.api.md` is
a contradiction, reported by a separate check (`npm run internal:check`)
because that one needs the export graph rather than one file: the exports map
ships it, so it is public whatever the tag says.

Why the name and not just a tag: a tag is invisible where it matters. You see a
name at every call site, in every diff, in every review, in autocomplete. Nobody
using `experimental_pipe(...)` can say they weren't told. We arrived at this the
hard way — `skill()` shipped under a stable name while its own documentation
opened with "`skill()` is experimental", and nothing caught it, because the
convention was a habit rather than a check.

Cost of the promise: renaming one of these is **not** a breaking change and does
not get a major bump. That is what "no stability promise" means.

### The corollary: one experimental ROOT per feature

The prefix answers "is this name stable?". It does not answer "is the name my
_stable_ symbol depends on stable?" — and that gap shipped: `railway()`,
`delegate()` and `result()` carried stable names while being meaningless without
`experimental_agent()`. A stable name resting on an unstable one promises more
than the feature can keep, and `local/experimental-name` cannot see it (it checks
tag-vs-name on one declaration, not the dependency between two).

So the vocabulary of an experimental feature hangs off ONE marked root:

```ts
experimental_agent({ … })                 // the builder
experimental_agent.result(ok, err)        // its outcome contract
experimental_agent.railway({ steps: […] })// the flat orchestrator
experimental_agent.pipe(a, b)             // the typed pipeline
```

The same chokepoint as `experimental_skill.input()`. Three things it buys, and
the first is the one the prefix alone could not:

1. **No stable name can rest on an unstable one** — there are no top-level names
   left to rest.
2. **Collision-prone words stop being global.** `result`, `needs`, `start`,
   `pipe` say nothing as package-level exports; on the root they are unambiguous.
3. **The warning survives destructuring.** `const { result } = experimental_agent`
   still names the root at the binding site — unlike a namespace OBJECT or an
   import subpath, which mark the import line and are out of view by the time
   anyone reads the call. That is why `testbud/experimental` was retired rather
   than reused here.

TYPES stay top-level: a type annotation is not a call site, which is the same
reason the prefix rule excludes them.

Mechanically it is `Object.assign(fn, { … })`, not a TypeScript `namespace` —
`@typescript-eslint/no-namespace` is an error in this repo, and a namespace
merges only with `function` declarations (`experimental_skill` is a `const`).

### What's on the list

- **`experimental_skill()`** in `testbud/spec` / `testbud/harness/claude-code` — skill
  authoring. Compiles, and its gates are verified, but no real skill corpus has
  been converted and a compiled `SKILL.md` has never been exercised as an
  installed skill. See `docs/skills.md` §Status.
  ⚠️ Known gap: its helper vocabulary — `input()` and `step()` — is used **only**
  by skill specs, yet is exported with no tag and no prefix, so nothing warns
  you. The check enforces "tagged ⇒ named", not "everything that should be
  tagged is". Treat both as carrying `experimental_skill`'s promise.
- **`experimental_agent()`** in `testbud/spec` — subagent authoring. Moved off
  the stable list on 2026-08-21, and the reason matters because the evidence
  points the other way: a compiled `agents/code-reviewer.md` was loaded by real
  Claude Code, dispatched to and read, **100% of trials** (2026-06-20) — stronger
  end-to-end proof than `experimental_skill` has. What is unsettled is the
  **shape**, which is what this marker promises. `agent` stays as a `@deprecated`
  alias for one major.
- **Typed-composition combinators** in `testbud/spec` — `experimental_pipe` /
  `experimental_pipeStep` / `experimental_needs` / `experimental_start` /
  `experimental_andThen`, and their helper types (`Supplies`, `Handoff`,
  `KnownAgentName`). The types stay unprefixed: the convention covers callables,
  since a type annotation is not a call site.
- **`experimental_ruleProof`** in `testbud/rule-proof` — install a repository's pinned
  ESLint or Ruff, prove one configuration on a planted pair, list the files it flags
  (`docs/linter-support.md#does-a-linter-rule-actually-fire--experimental_ruleproof`). One consumer so far; the reading shape may change.
- **`experimental_effect()`** / effect-region (parked).
- The whole-harness codegen (`generate harness`) and capability lattice.
- Internal-only research/spike modules (`guards`, `hook-spec`, `evolve`) — not
  exported from any entry point.
- **Every export named `experimental_`**, wherever it lives. The prefix is the
  whole signal — there is no quarantined subpath any more. `testbud/experimental`
  was deleted 2026-08-21: it marked the IMPORT LINE, which is out of view by the
  time anyone reads the call, and it split each draft feature across two doors
  (7 of the 20 experimental names were behind it; the other 13 already sat beside
  stable ones in `testbud/spec` and `testbud/hook`, so the subpath was not even a
  reliable place to look). The prefix marks every call site instead, and
  the ESLint rule `local/experimental-name` fails CI when the name, `@experimental`
  and `@beta` disagree ([naming](#naming)). Today that covers the R3 disposable-service tier
  (`experimental_startServices`, … — on `testbud/fixtures`: it starts containers and calls
  no model, so it is not behind the paid `testbud/eval` door, though it does have
  real side effects), the per-invocation tool stub (`experimental_stub` with
  `.rest` and `.called` — on `testbud/fixtures`; the rule shapes it builds, `ToolStub` and
  friends, are plain data and the `EvalSpec.stubs` field takes a literal of the
  same shape), the emit channel (`experimental_emitTool`, … — on `testbud`), the
  compiled-hook entry points (`testbud/hook`), and the spec builders
  `experimental_skill` / `experimental_agent` (`testbud/spec`).

## How the surface is enforced

The public surface is tracked by **API Extractor**: a committed report per
entry point under [`api-surface/*.api.md`](api-surface/), checked in CI (`npm run api:check`),
so an export can't silently appear or change. See
[`docs/cli.md`](docs/cli.md) for the verbs and
[`docs/README.md`](docs/README.md) for the full doc index.

### Unions that may grow

Some stable unions may gain new kinds in a minor release, such as a new way
an eval can end (`EvalOutcome`) or a new reason a run was lost (`RunLoss`).
They are listed in [`api-surface/open.json`](api-surface/open.json).

Each one carries an extra arm no value can hold: `{ kind: "~future" }` (or
`state`, or the string `"~future"` for a union of strings). So a `switch` that
lists today's kinds and has no `default` branch fails to compile **now**, not
after the upgrade that adds a kind. Keep a `default` branch that handles a kind
you do not know. When your code builds a value of one of these unions, nothing
changes: no one can build the `~future` arm.

A new kind always has a new tag (a new `kind`, `state` or literal value) and
keeps every field all the old kinds share. An existing kind is never removed or
changed without a major release. A union not on the list stays closed: a new
kind there is a breaking change, and so is adding a union to the list.

The capabilities an eval piece may require (`EvalCapability`) grow the same
way: testbud's own names (`"skillFiring"`, `"skillFiringInferred"`) plus a
`<vendor>:<name>` form for an adapter's own, so a new one is never a typo that
compiles.

### Outputs that may gain fields

The objects an eval hands you (a `Run`, a `Sample`, a `Stat`, a report's
values, a judge's verdict, and the rest of what only testbud builds) are
**sealed**: each has a member typed `never`, so no literal of one compiles. A
minor release may then add a required field to it without breaking you, since
your code only reads it.

To build one in a test, use the doubles in `testbud/eval/testing`:
`fakeRun`, `fakeSample`, `fakeContext`, `fakeIo` and `fakeJudgeResult`. Each
gives a default for every field a release adds.

An interface you build yourself and pass in (options, a request, a case) is
not sealed, and a new field there is always optional. The few outputs not
sealed yet are listed, each with its reason, in
[`api-surface/unsealed.json`](api-surface/unsealed.json); a required field
added to one of them is a breaking change.

### What an eval's lock and request promise

- **What testbud hashes into a lock** (each harness's run defaults, each
  battery's `defaultModel`, each piece's key, and the context check the runs
  ran under: on or off, and whether the harness can check) is pinned in
  [`api-surface/lock-inputs.json`](api-surface/lock-inputs.json). Changing one
  moves every committed lock that uses it, so it ships only in a major
  release. A request field added later hashes as absent while you leave it
  unset, so your lock does not move.
- **A request field means one thing per harness**: neutral, translated, or the
  harness's own vocabulary
  ([the table](docs/harnesses.md#what-an-eval-request-means-on-each-harness)).
  A field the harness picks for itself is refused when the eval is planned,
  never silently dropped.
- **The context check is on**: a run whose instruction files did not reach the
  model is lost, never scored
  ([the context check](docs/eval-measurements.md#the-context-check)).
- **`cases` and `task` are synchronous and plain data**: a case holds
  strings, finite numbers, booleans, `null`, regular expressions, and lists
  and records of them. The type does not check this; the plan does, when the
  eval is planned and before any run, and refuses a case holding anything
  else by its path. A returned promise is refused by name at the same point.
  Load data with a top-level `await` in the eval file.
- **`run.sh` and `run.file` return a Promise**: await them.
