# `testbud audit`: the harness report

`audit` is **Lighthouse for your harness**: one command, no setup, and you get an
A-F grade from Integrity and Safety, a Tests & evals line that is shown and
never graded ([how the six rings print as these three](#the-six-rings)), every
finding with its fix,
and a self-contained HTML report. A plain run reads files and nothing else, no model, no API key, no
network, so it is safe to point at any repo, including one wired to production. The
checks that do execute (live MCP servers, skill trigger rate) run only after you
answer yes to one prompt at a terminal; CI and `--json` runs never ask and never
run them.

```bash
npx testbud audit
```

Or [let your agent run it and explain the result](#let-your-agent-run-it).

Run it from your repo root (or pass a directory). It prints one screen, writes
the full report to `.testbud/report/testbud-report.html` and, at a terminal,
opens it in your browser.

## Let your agent run it

Paste this to Claude Code. It needs no install:

```text
Run `npx testbud@latest audit --no-open` in this repo and explain the three
most important problems in plain words, with a fix for each. Don't change any
files until I say so.
```

If you use the plugin or have run `npx testbud init`, you already have this as the
`audit-harness` skill: ask _"what's wrong with my CLAUDE.md and skills?"_, or type
`/testbud:audit-harness` (`/audit-harness` after `init`). It runs the audit, opens the
files behind the first three findings, explains each one, and asks before it edits
anything.

The skill pre-approves nothing, so your agent asks you before it runs the command.
An audit started by an agent only reads: the checks that start your MCP servers or
call a model need a person at a terminal.

## What it prints

A plain `audit` prints a short first screen. This is its real output on a small
sample project, `acme-app` (the same run the README picture and testbud.dev
show):

```
acme-app                                               B  84/100
  1 skill · 1 agent
────────────────────────────────────────────────────────────────

  Integrity    84  ⚠ 1 import names a missing file
  Safety      100  ⚠ 1 skill could leak data without asking
  Tests & evals –  ○ 0/2 tested · evals not run

  ℹ CLAUDE.md: rules, scripts and paths in it are unverified
    verify them: /adopt-spec
  ℹ 1 info finding, not graded · run with --verbose

Fix first
  1. subagent reviewer asks for "Bassh", which is not a real
     tool
     → use "Bash"
     .claude/agents/reviewer.md           subagent-tool-contract

  2. CLAUDE.md imports a file that is not there:
     @docs/conventions.md
     CLAUDE.md:3                     instruction-import-resolves

  3. 1 skill pre-approves `Bash` in `allowed-tools:`, so it runs
     without asking you
     release                                     lethal-trifecta

  +1 more · run with --verbose

ℹ Executing checks run only interactively · for automation: https://github.com/zernie/testbud/blob/main/docs/harness-testing.md
```

- **The title with the grade** at its right, then what was read (zero counts
  are left out).
- **One row per printed ring** with one status phrase: Integrity, Safety, and
  Tests & evals, which doesn't change your grade and is drawn muted (`○`).
  A clean Integrity row names only the kinds of reference it checked.
- **Hooks that are switched off**, named first: the hook file and the committed
  setting that stops it ([hooks-switched-off](rules/hooks-switched-off.md)).
- **Unchecked hook lines**, counted under the rows: testbud does not read a
  [hand-written hook line](rules/hand-written-hook.md), so no sentence of the
  report speaks for it: Integrity drops hooks, Tests & evals says they are not
  measured, and an all-clear covers only what was checked.
- **The alerts**: a severe one keeps a line of its own (nothing was read, an
  instruction file over its size budget, frontmatter the harness drops, the
  findings of a rule group you turned on). The rest, such as loader warnings,
  share one line that counts them and points at `--verbose`. No alert vanishes
  without a count.
- **The other setups**, when the repository has more than one: see
  [below](#a-repository-with-more-than-one-setup).
- **Fix first**: the three fixes to make first, each said plainly: who it is
  about (a count of agents or skills), why it matters, and the edit. A muted
  line under it says where: the file and line of the finding when the finding
  has one (a hook matcher, an `@`-import), the agents or skills it names, and,
  flush right, the rule that found it, whose page is `docs/rules/<rule>.md`.
  A fix spread over several places prints no file rather than a guessed one. A fix that
  caps the grade comes first, then each charged finding by its cost. No kind of
  finding takes a second place before every kind has one. The footer counts the
  rest and names the full report.
- A one-line hint when the checks that execute were skipped, and the share
  link.

`--verbose` prints the full text report instead: every finding of every ring,
the grade's arithmetic, the inventory, the effect surface, the full fix list,
this machine's sandbox, and the full note on the skipped checks. `--json` and
`--format=md` are unchanged by it.

## A repository with more than one setup

A repository can hold agent files in several places: the project's own, the
plugins its marketplace file lists, the plugins its settings switch on, and
folders with agent files of their own. testbud calls each one a **setup**. An
`audit` grades one of them and names the rest.

| The project has agent files | Plugins listed, on disk | `audit .` reports on                                                                           |
| --------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------- |
| yes                         | none or one             | the project, with the plugin named under it                                                    |
| no                          | one                     | that plugin                                                                                    |
| yes                         | two or more             | [every plugin, ranked](#more-than-one-directory), and the command for the project's own report |
| no                          | two or more             | every plugin, ranked                                                                           |
| only in subfolders          | none                    | the project, not scored, with those folders named                                              |

The rest are named under the rings, three at most and then a count:

```
  Also in this repository, not graded here:
    skills (listed in .claude-plugin/marketplace.json)
    audit it: npx testbud audit skills
```

- **A setup that is only named never moves the grade.** Neither do its skills
  count as the project's.
- **A plugin the settings switch on loads once you trust the folder.** That is up
  to your machine, so testbud names it and does not say that it loads.
- **Installed packages** (`node_modules`) and folders your
  [`exclude`](configuration.md) list covers are not setups.

## When to run it

`audit` is a **local report**, not a CI step. It exits `0` on any grade, so a
bad harness cannot fail a build. CI uses
[`testbud lint`](cli.md#lint-files): most of the same harness checks, plus the
ones only `lint` runs (`testbud:` marks, spec references, linter rules), with a
finding at `error` failing the job ([how they overlap](#audit-vs-lint-gate-vs-report)).

|                   | `audit`                                                                                                                             | `lint`                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Where             | your machine                                                                                                                        | CI, every push                             |
| Output            | grade, rings, fixes, HTML report                                                                                                    | one line per finding                       |
| Exit code         | `0` on any grade                                                                                                                    | `2` on an `error` finding                  |
| In a pull request | the [GitHub Action](github-action.md#audit-grade-in-prs) posts `audit --format=md` as a comment that never changes the job's result | the [GitHub Action](github-action.md) gate |

Run `audit` when you first meet a repo, after changing skills, agents or hooks,
or when you want to know what to fix next.

## The six rings

Each ring scores one question from 0 to 100. Four are **graded** and make up the
headline grade. Two are **advisory**: shown, never counted, so a repo with no
tests reads as "unmeasured", not as failing.

The terminal, the grade line, the PR comment, its badges and the HTML report
print them grouped in three:

| Printed as        | Holds                                  | Its number                                  |
| ----------------- | -------------------------------------- | ------------------------------------------- |
| **Integrity**     | Truthfulness, Structure and Triggering | 100 minus what its three rings cost, summed |
| **Safety**        | Safety                                 | the Safety ring's own                       |
| **Tests & evals** | Tested and Evaluated                   | none: each ring keeps its own; never graded |

Integrity is one question to a reader: does every file, tool, event, script and
skill trigger work as named? A missing file a compiled hook needs, a tool name that is never
available and a skill the model is never offered all answer it "no". The
JSON (`audit --json`) keeps all six rings as they are.

| Ring             | Asks                                               | Counts toward the grade?                    | Fed by                                                                                                                                                                                                                                                                                                |
| ---------------- | -------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Truthfulness** | Do the references resolve?                         | graded                                      | instruction imports naming a missing file, a missing file a compiled hook needs (hand-written hook scripts are not checked). A skill naming a sibling skill that is not there is shown here as advisory and costs nothing. A path in prose needs a `testbud:` mark and is checked by `lint`, not here |
| **Triggering**   | Can each skill fire?                               | graded                                      | skills the agent leaves out of the list the model picks from. A missing or short description the agent still lists is shown and costs nothing                                                                                                                                                         |
| **Structure**    | Will the harness load what you wrote?              | graded                                      | unavailable agent tools, a typo in a skill's `allowed-tools`, MCP servers that cannot start, hooks on an unknown event, matchers that never fire, hooks that look like they block but do not, a subagent that does not load without its `description`, misplaced folders                              |
| **Safety**       | Can a skill leak data without asking you?          | graded, but nothing costs points here today | a static read of each unit's own file: does it approve in advance the tools that read private data, take in untrusted content **and** send data out ([what runs without asking you](rules/lethal-trifecta.md#what-runs-without-asking-you)). Each finding is a warning that costs 0 points            |
| **Tested**       | Does each surface have a unit or integration test? | advisory                                    | `*.harness.*` files covering your skills, agents and hooks (free, deterministic)                                                                                                                                                                                                                      |
| **Evaluated**    | Has each surface been measured on a real model?    | advisory                                    | `*.eval.*` files covering your surfaces (real model, on your subscription)                                                                                                                                                                                                                            |

Every ring is computed from files on disk. None of them runs anything. The
Safety ring reads declared tool sets only. Whether your hooks _actually block_ is
a different question, answered by running them, and that lives in the
[testing API](harness-testing.md) (`guardrail-check` / `runGuardrail`), where you
opt in explicitly.

In `--verbose`, a ring shows one of five states. The first screen says the same
with `✓` (nothing charged), `⚠` (charged, 70 or more), `✗` (below 70) and a muted
`○` for Tests & evals.

| Mark | Meaning                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------- |
| `●`  | 90-100                                                                                                                       |
| `◑`  | 70-89, or a ring holding a dead surface (see the cap below), whatever its number                                             |
| `✗`  | below 70                                                                                                                     |
| `○`  | `n/a`, nothing to assess (no skills for Triggering, no tool-bearing unit for Safety). Left out of the grade, never a false 0 |
| `?`  | `not measured`, Evaluated only: no eval on disk and this run did not ask the firing question                                 |

## How the grade is computed

The headline is **not** an average of the rings. It is:

> **score = 100 − the sum of every graded penalty**, clamped to 0-100.

Averaging would let one broken ring hide behind three clean ones. Summing does
not. The rings are the breakdown of where the points went: each graded ring is
100 minus what its own findings cost, so the points the four rings lost always
add up to the points the grade lost, and so do Integrity and Safety, since
Integrity's cost is the sum of its rings' costs. `--verbose` shows that sum under the grade:

```
Harness health: B (82/100)
  = 100 − 18 Integrity
```

| Grade | Score  |
| ----- | ------ |
| **A** | 90-100 |
| **B** | 80-89  |
| **C** | 70-79  |
| **D** | 60-69  |
| **F** | 0-59   |

What each graded finding costs:

| Finding                                                                                                                                                                                                                                                                                                                      | Points per finding |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| a missing file a compiled hook needs, a hook on an unknown event, a hook that looks like it blocks but does not, a hook matcher that never fires                                                                                                                                                                             | −15                |
| a skill the agent never offers the model (in Codex and OpenCode one with no `---` header or no description), a skill whose header is ignored because its opening `---` is missing, a subagent its agent skips for a missing `description`, a folder inside `.claude-plugin/` that nothing loads                              | −10                |
| an unavailable agent tool name (counted once however many agents list it), an MCP server that cannot start, an `mcp_tool` hook that is incomplete or calls a server declared here by a name it does not run under, an instruction import naming a missing file, unless git ignores that file or its package is not installed | −8                 |
| a `disallowedTools` typo that blocks nothing, a typo in a skill's `allowed-tools`, an agent with a mistyped `model`                                                                                                                                                                                                          | −5                 |

Five rules sit on top of the sum:

- **One kind of finding costs at most 30.** Twenty copies of the same mistake
  are one fact about the repo, so a finding type stops costing once it reaches
  30 points: one repeated cause cannot sink a repo on its own. Two different
  kinds still add up.

- **A dead surface caps the grade at 89.** A missing compiled-hook file, an unknown hook
  event, an unavailable agent tool, an MCP server that cannot start, a skill the model is never offered, a subagent skipped for a missing `description`, a hook that looks like
  it blocks but does not, a matcher that never fires or a folder
  inside `.claude-plugin/` that nothing loads means something will silently not run. One such
  finding among many clean surfaces would otherwise still score an A, so the
  score cannot go above 89 while it stands. The ring holding it keeps its own
  number (so the rings still add up) and shows `◑`; when the cap binds, the
  `--verbose` line under the grade says so: `= 100 − 8 Integrity = 92, capped at 89 (a dead
surface in Integrity)`. Folders no harness reads never cap: a sync tool's
  source folder is read by nothing on purpose. They cost nothing and are
  shown as advisory. The folders of an agent testbud
  [knows and does not support yet](harnesses.md#agents-testbud-does-not-support-yet)
  (`.cursor/skills`, `.kiro/agents`) are counted as skipped instead.
- **What nobody has proven costs nothing.** Each finding that costs points was
  run on the agent's own program: with the mistake it does what the finding says,
  without it, it works. The rest are printed with `⚠` and take no points.
- **Advisory findings cost nothing.** An agent with no `tools:` line (it inherits
  every tool), an MCP server an agent uses that the plugin does not declare (the
  user's or the project's config may provide it), a hook on such a server, a plugin's
  subagent with no `description` (it still loads),
  untested surfaces and anything in the Tested or Evaluated ring are printed as
  nudges and never move the score.
- **A rule you turn off costs nothing, and the report says it is off.** A finding
  costs points only through its [rule](rules/README.md). Turned off in
  [`rules`](configuration.md#rules), or for a folder in
  [`overrides`](configuration.md#overrides), it is neither reported nor charged,
  by `lint` and `audit` alike. The report then names each scored rule it left
  out, so a grade raised by the config never looks like a clean one.

### "N points to B" and "Do these first"

Both numbers come from **re-scoring**, not from a template:

- **N points to B** is the gap from your score to the floor of the next band. At
  82 (a B), the report says `8 points to A`.
- Each fix in **Do these first** shows `+N pts`: the score with that one finding
  removed, minus your score now. The list is sorted by that gain, biggest first.
  Findings that cost nothing, such as a skill that could leak data, follow the
  list without a `+N`.
- The **verdict sentence** at the top ("Two fixes away from an A.") counts the
  fewest fixes, applied together, that cross the next band. When the fix list
  cannot close the gap on its own, it names the
  biggest blocking finding instead.

## What a plain `audit` never does

A plain `audit` (no `--serve`, no consent given) is a **deterministic read**:
the same result on macOS and Linux, and nothing in your repo executes.

- **No network.** It opens no connection. testbud has no telemetry and no
  version check. See
  [Does testbud send my code anywhere?](safety.md#does-testbud-send-my-code-anywhere)
- **None of your repo's code executes.** It does not run your hooks, start your
  MCP servers, call a model or load your linter config: those checks wait for
  your consent ([below](#the-executing-checks-ask-first)). It only asks your own
  `git` about the checkout and its `origin`, and your own `npm` and `claude` about
  the installed Claude Code. It looks these up outside the audited repository.
- **It writes only its own files**, and keeps them out of git without touching
  your `.gitignore`:

| File                                  | When                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `.testbud/report/testbud-report.html` | every text run, unless `--no-html` or `--serve` (`--out=<dir>` moves it)                      |
| `.testbud/report/testbud-report.json` | every text run, unless `--no-json` (`--out=<dir>` moves it)                                   |
| `.testbud/.gitignore`                 | whenever `audit` writes into `.testbud/`, it ignores testbud's own local files and itself     |
| `.testbud/last-audit.json`            | an audit of your own project outside CI, `lint --summary` reads it to remind you after 7 days |
| `.testbudrc.json` (`audit.measure`)   | only when you answer no to the consent prompt                                                 |

With `--json` or `--format=md`, `audit` writes none of these files.

At a terminal it also opens the HTML report in your browser (`--no-open` stops
that). When the audited directory is the root of a checkout whose `origin` is on
GitHub, it prints a `Share this grade →` link. The link carries only
`owner/repo`. Whoever opens it re-runs the audit in their browser, so it works
for public repos only and nothing is uploaded.

Three flags step outside the plain read: `--compare` may `git fetch` the base
commit from your own remote when the checkout lacks it. `--capability-diff`
appends a record to `.testbud/runs.jsonl`. `--serve` starts a local server
(below).

## The executing checks ask first

Some questions cannot be answered by reading: does a declared MCP tool exist on
the real server? Does a skill actually fire? Those checks **run** something, so
they share **one consent**. At a terminal, `audit` prints its report first, then
asks `Run the executing checks against your harness?` and lists only the lines
that apply:

| Line in the prompt                                              | What runs                                                                                                                                                                                           | Shown when                                                                                    |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| start your MCP servers                                          | **Live MCP resolution**: starts each declared server and checks every `mcp__server__tool` your agents name resolves                                                                                 | your own repo declares MCP servers, a server in a repo you are only auditing is never started |
| measure whether skills fire (and collide)                       | **Skill trigger rate**: auto-generated prompts, one model run each, does the description fire, and stay quiet on unrelated requests? With 2+ skills, also whether one skill takes another's prompts | you have model-invocable skills with a description                                            |
| test whether N enforcement-gate skills hold under pressure      | runs each gate skill in full against attacks                                                                                                                                                        | gate skills are detected                                                                      |
| draft + verify your instruction file's references, in a sandbox | a model drafts the references in your instruction file, in the sandbox. Testbud checks each one deterministically                                                                                   | an instruction file exists                                                                    |

Each model line ends with its cost, read from the harness you are on: `your
subscription, as normal usage`, `bills your API key per token`, or `needs model access, none
detected, will skip`. The prompt closes with
`Asked on every run; a no is remembered in .testbudrc.json. [y/N]`. The default
is no. A yes is not saved: the next run asks again.

One more step rides the same consent without a line of its own: when an
experimental rule is on (for example with `--preset=experimental`), the rule map
loads your ESLint config to see which rules are enabled.

### When it asks

The first matching row wins:

| Situation                                                                                                             | What happens                                                                            |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| nothing to run (no MCP server, no skill to measure, no instruction file)                                              | a plain read, no message                                                                |
| headless: `--json`, `--format=md`, `--no-interactive`, `--yes`, or stdin/stdout not a terminal (CI, an agent, a pipe) | a plain read plus one line saying the checks were skipped. It never waits for an answer |
| `.testbudrc.json` has `"audit": { "measure": false }`                                                                 | a plain read plus one line saying you turned them off                                   |
| a person at a terminal, no saved no                                                                                   | the prompt above, on every run                                                          |

`--yes` does **not** mean yes here: like `--no-interactive`, it means "nobody is
here to answer", so the checks are skipped. There is no flag that runs them.
For automation, test the harness through the [testing API](harness-testing.md)
and [evals](evals.md) (`triggerRate`), which exist for exactly that.

Ctrl-D or Ctrl-C at a question stops the command, and the exit code is not 0. It
is not saved as a no.

### Changing your answer

Only a no is saved, in the `.testbudrc.json` at the project root, even when you
audit another directory:

```json
{ "audit": { "measure": false } }
```

Delete the `audit` key to be asked again. A `true` there is ignored with a
warning: no file can say yes for you.

## Audit vs lint: gate vs report

`lint` and `audit` look like they overlap, but they're **different verbs with
different contracts**, the classic gate-vs-report split (think `eslint .` /
`tsc --noEmit` vs `npm audit` / `terraform plan`):

- **`lint` is the gate.** It runs on **your** repo with **your** config, verifies
  references (file paths, scripts, and linter rules across **11 linters**, does
  the rule exist _and_ is it enabled?), checks integrity/hash, coverage
  thresholds, orphan docs, duplicate rules, plus most of the harness checks
  `audit` grades, and exits with **config-driven severities → stable CI codes
  (`0` clean, `2` an `error` finding)**. It blocks bad commits.
- **`audit` is the report** (Lighthouse-style, local, not a CI step). Zero config,
  harness-aware, works on **any** plugin (including third-party ones with no spec).
  It scores the six category rings, ranks a whole marketplace
  (leaderboard), and writes the HTML report, all a safe read. Two **executing**
  checks (live MCP resolution + "do skills fire?") run only on the interactive
  consent (`audit-side-effect-free`). For automation, run those, and the safety
  battery, through the `testbud` testing API.

The two **overlap. They are not the same set**. Where they check the same thing
they **share one detector**, so they never disagree: hook events and matchers,
hooks that cannot block, files a compiled hook needs, subagent tool contracts and
frontmatter, MCP config, `@` imports, near-identical skill descriptions, the
lethal trifecta, untested surfaces. `lint` reports each as a finding at its
configured severity. `audit` turns the same findings into ring penalties. The
rest is intentional asymmetry: marked references, spec references and
linter-rule checks need inputs only the gate reads (your marks, your linter
configs, your compiled output), so they are `lint`-only. A skill naming a missing
sibling skill is scored by `audit` only. And the **model-gated trigger column
must never become a `lint` rule** (lint stays free + deterministic +
every-commit).

**What each does:**

| Check                                                             |  `lint`  |                     `audit`                      | `audit` (interactive) |
| ----------------------------------------------------------------- | :------: | :----------------------------------------------: | :-------------------: |
| Linter-rule cross-ref (11 linters, exists **+ enabled**)          |    ✓     |                        -                         |           -           |
| Marked file/script/symbol/MCP refs · spec refs                    |    ✓     |                        -                         |           -           |
| Integrity/hash · duplicate-NCD · coverage · orphan docs           |    ✓     |                        -                         |           -           |
| Context-size limits                                               |  ✓ gate  |                      shown                       |           -           |
| Untested surface                                                  |    ✓     |                  advisory ring                   |           -           |
| `@` imports · hook events/matchers/blocking · compiled hook files |    ✓     |                      ✓ ring                      |           -           |
| Subagent tool contract · frontmatter · MCP config                 |    ✓     |                      ✓ ring                      |           -           |
| A skill with no description                                       |  ✓ warn  | ✓ ring where the agent leaves it out, else shown |           -           |
| A skill description too short to route (under 20 characters)      |    -     |                      shown                       |           -           |
| The script a hand-written hook runs (a plugin's `hooks.json`)     |    -     |                        -                         |          -⁶           |
| Near-identical skill descriptions · lethal trifecta               |    ✓     |                      ✓ ring                      |           -           |
| A skill naming a missing sibling skill                            |    -     |                      ✓ ring                      |           -           |
| Category rings + summed health score                              |    -     |                        ✓                         |           -           |
| HTML report                                                       |    -     |                    ✓ default                     |       ✓ default       |
| Leaderboard (rank a marketplace)                                  |    -     |                        ✓                         |           -           |
| MCP tool exists on **live** server                                |    -     |                        -                         |      ✓ own-repo¹      |
| Trigger recall/precision (does a skill fire?)                     |    -     |                        -                         |          ✓²           |
| Adoptability preview (broken refs in your instruction file)       |    -     |                        -                         |          ✓⁴           |
| Safety battery (does a hook block?), `testbud`                    |    -     |                        -                         |          -⁵           |
| Config severities + CI exit codes                                 |    ✓     |                    read-only                     |       read-only       |
| **Cost**                                                          | free/det |                     free/det                     |     **model/sub**     |

The executing checks ([the list](cli.md#the-executing-checks-audit-asks-interactive-only))
share **one consent**: a plain `audit` is a read. At a TTY it **asks on every
run** (a no is remembered in `.testbudrc.json`). There is no execution flag, for automation use
the `testbud` testing API, not the report verb.

¹ Live MCP **starts your servers** (connects to real backends), so it's **own-repo
only**. A foreign plugin's servers are never spawned.
² The trigger-rate eval needs model auth. It **degrades** ("unavailable") when
absent and runs on your subscription (or a metered key).
⁴ The adoptability preview uses a model to draft a spec from your instruction file and
then verifies every reference deterministically. The model runs only in the
sandbox, as the skill-firing check does: a throwaway folder and HOME, a scrubbed
environment, only the model hosts, so it cannot write to your repo, and
the prompt says what it costs (your subscription, or a metered key). With no
sandbox on the machine it is skipped and the report says why. On Codex it is
skipped for now: testbud's sandbox cannot start the Codex agent yet (testbud#1172).
⁵ The safety battery (run your hooks against the disaster catalog) is **not** an
`audit` check. The confinement it needs now exists on macOS and Linux
([sandboxing](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded)). Making the battery an `audit` check is a separate
decision that has not been taken, so it lives in the `testbud/hook/testing`
testing API (`runGuardrail` + `guardrail()`).
⁶ testbud never parses a hook command line it did not write, so neither verb
knows what script a hand-written hook starts ([`hand-written-hook`](rules/hand-written-hook.md)).
Only running the hook answers it: a hook test with `testbud test`
([harness testing](harness-testing.md)).

**Where each runs:**

| Target             |        `lint`        |        `audit`        | `audit` (interactive) |
| ------------------ | :------------------: | :-------------------: | :-------------------: |
| Normal app repo    |   ✓ (marked refs)    | ✓ (instruction file)⁴ |    n/a (no skills)    |
| Claude Code plugin |          ✓           |           ✓           |           ✓           |
| Codex plugin/repo  | ✓ (harness-agnostic) |  ✓ (own files, TOML)  |  ✓ `--harness=codex`  |
| Marketplace (many) |       per-file       |     ✓ leaderboard     |    per-plugin only    |

⁴ On a plain repo `audit` reports the detected instruction file (`CLAUDE.md` /
`AGENTS.md`, spec-managed vs hand-written) but no plugin surface. Reference
_verification_ of that file is `lint`'s job (and needs marks, inline,
frontmatter, or a spec, and plain prose isn't auto-parsed).

The executing checks are **state-safe by consent**: a plain `audit` runs none of
them (a deterministic read), so it's safe on any repo, even one wired to prod. On
opt-in, live MCP starts servers own-repo only, and the trigger-rate stubs skill
bodies so no procedure runs, except the enforcement-gate check, which runs each
gate skill in full, and the prompt says so. (The safety battery, which executes arbitrary hooks
is not here. It's a `testbud` testing capability you invoke explicitly.)

Use `audit` to see where you are. Wire `lint` into CI to keep it from regressing. Which `lint` findings are errors, with and without `init`: [the list](cli.md#which-lint-findings-fail-the-build).

## From prose to enforced: the rule map (experimental)

> **Off by default.** The rule map is one of the experimental sections, which don't change your grade (see [Experimental rules](configuration.md#experimental-rules)), so a plain `audit` does not print it and `audit --json` has no `ruleRouting` field. Turn it on the same way as the other experimental rules: `--preset=experimental` for one run, `"extends": "testbud:experimental"` for the repository, or one experimental rule in `rules`. It never counts toward the score. Its "⚙ custom" lane means "no off-the-shelf lint rule matched", **not** "this rule is unenforced", a hand-written hook can enforce it.
>
> **Experimental / preview.** The rule map is a **heuristic, precision-first** read, genuinely useful, but it **won't catch every rule**, so treat it as a preview, not a settled report. That's why it sits low in the terminal + HTML report and is badged _experimental_. The reference checks (files / scripts / symbols) and the [validation rules](rules/README.md) are the settled, deterministic gates.

`testbud audit` reads the prose rules in your instruction file and **maps** each one to how it could be enforced. This is a **read-only, deterministic** step, no model runs, nothing executes, and it's identical on every machine. It sorts your rules into these lanes (a fifth, ☰ **agent-note**, marks an agent instruction like "read X first" that isn't a code rule at all):

| Lane                  | Meaning                                                                                                                                             | The honest next step (opt-in)                                                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ✓ **Enforceable now** | matches an off-the-shelf linter rule (ESLint or Pylint), and the map shows whether it's already on, one line away, or **documented but turned off** | enable it in your lint config (one line), or ask your agent to run the **`strengthen`** skill                                                                                                                           |
| ⛓ **Hook**            | an action a linter can't see (`git push`, "run tests before commit")                                                                                | author a [compiled hook](compiled-hooks.md), then `testbud compile` wires it into your settings                                                                                                                         |
| ⚙ **Custom rule**     | no off-the-shelf rule fits, but a **custom one CAN** enforce it ("wrap API calls in a retry", "validate the input schema"), doable, not a dead end  | an **experimental** rule-**synthesis** step (not yet generally available) writes + gates a custom rule from codebase context, abstaining rather than shipping a checker it can't prove sound. Opt-in and never auto-run |
| ✎ **Judgment call**   | genuinely undecidable, no checker can decide it ("keep it readable", "write idiomatic code")                                                        | stays prose                                                                                                                                                                                                             |

**How sure is it? Three tiers, shown separately, nothing is silently dropped.** Because detection is precision-first, `audit` doesn't force every bullet into a lane. It reports three sets:

- **Confident**: cleared the precision bar. These get a lane in the table above.
- **Possible (review)**: rule-ish, but below the bar. A review list, so a declarative rule the confident tier misses (e.g. "Every function must have a docstring") is still surfaced for you to promote or ignore, not lost.
- **Skipped**: decided _not_ a rule, each with a one-word reason (setup step / description / index entry / no norm signal), so a wrong drop is eyeball-able.

The terminal shows the counts + a precision-first caveat. `audit --json` carries all three sets in full for a machine reader.

**Which linters, and what about a project with several?** The Enforceable-now lane matches against **two linters today: ESLint (JS/TS) and Pylint (Python)**. For both it reads your **live** rule set, installed **plugins** included, and tells a rule that's on from one you documented but left **off**.

A project can use **several linters at once** (a monorepo with JS _and_ Python). testbud enumerates each linter it finds and **merges them into one map**, tagging every matched rule with its linter, so you see `eslint:no-floating-promises` ✓ on right next to `pylint:invalid-name` ⛔ off, never an ambiguous match, and nothing is dropped for being "the other language".

If no off-the-shelf rule fits, the **custom-rule** lane can synthesize a checker for **both** JS/TS (an ESLint rule) and Python (an ast-grep rule), gated so it abstains rather than ship a checker it can't prove sound. Ruff and more linters are on the roadmap. Everything the map still can't match gets a lane, hook or judgment call, so nothing is silently dropped.

> **Two different "which linters?" answers, don't conflate them.** The **rule map** (this feature) _suggests_ how prose could be enforced, and routes to **2** linters (ESLint, Pylint). Separately, [`enforce("eslint/no-console")`](spec-format.md#enforceref-why-options), the reference-verification engine, _verifies_ a rule **you already named** exists and is enabled, across **11** linters (ESLint, Stylelint, Ruff, Clippy, Pylint, RuboCop, Cedar, detekt, ktlint, Checkstyle, golangci-lint). The map is discovery. `enforce()` is verification.

**What runs a model is always a skill _you_ invoke**, on your own subscription, behind consent. `audit` maps and reports. It never rewrites your config, compiles a rule, or calls a model on its own. Installing testbud does **not** start compiling anything.

> **"Compile" means one thing here.** `testbud compile` builds your `CLAUDE.md` and hooks from typed sources, it is unrelated to the rule map above. The map's **custom-rule** lane hands off to a _synthesis_ skill, never to `testbud compile`.

## Flags

| Flag                                                                            | Does                                                                                                                                                                                     |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[dir...]`                                                                      | what to audit. Defaults to `.`. Local paths only: a path that does not exist exits `2`                                                                                                   |
| `--format=text\|json\|md`                                                       | what stdout carries: the terminal report (default), the JSON report, or Markdown                                                                                                         |
| `--json`, `--md`                                                                | aliases for `--format=json` and `--format=md`. Asking for two formats exits `2`                                                                                                          |
| `--format=md --compare[=<ref>]`                                                 | the PR-comment section, with each ring's change against a base (bare: your default branch, or the PR base in CI)                                                                         |
| `--no-html`                                                                     | do not write the HTML report                                                                                                                                                             |
| `--no-json`                                                                     | do not write `testbud-report.json`                                                                                                                                                       |
| `--out=<dir>`                                                                   | write both report files to `<dir>` instead of `.testbud/report/` (that folder is yours to ignore or commit)                                                                              |
| `--no-open`                                                                     | do not open a browser, for the HTML report or the live one                                                                                                                               |
| `--serve` / `--no-serve`                                                        | start (or never offer) the **live** report: a loopback-only server whose buttons run `testbud init` for you. Your own repo only. At a terminal with surfaces to adopt, `audit` offers it |
| `--single`                                                                      | audit a root that holds many plugins as **one** harness, instead of ranking its members                                                                                                  |
| `--harness=<name>`                                                              | override harness detection (`claude-code`, `codex`)                                                                                                                                      |
| `--preset=<name>`                                                               | add `recommended` or `experimental` rules for this run. Experimental findings print in a separate, ungraded block                                                                        |
| `--no-interactive`, `--yes`                                                     | ask nothing: no executing checks, no offer of the live report. `--serve` still starts it                                                                                                 |
| `--capability-diff=<before>` (`--fail-on-widen`)                                | did this version widen what your agents can do? See [capability diff](cli.md#capability-diff-audit-after---capability-diffbefore)                                                        |
| `--prompts=<file>`, `--model=`, `--concurrency=`, `--min-prompts=`, `--trials=` | tune the skill trigger-rate check, used only when it runs. `--prompts` is a curated set (skill name → `{ prompts, irrelevant }`). The last three apply only with it                      |

### More than one directory

Two or more directories, or one directory holding a `marketplace.json` with
members on disk, switch `audit` to a **leaderboard**: one health score and grade
per plugin, ranked. `--md` prints it as a Markdown table, `--json` as a
`kind: "leaderboard"` report. A leaderboard writes no report files and runs no
executing checks. `--single` turns it off for one root.

```bash
npx testbud audit ./plugins/*/          # rank every plugin
npx testbud audit ./marketplace --single  # one report for the root itself
```

## The JSON contract

`--json` and `testbud-report.json` carry the same versioned report. The HTML
report and the PR comment render from it, never the other way round.

- **`meta.schemaVersion`** is `8` today. It changes only on a breaking change;
  new fields are added within a version, so gate on it and ignore fields you do
  not know.
- **`meta.kind`** says which shape you got: `audit` (one directory), `leaderboard`
  (several), or `marketplace` (a marketplace with no members on disk).
- **`meta.harnesses`** lists every harness the directory was read under, in name
  order: its `name`, the `basis` (why it was read) and `read`, the counts of what
  it read. Each fix in `recommendations` and each finding in `findings` and
  `ungraded` carries `harnesses`, the names it holds for, and `contextCost` has
  one entry per harness.
- **`findings`** lists each graded rule with what it found: the `path` to edit,
  the `line` when known, the `subject` and the `message`. One with a `price` is
  what `score` counts. One without costs nothing.
- **`notCounted`** lists the rules that cost points and that your config leaves
  out: the `rule`, `how` (`off`, or `overridden` for some files) and how many
  `findings` would have cost points. It is absent when there is none.
- **`notCountedThere`** is the same list on a `leaderboard` row, for the ranked
  directory's own config. The ranking counts them: it scores every directory at
  the default settings.
- An `audit` report holds `score` (the overall, the grade and the six rings),
  `verdict` (the sentence, `pointsToNextGrade`, `fixesToNextGrade` and each fix's
  `pointsIfFixed`), `recommendations` (the fixes) and `inventory` (what the
  harness ships). Optional blocks, such as `contextCost`, `ungraded` and
  `adoptable`, appear only when they have content.
- **`coverage`** says how much of the repo the report covers: `checked`, how many
  agent files were read, and `skipped`, each file that was not, with its `reason`
  (`unsupported-tool` with the `tool`, `unread-folder` or `unreadable`). An
  `unread-folder` file carries `unknownFolder` when testbud does not know which
  agent reads that folder.
- **`setups`** lists [every setup](#a-repository-with-more-than-one-setup) of the
  directory named. `project` is the directory itself. `others` has each other
  folder once, with its `dir`, the `harnesses` that read it and its `origins`:
  `listed` (with `by`, the marketplace file), `enabled` (with `by`, the settings
  file, and the plugin's `id`) or `nested` (agent files of its own).
  `unresolved` lists the plugins that are named and not in the repository, each
  with `id`, `by` and `why`: `remote-source`, `outside-repository`,
  `unknown-marketplace`, `no-such-plugin` or `folder-missing`. It is absent when
  you name several directories.
- **`projectSetup`** is on a `leaderboard` report when the project has agent
  files the ranking leaves out: its `dir`, and the `command` that audits it.
- **`notLoaded`** lists each skill, agent and command a harness finds and leaves
  out: its `surface`, `path`, `why` and `harnesses`, and an `id` when one file
  holds several. It is absent when there is none.
- **`score.grade` and `score.overall` are `null`** when testbud has nothing to
  check: no loadable surface, or a plugin that ships only LSP servers.
  `score.notScored.kind` says why: `"no-surface"` (nothing loads),
  `"lsp-only"` or `"unverified-instructions"` (an instruction file alone, with no
  reference testbud can verify). `score.empty` is `true` only when the whole
  repository has no agent files. When its folders have some and its root has
  none, `score.notScored.elsewhere` is `true`. A repo with nothing to check is not scored, never graded F.
- A graded ring's `score` is 100 minus its own findings' cost, never capped;
  `deadSurface: true` marks a ring holding a finding that caps the grade, and
  `score.cap` (`summed`, `at`) appears only when that cap lowered the overall.
- **`meta.generatedAt`** is set in the written file only, so the copy embedded
  in the HTML stays byte-identical between runs.

## Exit codes

See [CLI reference → Exit codes](cli.md#exit-codes): `audit` exits `0` on any grade, `1` only with `--fail-on-widen` when the capability diff widened, and `2` when it could not do what you asked.

## See also

- [CLI reference → `audit`](cli.md#audit-dir), the always-loaded context
  block, the rule inventory and the PR-comment summary in detail.
- [Commands & how they relate](cli.md#how-the-commands-relate), `audit` next
  to `lint`, `test`, `eval` and `init`.
- [GitHub Action](github-action.md), `lint` as the CI gate, and the audit grade
  in PR comments.
- [Configuration](configuration.md#audit), the `audit` key.
- [Safety](safety.md), what testbud runs, where, and what leaves your machine.
