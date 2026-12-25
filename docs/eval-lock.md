# The eval lock: keep eval results fresh in CI

> [Evals](evals.md) is the guide to running an eval, and
> [What an eval can measure](eval-measurements.md) is the reference for what it
> declares. This page is the lock: the committed file that lets CI check an
> eval's result with no model.

Real-model evals run on your machine, never in CI. That leaves one classic bug:
you tweak a skill, forget to re-run the eval, and ship stale numbers. The
**lock** catches it. It is a small committed file,
`.testbud/eval-locks/<name>.lock.json`, that holds a hash of the eval's inputs,
the model and the recorded report. CI checks it with no model, no login, no API
key and no `claude` binary. The lock is named by the eval's `name`, or else by
the eval file that declares it. In a file with
[several evals](#several-evals-in-one-file), each has a lock of its own.

You mostly won't touch it by hand. The `test-harness` skill records the lock
when it runs an eval, and once a lock is committed, testbud's `post-edit` hook
reminds the agent to refresh it after it edits a `SKILL.md` or an eval file. The
reminder never blocks the edit. The whole loop:

```
  YOU / the test-harness skill            CI  (no model, no key)
  ────────────────────────────            ─────────────────────
  run the eval  ─────────────┐
                             ▼
            testbud eval --update           testbud eval --check
            writes the lock file  ──commit──►  re-hashes the inputs
            (.testbud/eval-locks/)                    │
                                          same inputs? ├─ yes ─► ✅ pass (replays)
                                                       └─ no ──► ❌ "stale, re-run --update"
```

| Command                 | Runs where   | Needs a model?    | Does                                                   |
| ----------------------- | ------------ | ----------------- | ------------------------------------------------------ |
| `testbud eval --update` | your machine | ✅ yes (your sub) | records the result to a committed lock                 |
| `testbud eval --check`  | CI           | ❌ no             | verifies the committed result still matches the inputs |

It is the `npm ci` / `cargo-insta` pattern. You review the committed diff:
`recall: 0.90 → 0.65` is the quality gate.

The lock proves your saved numbers match your current inputs, not that they
reflect today's model. Re-run `--update` when you want fresh numbers.

## What replays and what goes stale

`--check` judges your current `assert` against the recorded statistics. These
replay with no model call:

- **a changed bar in `assert`.** Edit the bar inside `defineEval({ … })`: a
  threshold kept in a constant or another module is code the lock tracks, so
  changing it is stale;
- the trial count;
- a new `claude` version.

These make the lock stale, so `--check` fails until you run `--update`:

- the skill, plugin or project files the eval loads, by content. That is the
  copy a run loads: a file git ignores counts only when `includeIgnored` names
  it, so a local build does not make the lock stale in CI;
- a case, a prompt, the `task`, the harness and its options, the checks, and a
  piece's options. A
  piece's `key` is how its options reach the lock: put every option your piece
  reads into it, and a directory as `experimental_keyDir(path)`, which the lock
  reads by content (a plain path string is text, so another checkout is
  stale);
- a value on the definition that steers a run: `model`, `effort`, `maxCostUsd`,
  `env`, `sandbox`, `unconfinedSh`, a request's `timeoutMs`;
- the eval file itself (except its `assert` and `skipIf`), the code it imports
  and the files its code reads ([what is tracked](#what-the-lock-tracks-besides-the-spec));
- the [context check](#the-context-check-the-runs-ran-under) the runs ran
  under;
- an environment variable you name in `lock: { env: ["MY_VAR"] }`. If `task` or
  `score` reads one, name it there so a changed value is stale rather than
  replayed. A name that reads as a secret (`…_KEY`, `…_TOKEN`, `…_SECRET`,
  `…_PASSWORD`) is refused: the lock stores a hash of the value, and a short
  value can be guessed from it.

A value the lock cannot hash is refused before the first run, naming where it
is: `NaN` and `Infinity`, a `Map`, `Set`, `Date` or other class instance, a
value that contains itself, and a value that reads differently each time (a
getter, a clock).

**A testbud upgrade makes a lock stale only in a major version.** What testbud
itself hashes, such as a harness's run defaults and a battery's default model, does
not change in a minor one.

An eval file with no committed lock fails `--check` too. So does a lock an older
testbud recorded in a format this one does not read: it is never replayed, and
the message says to run `testbud eval --update`.

## Several evals in one file

A file can [export several evals under keys](evals.md#several-evals-in-one-file).
Each has its own lock, in a folder named after the file:

```
evals/skills.eval.ts::greet  →  .testbud/eval-locks/evals/skills.eval.ts/greet.lock.json
evals/skills.eval.ts::wave   →  .testbud/eval-locks/evals/skills.eval.ts/wave.lock.json
```

- **Editing one eval leaves the others fresh.** A lock covers the eval's own
  expression and every constant, function and import it uses. What two evals
  share makes both stale.
- **When testbud cannot tell what an eval uses**, such as a file that builds its
  evals in a loop, the lock covers the whole file, so any edit is stale.
- **`--update` on the file runs every eval in it again.** Name one to pay for one:
  `testbud eval evals/skills.eval.ts::greet --update`.
- ⚠️ **Moving a file's only eval into an object buys its runs again.** Its lock has a new
  path, so there is no result to replay. Renaming a key does the same.
- **An eval with [`targets`](evals.md#one-eval-on-several-harnesses-or-models) has
  one lock per target**: `greet.claude.lock.json` and `greet.codex.lock.json`, in
  the file's folder. In a file with one eval, the target follows the eval's own
  lock name: `<name>.claude.lock.json`.
- **A lock whose eval is gone is reported**: delete the file, or restore the eval.

## What a lock holds

You review the lock as a diff, so it holds the report and one row per run:

| In a row            | What it is                                                  |
| ------------------- | ----------------------------------------------------------- |
| `case`, `caseIndex` | a hash of the case, and its position                        |
| `arm`, `trial`      | the arm, in an `abTest`, and which trial                    |
| `value`             | what `score` returned, or in its place why the run was lost |
| `usage`             | that run's cost, duration, tokens and turns                 |

**A row holds no free text**: no prompt, no reply, no file. A string your `score`
returns is kept only when it is a short label. Any other is stored as a hash.

⚠️ **A hash does not hide a short case.** Someone who can read the lock can guess
a case such as `"yes"` and compare hashes. Do not put a secret in a case.

## Run it in CI

```bash
npx testbud eval <file> --update   # your machine: run the eval, record the lock, commit it
npx testbud eval --check           # CI: re-hash the inputs, replay the gate
```

In the [GitHub Action](github-action.md#check-eval-results-arent-stale-no-model)
it is `command: eval-check`. `--check` fails until you commit your first lock,
because there is nothing to verify before that. `testbud init` scaffolds the job
as `npx testbud eval --check --min=0`, so a repository with no eval file yet
stays green, and the first eval file turns it red until its lock is committed.
To refresh a lock, run `--update` again on your machine and commit the new one.

## The context check the runs ran under

Every run is checked for the instruction files the harness loads from its
project ([the context check](eval-measurements.md#the-context-check)).

The lock records the check its runs ran under: whether the check was on,
and whether the harness could check. A lock recorded under another one (on a
harness that has since gained or lost the check) is stale at `--check`.

It also records what the runs showed: how many carried their
instruction files, how many expected none, and how many could not be checked,
and why. `--check` prints the same `⚠ context not checked` line the recording
printed, so runs that were never checked are never replayed as checked ones.

## Which model served the runs

The lock records which model answered the runs, one entry per model the eval
asked for: the model the harness named, and how many runs named it. It is an
output of the runs, so it is never hashed: a different served model never makes
a lock stale.

```
$ npx testbud eval --update
eval lock "greet-fires": which model served the runs:
  requested "sonnet" → served claude-sonnet-5-5
  served model moved under "sonnet": claude-sonnet-5-4 → claude-sonnet-5-5
```

- `--update` prints that line for each requested model, and a `moved` line
  when the served model differs from the lock it replaces, so the diff you
  review says the numbers came from another model.
- `--check` prints the line when the served model is spelled unlike the
  request, such as an alias answered by its dated snapshot, or a usage cap
  that switched the model before the eval's first run. It informs and never
  fails.
- A model that changes **during** the eval is a lost run
  ([`model-substituted`](eval-measurements.md#what-a-run-carries)) and
  stops it. A report whose runs name two served models under one request is
  incomplete and writes no lock.
- A harness that names no model (Codex) records "no reported model" with why.

## What the lock tracks besides the spec

`testbud eval --update` also records what the eval's own code depends on, so
`--check` goes stale when any of it changes, not only the skill and prompts:

| Tracked input                         | What counts                                                                                                                                          | Stale on `--check` when                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **The eval file**                     | its bytes, except the `assert` and `skipIf` of `defineEval({ … })`; in a file of several evals, [the part this one uses](#several-evals-in-one-file) | any other edit, a comment included                         |
| **Code it imports**                   | every module the eval file reaches, your own files and packages, and how each import resolved                                                        | a file's bytes change, or an import now resolves elsewhere |
| **Files its code reads**              | files in the repository that the eval's code read, opened, checked or copied while it ran                                                            | a file's bytes change, or it is gone                       |
| **Files its code looked for**         | a file the eval's code read, `stat`-ed or `existsSync`-ed and found absent (an `override.json`)                                                      | the file appears                                           |
| **Imports that failed**               | an optional `import` or `require` in a `try` that did not resolve when recorded                                                                      | it resolves                                                |
| **Environment variables you declare** | the names in `lock: { env: ["THRESHOLD"] }` on the eval spec, by a hash of their value                                                               | a value changes, set or unset included                     |

**How an import is checked.** The lock records each import as the importing
file, the specifier and the file it resolved to. A package is named by name and
version, never by its path. `--check` resolves each import again, from where
the importing file is now, the way Node does. So these all go stale: a package
hoisted or nested differently, a new nearer `node_modules`, and an edit to an
`imports`, `exports` or `main` field, or to a tsconfig path an import used
(a TypeScript eval run through `tsx`).

**Where keys start.** Keys are paths from the top of the git repository, so a
file in a sibling folder of a monorepo is tracked, and a checkout at another
path, a pnpm layout or another Node version replays the same lock. An import by
absolute path or `file:` URL is stored from the same root, so no path of your
machine lands in the lock. Outside git,
keys start at the nearest folder with a `package.json`. Record and check the
lock the same way: a lock recorded inside git and checked outside it goes stale.

What it does not lock, and says so:

- ⚠️ **An environment variable your code reads but does not declare.** A change
  to it still replays. Every `--update` and `--check` prints its name.
  Declare it in `lock.env` to lock it. Never declare a secret: a hash of a short
  value can be guessed.
- ⚠️ **The whole environment, passed on.** A spread of `process.env`, or a child
  process started with it, does not count as reading each variable, so the
  machine's variable names never reach the lock. `--update` notes it once.
- ⚠️ **A file git ignores** (a `.env`, say) is read but not tracked, so its
  contents never reach a committed lock. `--update` names it. So is a file git
  cannot answer for, such as one inside a submodule: it stays out of the lock
  rather than risk an ignored file's hash getting in.
- ⚠️ **A file outside the repository** is read but not tracked: it has no key
  that holds on another machine. `--update` names it.

What it cannot see at all:

- **Reads from a child process, a worker or native code.**
- **A directory listing**: which names a directory holds is not tracked, so a
  new file a glob would pick up does not make the lock stale. A `stat` of a
  directory tracks only that it is one.
- **Code deep in a call chain.** A read counts as the eval's when the eval's
  code is within the 40 innermost stack frames.
- **A `require` that only a custom loader hook resolves.** `--check` resolves
  a `require` with Node's own resolver, so such an import reads as stale.

**Which `fs` calls count.** Every function `node:fs` and `node:fs/promises`
export is either recorded as a read of the path it is given or left out for
one of these reasons. A test fails when Node adds a function on neither list.

- Recorded: `readFile`, `createReadStream`, `openAsBlob`, `open` with a read
  flag, `existsSync`, `exists`, `access`, `stat`, `lstat`, `realpath`,
  `readlink`, and the source of `copyFile` and `cp` (each file under a copied
  folder), in their `Sync` and promise forms.
- Writes, which are not inputs: `appendFile`, `appendFileSync`, `chmod`,
  `chmodSync`, `chown`, `chownSync`, `createWriteStream`, `lchmod`, `lchmodSync`, `lchown`,
  `lchownSync`, `link`, `linkSync`, `lutimes`, `lutimesSync`, `mkdir`,
  `mkdirSync`, `mkdtemp`, `mkdtempSync`, `rename`, `renameSync`, `rm`,
  `rmSync`, `rmdir`, `rmdirSync`, `symlink`, `symlinkSync`, `truncate`,
  `truncateSync`, `unlink`, `unlinkSync`, `utimes`, `utimesSync`, `writeFile`,
  `writeFileSync`, and `open` with a write flag.
- Calls on an open file descriptor, whose `open` is recorded: `close`,
  `closeSync`, `fchmod`, `fchmodSync`, `fchown`, `fchownSync`, `fdatasync`,
  `fdatasyncSync`, `fstat`, `fstatSync`, `fsync`, `fsyncSync`, `ftruncate`,
  `ftruncateSync`, `futimes`, `futimesSync`, `read`, `readSync`, `readv`,
  `readvSync`, `write`, `writeSync`, `writev`, `writevSync`.
- Directory listings, see above: `glob`, `globSync`, `opendir`, `opendirSync`,
  `readdir`, `readdirSync`.
- Watchers, which read nothing: `watch`, `watchFile`, `unwatchFile`.
- File-system totals, not a file: `statfs`, `statfsSync`.
- Classes and an internal helper, not calls on a path: `Dir`, `Dirent`,
  `FileReadStream`, `FileWriteStream`, `ReadStream`, `Stats`, `WriteStream`,
  `_toUnixTimestamp`.

Two ways a lock goes stale without a real change, both toward re-running, never
toward a wrong replay:

- An `assert` defined outside the `defineEval({ … })` call (passed in as
  `assert,` or by a spread) is not cut out of the eval file, so an edit to it
  reads as a change.
- `--check` must run under `testbud eval`, which starts each eval with Node's
  `--experimental-import-meta-resolve`. Under another runner `--check` reports
  the lock as stale and names `testbud eval --check` as the fix.

`--update` outside `testbud eval` refuses to overwrite a lock that tracks
these inputs, before the first model call, rather than replace it with one
that tracks nothing.

`--update` needs Node 22.15 or newer, which can report every module an eval
imports. On Node 22.12 to 22.14 it refuses before the first model call, naming
the version. A lock recorded outside `testbud eval`, by a script that calls
`paid_runEval`, tracks none of this: it still replays, with a note on every
`--check` saying an edit to the eval's code would not be caught until the next
`testbud eval --update`.

## Two files, two different jobs

An eval leaves up to two artifacts behind, and they are easy to confuse.

| Artifact                     | What question does it answer?                            | Where                                  | Who writes it           | Committed?                           |
| ---------------------------- | -------------------------------------------------------- | -------------------------------------- | ----------------------- | ------------------------------------ |
| **Ledger** (flight recorder) | "what did my harness actually do, locally, over time?"   | `.testbud/runs.jsonl`                  | every run               | ❌ local only, testbud ignores it    |
| **Lock**                     | "do my committed numbers still match my current inputs?" | `.testbud/eval-locks/<name>.lock.json` | `testbud eval --update` | ✅ **yes, this is the one CI reads** |

**The lock is the only one that leaves your machine.** Run a hundred evals and
commit no lock, and CI can verify nothing: the ledger is gitignored by design,
testbud keeps it in `.testbud/.gitignore` itself, so there is nothing to add to
yours. `testbud audit` says so out loud when it finds eval runs in the ledger and
no committed lock.

The lock's key leaves out the harness binary's version on purpose: CI pins one
`claude` version and your laptop has another, so folding that in would fail
`--check` on every PR without any input having changed.

**How the agent gets reminded** is a hook that injects the nudge as
`additionalContext` (Claude Code and Codex both honor it). On Codex the edit nudge
is silent today, because `apply_patch` carries no file path
([every Codex gap](harnesses.md#every-known-gap-on-codex)). See the per-harness guides:
[Claude Code](harness-testing-claude-code.md#keeping-eval-results-fresh--the-nudge-claude-code)
· [Codex](harness-testing-codex.md#keeping-eval-results-fresh--the-nudge-codex).
