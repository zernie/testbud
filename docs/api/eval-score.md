# `testbud/eval/score` and `testbud/eval/testing`

The pieces an eval scores its runs with, and the kit to test them without a
model run.

**For:** anyone writing or reading an eval's scoring: which skill fired, what a
run cost, how often a check passed, whether a change moved a metric.

Nothing here runs a model or spends money, except `paid_judged`, which asks a
model to grade each run's reply. Everything else reads runs that already
happened.

## Why a statistic can say "cannot tell"

A run can leave no evidence for a fact: the harness reported no cost, the
adapter cannot see which skill fired, the run errored. Counting such a run as
`0` or as a miss would invent a number, and a gate would then pass or fail on
it. So every piece here keeps the gap visible:

- a scorer returns **cannot tell** for a run with no evidence, and the engine
  counts that run as lost, never as a value;
- a statistic is a `Stat`: it always carries its **coverage** (how many planned
  runs were scored, errored, cannot tell or excluded), and over no scored run
  it is **unmeasured**, never `0`;
- you read a `Stat`'s value with `stat.need()`, which throws when runs are
  missing, or with `stat.need({ missing: 0.1 })` to accept a share of missing
  runs by name. Reading `stat.value` throws with that advice.

## What is in `testbud/eval/score`

| Kind       | Name                              | What it gives                                                                                                                                                        |
| ---------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| scorer     | `experimental_skillFired(id)`     | whether skill `id` fired without an error (an errored call is `false`, and so is a skill the prompt starts with `/name`); cannot tell where firing is not observable |
| scorer     | `whichSkill()`                    | the first skill that fired, by its own name, `null` when none did; cannot tell where firing is not observable                                                        |
| scorer     | `cost()`                          | the run's reported cost in USD; cannot tell when the harness reported none                                                                                           |
| scorer     | `passes(check)`                   | a check as a boolean: pass is `true`, fail is `false`, unknown is cannot tell ([which checks](#which-checks-can-score-a-run))                                        |
| scorer     | `paid_judged(rubric, opts?)`      | whether a model judges the run's reply to meet `rubric`, or cannot tell when the judge gives no verdict. Spends money                                                |
| statistic  | `rate()`                          | the share of `true` scores, with its Wilson interval                                                                                                                 |
| statistic  | `mean()`                          | the mean of numeric scores                                                                                                                                           |
| statistic  | `median()`                        | the median of numeric scores: the typical run, which one very slow or expensive run does not move                                                                    |
| statistic  | `abDelta({ arm, case }, options)` | where a treatment arm stands against a baseline arm, case by case, only when the test finds a signal                                                                 |
| statistic  | `usage()`                         | mean cost and mean duration over the scored runs, each its own `Stat`                                                                                                |
| combinator | `summary({ ... })`                | several statistics under your names, as one report record                                                                                                            |
| combinator | `over(field, stat)`               | a statistic over one field of a record score; a run whose score lacks the field is cannot tell                                                                       |
| combinator | `where(keep, stat)`               | a statistic over only the cases `keep` accepts                                                                                                                       |
| combinator | `groupBy(label, groups, stat)`    | one statistic per group; a group with no run is unmeasured, never left out                                                                                           |
| combinator | `onCase(scorer, f)`               | a scorer re-keyed onto a wider case (an A/B wraps each case with its arm)                                                                                            |
| combinator | `cross(cases, variants)`          | every case once per variant: an A/B is this                                                                                                                          |
| test       | `wilson(k, n, alpha?)`            | the Wilson score interval for `k` successes in `n` trials                                                                                                            |
| test       | `welch(a, b)`                     | Welch's t-test between two samples (at least 2 values each, not all equal on both sides)                                                                             |

### Which checks can score a run

`passes` takes the checks a test uses, so one rule can hold in both. Each check
reads the facts below. When the run did not capture a fact, the answer is
cannot tell, so a gap never counts as a miss.

| Check                                   | Reads                                 | On an eval's run                                                                                      |
| --------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `check.tool`, `check.toolSequence`      | the tool calls                        | works                                                                                                 |
| `check.onlyTools`                       | the tool calls                        | works; a subagent's calls are in the list too                                                         |
| `check.runs`                            | the shell commands in the tool calls  | works                                                                                                 |
| `check.mcp`                             | the tool calls                        | works                                                                                                 |
| `check.skill`                           | the skills that fired                 | works where the harness reports firing                                                                |
| `check.output`                          | the final answer                      | works; with `eachReply` it reads every reply                                                          |
| `check.turns`                           | the number of turns                   | works; with `matching` it reads every reply                                                           |
| `check.writes({ include, none })`       | the files at those exact paths        | works; a file that is there but cannot be read is cannot tell                                         |
| `check.subagent`                        | the subagents and their tool calls    | works; a nested check on what a subagent's record lacks (turns, files, cost) is cannot tell           |
| `check.cost`, `check.tokens`            | the reported usage                    | works                                                                                                 |
| `check.latency`                         | the run's duration                    | works; the duration is always measured                                                                |
| `check.experimental_agentResult`        | the final answer                      | works                                                                                                 |
| `check(name, fn)`                       | whatever `fn` reads                   | works when `fn` answers at once; one that returns a Promise stops the eval, so write a scorer instead |
| `check.hook`                            | the hook events                       | always cannot tell: an eval's run records no hook event                                               |
| `check.received`                        | the requests the model received       | refused: a real model's requests are not recorded. Use `runHarnessTest`                               |
| `check.delivered`                       | one hook run                          | refused. Use `runHook`                                                                                |
| `check.egress`                          | the connections a hook or script made | refused. Use `runHook` or `runScript`                                                                 |
| `check.writes` with `only`, or a RegExp | the full list of written files        | refused: an eval's run looks up a path, it has no list. Use exact paths, or `runHook` or `runScript`  |

A refused check is a type error in `passes`. In a JavaScript eval `passes` throws
when you build the scorer, before any run, with the reason and where the check
does work.

Harnesses report different facts. Codex reports no turn count, no cost in USD
and no subagent or per-reply record, so `check.turns`, `check.cost`,
`check.subagent` and `eachReply` are cannot tell there.

### When `abDelta` gives a verdict

Its options are `AbDeltaOptions`: the `baseline` and `treatment` arms, which direction is `better`, and the significance level `alpha` (0.05 when omitted). What each run scores for it is a `Score`: a number, or a boolean counted as 1 or 0. The check `passes` takes has the type `PassCheck`, the shape of any `check.*` from `testbud`; its `eval` answers a `PassVerdict` (pass, fail, or cannot tell with the reason), directly or through a Promise when it reads the run's files or shell. A verdict may gain a fourth kind in a minor release, so give a `switch` over `score` a `default`.

Its first argument, `AbDeltaBy`, says how runs are matched: `arm` names a case's
arm, and `case` names what both arms ran. `abTest` fills in both. Over your own
`cross` cases it is `{ arm: (c) => c.arm, case: (c) => c.caseIndex }`; when the
arms ran one thing only, `case` is a constant (`() => "all"`).

`abDelta` answers `"better"` or `"worse"` only when the two arms differ beyond
noise; otherwise it is cannot tell. It compares the arms inside each case, so an
easy case and a hard one do not blur the difference. The question it asks is the
same for pass/fail and for numbers: if the arm labels were swapped at random
inside every case, how often would the arms end up this far apart? Below `alpha`
is a verdict. The same scores always give the same answer.

Up to 10,000 such swaps, every one is counted. Above that, pass/fail scores are
still counted exactly, and `p` for numbers is estimated from 9,999 swaps drawn
in a fixed order: near 0.05 it can be off by a few thousandths. (Pass/fail over
cases with very unlike trial counts is estimated too, when counting would take
too long.)

| Cases  | Fewest trials per arm that can give a verdict at 0.05 |
| ------ | ----------------------------------------------------- |
| 1      | 4                                                     |
| 2      | 3                                                     |
| 3 to 5 | 2                                                     |
| 6+     | 1                                                     |

That is the least it takes when the arms differ on every run. A smaller effect
needs more.

The value holds both arm means, `delta`, the p-value `p`, and `cases` (an
`AbCases`): how many cases got better, worse, stayed the same, or were
`unpaired` (an arm, or both, lost every run of the case).

What a verdict does not say:

- **It is about the cases you ran.** "Better" can hide cases that got worse, so
  read `cases` before you expect the same on other tasks.
- **Each scored field is its own test.** With five fields and no real
  difference, about one eval in seven shows a verdict somewhere. Decide which
  field you gate on before you run.
- **A much more erratic arm raises false alarms.** When one arm's numbers vary
  far more than the other's, or a few runs cost many times the rest, a verdict
  on a number can come up by chance more often than `alpha` says.

`better` is required (`"higher"` or `"lower"`): a cost that falls is an
improvement only because you say so. Its options are checked when you build it:
an arm compared with itself, an `alpha` outside (0, 1) or an option it does not
know throws a `TypeError` at once, not after a paid run. Coverage is counted per
arm, so a loss in one arm cannot hide in the pooled count. When an arm lost runs
of a case, the case compares equally many runs of each arm, the earliest trials
first.

### When a model grades the reply: `paid_judged`

Use `paid_judged` when "good" can only be said in words: "lists the steps in
order", "refuses politely". A fact a run records (a tool call, a file, a skill)
is a free check with `passes(check.*)` instead.

```ts
import { defineEval } from "testbud/eval";
import { paid_judged, rate, summary } from "testbud/eval/score";

export default defineEval({
  cases: () => [{ q: "how do I rotate a key?" }],
  trials: 5,
  maxCostUsd: 2,
  task: (c) => ({ prompt: c.q }),
  score: paid_judged("lists the steps in order", { threshold: 0.7 }),
  report: summary({ ordered: rate() }),
});
```

Its options are `JudgedOptions`: `threshold`, the score in [0, 1] a reply needs
to pass (0.5 when omitted), and `model`, the judge's model (the harness's
default when omitted). A blank rubric or model, or a threshold outside [0, 1],
throws when you build it.

What one judgement costs and where it runs:

- **one judge turn per scored run**, on the eval's own harness, placed like its
  runs (a throwaway home, a scrubbed environment, the sandbox), with no tool
  approved. The files of the eval's `env.home` are left out, so instructions
  under test never grade their own run; with `inherit: "all"` the judge reads
  your real home, as the runs do;
- **billed and capped**: the printed cost line includes it. In code the bill
  keeps it apart: `totalCostUsd` is the runs, `judgeCostUsd` is the judge. Add
  the two for the whole cost. It counts against `maxCostUsd`, and each turn is
  capped at its share of what is left before it starts;
- **cannot tell, never 0**, when the judge gives no verdict: it timed out, its
  reply had no score, or the budget was already spent;
- **refused before any run** on a harness that picks its own tools (Codex), since
  a judge turn there cannot run with no tool approved.

The rubric, the threshold and the model are part of the eval's lock: change any
of them and `--check` asks for a new recording instead of replaying verdicts
given against the old ones.

Your own scorer can grade the same way with `ctx.judge({ output, rubric })`: it
returns the verdict (`score`, `pass`, `reason`) and has the same cost, cap and
cannot-tell rules. It throws on a harness that cannot run a judge.

## Test a statistic without a model run

`runReport` from `testbud/eval/testing` reduces recorded runs through a
statistic, or a whole report, exactly as the engine does:

```ts
import { rate } from "testbud/eval/score";
import { runReport } from "testbud/eval/testing";

const usage = {
  costUsd: { state: "reported", value: 0.01 },
  durationMs: 1200,
  tokens: { state: "unreported", harness: "recorded", why: "not reported" },
  cacheTokens: {
    state: "unreported",
    harness: "recorded",
    why: "not reported",
  },
} as const;

const solved = runReport(
  rate(),
  [
    { case: {}, index: 0, trial: 0, value: true, usage },
    { case: {}, index: 1, trial: 0, value: false, usage },
  ],
  [
    {
      case: {},
      index: 2,
      trial: 0,
      reason: "errored",
      cause: { kind: "harness-error" },
      why: "rate limit",
    },
  ],
);

solved.need(); // throws: 1 of 3 planned runs left no evidence
solved.need({ missing: 0.34 }).rate; // 0.5
```

A score that is `NaN`, `Infinity` or `undefined` becomes an errored run, as it
does in the engine. A bare number or boolean in a report, outside a `Stat`,
throws: it would carry no coverage beside it.

## Test a scorer, `cases` and `task`

`fakeRun(partial)` is a finished run in which nothing happened (no reply, no
tool call, no skill fired, every usage fact unreported, no file), with the
fields you give instead. A `Run` is sealed, so a literal of one does not
compile: `Run` gains fields in minor releases, and `fakeRun` gives each a
default.
Its argument type is `FakeRunInput`: any `Run` field, with `output` as a
plain string. `fakeContext(case)` is the context a scorer gets beside the
run; its `ctx.judge` throws, so a unit test never calls a model, unless you
pass a judge stub as `fakeContext(case, trial, { judge })` (a
`FakeContextStubs`). And `fakeIo({ plugin, skills, projectSkills, files })` (a `FakeIoInput`) is
the declared inputs your `cases(io)` and `task(case, io)` read.

```ts
import { experimental_skillFired } from "testbud/eval/score";
import { fakeContext, fakeIo, fakeRun } from "testbud/eval/testing";

const run = fakeRun({
  skills: {
    observable: true,
    fired: [{ id: "greet", outcome: { state: "succeeded" }, resultText: "" }],
  },
});
await experimental_skillFired("greet")(run, fakeContext({})); // true

const io = fakeIo({ plugin: "demo", skills: ["greet"] });
io.skills({ extensions: [{ kind: "plugin", dir: "./plugin" }] });
// [{ id: "greet", name: "greet", plugin: "demo" }]
```

The same goes for the other outputs testbud hands you. `fakeSample` takes a
`FakeSampleInput` (the case and the value, and `index`, `trial` or `usage` when
the test is about them) and is one scored run, for a test of your own
statistic with `runReport`. `fakeJudgeResult` takes a `FakeJudgeInput`
(`score`, `pass`, and an optional `reason`) and is a verdict `ctx.judge` could
return, for a stub or a test of code that reads one:

```ts
import { paid_judged } from "testbud/eval/score";
import { fakeContext, fakeJudgeResult, fakeRun } from "testbud/eval/testing";

const ctx = fakeContext({}, 0, {
  judge: () => fakeJudgeResult({ score: 0.9, pass: true }),
});
await paid_judged("lists the steps in order")(
  fakeRun({ output: "1. 2." }),
  ctx,
); // true
```

`fakeTrace` takes a `FakeTraceInput` (any field of a `Trace`) and is a harness
test's run in which nothing else happened, for a test of your own `check`.
Reading its `turns` when the test gave none throws, as a run that captured none
does:

```ts
import { assertChecks, check } from "testbud";
import { fakeTrace } from "testbud/eval/testing";

const trace = fakeTrace({ output: "all 12 tests pass" });
assertChecks(trace, [check.output(/pass/)]); // your own check goes here
```
