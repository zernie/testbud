# `testbud/eval/score` and `testbud/eval/testing`

The pieces an eval scores its runs with, and the kit to test them without a
model run.

**For:** anyone writing or reading an eval's scoring: which skill fired, what a
run cost, how often a check passed, whether a change moved a metric.

Nothing here runs a model or spends money. It reads runs that already happened.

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

| Kind       | Name                           | What it gives                                                                                                      |
| ---------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| scorer     | `experimental_skillFired(id)`  | whether skill `id` fired without an error (an errored call is `false`); cannot tell where firing is not observable |
| scorer     | `whichSkill()`                 | the first skill that fired, `null` when none did; cannot tell where firing is not observable                       |
| scorer     | `cost()`                       | the run's reported cost in USD; cannot tell when the harness reported none                                         |
| scorer     | `passes(check)`                | a check as a boolean: pass is `true`, fail is `false`, unknown is cannot tell                                      |
| statistic  | `rate()`                       | the share of `true` scores, with its Wilson interval                                                               |
| statistic  | `abDelta(arm, options)`        | where a treatment arm stands against a baseline arm, only when the test finds a signal                             |
| statistic  | `usage()`                      | mean cost and mean duration over the scored runs, each its own `Stat`                                              |
| combinator | `summary({ ... })`             | several statistics under your names, as one report record                                                          |
| combinator | `where(keep, stat)`            | a statistic over only the cases `keep` accepts                                                                     |
| combinator | `groupBy(label, groups, stat)` | one statistic per group; a group with no run is unmeasured, never left out                                         |
| combinator | `onCase(scorer, f)`            | a scorer re-keyed onto a wider case (an A/B wraps each case with its arm)                                          |
| combinator | `cross(cases, variants)`       | every case once per variant: an A/B is this                                                                        |
| test       | `wilson(k, n, alpha?)`         | the Wilson score interval for `k` successes in `n` trials                                                          |
| test       | `welch(a, b)`                  | Welch's t-test between two samples (at least 2 values each, not all equal on both sides)                           |

### When `abDelta` gives a verdict

Its options are `AbDeltaOptions`: the `baseline` and `treatment` arms, which direction is `better`, and the significance level `alpha` (0.05 when omitted). What each run scores for it is a `Score`: a number, or a boolean counted as 1 or 0. The check `passes` takes has the type `PassCheck`, the shape of any `check.*` from `testbud`; its `eval` answers a `PassVerdict` (pass, fail, or cannot tell with the reason), directly or through a Promise when it reads the run's files or shell.

`abDelta` answers `"better"` or `"worse"` only when the two arms differ beyond
noise; otherwise it is cannot tell. The test follows the score's type:

- boolean scores: the arms' Wilson intervals at `alpha` must not overlap;
- numeric scores: Welch's p-value must be below `alpha`, with at least two
  scored runs per arm (one run has no variance) and some variance between them:
  two arms that each repeat one value (3, 3 against 4, 4) are cannot tell.

`better` is required (`"higher"` or `"lower"`): a cost that falls is an
improvement only because you say so. Its options are checked when you build it:
an arm compared with itself, an `alpha` outside (0, 1) or an option it does not
know throws a `TypeError` at once, not after a paid run. Coverage is counted per
arm, so a loss in one arm cannot hide in the pooled count.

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
run, and `fakeIo({ plugin, skills, skillIds, files })` (a `FakeIoInput`) is
the declared inputs your `cases(io)` and `task(case, io)` read.

```ts
import { experimental_skillFired } from "testbud/eval/score";
import { fakeContext, fakeIo, fakeRun } from "testbud/eval/testing";

const run = fakeRun({
  skills: {
    observable: true,
    fired: [{ id: "demo:greet", isError: false, resultText: "" }],
  },
});
await experimental_skillFired("demo:greet")(run, fakeContext({})); // true

const io = fakeIo({
  plugin: "demo",
  skills: ["greet"],
  skillIds: ["demo:greet"],
});
io.skillIds("./plugin"); // ["demo:greet"]
```

The same goes for the other outputs testbud hands you. `fakeSample` takes a
`FakeSampleInput` (the case and the value, and `index`, `trial` or `usage` when
the test is about them) and is one scored run, for a test of your own
statistic with `runReport`. `fakeJudgeResult` takes a `FakeJudgeInput`
(`score`, `pass`, and an optional `reason`) and is a verdict `paid_judge` could
return, for a test of code that reads one.
