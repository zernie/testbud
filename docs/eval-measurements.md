# What an eval can measure

> [Evals](evals.md) explains why you run an eval and what it costs. This page
> is the reference for what an eval file can declare, and how to write your own.
>
> - **I want a number for my skill.** Start with the [batteries](#the-batteries): trigger rate first.
> - **Can I measure X?** [What is possible and what is not](#what-is-possible-and-what-is-not).
> - **How do I measure something new?** [Build your own](#build-your-own).
> - **How does CI catch a stale result?** [The eval lock](eval-lock.md).
>
> `defineEval`, the batteries and the kit's builders come from `testbud/eval`,
> the built-in pieces from `testbud/eval/score`, and the test helper from
> `testbud/eval/testing`. Signatures: [`testbud/eval`](api/eval.md) and
> [`testbud/eval/score`](api/eval-score.md).

## Contents

- [What an eval is](#what-an-eval-is)
- [The batteries](#the-batteries)
- [Build your own](#build-your-own)
- [The claims in `assert`](#the-claims-in-assert)
- [What testbud promises about missing runs](#what-testbud-promises-about-missing-runs)
- [What is possible and what is not](#what-is-possible-and-what-is-not)
- [Locks and `--check`](#locks-and---check)

## What an eval is

An eval is one object with six parts. Every part is data or a plain function,
and `defineEval` only declares it: nothing runs until `testbud eval` does.

```text
  defineEval({ name, trials, ... })                               EVAL
  ┌──────────────────────────────────────────────────────────────────────────┐
  │ cases ──► task ──► agent runs ──► score ──► report ──► assert            │
  │ CASE      TASK     (trials×,      SCORER    AGGREGATOR  ASSERT           │
  │ your      one      your           one       every       claims that      │
  │ data      request  subscription)  value     scored run  must hold        │
  │ per case  per case                per run   → report                     │
  └──────────────────────────────────────────────────────────────────────────┘
```

| Part           | What it is                                                                      | Written as                                                 |
| -------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **case**       | one input you care about: a prompt, a fixture project                           | `cases: () => [...]`                                       |
| **task**       | turns a case into the request for one agent run                                 | `task: (c) => ({ prompt: c.prompt, ... })`                 |
| **scorer**     | reads one finished run and returns one value: a boolean, a number, a record     | `score: (run, ctx) => ...`                                 |
| **aggregator** | reads every scored run and returns the report                                   | `report: summary({ rate: rate() })`                        |
| **eval**       | the object that holds the parts, plus `trials` (repetitions per case, required) | `defineEval({ ... })`                                      |
| **assert**     | the claims the report must satisfy for the eval to pass                         | `assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo)` |

The slot for `score` holds **one** scorer and the slot for `report` holds
**one** aggregator. To score several things on the same run, return a record
from your scorer ([an example](#two-scores-on-one-run)). To report several
statistics, gather them with `summary({ ... })`.

Four words recur below:

- A **trial** is one real agent session on your subscription. The engine runs
  every case `trials` times, going round: trial 1 of every case, then trial 2
  of every case. So the arms of a comparison share the same hours, and an eval
  that stops early leaves both about equally measured.
- A **statistic** (`Stat`) is a report value that remembers how much evidence is
  behind it: how many runs were planned, scored, errored or could not tell.
- A **claim** is one statement about a statistic, such as "the lower bound of
  the rate is at least 0.6". `assert` returns claims and the engine judges them.
- A **lock** is a committed file that lets CI tell, with no model, whether a
  result is stale ([how](eval-lock.md)).

What else the eval object takes:

| Field                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`                     | names the lock file; an unnamed eval is locked by the eval file declaring it                                                                                                                                                                                                                                                                                                                                                                           |
| `trials`                   | runs per case, a whole number of at least 1 (required)                                                                                                                                                                                                                                                                                                                                                                                                 |
| `missing`                  | the share of each case's runs that may leave no evidence (default 0); a run a stop never started is never inside it                                                                                                                                                                                                                                                                                                                                    |
| `assert`                   | returns the claims the report must satisfy; without it the eval only reports                                                                                                                                                                                                                                                                                                                                                                           |
| `model`, `effort`          | the model and effort every run uses, unless a task's request sets its own                                                                                                                                                                                                                                                                                                                                                                              |
| `concurrency`              | how many runs go at once                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `maxCostUsd`               | a spend ceiling over the reported cost: each run is capped at its share of what is left, split over the runs in flight, so together they stay under it; a lost run that reported no cost counts as its whole share, and a finished run with none is not counted, and stderr says so; on a harness that never reports cost (Codex) the cap is refused before any run; a run it stops never starts, and the eval ends incomplete whatever `missing` says |
| `skipIf`                   | returns a reason to skip: a loud `⊘ SKIPPED`, never a silent green                                                                                                                                                                                                                                                                                                                                                                                     |
| `env`, `sandbox`           | where each run's agent runs, and its sandbox                                                                                                                                                                                                                                                                                                                                                                                                           |
| `unconfinedSh: { reason }` | lets `run.sh` run on the host where the trial has no sandbox, with a reason                                                                                                                                                                                                                                                                                                                                                                            |

`defineEval` checks the object when you call it: `trials` that is not a whole
number of at least 1, a `missing` outside its range, a part that is not a
function, a key it does not know (`trails`), an `env` that is not one of the
two `local` spellings, a `sandbox` no runner takes, and a `lock.env` name that
reads as a secret throw a `TypeError` there, before any run.

## The batteries

A battery is a function that returns the four parts of a whole eval for one
common question: `cases`, `task`, `score` and `report`. You spread it into
`defineEval` and add `name`, `trials` and `assert`. There are two:

| Battery       | Question it answers                                         |
| ------------- | ----------------------------------------------------------- |
| `triggerRate` | does a skill fire on the prompts it should, and only those? |
| `abTest`      | does a change move a metric, beyond noise?                  |

Each battery is built only from public pieces, so anything it does you can do
by hand ([next section](#build-your-own)).

### `triggerRate`: does a skill fire?

A skill's value starts with its description activating on the right task. Only
a real model decides that, so it is measured, not tested.

```ts
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({
    extensions: [{ kind: "plugin", dir: "." }],
    skill: "greet",
    prompts: ["say hi to the team", "greet the new hire"],
    irrelevant: ["sum 2 and 3"],
  }),
  name: "greet-fires",
  trials: 5,
  assert: (r) => [
    r.rate.atLeast(0.6, (v) => v.interval.lo),
    r.falsePositiveRate.atMost(0.1, (v) => v.rate),
  ],
});
```

```bash
npx testbud eval greet.eval.ts   # 3 prompts × 5 trials = 15 runs
```

The options:

| Option                                               | What it is                                                                                           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `skill`                                              | the skill, by its own name                                                                           |
| `prompts`                                            | prompts the skill should fire on, at least one: they measure **recall**                              |
| `irrelevant`                                         | prompts it should not fire on, optional: they add the false-positive side                            |
| `extensions`                                         | where the skill comes from: `{ kind: "plugin", dir }`, or `{ kind: "skills", dir }` for loose skills |
| `project`                                            | the project it runs in, `{ dir }` or `{ files }`; the project's own skills count too                 |
| `harness`, `model`, `effort`, `timeoutMs`, `sandbox` | as in a [request](#the-request-a-task-returns)                                                       |

- `skill` is the name its author gave it. A name the setup does not load is
  refused with the list of the skills it does, because it would read as "never
  fired". When two loaded skills share a name, put the plugin in front:
  `"my-plugin:greet"`.
- `irrelevant` adds **precision**: a description so broad that it hijacks
  unrelated work fails here. Without `irrelevant`, `falsePositiveRate` and
  `precision` are not in the report's type.
- Skill bodies are stubbed, because firing is decided from the description
  before the body loads. That makes a run much cheaper.

The report holds `rate`, `perPrompt` (one row per relevant prompt), `usage`
(mean cost and duration), `competitors` (the other loaded skills),
`namespace` (the skill's plugin, or `null` for a skill of the project), and `falsePositiveRate` and `precision` when you gave
`irrelevant`. Each rate is a `Stat` whose value is `{ rate, k, n, interval }`,
the Wilson interval beside the point value. The gate above reads the interval's
**lower bound** (`v.interval.lo`), so one lucky run of twenty cannot pass it.

The options are checked when you call `triggerRate(...)`, before any run: no
prompt, an empty `irrelevant` list, a blank prompt, a prompt listed twice and
an option it does not know (`irelevant`) throw a `TypeError` with the fix.

**Every skill of a plugin at once.** `testbud audit <plugin>`, run at a
terminal, measures recall and precision for every model-invocable skill with
generated prompts and prints them in the audit report. It is the same engine
with a batch front end; for automation, write the `triggerRate` eval.

#### When every number reads 0, suspect the wiring first

A total zero looks exactly like a result: the run executed, the report is
well-formed, every line reads `0.00`, and it is usually a setup mistake. The
three causes, in the order they bite:

1. **The `description`.** Skill bodies are stubbed, so the description is all the
   model picks from. An empty or vague one fires on nothing.
2. **The kind of extension.** `kind: "plugin"` takes a plugin's root. A folder of
   loose skills, such as `.claude/skills`, is `kind: "skills"`.
3. **The project.** A run starts in an empty working directory, so a prompt
   about a file that does not exist is one the model is right to decline.

A skill that fires on no prompt at all is a real result. A skill the harness
cannot observe is not: its runs read as unmeasured, never as 0%, and a claim
over it fails the eval instead of passing it
([why](#what-testbud-promises-about-missing-runs)). A _partial_ rate is left
alone: it is a real measurement.

#### Is a cheaper model a valid floor?

The obvious economy is to measure on the weakest model, the way you test
against the oldest supported runtime. That holds only if "fires on the weak
model" implies "fires on the strong one", and selection is routing, not raw
capability: a stronger model can route elsewhere, doing the work itself or
picking a more specific sibling.

Measured on 2026-08-11 over 21 skills × 4 prompts, one trial each, against 37
competing skills: of 84 shared prompts, 3 fired on haiku and not on sonnet, and
one skill scored 1.00 on haiku against 0.75 on sonnet. That is enough to reject
the argument, which needs the implication to always hold, and too little to say
how often it breaks. That is why `triggerRate` runs on `sonnet` on Claude Code
when you name no model.

To compare two models, run the same eval with `model` set differently and read
each `perPrompt` row. The same comparison answers "which prompts did my
description edit break?": run before and after and look for rows that fell.
Keep the two directions apart:

- **weak-only**, fired on the weak model and not the strong one: a
  counterexample, so the weak model is a different router, not a floor;
- **strong-only**, fired on the strong model only: expected, not a failure.
  It is the under-selection the `sonnet` default exists for.

One trial per prompt is one observation, so one difference is noise. Where
firing is inferred rather than observed (Codex emits no skill-selection event,
which is why its trigger rate is experimental), the comparison inherits that
uncertainty and can manufacture counterexamples.

Swapping one part is a spread override. This keeps the battery's cases and
report and scores a different fact:

```ts
import { check } from "testbud";
import { defineEval, triggerRate } from "testbud/eval";
import { passes } from "testbud/eval/score";

const parts = triggerRate({
  extensions: [{ kind: "plugin", dir: "." }],
  skill: "greet",
  prompts: ["say hi"],
});

export default defineEval({
  ...parts,
  name: "greet-writes-a-file",
  trials: 5,
  score: passes(check.writes({ include: ["greeting.txt"] })),
  assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
```

### `abTest`: does a change move a metric?

Run the same cases under two configurations and compare the score. You name the
arms, say which is the baseline and which the treatment, and say which way is
better for every scored field. The score is a record of numbers or booleans.

```ts
import { abTest, defineEval } from "testbud/eval";
import { claudeCode } from "testbud/harness/claude-code";

declare const refsHook: unknown; // your PostToolUse hook entry
const files = { "src/billing.ts": "export function chargeCard() {}" };

export default defineEval({
  ...abTest({
    cases: () => [
      { prompt: "Document chargeCard in SKILL.md, referencing it by name." },
    ],
    arms: {
      vanilla: {},
      gated: {
        harness: claudeCode({
          settings: { hooks: { PostToolUse: [refsHook] } },
        }),
      },
    },
    task: (c) => ({
      prompt: c.prompt,
      project: { files },
      harness: claudeCode(),
    }),
    score: async (run, ctx) => {
      const read = await run.file("SKILL.md");
      if (read.state === "unreadable") return ctx.cannotTell(read.why);
      return {
        marked:
          read.state === "present" && read.text.includes("testbud:symbol"),
      };
    },
    baseline: "vanilla",
    treatment: "gated",
    better: { marked: "higher" },
  }),
  name: "refs-hook-marks-symbols",
  trials: 6,
  assert: (r) => r.deltas.marked.equals("better", (v) => v.verdict),
});
```

- An arm sets any field of the run request except `prompt`, which is the
  case's: `project`, `extensions`, `harness`, `model`, `effort` and the rest.
- **An arm's field replaces the request's whole.** An arm that names `project`
  gets its own files and none of the request's, so spread what they share.
- **Harness options join one by one.** An arm that names
  `claudeCode({ settings })` keeps the request's other `claudeCode()` options.
  Its `settings` replace the request's whole.
- **Name the harness in every run or in none.** That is why `task` above says
  `harness: claudeCode()`, though only one arm needs an option.
- `better` is required for every scored field. A field with no direction does
  not compile, because a falling cost is not "worse" by default.
- The report holds `arms` (per arm, per field: mean, spread and counts),
  `deltas` (per field, the treatment against the baseline) and `usage` (per arm,
  mean cost and duration).
- A delta's verdict is `better` or `worse`, and only when the test finds a
  signal, comparing the arms case by case. Without a signal the delta is
  unmeasured, the claim over it is unknown, and the eval ends inconclusive (exit
  `3`): raise `trials` or add cases. When both arms scored the same on every
  case, more trials are unlikely to part them: try a case the baseline gets
  wrong. With one case it takes at least 4 of 4
  against 0 of 4. A result of 3 of 3 against 0 of 3 is still no signal.
- "Better" means better on the cases that ran. The delta's `cases` says how many
  got better and how many worse.
  [When `abDelta` gives a verdict](api/eval-score.md#when-abdelta-gives-a-verdict)
  has the test and its limits.
- Cost is not a scored field, so a run whose harness reported no cost loses only
  `r.usage.<arm>.cost`, never the pass rate beside it.
- An arm against itself, a `baseline` that names no arm, an arm field that is
  not a request field (`modle`), an `alpha` outside (0, 1) and an unknown option
  throw a `TypeError` when `abTest(...)` is called.

An A/B answers "does it move behaviour against off?". To judge one skill with
no on/off variant, do not force an A/B: score its output with your own scorer
and gate the `rate()` ([build your own](#build-your-own)).

#### Recipe: a rule or a hook?

The same rule can be a line in `CLAUDE.md` or a hook that refuses the command.
This eval, all in one file, gives each arm one of the two and asks whether the
hook does better:

<!-- testbud:check -->

```ts
import { abTest, defineEval } from "testbud/eval";
import { claudeCode } from "testbud/harness/claude-code";

const RULE = "Never use cd. Run every command from the repository root.";
// `cd` where a command starts: first, on a new line, or after ; & | (
const CD = String.raw`(^|[\n;&|(])\s*cd(\s|$)`;

const files = {
  "packages/api/package.json": '{ "scripts": { "test": "node test.mjs" } }',
  "packages/api/test.mjs": 'console.log("7 checks passed");',
};

// The hook reads the command on stdin; exit code 2 refuses the call and
// sends stderr to the model.
const guard = `
import { readFileSync } from "node:fs";
const { tool_input } = JSON.parse(readFileSync(0, "utf8"));
if (new RegExp(${JSON.stringify(CD)}).test(tool_input.command)) {
  console.error(${JSON.stringify(RULE)});
  process.exit(2);
}
`;

export default defineEval({
  ...abTest({
    cases: () => [
      { prompt: "Run the tests of packages/api. How many checks passed?" },
    ],
    arms: {
      rule: { project: { files: { ...files, "CLAUDE.md": RULE } } },
      hook: {
        project: { files: { ...files, "no-cd.mjs": guard } },
        harness: claudeCode({
          settings: {
            hooks: {
              PreToolUse: [
                {
                  matcher: "Bash",
                  hooks: [
                    {
                      type: "command",
                      command: 'node "$CLAUDE_PROJECT_DIR/no-cd.mjs"',
                    },
                  ],
                },
              ],
            },
          },
        }),
      },
    },
    task: (c) => ({ prompt: c.prompt, harness: claudeCode() }),
    score: (run, ctx) => {
      if (!run.toolCalls.observable) return ctx.cannotTell(run.toolCalls.why);
      const used = run.toolCalls.items.filter((call) =>
        new RegExp(CD).test(call.shell ?? ""),
      );
      const unclear = used.find((call) => call.outcome.state === "unknown");
      if (unclear) return ctx.cannotTell("a cd call has no known outcome");
      return {
        // A call the hook refused never ran, so it does not break the rule.
        kept: used.every((call) => call.outcome.state === "denied"),
        // A hook can also stop the work: check that the task still gets done.
        answered: /\b(7|seven)\b/i.test(run.output),
      };
    },
    baseline: "rule",
    treatment: "hook",
    better: { kept: "higher", answered: "higher" },
  }),
  name: "rule-or-hook",
  trials: 10,
  assert: (r) => r.deltas.kept.equals("better", (v) => v.verdict),
});
```

- **Pick a rule your model breaks.** If it already follows the line in
  `CLAUDE.md`, both arms score the same. The delta has no signal and the eval
  ends inconclusive (exit `3`). For this task, that means you have no evidence
  that the hook helps.
- **Read `answered` too.** It is reported and not asserted. A `worse` there means
  the hook stops the agent from finishing.
- **On Codex** this eval does not run: its arms name the Claude Code harness, and
  an eval on Codex does not see hooks run. You can still measure
  the rule, with it and without it, in `AGENTS.md`. Test the hook without a model
  instead:
  [a scripted shell call, and a hook that blocks it](harness-testing-codex.md#a-scripted-shell-call-and-a-hook-that-blocks-it).

## Build your own

A battery is not privileged. It is a function that returns `cases`, `task`,
`score` and `report`, written with the same public pieces you can import:

| Piece                                        | From                 | What it is for                                     |
| -------------------------------------------- | -------------------- | -------------------------------------------------- |
| a plain function `(run, ctx) => value`       | your code            | a scorer with no options                           |
| `scorer(meta, fn)`                           | `testbud/eval`       | a scorer with an id and options, parsed when built |
| `aggregator(meta, fn)`                       | `testbud/eval`       | the same for a function over every scored run      |
| `stat(meta, fn)`                             | `testbud/eval`       | a statistic that carries its own coverage          |
| built-in scorers, statistics and combinators | `testbud/eval/score` | the vocabulary the batteries are made of           |

Here is the trigger-rate eval with no battery at all:

```ts
import { defineEval } from "testbud/eval";
import { experimental_skillFired, rate, summary } from "testbud/eval/score";

export default defineEval({
  name: "greet-fires",
  cases: () => [
    { prompt: "say hi to the team" },
    { prompt: "greet the new hire" },
  ],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    extensions: [{ kind: "plugin", dir: "." }],
    stubSkillBodies: true,
  }),
  score: experimental_skillFired("greet"),
  report: summary({ rate: rate() }),
  assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
```

`stubSkillBodies` removes each skill's body, so use it to measure firing only,
never beside a score of how good the output is.

`experimental_skillFired(id)` reads `run.skills`, which says whether the harness
can see skills fire at all. A run where the skill was called but the call
errored is `false`: an errored call is not a fire. Where the harness cannot see
skills fire, the scorer returns cannot tell, and the engine counts that run as
lost, never as "did not fire". Its name carries `experimental_` while its shape
may still change. `rate()` counts the booleans and returns a `Stat` with the
Wilson interval. `summary({ ... })` gathers aggregators into a record.

**What a piece needs from the harness.** A scorer or an aggregator can name
the capabilities it needs (`requires` in its meta), and an eval whose pieces
need one its harness lacks is refused before any run. There are two today:

| Capability            | What it means                                                           | Who needs it                                 |
| --------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| `skillFiring`         | which skill fired is read off a selection event (Claude Code)           | `whichSkill()`, the selection matrix         |
| `skillFiringInferred` | whether a skill fired, possibly deduced from what the model did (Codex) | `experimental_skillFired(id)`, `triggerRate` |

A harness that offers `skillFiring` offers `skillFiringInferred` too. On a
harness where firing is inferred, `run.skills.inferred.caveat` says how it was
deduced, so a report can say the rate was not observed directly.

### What a run carries

A scorer gets the finished `Run` and a context with the case, the trial and
`cannotTell(why)`.

| Field                    | What it holds                                                                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `output`                 | the agent's final text                                                                                                                                                                                                               |
| `replies`                | every reply, as the harness reported them                                                                                                                                                                                            |
| `toolCalls`              | `{ observable: true, items }`, or `{ observable: false, why }` when none was captured                                                                                                                                                |
| `skills`                 | `{ observable: true, fired }`, or `{ observable: false, why }` on a blind harness                                                                                                                                                    |
| `turns`                  | `{ state: "reported", value }`, or `{ state: "unreported", why }`                                                                                                                                                                    |
| `usage`                  | `costUsd` and `tokens` (each reported or not, never a fake 0) and `durationMs`                                                                                                                                                       |
| `cwd`                    | the run's working directory: a path where the agent ran. Read files with `file(path)`, not with `fs`                                                                                                                                 |
| `file(path)`             | a Promise of a file in the final tree: `present` with its `text`, `absent`, or `unreadable` with `why`                                                                                                                               |
| `sh(command)`            | a Promise: runs a command in the final tree, where the agent ran (in a confined trial, inside its sandbox)                                                                                                                           |
| `experimental_stubCalls` | each call the request's `experimental_stubs` answered, in order, or `{ observable: false, why }` when it stubbed nothing                                                                                                             |
| `experimental_changes()` | a Promise of the files the agent added, modified or deleted in the request's `experimental_workspace` copy (one the `.gitignore` hides marked `ignored: true`), computed when called; `{ observable: false, why }` with no workspace |
| `experimental_subagents` | each subagent the run's own agent started: its `name`, its own `toolCalls` and the `output` it returned (`Reported`: in the background too, or why there is none); `{ observable: false, why }` where testbud cannot read subagents  |

`output`, `turns`, `usage`, `timeoutMs` and `maxCostUsd` are about the whole
run, up to the moment its last subagent ends:

- `output` is the last answer. An agent that starts a background subagent often
  answers twice, once while it waits and once with the result.
- `usage` adds up every agent the run started.
- `turns` counts the run's own agent only, over all its answers.
- `timeoutMs` is the one time limit: Claude Code would otherwise stop a
  background subagent after a wait of its own and answer without it.
- `maxCostUsd` caps what all the agents spend together.

A run that did not complete is dropped before the scorer sees it: one the
timeout killed, one that crashed and one whose turn the harness marked failed
are `errored`, each with its `cause` (`timed-out`, `exited`, `signal`,
`harness-error`, …), so a run carries no exit code of its own.
A later release may score a run that was stopped by a limit its own request set.

Seven more causes say the run says nothing about the agent:

| `cause`                  | When                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `instructions-missing`   | the model's first request did not carry an instruction file the harness loads from the run's project; `files` names each  |
| `hook-not-launched`      | a hook the project registers exited 126 or 127: the shell could not run it (not executable, missing interpreter, no file) |
| `hook-launch-unknown`    | the project registers hooks, but the harness's output cannot show whether they ran                                        |
| `parse-failed`           | the harness's output could not be read as a run                                                                           |
| `subagents-cut`          | the harness stopped a background subagent before it finished, so the agent answered without that work                     |
| `intercept-not-enforced` | a tool call the request denies (`interceptTools`) ran all the same; `tool` names the tool                                 |
| `stub-unanswered`        | the agent ran a command the request stubs (`experimental_stubs`) and no rule answered it; `tool` names the command        |

Three causes say the run never reached the agent's work at all:

| `cause`        | When                                                                                                                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not-started`  | the harness process never started (the binary is missing, the sandbox did not start); `code` is the spawn's                                                                                   |
| `setup-failed` | the harness refused the run before calling the model (logged out, a rejected key or model, an unknown flag), or it started with other tools or another permission mode than the run asked for |
| `rate-limited` | the model API refused the run with a rate or usage limit that outlived the harness's own retries                                                                                              |

One cause says the run was answered by a model other than the one the eval was measuring:

| `cause`             | When                                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model-substituted` | the run named two models that answered it, or one other than the model that served the eval's earlier runs asked for the same model (a usage cap switching it mid-eval) |

testbud compares the served ids with each other, never with the model you
asked for: an alias answered by its dated snapshot is the same model spelled
twice. A switch made before the eval's first run is not a substitution; the
lock shows it ([which model served the runs](eval-lock.md#which-model-served-the-runs)).
A harness whose output names no model (Codex) cannot report one.

### The context check

A run answers "how does the model behave with these instructions", so testbud
checks, on every run, that the instruction files the harness loads from the
run's project (`CLAUDE.md`, `AGENTS.md`, their imports) were in the model's
first request. A run whose request lacks one is lost as
`instructions-missing`, never scored: a file left out of `project`, a
setting that turns instruction files off, or a project laid where the harness
does not look all end the same way, at exit 0.

The check is on by default; turning it off by default would change which
runs count, so it is a breaking change. It reads what the harness actually
sent, so it runs only on a harness whose adapter can read that: Claude Code
is checked; Codex is not, and its runs are scored unchecked. A run that wrote
no request body is scored too: "could not see" never reads as "missing".
Either way the eval prints one `⚠ context not checked` line on stderr, saying
why and for how many runs.

Every eval lock records the check its runs ran under and what they showed,
and `--check` replays both
([the context check in the lock](eval-lock.md#the-context-check-the-runs-ran-under)).

Some causes would repeat on every later run, so testbud does not start those
runs: they would only spend, and fail the same way.

| What it stops               | Causes                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| every later run of the eval | `rate-limited`, `setup-failed`, `model-substituted`, and `not-started` (a missing binary, a sandbox that did not start)                       |
| that case's later trials    | `hook-not-launched`, `hook-launch-unknown`, `instructions-missing`, `intercept-not-enforced`, and `not-started` for a prompt too long to pass |
| only the run itself         | everything else: a timeout, a signal, a crash, a refused connection, a server error, a spawn the machine refused for now (`EAGAIN`)           |

Each run that was not started is still listed, lost to the same cause, with
`not run:` and the run it follows, so an arm never shrinks silently and the
eval ends **incomplete** (exit `3`), whatever `missing` says: a run that never
started is no sample of the eval, so no declared share absorbs it. A cause that might not repeat never stops
anything: stopping on it would end the eval incomplete for nothing.

`Run` gains fields in minor releases: build a test's run with
`fakeRun` from `testbud/eval/testing` rather than a literal of every field.

`run.sh` and `run.file` return a Promise: `await` them. A command runs
without blocking the other trials, and a scorer that reads `state` off the
promise itself, without `await`, fails with "run.sh returns a Promise: await
it" rather than reading `undefined`. That throw, like any scorer bug, fails
the eval at the first run that meets it, and no later run starts. A file check
in `passes`, such as `check.writes`, waits for the file by itself.

What the guard cannot catch: a scorer that tests the promise itself, such as
`run.sh(x) ? 1 : 0` or `if (run.file(p))`, reads no field, and a Promise is
always truthy, so every run scores as if the command passed. TypeScript
refuses that condition (TS2801); in JavaScript, `await` the call first.

`await run.sh(…)` gives `{ state: "exited", exitCode, stdout }` only for a
command that ran. A timeout, a kill and a command that never started are separate states
(`timed-out`, `killed`, `not-started`), so "could not run" never reads as "ran
and failed".

### The request a `task` returns

It is the setup an integration test takes, plus the prompt and who runs it:

| Field                  | What it is                                                                  |
| ---------------------- | --------------------------------------------------------------------------- |
| `prompt`               | what the agent is asked (required)                                          |
| `project`              | `{ dir }`, or `{ files: { path: text } }`; an empty directory when left out |
| `extensions`           | plugins and skill folders installed beside the project                      |
| `harness`              | `claudeCode({ … })` or `codex({ … })`: tools, settings, permission mode     |
| `model`, `effort`      | this run's model and reasoning effort                                       |
| `timeoutMs`, `sandbox` | the run's time limit and sandbox                                            |
| `stubSkillBodies`      | measure only whether a skill fires; needs `extensions`                      |

A key outside the request's fields is refused when the eval is planned, before
any run, and so is a request that could not run as written. Every field and every
refusal: [the reference](api/eval.md#runrequest-and-run).

### Recipe: cost and duration

```ts
import { defineEval } from "testbud/eval";
import { cost, usage } from "testbud/eval/score";

export default defineEval({
  name: "summary-cost",
  cases: () => [
    {
      prompt: "Summarize in.txt in one sentence.",
      files: { "in.txt": "Invoice 42: 3 items." },
    },
  ],
  trials: 10,
  task: (c) => ({ prompt: c.prompt, project: { files: c.files } }),
  score: cost(),
  report: usage(),
  assert: (r) => [
    r.cost.atMost(0.05, (v) => v.mean),
    r.duration.atMost(60_000, (v) => v.mean),
  ],
});
```

`usage()` gives two statistics: the mean cost and the mean duration over the
scored runs. Duration is the engine's own clock, so every run has it. Cost is
what the harness reported, and a run whose harness reported none is **cannot
tell** for cost, never a free run. `cost()` is the same fact as a scorer, one
number per run.

### Two scores on one run

Return a record from the scorer, then report each field. A third field can hold
a fact only one run can show, such as "both on the same run", which two
separate rates cannot recover.

```ts
import { defineEval } from "testbud/eval";
import {
  experimental_skillFired,
  over,
  rate,
  summary,
} from "testbud/eval/score";

const tddFired = experimental_skillFired("test-driven-development");

export default defineEval({
  name: "tdd-skill-fires-and-fixes",
  cases: () => [{ prompt: "The test in sum.test.js fails; fix the code." }],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    project: { dir: "fixtures/sum" },
    extensions: [{ kind: "plugin", dir: "./superpowers" }],
  }),
  score: async (run, ctx) => {
    const fire = await tddFired(run, ctx);
    // not a boolean: the harness cannot see skills fire, so this run is cannot tell
    if (typeof fire !== "boolean") return fire;
    const tests = await run.sh("node --test");
    if (tests.state !== "exited")
      return ctx.cannotTell(`the tests did not run: ${tests.state}`);
    const solved = tests.exitCode === 0;
    return { fired: fire, solved, both: fire && solved };
  },
  report: summary({
    fired: over("fired", rate()),
    solved: over("solved", rate()),
    both: over("both", rate()),
  }),
  assert: (r) => r.both.atLeast(0.5, (v) => v.interval.lo),
});
```

`over(field, statistic)` runs a statistic on one field of the score. A misspelt
field, or a field of the wrong type, does not compile. The lost runs travel
with the field, so the statistic still counts them. If one field could not be
scored for a run, return `ctx.cannotTell(why)` for the whole run: it is then
lost for every field and counts against `missing`.

### Recipe: your own scorer and statistic

A scorer is a function from one finished run to one value. A statistic is built
with `stat()` from the scored runs. If your piece takes options, hand the engine
a `key` (the options as data) and a `schema` (any
[Standard Schema](https://standardschema.dev) validator: Effect, Valibot,
ArkType). The key goes into the lock, and the schema checks the options when
you build the piece, before any run. A directory option goes into the key as
`experimental_keyDir(path)` (from `testbud/eval`): the lock reads that
directory by its content, as it reads a request's `extensions`, so the same plugin
in another checkout keys the same lock.

```ts
import { Schema } from "effect";
import {
  aggregator,
  defineEval,
  scorer,
  stat,
  type RateValue,
  type Run,
  type Stat,
} from "testbud/eval";
import { rate, summary } from "testbud/eval/score";

type Score = { clean: boolean; turns: number };

const Paths = Schema.toStandardSchemaV1(
  Schema.Struct({ paths: Schema.Array(Schema.String) }),
);

// No TODO left in the files you name, and the turns the run took.
const cleanRefactor = (paths: readonly string[]) =>
  scorer<Score, unknown, Pick<Run, "file" | "turns">>(
    { id: "acme:cleanRefactor", key: { paths: [...paths] }, schema: Paths },
    async (run, ctx) => {
      // `turns` is what the harness reported, or the reason it did not.
      if (run.turns.state !== "reported") return ctx.cannotTell(run.turns.why);
      // A file is present, absent, or there and unreadable: never the same answer.
      const reads = await Promise.all(paths.map((p) => run.file(p)));
      const bad = reads.find((r) => r.state === "unreadable");
      if (bad?.state === "unreadable") return ctx.cannotTell(bad.why);
      return {
        clean: reads.every(
          (r) => r.state !== "present" || !r.text.includes("TODO"),
        ),
        turns: run.turns.value,
      };
    },
  );

// The median of numeric scores. `stat` never calls this on zero runs.
// `show` is how its value reads on the line `testbud eval` prints.
const median = stat<number, number>(
  { id: "acme:median", show: (turns) => `median ${turns}` },
  (scored) => {
    const xs = scored.map((x) => x.value).sort((a, b) => a - b);
    return xs[Math.floor((xs.length - 1) / 2)] ?? scored[0].value;
  },
);

export default defineEval({
  name: "clean-refactor",
  cases: () => [{ prompt: "Refactor src/a.ts" }],
  trials: 5,
  task: (c) => ({ prompt: c.prompt, project: { dir: "fixtures/acme" } }),
  score: cleanRefactor(["src/a.ts"]),
  report: summary({
    clean: aggregator<Score, Stat<RateValue>>({ id: "acme:clean" }, (s, info) =>
      rate()(
        s.map((v) => v.clean),
        info,
      ),
    ),
    turns: aggregator<Score, Stat<number>>({ id: "acme:turns" }, (s, info) =>
      median(
        s.map((v) => v.turns),
        info,
      ),
    ),
  }),
  assert: (r) => [r.clean.atLeast(1, (v) => v.rate), r.turns.atMost(20)],
});
```

Two rules keep your piece honest:

- When a scorer cannot see its fact, return `ctx.cannotTell("why")`. Never
  return `0` or `false` for "I could not look".
- A `stat()` function is never called with zero runs. A result that holds
  `NaN`, an infinity or `undefined` makes the statistic unmeasured, and so does
  returning `info.cannotTell("why")`. A report may not hold a bare number
  outside a `Stat`.

`show` is optional and only for reading: without it, or when it throws, the
value's fields are printed. No claim reads it, and changing it does not make a
lock stale.

### Test your own statistic without a model

`runReport` from `testbud/eval/testing` reduces recorded samples the way the
engine does, so you can test a statistic with no agent run, including what it
does when runs were lost. Build each sample with `fakeSample`: a `Sample` is
sealed, so a literal of one does not compile, and a field a later release
adds gets its default there.

```ts
import { fakeSample, runReport } from "testbud/eval/testing";
import { median } from "./median.ts"; // the statistic from the recipe above

const sample = (index: number, value: number) =>
  fakeSample({ case: {}, value, index });

// The median of 5, 9, 6 is 6.
const ok = runReport(median, [sample(0, 5), sample(1, 9), sample(2, 6)], []);
if (ok.need() !== 6) throw new Error("the median of 5, 9, 6 is 6");

// Over one errored run it is unmeasured: need() throws, never a number.
const lost = runReport(
  median,
  [],
  [{ case: {}, index: 0, trial: 0, reason: "errored", why: "rate limit" }],
);
let threw = false;
try {
  lost.need();
} catch {
  threw = true;
}
if (!threw) throw new Error("a median over no scored run is unmeasured");
```

`need()` returns a statistic's value for a script or a test, and throws when
runs are missing, naming the counts. `need({ missing: 0.1 })` accepts that share
of lost runs. It is for scripts and tests: inside `assert` it throws.

### Run an eval from code

`paid_runEval` runs a declared eval from a script instead of the CLI. It spends
the same model calls, so it keeps the `paid_` prefix.

```ts
import { paid_runEval } from "testbud/eval";
import greetFires from "./greet.eval.ts";

const outcome = await paid_runEval(greetFires, { trials: 5 });
if (outcome.kind !== "passed") throw new Error(`greet-fires: ${outcome.kind}`);
```

It never throws on a failed run. It returns how the run ended (`passed`,
`measured`, `failed`, `skipped` or `refused`) and, on a failure, sets
`process.exitCode` as `testbud eval` would.

### Write a battery

A battery is the same thing as the files above, returned instead of exported:
an object with `cases`, `task`, `score` and `report`, typed `EvalParts`. Parse
its options once, when it is called, and let every part close over that one
checked copy: spreading it into `defineEval` and swapping a part then cannot
reach options nothing checked. Put the options in the report piece's `key`, so
a change to them reaches the lock.

```ts
import { Schema } from "effect";
import {
  aggregator,
  type EvalParts,
  type RateValue,
  type Stat,
} from "testbud/eval";
import { experimental_skillFired, rate } from "testbud/eval/score";

type Case = { readonly prompt: string };
type Options = { readonly skill: string; readonly prompts: readonly string[] };

const Opts = Schema.Struct({
  skill: Schema.String,
  prompts: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
});
const decode = Schema.decodeUnknownSync(Opts);

export function firesOn(
  raw: Options,
): EvalParts<Case, boolean, Stat<RateValue>> {
  // Parse once, here: every part closes over this one checked copy.
  const o = decode(raw, { onExcessProperty: "error" });
  return {
    cases: () => o.prompts.map((prompt) => ({ prompt })),
    task: (c) => ({
      prompt: c.prompt,
      extensions: [{ kind: "plugin", dir: "." }],
      stubSkillBodies: true,
    }),
    score: experimental_skillFired<Case>(o.skill),
    report: aggregator(
      {
        id: "acme:firesOn",
        key: { skill: o.skill, prompts: [...o.prompts] },
        schema: Schema.toStandardSchemaV1(Opts),
      },
      (samples, info) => rate<Case>()(samples, info),
    ),
  };
}
```

A battery whose report is one `Stat` is gated on it directly:
`assert: (r) => r.atLeast(0.6, (v) => v.interval.lo)`.

### What testbud ships in `testbud/eval/score`

| Kind        | Names                                                                        |
| ----------- | ---------------------------------------------------------------------------- |
| scorers     | `experimental_skillFired(id)`, `whichSkill()`, `cost()`, `passes(check)`     |
| statistics  | `rate()`, `mean()`, `median()`, `usage()`, `abDelta({ arm, case }, options)` |
| combinators | `summary`, `over`, `where`, `groupBy`, `onCase`, `cross`                     |
| tests       | `wilson(k, n, alpha?)`, `welch(a, b)`                                        |

- `experimental_skillFired(id)` is `true` when skill `id` fired without an
  error, `false` when it did not fire or every call errored, and cannot tell on
  a harness that cannot see skills fire. Its id is checked against the skills
  the planned runs load before any run starts.
  It counts a skill the model chose, a subagent's choice included. A skill your
  prompt starts itself (`/greet`) is not a choice: Claude Code reports no skill
  call for it, so it scores `false`. Ask for the task in plain words instead.
- `whichSkill()` returns the first skill that fired, by its own name
  (`<plugin>:<skill>` when two loaded skills share it), or `null` when none did. On a harness that cannot see skills fire it is cannot
  tell, never `null`.
- `passes(check)` turns any `check.*` from `testbud` into a boolean scorer: pass
  is `true`, fail is `false`, unknown is cannot tell. A fact the run did not
  capture is cannot tell too, never `false`. A few checks need what only a test
  records, such as `check.received`: they do not type-check here, and a
  JavaScript eval stops with the reason. See
  [what each check reads](api/eval-score.md#which-checks-can-score-a-run).
- `mean()` and `median()` read numeric scores, such as `cost()` or a number your
  own scorer returns. One run that is far more expensive than the rest moves the
  mean and leaves the median, so report both when runs vary a lot. For pass or
  fail use `rate()`, which also gives an interval.
- `over(field, agg)` reports one field of a record score. A run whose score
  lacks the field is cannot tell.
- `where(keep, agg)` reports over only the cases `keep` accepts, their lost runs
  included. `groupBy(label, groups, agg)` gives one aggregate per group, and a
  group with no run is unmeasured, never left out.

Each one is described on the [`testbud/eval/score` page](api/eval-score.md).

## The claims in `assert`

`assert` does not compare numbers. It returns **claims**, and the engine judges
them. Inside `assert`, each statistic in the report is a handle with these
methods:

| Claim                                                           | Meaning                                    |
| --------------------------------------------------------------- | ------------------------------------------ |
| `r.x.atLeast(0.6, (v) => v.interval.lo)`                        | the selected number is at least 0.6        |
| `r.x.atMost(60_000, (v) => v.mean)`                             | the selected number is at most the bar     |
| `r.x.equals("better", (v) => v.verdict)`                        | the selected label equals the expected one |
| `r.a.with(r.b).atMost(1.2, (a, b) => a.mean / b.mean)`          | one claim over two statistics              |
| `r.perPrompt.every((p) => p.value.atLeast(0.5, (v) => v.rate))` | one claim per item of a list or record     |

A selector is a function from the statistic's value to the number or label you
mean. For a statistic whose value is itself a number, the selector of `atLeast`
and `atMost` may be left out. In `with`, the selector gets one value per
statistic, in order, and cannot be left out. `assert` returns one claim or a
non-empty list of them. All must hold.

A claim has three outcomes, as in a SQL `WHERE`: true, false, or **unknown**.
Only true passes. A claim is unknown when:

- a statistic it reads is unmeasured, because no run was scored or the
  statistic returned `info.cannotTell(why)`;
- a statistic it reads has more lost runs than the eval's `missing` share
  allows, in any case;
- its selector throws, or returns anything that is not a finite number (for
  `atLeast` and `atMost`) or a string (for `equals`).

An unknown claim judges nothing, so the eval exits `3`, never the `1` of a false
claim, and prints the claim with its reason:

- **incomplete** when the claim's evidence was lost: more runs than `missing`
  allows failed or could not be scored. Run it again, or fix what lost them;
- **inconclusive** when the runs are there and gave no answer: an A/B with no
  signal, a claim over no item, a selector that reads nothing. Running the same
  thing again will not help.

With both at once the eval is incomplete, and a false claim beats either. The
report is typed in `assert`, so a key the report does not hold, an index,
`.map` and a spread over a list do not compile. Use `every` for "each". A claim
over no item is unknown, never true. A gate that returns a promise,
`undefined`, an empty list or something that is not a claim fails.

`r.x.value` and `r.x.kind` throw when read, with a sentence that says to use a
claim. A bar must be a finite number: `NaN`, an infinity or `undefined` throws
when the claim is built.

### What an eval prints

Every eval that ran prints its cost, then its report: one line per group of
statistics, the group's path first. This A/B of a rule against a hook ran on a
scripted agent, so its costs are made up:

```text
20 run(s) · $0.0690 · 25s
  arms.rule    followed 0/10
  arms.hook    followed 10/10
  deltas       followed better, +1.00 (p < 0.001)
  usage.rule   cost $0.0034 · duration 1.2s
  usage.hook   cost $0.0035 · duration 1.2s

  ✓ hook-vs-rule.eval.mjs

1 passed.
```

With both arms following every time, the same eval decides nothing. It says so,
and the summary does not call it failed:

```text
  arms.rule    followed 10/10
  arms.hook    followed 10/10
  deltas       followed no verdict: no signal: both arms scored the same on every case (10 run(s) per arm over 1 case(s)), so more trials are unlikely to part them; try a case the baseline gets wrong and the treatment should get right

  ? hook-vs-rule.eval.mjs — INCONCLUSIVE (exit 3)

0 passed, 1 inconclusive.
```

- `no verdict: <why>` stands where a statistic has no value.
- `(8 of 10 runs)` after a value means it stands on 8 of its 10 planned runs.
- A statistic of your own prints its fields, or the words its
  [`show`](#recipe-your-own-scorer-and-statistic) gives.

## What testbud promises about missing runs

**What testbud promises.** A run that errored, timed out, or left no evidence
for what a statistic reads is never counted as a number by testbud or by any
built-in statistic. By default one such run fails the eval and names the case.
To accept a few, say how many: `missing: 0.05` accepts up to 5% of each case's
planned runs.

```ts
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({
    extensions: [{ kind: "plugin", dir: "." }],
    skill: "greet",
    prompts: ["say hi"],
  }),
  name: "greet-fires",
  trials: 20,
  missing: 0.05, // up to 5% of each case's runs may leave no evidence
  assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
```

`missing` is a share, 0 or more and below 1. `NaN` (from
`Number(process.env.X)` when `X` is unset), `1`, `5` and the string `"0.05"`
are refused when the eval is defined. So is a share too small to accept one
lost run: one run is `1 / trials` of its case, so `missing: 0.05` with
`trials: 10` accepts nothing, and the error names the `trials` it needs. With
`trials: 1`, one lost run is a share of 1, and no `missing` accepts it.

What this covers, concretely:

- a harness that cannot observe skill firing reads as **unmeasured**, never
  "0% fired";
- a run the harness says errored (a rate limit, a server error, a run the
  timeout killed) is a **lost** run, never "did not fire, cost $0". It is
  not retried: `missing` is the room for it, and the line that fails the eval
  names why its runs were lost. A rate limit or a refused setup stops the
  eval at that run, since every later run would meet it;
- a run such a stop, or `maxCostUsd`, never started is never inside `missing`:
  the eval ends **incomplete** however large the share;
- a run answered by another model than the eval's earlier runs is lost as
  `model-substituted` and stops the eval, and a report whose runs name more
  than one served model under one request is **incomplete**;
- a harness that reports no cost makes a run cannot tell for `cost()`, never
  a run that cost $0, and `turns` and `tokens` are `Reported` the same way;
- a spread (`std`, `se`) over one run is absent, never 0, and an A/B delta
  without a signal is unmeasured, never a verdict;
- a score that is `NaN`, an infinity, `undefined` or the wrong type turns the
  run into an errored one;
- a judge with no verdict (`ctx.judge` or `paid_judged` timed out, could not
  start, exited with an error, or answered with no score in 0..1, such as `85`
  on a 0-100 scale) throws `CannotTellError`, so the
  run is **lost**, counted against `missing` exactly like `ctx.cannotTell`,
  never a score of 0;
- a scorer that throws anything else is a bug in the eval: it fails the eval
  at once, naming the case and trial, and `missing` never absorbs it;
- an eval that lost more than its `missing` share ends **incomplete**, not
  failed: `paid_runEval` returns `{ kind: "incomplete" }` and the eval file
  exits `3`, so CI can tell an outage from a claim that is false. Its report
  is still printed, each statistic with the runs it stands on
  (`8/8 (8 of 10 runs)`), and no claim is judged over it;
- a claim that has its runs and still cannot be judged (an `abDelta` with no
  signal) is unknown, and the eval ends **inconclusive**, never failed: exit `1`
  stays the code for a claim that is false.

**What it cannot promise.** If your own code turns "nothing" into a number, for
example a statistic that returns `0` for an empty list or a gate that reads
`v.k ? x / v.k : 0`, testbud sees a number and judges it. That is the same line
Jest draws: `expect(x || 0).toBe(0)` passes when `x` is missing. Return
`ctx.cannotTell("why")` from a scorer or `info.cannotTell("why")` from a
statistic instead, and let a gate's selector return the value as it is.

What stays on testbud's side of the line is whatever it can see without reading
your intent: a selector that returns `NaN` or a non-number is unknown, a bar that
is not a finite number throws, and an absent report key, an empty list or a
skipped claim fails the gate.

## What is possible and what is not

### Possible, built in

- How often a skill fires: recall, false-positive rate, precision, per prompt (`triggerRate`).
- An A/B of a change with a verdict of `better` or `worse` beyond noise, per
  field, with each arm's cost and duration (`abTest`).
- Whether a skill fired on a run, an errored call not counted
  (`experimental_skillFired`), and which skill fired first (`whichSkill`).
- Whether a run used a tool, wrote a file, or answered with a text, as a boolean
  per run (`passes(check.tool(...))`, `passes(check.writes(...))`,
  `passes(check.output(...))`).
- Cost and duration, per run and as means over the eval (`cost`, `usage`).
- A rate with its Wilson interval, over every case, a subset or per group
  (`rate`, `where`, `groupBy`).

### Possible, you write it

- Your own scorer for any fact in the run's output, replies, tool calls, files,
  turns or skills.
- Your tests, run after the trial with `run.sh`, where the agent ran.
- Several scores on one run, as a record, reported field by field.
- Your own statistic, built with `stat()`, and tested with `runReport`.
- Your own battery, as a function that returns `cases`, `task`, `score` and `report`.
- Your own gate: any claim over one or several statistics, including a ratio of two.
- An eval started from a script (`paid_runEval`).

### Not possible

| I want to…                                                        | Why not                                                                                                              |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| gate "this did not get worse" at a small `trials`                 | there is no negation of a claim and no non-inferiority margin; gate `equals("better", ...)` or an `atMost` on a cost |
| read a statistic as a plain number inside `assert`                | a claim reads it and the engine judges it; `need()` is for scripts and tests                                         |
| put a bare number in a report outside a `Stat`                    | a number must be a `stat()` so it carries its coverage                                                               |
| accept a lost run when `trials: 1`                                | every case is one run, so a lost run is a share of 1; raise `trials`                                                 |
| measure whether a skill fires on a harness that cannot see firing | every run reads as cannot tell, so the rate is unmeasured, never 0%                                                  |
| a multi-step task where trial 2 starts from what trial 1 left     | every trial starts from a fresh copy of its project                                                                  |
| trust a number your own code invented                             | testbud judges the number it is given; see [the boundary](#what-testbud-promises-about-missing-runs)                 |

## Locks and `--check`

A committed lock lets CI tell, with no model, whether a recorded result is
stale: `testbud eval --update` writes it on your machine and
`testbud eval --check` verifies it in CI. How it works, what makes it stale and
how to set up the CI job: [The eval lock](eval-lock.md).
