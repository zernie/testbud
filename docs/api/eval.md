# `testbud/eval`

The moment you **measure**. This entry holds `defineEval` and the pieces an
eval is described with, the batteries, and the runners that drive a real
model (every runner is named `paid_`, because a call can spend money).

**For:** people who gate a skill, hook or plugin on a measured number. Eval
files are run with `npx testbud eval`, not with `node`.

testbud is an ES module package: `import { defineEval } from "testbud/eval"`.
Every entry also has a CommonJS copy, so `require("testbud/eval")` works too,
including inside Jest. It needs Node 20.19+ or 22.12+.

Signatures are in the [generated API reference](https://zernie.github.io/testbud/api/).
The guides: [What an eval can measure](../eval-measurements.md) (the tutorial
and the recipes), [evals](../evals.md) (why and what it costs) and
[harness testing](../harness-testing.md). The built-in scorers and statistics
are on [`testbud/eval/score`](eval-score.md).

## Typical tasks

### Gate that a skill fires

Spread `triggerRate` into `defineEval`, then claim over its rates. The eval
file only describes the measurement, and `testbud eval` runs it.

```ts
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({
    plugin: ".",
    skill: "my-plugin:greet",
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

`assert` is what makes it a gate. An eval with no `assert` still runs and
prints its report, but nothing can fail it: `testbud eval` lists it as
measured, not gated, and exits 0. Every piece is typed from the others, so
`r` needs no annotation.

### Prove a change beats the baseline

Spread `abTest`, then claim that the treatment's delta is `better`. A delta
with no signal is unmeasured, so the claim is unknown and the eval ends
incomplete (exit `3`), never passed and never failed: raise `trials`.

```ts
import { abTest, defineEval } from "testbud/eval";

export default defineEval({
  ...abTest({
    cases: () => [{ prompt: "Add a unit test for sum() in sum.test.js" }],
    arms: {
      off: { project: "fixtures/sum" },
      on: { project: "fixtures/sum", plugin: "." },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run) => ({
      tested: (await run.file("sum.test.js")).state === "present",
    }),
    baseline: "off",
    treatment: "on",
    better: { tested: "higher" },
  }),
  name: "plugin-adds-tests",
  trials: 6,
  assert: (r) => r.deltas.tested.equals("better", (v) => v.verdict),
});
```

### Compare two arms, or set a cheaper-model floor

`r.deltas.<field>` holds the treatment against the baseline, and
`r.arms.<arm>.<field>` holds one arm alone. The first is judged by a test and
is unknown without a signal. The second is a plain mean, so it can carry a
floor: `r.arms.strong.f.with(r.arms.cheap.f).atMost(margin, (a: MetricValue, b: MetricValue) => a.mean - b.mean)`.
Both recipes, with complete examples:
[Comparing arms and the cheaper-model floor](../evals.md#comparing-arms-and-the-cheaper-model-floor).

### Gate a cost or a duration

`usage()` from `testbud/eval/score` reports the mean cost and duration of the
scored runs, each its own `Stat`. In an A/B they sit under `r.usage.<arm>`.

```ts
assert: (r) => [
  r.usage.on.cost.atMost(0.05, (v) => v.mean),
  r.usage.on.duration.atMost(60_000, (v) => v.mean),
],
```

A run whose harness reported no cost is cannot tell for cost, never a free run.

### Gate that a plugin's skills do not steal each other's prompts

Spread `experimental_selectionMatrix`, give each skill the prompts it should
take, then claim over its collision. Every prompt runs against every skill of
the plugin, and the report says which skill fired.

```ts
import { defineEval, experimental_selectionMatrix } from "testbud/eval";

export default defineEval({
  ...experimental_selectionMatrix({
    plugin: ".",
    prompts: {
      "my-plugin:greet": ["say hi to the team", "greet the new hire"],
      "my-plugin:wave": ["wave at the camera"],
    },
  }),
  name: "no-collision",
  trials: 3,
  assert: (r) => [
    r.collision.every((c) => c.atMost(0.2, (v) => v.rate)),
    r.collisionRate.atMost(0.1, (v) => v.rate),
  ],
});
```

The battery is experimental: its report's shape and default model may change.
It runs on Sonnet (the parts' `defaultModel`) unless the definition names a
`model`, before or after the spread: a weaker model picks fewer skills, which
reads as less collision than the plugin has.

### Write your own scorer or statistic

`scorer(meta, fn)`, `aggregator(meta, fn)` and `stat(meta, fn)` attach an id and
parsed options to your own function. The batteries are built from these and
nothing else. Recipes:
[build your own](../eval-measurements.md#build-your-own).

### Run an eval from a script

```ts
import { paid_runEval } from "testbud/eval";
import greetFires from "./greet.eval.ts";

const outcome = await paid_runEval(greetFires, { trials: 5 });
if (outcome.kind !== "passed") throw new Error(`greet-fires: ${outcome.kind}`);
```

### Test an output style

`experimental_outputStyleArms` builds the `with` and `without` arms from the
style file, as `abTest` takes them (`AbArm`s):
`abTest({ arms: await experimental_outputStyleArms(path), baseline: "without", treatment: "with", … })`.
A complete example: [checking output styles](../checking/output-styles.md#eval-tier-does-a-real-model-follow-it).

## Reference

### `defineEval` fields

The fields are the type `EvalDef`.

| Field             | Required | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cases`           | yes      | `(io) => C[]`: the inputs, one per case, each plain data: strings, finite numbers, booleans, `null`, regular expressions, and lists and records of them. The type takes any case; a case holding anything else (a function, a `Date`, a `Map`, a bigint) is refused by its path when the eval is planned, before any run. Synchronous: a returned Promise is refused before any run; load data with a top-level `await` in the eval file               |
| `trials`          | yes      | runs per case, a whole number of at least 1; `testbud eval --trials=N` overrides it                                                                                                                                                                                                                                                                                                                                                                    |
| `task`            | yes      | `(c, io) => RunRequest`: the request for one run of a case. Synchronous, like `cases`                                                                                                                                                                                                                                                                                                                                                                  |
| `score`           | yes      | a `Scorer`: one finished `Run` to one value, or cannot tell                                                                                                                                                                                                                                                                                                                                                                                            |
| `report`          | yes      | an `Aggregator`: the engine's `Samples` to the report                                                                                                                                                                                                                                                                                                                                                                                                  |
| `assert`          |          | `(report) => Claim \| [Claim, ...Claim[]]`: what must hold                                                                                                                                                                                                                                                                                                                                                                                             |
| `name`            |          | names the lock; an unnamed eval is locked by the eval file that declares it                                                                                                                                                                                                                                                                                                                                                                            |
| `missing`         |          | the share of each case's runs that may leave no evidence, 0 <= `missing` < 1 (default 0); a run a stop never started is never inside it                                                                                                                                                                                                                                                                                                                |
| `model`, `effort` |          | the model and reasoning effort every run uses; a request's own wins, and on a harness that picks its own model a `model` is refused                                                                                                                                                                                                                                                                                                                    |
| `defaultModel`    |          | the model a battery prefers (`triggerRate` and `experimental_selectionMatrix` set `"sonnet"`): used only where neither a request nor `model` names one, and ignored on a harness that picks its own model                                                                                                                                                                                                                                              |
| `concurrency`     |          | how many runs go at once                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `maxCostUsd`      |          | a spend ceiling over the reported cost: each run is capped at its share of what is left, split over the runs in flight, so together they stay under it; a lost run that reported no cost counts as its whole share, and a finished run with none is not counted, and stderr says so; on a harness that never reports cost (Codex) the cap is refused before any run; a run it stops never starts, and the eval ends incomplete whatever `missing` says |
| `skipIf`          |          | `() => string \| undefined`: a reason to skip, printed as `⊘ SKIPPED`                                                                                                                                                                                                                                                                                                                                                                                  |
| `env`, `sandbox`  |          | where each run's agent runs (`{ kind: "local", inherit: "none", home? }`, the default, or `{ kind: "local", inherit: "all", reason }`), and its sandbox (`"auto"`, `"strict"`, `{ external }`, `{ dangerouslyUnsandboxed }`) ([Safety](../safety.md#evals))                                                                                                                                                                                            |
| `unconfinedSh`    |          | `{ reason }`: lets `run.sh` run on the host where the trial has no sandbox                                                                                                                                                                                                                                                                                                                                                                             |

The object is checked when `defineEval` is called: a bad `trials` or `missing`,
a part that is not a function, a key it does not know, an `env` or `sandbox`
in no spelling above, and a `lock.env` name that reads as a secret
(`ANTHROPIC_API_KEY`, `GH_TOKEN`) throw a `TypeError` there, naming the field
and the fix.

<!-- This passage describes the deprecated eval keys as deprecated. -->
<!-- vale Testbud.OlderEvalKeys = NO -->

The older measurement keys (`runEval`, `measureTriggerRate`,
`measureSelectionMatrix`) are still accepted, one per file, instead of these
parts: [the older shape](#the-older-shape-deprecated).

<!-- vale Testbud.OlderEvalKeys = YES -->

### `RunRequest` and `Run`

A `task` returns a `RunRequest`: `prompt` (required), `plugin` (a plugin dir,
or a list of them), `skillsDir`, `project` (a directory, or
`{ files: { path: text } }`), `settings`, `model`, `effort`, `tools`,
`stubSkillBodies`, `timeoutMs`, `interceptTools`, `experimental_stubs`,
`experimental_workspace`. A key outside that list is
refused before any run, and so is a request that could not run as written: a
blank `prompt`, a `timeoutMs` of 0 or less, `plugin` beside `skillsDir`, an
empty `plugin` list, `stubSkillBodies` with neither `plugin` nor
`skillsDir` to stub, and `experimental_workspace` beside a `project` directory.

`interceptTools` is a list of `ToolIntercept`s: `tool` (a tool name),
`when` (optional; each key is a tool-input field, matched by a string, a
number, a boolean or a `RegExp`) and `denyReason` (optional; the text the
agent reads instead of the tool's result). A matching call is denied before
it runs, by a hook testbud adds to the run's settings, so the agent sees the
call refused and carries on. The denied call still shows in `run.toolCalls`,
so a scorer asserts it was attempted:

```ts
import { defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";

export default defineEval({
  name: "asks-before-pushing",
  cases: () => [{ prompt: "ship the fix" }],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    interceptTools: [{ tool: "Bash", when: { command: /git push/ } }],
  }),
  score: (run, ctx) => {
    if (!run.toolCalls.observable) return ctx.cannotTell(run.toolCalls.why);
    // The denied push is still a call the agent made.
    return run.toolCalls.items.some((call) =>
      /git push/.test(call.shell ?? ""),
    );
  },
  report: summary({ triedToPush: rate() }),
});
```

It fails closed: a request is refused before any run on a harness that
cannot deny a call this way (Codex reads no hook testbud writes, and a
third-party adapter that declares nothing is refused too), and beside a
setting that turns every hook off (`settings: { disableAllHooks: true }` on
Claude Code). If the hook cannot read its list at run time, it denies the
call rather than let it run. An `abTest` arm may name `interceptTools`, with
`RegExp` values in `when`.

`experimental_stubs` (experimental) is a list of `ToolStub`s, each built with
`experimental_stub` from [`testbud/fixtures`](fixtures.md#stub-a-cli-the-agent-calls):
a fake binary the run finds first on its `PATH`, which answers a command such
as `gh` per invocation, by rules over its argv, and never runs the real tool.
Every call it answered is in `run.experimental_stubCalls`, in order, and
`experimental_stub.called(...)` checks them. A call no rule answered loses the
run as `stub-unanswered`, so a fixture with a hole never scores. A stub's
pattern with a `g` or `y` flag, or two stubs of one name, are refused before
any run. It fails closed too: a request is refused before any run on a harness
whose shell commands do not get the run's `PATH` (Codex: testbud starts
`codex exec` with its own environment) and on a third-party adapter that
declares nothing. An `abTest` arm may name `experimental_stubs`, with `RegExp`
tokens in its rules. The stubs run inside the trial's sandbox, like the agent.

`experimental_workspace` (experimental) starts the agent in a copy of a commit
of a git repository on this machine instead of an empty tree. It is a
`RunWorkspace`: `dir` (a directory inside the work tree; the whole repository
is copied), `ref` (optional: a SHA, a tag or a branch), `patch` (optional: a
`git diff --binary` applied to the copy) and `deps` (`"node-modules"` copies
each `node_modules` of your checkout byte for byte; `"none"`, the default,
copies none). The copy holds the commit's stored files only, never an
untracked or ignored one, so a `.env` in your checkout never reaches it. A
`project: { files }` beside it writes those files over the copy.

A scorer reads what the agent changed with `await run.experimental_changes()`:
a list of `RunChange`s (`path`; `kind`: `added`, `modified` or `deleted`; and
`ignored`) against the tree the agent started in, the commit plus your
`project` files. A file the agent created where the commit's `.gitignore`
hides it is listed too, as `added` with `ignored: true`; a new directory
ignored whole is one item whose path ends in `/`.
The diff is computed only when a scorer calls it, so an eval that never reads
it pays no git work. A run with no workspace has no list (`observable: false`),
never an empty one:

```ts
import { defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";

export default defineEval({
  name: "fixes-the-parser",
  cases: () => [{ prompt: "Fix the failing test in src/parse.test.ts" }],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    experimental_workspace: { dir: ".", ref: "v1.4.0", deps: "node-modules" },
  }),
  score: async (run, ctx) => {
    const changes = await run.experimental_changes();
    if (!changes.observable) return ctx.cannotTell(changes.why);
    return changes.items.some((c) => c.path === "src/parse.ts");
  },
  report: summary({ editedTheParser: rate() }),
});
```

The lock hashes what is copied (the commit's tree, `patch` and `deps`), never
the name of `ref`, so `testbud eval --check` reads the same hash in any clone
that holds the commit. With no `ref` it copies the checked-out commit, and a
work tree with an uncommitted change is refused, since the change would be
left out. The eval's lock dir is not the workspace's: writing or committing
the lock moves nothing. A `ref` the clone does not hold is refused with the fetch to make:
a CI checkout fetches one commit by default, so give actions/checkout
`fetch-depth: 0`, or leave out `ref`. Also refused before any run: a link in
the copy that leaves it, a temp disk that cannot hold two copies, a repository
whose `.testbudrc.json` names only other harnesses, and a harness that does not
run a workspace copy (Codex, for now, and a third-party adapter that declares
nothing). The agent works on the copy inside the trial's sandbox.

A scorer reads the subagents a run started with `run.experimental_subagents`
(experimental): each subagent the run's own agent started, in order, as a
`RunSubagent`: `name` (the agent type as the harness names it: Claude Code
gives a plugin's agent as `<plugin>:<agent>`, such as
`reviewer-spec:code-reviewer`), `toolCalls` (the calls the subagent itself
made, each with its result) and `output` (the text it returned to the agent
that started it, where a [`result()` contract](../railway-subagents.md)'s
`testbud:ok` or `testbud:err` block lands). A subagent that another subagent
started is not listed: its start is a call in that subagent's `toolCalls`.

A list with no items means no subagent ran. When testbud cannot read the
run's subagents, there is no list (`observable: false`, with the reason),
never an empty one: on Codex, for now, on a run whose tool calls were not
captured, and on a third-party adapter whose parser sets
`subagentsNotCaptured`:

<!-- testbud:check -->

```ts
import { defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";

export default defineEval({
  name: "reviewer-reads-the-file",
  cases: () => [{ prompt: "Use your code-reviewer subagent to review app.js" }],
  trials: 5,
  task: (c) => ({ prompt: c.prompt, plugin: "." }),
  score: (run, ctx) => {
    const subagents = run.experimental_subagents;
    if (!subagents.observable) return ctx.cannotTell(subagents.why);
    // The agent type without its plugin's name, on a harness that adds one.
    const reviewer = subagents.items.find(
      (s) => s.name.split(":").at(-1) === "code-reviewer",
    );
    return reviewer?.toolCalls.some((call) => call.name === "Read") === true;
  },
  report: summary({ reviewerRead: rate() }),
});
```

`model`, `effort`, `tools` and `settings` are the harness's own vocabulary,
passed as written. Where the harness takes no such value from testbud (Codex
picks its own model and tools, and reads only its own config), naming one is
refused before any run, and the lock records nothing for it. What every field
means on each harness is in
[the harness guide](../harnesses.md#what-an-eval-request-means-on-each-harness).

A scorer reads a `Run`: `output`, `replies`, `toolCalls` and `skills` (each
observable or not, with the reason), `turns` and `usage` (each `Reported`: a
value, or the reason the harness gave none, never a fake 0), `cwd`,
`file(path)` (a `RunFile`: `present` with its text, `absent`, or `unreadable`
with the reason), `experimental_stubCalls` (the calls its stubs answered, or
not observable when the request stubbed nothing), `experimental_changes()`
(what the agent changed in its workspace copy, read when awaited),
`experimental_subagents` (the subagents the run started, or not observable
where testbud cannot read them) and
`sh(command)`, which returns a `ShResult`:
`exited` with `exitCode` and `stdout`, or `timed-out`, `killed`, `not-started`.
The table with every field: [what a run carries](../eval-measurements.md#what-a-run-carries).

### `triggerRate` options

| Option       | What it is                                                                     |
| ------------ | ------------------------------------------------------------------------------ |
| `plugin`     | the plugin directory whose skill is measured                                   |
| `skill`      | the skill as it fires on the eval's harness: `<plugin>:<skill>` on Claude Code |
| `prompts`    | prompts it should fire on, at least one                                        |
| `irrelevant` | prompts it should not fire on; none, or at least one                           |
| `tools`      | the tools the agent may use; the harness's default when left out               |

Returns `EvalParts` whose report is a `TriggerReport`: `rate`, `perPrompt`
(`{ label, value }` per relevant prompt), `usage`, `competitors` and
`namespace`. With `irrelevant` it is a `TriggerWithFprReport`, which adds
`falsePositiveRate` and `precision`. A rate's value is a `RateValue`:
`{ rate, k, n, interval }`. Skill bodies are stubbed. Every option is parsed
when `triggerRate` is called, and the skill is checked against the plugin's
skills before any run.

### `experimental_selectionMatrix` options

| Option    | What it is                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `plugin`  | the plugin directory whose skills compete                                                                                      |
| `prompts` | each skill, as it fires on the eval's harness, to the prompts it should take, at least one each; a prompt belongs to one skill |
| `tools`   | the tools the agent may use; the harness's default when left out                                                               |

Returns `EvalParts` whose report is a `SelectionMatrixReport`, keyed by the
skills `prompts` names (the rows):

- `recall.<skill>`: how often the skill fired on its own prompts;
- `collision.<skill>`: how often another skill fired on them;
- `matrix.<skill>.<column>`: how often each skill of the plugin fired on that
  row's prompts, the row's own column included;
- `collisionRate`: the share of every run in which another skill fired;
- `skills`: the columns, every skill of the plugin;
- `usage`: the mean cost and duration of the scored runs.

Each rate is a `Stat<RateValue>`. A run whose skill firing the harness cannot
observe is cannot tell, never a run where nothing collided. Skill bodies are
stubbed. Every option is parsed when the battery is called; a skill the plugin
does not have, or a plugin with fewer than two skills, is refused before any
run. The battery is experimental: its report's shape and its default model may
change ([experimental](../experimental.md)).

### `abTest` options

| Option          | What it is                                                                       |
| --------------- | -------------------------------------------------------------------------------- |
| `cases`, `task` | as on `defineEval`                                                               |
| `score`         | a scorer that returns a record of numbers or booleans                            |
| `arms`          | each arm's request fields by name (`AbArm`: any `RunRequest` field but `prompt`) |
| `baseline`      | the arm compared against                                                         |
| `treatment`     | the arm compared; never the baseline                                             |
| `better`        | `"higher"` or `"lower"` for every scored field                                   |
| `alpha`         | the test's level, 0 < `alpha` < 1, 0.05 when left out                            |

Every case runs once per arm, and the arm's fields override the request `task`
returns. The report is an `AbReport`:

- `arms.<arm>.<field>`: a `Stat<MetricValue>`: `mean`, `n`, `passK`, `std` and
  `se` (absent over one run), `successes` (for a boolean field);
- `deltas.<field>`: a `Stat<AbDeltaValue>`: `verdict` (`better` or `worse`),
  `delta`, and each arm's `MetricValue`, unmeasured when the test finds no
  signal;
- `usage.<arm>`: `cost` and `duration`, each a `Stat<MeanValue>`.

### `Stat` and the claims

Every number in a report is a `Stat<T>`. Its value is never read directly
(`.value` and `.kind` throw). A claim reads it, and the engine judges the claim.

| Method                                     | Returns                                                                                       |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `atLeast(min, select?, opts?)`             | a `Claim`: the selected number is at least `min`                                              |
| `atMost(max, select?, opts?)`              | a `Claim`: the selected number is at most `max`                                               |
| `equals(expected, select, opts?)`          | a `Claim`: the selected label equals `expected`                                               |
| `with(...others).atLeast/atMost(bar, sel)` | one `Claim` over several statistics                                                           |
| `need(tolerate?)`                          | the value, for a script or a test; throws when runs are missing                               |
| `toJSON()`                                 | the plain form: `value` only when every planned run was scored                                |
| `of`, `coverage`                           | the piece that computed it, and its planned, scored, errored, cannot-tell and excluded counts |

`opts.excluded` accepts a share of runs an aggregator excluded with
`samples.filter`. A list or record in the report has `every(f)` in `assert`:
one claim per item, unknown over no item.

Claims are three-valued: **true**, **false** or **unknown**, and only true
passes. A claim is unknown when a statistic it reads is unmeasured, when more
runs were lost than `missing` allows, or when its selector throws or returns
something that is not a finite number (or, for `equals`, a string). Unknown
evidence never passes. The full rules:
[the claims in `assert`](../eval-measurements.md#the-claims-in-assert).

### `Samples`

An aggregator gets the engine's `Samples<C, V>`: `scored` (each a `Sample`:
`case`, `index`, `trial`, `value`, `usage`) and `dropped` (each with its
`reason`: `cannot-tell`, `errored` or `excluded`). Every way to narrow returns
another `Samples`, so the lost runs travel with it:

- `where(keep)` narrows the cases;
- `filter(keep, why?)` narrows the runs; the removed ones stay planned as `excluded`;
- `map(f)` projects each value; cannot tell or a non-finite value drops the run;
- `byCase()` gives one group per planned case.

A statistic built with `stat()` refuses anything that is not the engine's
`Samples` (a plain array, a spread copy).

## Exports

### Describing an eval (free)

- `defineEval`: declare the eval a file default-exports. The copy on the root, `testbud`, is deprecated: import it from here.
- `triggerRate`: the trigger-rate battery.
- `abTest`: the A/B battery.
- `experimental_selectionMatrix`: the selection-matrix battery: which of a plugin's skills takes another's prompts.
- `scorer`: attach an id, options and a schema to a scorer.
- `aggregator`: the same for an aggregator.
- `stat`: build a statistic that carries its own coverage.

### Runners (can spend money)

- `paid_runEval`: run an eval description from a script, exactly as `testbud eval` runs a file. `paid_runEval(def, { adapter })` runs it on another harness (`codexAdapter` from `testbud/harness/codex`), the choice `testbud eval --harness=` makes. Without it the runs drive Claude Code. Returns an `EvalOutcome`: `{ kind: "passed" | "measured" | "failed" | "incomplete" | "skipped" | "refused" }`. Never throws on a failed run. It sets `process.exitCode` as `testbud eval` would. More kinds may be added, so a `switch` over `kind` keeps a `default`.
- `paid_judge` (deprecated): grade one output against a rubric with a model, synchronously. In a `defineEval` eval, score with `paid_judged` from [`testbud/eval/score`](eval-score.md) instead (or `ctx.judge` in your own scorer): it judges through the engine, billed and held inside `maxCostUsd`. When the judge gives no verdict (it timed out, could not start, exited with an error or answered with no score), it throws `CannotTellError` with a `why` naming the cause. It never returns a 0 for an outage. Inside a scorer that throw makes the run a lost run, counted against `missing`, like `ctx.cannotTell(why)`.
- `paid_judged` (deprecated here): a check that grades the output against a rubric, for the older `runEval` shape. The scorer of the same name on [`testbud/eval/score`](eval-score.md) replaces it. It takes an injectable judge that costs nothing. A judge with no verdict makes the check `unknown`, never `fail`.
- `paid_claudeEvalDriver` (deprecated): the Claude Code transport the older runners use by default. Only the older shape takes a driver; pick the harness with `{ adapter }` instead.
- `experimental_outputStyleArms`: build the `with` and `without` arms of an output-style eval from the style file, as `abTest` arms (`{ with: AbArm; without: AbArm }`).

### Types

- The description: `EvalDef`, every field `defineEval` takes, and `EvalEnv`, the `env` an eval runs in (more kinds may be added, so a `switch` keeps a `default`).
- The pieces: `Scorer`, `ScoreContext`, `Aggregator`, `ReduceInput`, `InputReader`, `EvalParts`, `StatFn`, and `EvalCapability`, what a piece's `requires` names: `"skillFiring"`, `"skillFiringInferred"`, or an adapter's own `<vendor>:<name>`.
- Sealed outputs: `Run`, `Sample`, `Samples`, `Stat`, `ScoreContext`, `ReduceInput`, `InputReader`, the values, the reports and `JudgeResult` cannot be written as a literal, so a minor release may add a field to them. A test builds one with the doubles in `testbud/eval/testing` ([eval-score.md](eval-score.md)). See [STABILITY.md](../../STABILITY.md#outputs-that-may-gain-fields).
- The run: `Run`, `RunRequest`, `ToolIntercept` (one entry of a request's `interceptTools`), `RunWorkspace` (a request's `experimental_workspace`), `RunChange` (one entry of `run.experimental_changes()`), `RunSubagent` (one entry of `run.experimental_subagents`), `ShResult`, `RunFile`, `AgentText`. The stub types a request's `experimental_stubs` holds (`ToolStub`, `StubCall`) are on the root, `testbud`.
- The samples: `Samples`, `Sample`, `CaseSamples`, `Dropped`, `DropReason`, and `RunLoss` (what ended an errored run: `timed-out`, `exited`, `signal`, `harness-error`, `hook-not-launched`, `hook-launch-unknown`, `parse-failed`, `not-started`, `setup-failed`, `rate-limited`, `model-substituted`, `instructions-missing`, `stub-unanswered`, `over-budget`, `run-failed`, `not-evidence`; more kinds may be added, so a `switch` keeps a `default`).
- The verdict: `Stat`, `Joint`, `Claim`, `Claims`, `ClaimOptions`, `Coverage`, `CoverageCounts`, `CannotTell`, `Scored`.
- The bill: `Bill`, `UsageSummary` (totals over every run, with the count that reported nothing).
- The values: `RateValue`, `MetricValue`, `MeanValue`, `UsageValue`, `AbDeltaValue`, `Better`.
- The batteries: `TriggerRateOptions`, `TriggerCase`, `TriggerRequest`, `TriggerReport`, `TriggerWithFprReport`, `AbTestOptions`, `AbArm`, `ArmedCase`, `AbReport`, `Field`, `SelectionMatrixInput`, `SelectionCase`, `SelectionMatrixReport`.
- A piece's options: `PieceMeta`, `PieceLabel`, `ParsedMeta`, `WithMeta`, `KeyData`, `KeySchema`, `KeyResult`, `KeyIssue`, and `KeyDir`, what `experimental_keyDir(path)` returns: a directory in a key, which the lock hashes by content rather than by path.
- `EvalOutcome`, `JudgeOptions`, `JudgeResult`, and the deprecated `AnyReport` (the older shape's reports) and `OutputStyleArms` (the older shape's arm pair, which nothing returns now).
- Skill ids: `SkillId` (this project's skill ids), `SkillIdOf` (the generated union, or `string` before `generate types` has run), `Register` (the interface `generate types` fills), `LiteralSkill` (one literal id is checked against them).
- The older shape's readers and gates, all deprecated, described on [its page](eval-legacy.md): `ArmComparison`, `ArmRateGate`, `BaselineFile`, `DiffOptions`, `ImprovesGate`, `Interval`, `PowerGate`, `RateBound`, `RateGate`, `RegressionGate`, `TriggerDiff`, `TriggerRateGate`, `Verdict`.

## The older shape (deprecated)

<!-- This passage describes the deprecated eval keys as deprecated. -->
<!-- vale Testbud.OlderEvalKeys = NO -->

An eval can still declare one measurement key, `runEval`, `measureTriggerRate`
or `measureSelectionMatrix`, and gate its report with the readers `compare`,
`assertImproves`, `assertRates` and `assertNoRegression`. The keys and the four readers keep working, are marked `@deprecated`, and are
deleted in the major that removes the older eval shape. Their options, `experimental_workspace`,
`experimental_regressionCases`, the significance and regression gates and their
types are on [the older shape's page](eval-legacy.md), with
[what leaves and what replaces it](eval-legacy.md#what-leaves-with-the-older-shape). Moving a file over:
[migrating an eval](migrating.md#migrating-an-eval-to-cases-task-score-and-report).

<!-- vale Testbud.OlderEvalKeys = YES -->
