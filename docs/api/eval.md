# `testbud/eval`

The moment you **measure**. This entry holds `defineEval` and the pieces an
eval is described with, the batteries, and the runners that drive a real
model (every runner is named `paid_`, because a call can spend money).

**For:** people who gate a skill, hook or plugin on a measured number. Eval
files are run with `npx testbud eval`, not with `node`.

testbud is an ES module package: `import { defineEval } from "testbud/eval"`.
Every entry also has a CommonJS copy, so `require("testbud/eval")` works too,
including inside Jest. See
[which Node versions testbud supports](../faq.md#which-node-versions-does-it-support).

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

`assert` is what makes it a gate. An eval with no `assert` still runs and
prints its report, but nothing can fail it: `testbud eval` lists it as
measured, not gated, and exits 0. Every piece is typed from the others, so
`r` needs no annotation.

### Prove a change beats the baseline

Spread `abTest`, then claim that the treatment's delta is `better`. A delta
with no signal is unmeasured, so the claim is unknown and the eval ends
inconclusive (exit `3`), never passed and never failed.
[What an eval prints](../eval-measurements.md#what-an-eval-prints) shows both
endings.

```ts
import { abTest, defineEval } from "testbud/eval";

export default defineEval({
  ...abTest({
    cases: () => [{ prompt: "Add a unit test for sum() in sum.test.js" }],
    arms: {
      off: {},
      on: { extensions: [{ kind: "plugin", dir: "." }] },
    },
    task: (c) => ({ prompt: c.prompt, project: { dir: "fixtures/sum" } }),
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

An arm sets any field of the [run request](#runrequest-and-run) except `prompt`.
`project` is either a folder, as here, or files written in the eval itself:
`project: { files: { "CLAUDE.md": "…" } }`. A hook goes in the harness settings:
`harness: claudeCode({ settings: { hooks: … } })`. Complete example, a
`CLAUDE.md` rule against a hook in one file:
[a rule or a hook?](../eval-measurements.md#recipe-a-rule-or-a-hook)

**An arm replaces, it does not merge**: see [how an arm joins the request](#abtest-options).

### Compare two arms, or set a cheaper-model floor

`r.deltas.<field>` holds the treatment against the baseline, and
`r.arms.<arm>.<field>` holds one arm alone. The first is judged by a test and
is unknown without a signal. The second is a plain mean, so it can carry a
floor: `r.arms.strong.f.with(r.arms.cheap.f).atMost(margin, (a, b) => a.mean - b.mean)`.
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
take, then claim over its collision. Every prompt runs with every skill the
setup loads, and the report says which skill fired.

```ts
import { defineEval, experimental_selectionMatrix } from "testbud/eval";

export default defineEval({
  ...experimental_selectionMatrix({
    extensions: [{ kind: "plugin", dir: "." }],
    prompts: {
      greet: ["say hi to the team", "greet the new hire"],
      wave: ["wave at the camera"],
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
On Claude Code it runs on Sonnet unless you name a `model`: a weaker model picks
fewer skills, which reads as less collision than the plugin has.

### Write your own scorer or statistic

`scorer(meta, fn)`, `aggregator(meta, fn)` and `stat(meta, fn)` attach an id and
parsed options to your own function. The batteries are built from these and
nothing else. `stat` also takes `show`, the value in a few words for the line
`testbud eval` prints. Recipes:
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
style file, as `abTest` takes them:
`abTest({ arms: await experimental_outputStyleArms(path), baseline: "without", treatment: "with", … })`.
A complete example: [checking output styles](../checking/output-styles.md#4-eval-does-a-real-model-follow-it).

## Reference

### `defineEval` fields

The fields are the type `KitEvalInput`, exported from [`testbud`](testbud.md#types-evals).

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
| `model`, `effort` |          | the model and reasoning effort every run uses. A request's own wins. Left out: the harness's default; `triggerRate` and `experimental_selectionMatrix` use Sonnet on Claude Code                                                                                                                                                                                                                                                                       |
| `targets`         |          | `{ <key>: { harness, model, effort, sandbox } }`: runs the eval once per key, each with its own verdict and lock ([how](../evals.md#one-eval-on-several-harnesses-or-models))                                                                                                                                                                                                                                                                          |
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

### `RunRequest` and `Run`

A `task` returns a `RunRequest`: the setup a
[integration test](testbud.md) takes, plus who runs it and what it asks.

| Field                                                            | What it is                                                                                                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prompt`                                                         | the one required field, and never blank                                                                                                                             |
| `project`                                                        | the project the agent starts in: `{ dir: "fixtures/sum" }` or `{ files: { "CLAUDE.md": "…" } }`. Left out, it is an empty directory                                 |
| `extensions`                                                     | what is installed beside the project: `{ kind: "plugin", dir }` for a plugin, `{ kind: "skills", dir }` for a folder of loose skills, several of either in one list |
| `harness`                                                        | the harness and its own options: `claudeCode({ … })` or `codex({ … })`. Left out, the harness the eval is started on                                                |
| `model`, `effort`                                                | the model and reasoning effort of this run                                                                                                                          |
| `timeoutMs`, `sandbox`                                           | the run's time limit, a whole number above 0, and its sandbox                                                                                                       |
| `stubSkillBodies`                                                | replaces every skill body, so a run measures only whether a skill fires; needs `extensions`                                                                         |
| `interceptTools`, `experimental_stubs`, `experimental_workspace` | described below                                                                                                                                                     |

- **A key outside that list is refused** before any run, with the spelling to
  use. TypeScript does not flag an unknown key in what a `task` arrow returns.
  The check at planning does.
- **`project: { dir }`** in a git work tree is copied as git sees it: an ignored
  file is left out.
- **A plugin or a folder of skills is copied** for each run, the same way: an
  ignored file, such as a build output, is left out. Name it to bring it along:
  `{ kind: "plugin", dir, includeIgnored: ["dist"] }`.
- **A project can be the plugin.** With no `skills/` of its own, it brings the
  skills it keeps where the harness reads a project's: `.claude/skills` on Claude
  Code, `.agents/skills` on Codex.
- **`experimental_workspace`** cannot stand beside `project: { dir }`; it can
  beside `{ files }`.
- **Name the harness in every run of an eval, or in none.** A run whose `harness`
  is not the one the eval was started on is refused.
- **`effort`** sets `CLAUDE_CODE_EFFORT_LEVEL` on Claude Code. With none set,
  testbud removes an inherited one, so your shell's level never leaks into an
  eval. An unknown level fails the run loudly.

What only one harness understands is an option of its harness value, from
`testbud/harness/claude-code` or `testbud/harness/codex`:

<!-- testbud:check -->

```ts
import { defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";
import { claudeCode } from "testbud/harness/claude-code";

export default defineEval({
  name: "answers-without-writing",
  cases: () => [{ prompt: "Explain what app.js does" }],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    project: { files: { "app.js": "console.log(1 + 1);\n" } },
    harness: claudeCode({ allowedTools: ["Read"], permissionMode: "default" }),
  }),
  score: (run, ctx) =>
    run.toolCalls.observable
      ? !run.toolCalls.items.some((call) => call.name === "Write")
      : ctx.cannotTell(run.toolCalls.why),
  report: summary({ leftAlone: rate() }),
});
```

- **`allowedTools`** lists the tools that run without asking. It removes
  nothing: a tool left out still exists, and a run in an eval has nobody to ask,
  so Claude Code denies the calls it would have asked about. Left out, a Claude
  Code run approves `Read`, `Edit`, `Write`, `NotebookEdit`, `Bash` and
  `Skill`. `[]` approves none. A permission rule (`Bash(git *)`) is a
  valid entry.
- **`tools`** lists the built-in tools that exist. It needs `allowedTools` beside
  it, because it says nothing about approval. `[]` removes every built-in. It
  limits subagents too, and leaves MCP tools alone: remove the server instead.
  A name Claude Code does not know is dropped by it silently, so testbud compares
  the tools the run started with against the list and stops the eval on a
  difference.
- **`permissionMode`** is the mode the run starts in: `default`, `acceptEdits`,
  `auto`, `bypassPermissions`, `dontAsk`, `plan` or `manual`. Left out, it is the
  one `settings` name (`permissions.defaultMode`), else `default`. A run that
  starts in another mode stops the eval, also when you named none: a project's or
  your own settings file chose it, so name the mode you mean. The agent can leave
  the mode later in the run (a plan it accepts, for example), and testbud does not
  check that.
- **`settings`** is the harness's settings, hooks included.
- **`userSettings` and `outputStyle` are for tests** and are refused in an eval.
  Put user settings in `settings`, or write the file with the eval's `env.home`.
  For a style, use [`experimental_outputStyleArms`](#test-an-output-style).
- **`codex({ settings })`** takes the keys of Codex's `config.toml`.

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
setting that turns every hook off
(`claudeCode({ settings: { disableAllHooks: true } })`, or the same key in the
project's own settings files, which the error names). If the hook cannot read its list at run time, it denies the
call rather than let it run, and a run in which a matching call ran anyway is
lost as `intercept-not-enforced`. An `abTest` arm may name `interceptTools`, with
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
`testbud:ok` or `testbud:err` block lands). `output` is `Reported`: read
`output.value` once `output.state` is `"reported"`. It holds the
subagent's own words, in the foreground and in the background, without the frame
the harness writes around them for the agent. A subagent that was stopped, that
failed or that wrote no text is `unreported`, with the reason in `output.why`.
So is one whose words an older Claude Code gives only inside that frame. A subagent that another subagent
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
  task: (c) => ({
    prompt: c.prompt,
    extensions: [{ kind: "plugin", dir: "." }],
  }),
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

A field a harness cannot take is refused before any run, never ignored. What
every field means on each harness is in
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

| Option                                               | What it is                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| `skill`                                              | the skill, by its own name: `"greet"`                              |
| `prompts`                                            | prompts it should fire on, at least one                            |
| `irrelevant`                                         | prompts it should not fire on; none, or at least one               |
| `extensions`, `project`                              | where the skills come from, as in a [request](#runrequest-and-run) |
| `harness`, `model`, `effort`, `timeoutMs`, `sandbox` | as in a request. With no `model`, a Claude Code run is on Sonnet   |

**Name a skill as its author did.** Only when two loaded skills share a name does
one need its plugin in front (`"my-plugin:greet"`); testbud then refuses the bare
name and lists both. The report uses the same names.

Returns `EvalParts` whose report is a `TriggerReport`: `rate`, `perPrompt`
(`{ label, value }` per relevant prompt), `usage`, `competitors` and
`namespace` (the skill's plugin, or `null` for a skill of the project itself). With `irrelevant` it is a `TriggerWithFprReport`, which adds
`falsePositiveRate` and `precision`. A rate's value is a `RateValue`:
`{ rate, k, n, interval }`. Skill bodies are stubbed. Every option is parsed
when `triggerRate` is called, and the skill is checked against the skills the
setup loads before any run.

### `experimental_selectionMatrix` options

| Option                                               | What it is                                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `prompts`                                            | each skill, by its own name, to the prompts it should take, at least one each; a prompt belongs to one skill |
| `extensions`, `project`                              | where the competing skills come from; together they load at least two                                        |
| `harness`, `model`, `effort`, `timeoutMs`, `sandbox` | as on `triggerRate`                                                                                          |

Returns `EvalParts` whose report is a `SelectionMatrixReport`, keyed by the
skills `prompts` names (the rows):

- `recall.<skill>`: how often the skill fired on its own prompts;
- `collision.<skill>`: how often another skill fired on them;
- `matrix.<skill>.<column>`: how often each loaded skill fired on that
  row's prompts, the row's own column included;
- `collisionRate`: the share of every run in which another skill fired;
- `skills`: the columns, every skill the runs load;
- `usage`: the mean cost and duration of the scored runs.

Each rate is a `Stat<RateValue>`. A run whose skill firing the harness cannot
observe is cannot tell, never a run where nothing collided. Skill bodies are
stubbed. Every option is parsed when the battery is called; a skill the setup
does not load, or a setup with fewer than two skills, is refused before any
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

Every case runs once per arm, over the request `task` returns.

**A field an arm names replaces the request's field whole.** Nothing inside it is
merged:

| The request has                          | The arm names                              | The run gets                                           |
| ---------------------------------------- | ------------------------------------------ | ------------------------------------------------------ |
| `project: { files: { "a.js": "…" } }`    | `project: { files: { "CLAUDE.md": "…" } }` | `CLAUDE.md` only                                       |
| `extensions: [a]`                        | `extensions: [b]`                          | `b` only                                               |
| `harness: claudeCode({ allowedTools })`  | `harness: claudeCode({ settings })`        | both options: two values of one harness join by option |
| `harness: claudeCode({ settings: one })` | `harness: claudeCode({ settings: two })`   | `two` only: each option is replaced whole              |

- To share a file between arms, spread it: `files: { ...shared, "CLAUDE.md": rule }`.
- If one arm needs a harness option, put `harness: claudeCode()` in `task`, so
  every run names its harness.

The report is an `AbReport`:

- `arms.<arm>.<field>`: a `Stat<MetricValue>`: `mean`, `n`, `passK`, `std` and
  `se` (absent over one run), `successes` (for a boolean field);
- `deltas.<field>`: a `Stat<AbDeltaValue>`: `verdict` (`better` or `worse`),
  `delta`, `p`, each arm's mean over the compared cases, and `cases` (how many
  got better, worse, stayed the same or had no pair), unmeasured when the test
  finds no signal, with the reason: too few runs, noise, or arms that scored the
  same on every case;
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

- `defineEval`: declare an eval. It returns an `Eval`. A file default-exports one, or [several under keys](../evals.md#several-evals-in-one-file).
- `triggerRate`: the trigger-rate battery.
- `abTest`: the A/B battery.
- `experimental_selectionMatrix`: the selection-matrix battery: which of a plugin's skills takes another's prompts.
- `scorer`: attach an id, options and a schema to a scorer.
- `aggregator`: the same for an aggregator.
- `stat`: build a statistic that carries its own coverage. `meta.show` words its value for the printed line.

### Runners (can spend money)

- `paid_runEval`: run an eval description from a script, exactly as `testbud eval` runs a file. `paid_runEval(def, { adapter })` runs it on another harness (`codexAdapter` from `testbud/harness/codex`), the choice `testbud eval --harness=` makes. Without it the runs drive Claude Code. Returns an `EvalOutcome`: `{ kind: "passed" | "measured" | "failed" | "incomplete" | "inconclusive" | "skipped" | "refused" }`. `incomplete` lost evidence, `inconclusive` has it and got no answer. Both carry the `report` there is. Never throws on a failed run. It sets `process.exitCode` as `testbud eval` would. For an eval with [`targets`](../evals.md#one-eval-on-several-harnesses-or-models) it returns an `EvalTargetsOutcome` instead, with one `EvalOutcome` per target: `outcome.targets.codex`. More kinds may be added, so a `switch` over `kind` keeps a `default`.
- `joinArm`: put an arm's fields over a request, the way `abTest` does. Use it in a battery of your own.
- `experimental_outputStyleArms`: build the `with` and `without` arms of an output-style eval from the style file, as `abTest` arms (`{ with: AbArm; without: AbArm }`).

### Types

- The description: `EvalEnv`, the `env` an eval runs in (more kinds may be added, so a `switch` keeps a `default`), and `EvalHome` (`env.home`). The objects you only write inline, such as the ones `defineEval`, `abTest` and `triggerRate` take, have no exported type.
- The pieces: `Scorer`, `ScoreContext`, `Aggregator`, `ReduceInput`, `InputReader`, `EvalParts`, `StatFn`, and `EvalCapability`, what a piece's `requires` names: `"skillFiring"`, `"skillFiringInferred"`, or an adapter's own `<vendor>:<name>`.
- Sealed outputs: `Run`, `Sample`, `Samples`, `Stat`, `ScoreContext`, `ReduceInput`, `InputReader`, the values, the reports and `JudgeResult` cannot be written as a literal, so a minor release may add a field to them. A test builds one with the doubles in `testbud/eval/testing` ([eval-score.md](eval-score.md)). See [results that may grow](README.md#results-that-may-grow).
- The run: `Run`, `RunRequest`, `AgentSetup` (its `harness`, `model` and `effort`, over the `Setup` every run shares: `project`, `extensions`, `timeoutMs`, `sandbox`), `ExtensionKind` (an extension's `kind`), `ToolIntercept` (one entry of a request's `interceptTools`), `RunWorkspace` (a request's `experimental_workspace`), `RunChange` (one entry of `run.experimental_changes()`, its `kind` a `RunChangeKind`: more may be added, so keep a `default`), `RunSubagent` (one entry of `run.experimental_subagents`), `ShResult`, `RunFile`, `AgentText`. The stub types a request's `experimental_stubs` holds (`ToolStub`, `StubCall`) are on the root, `testbud`.
- The samples: `Samples`, `Sample`, `CaseSamples`, `Dropped`, `DropReason`, and `RunLoss` (what ended an errored run: `timed-out`, `exited`, `signal`, `harness-error`, `hook-not-launched`, `hook-launch-unknown`, `parse-failed`, `not-started`, `setup-failed`, `rate-limited`, `model-substituted`, `instructions-missing`, `stub-unanswered`, `subagents-cut`, `intercept-not-enforced`, `over-budget`, `run-failed`, `not-evidence`; more kinds may be added, so a `switch` keeps a `default`).
- The verdict: `Stat`, `Joint`, `Claim`, `Claims`, `Coverage`, `CoverageCounts`, `CannotTell`, `Scored`.
- The bill: `Bill`, `UsageSummary` (totals over every run, with the count that reported nothing).
- The values: `RateValue`, `MetricValue`, `MeanValue`, `MedianValue`, `UsageValue`, `AbDeltaValue`, `AbCases`, `Better`, `Interval`.
- The skills a run loads: `LoadedSkill`, one skill `io.skills` returns (its `id`, `name` and `plugin`).
- The batteries: `TriggerCase`, `TriggerReport`, `TriggerWithFprReport`, `AbArm`, `ArmedCase`, `AbReport`, `Field`, `SelectionCase`, `SelectionMatrixReport`.
- A piece's options: `PieceMeta`, `PieceLabel`, `ParsedMeta`, `WithMeta`, `KeyData`, `KeySchema`, `KeyResult`, `KeyIssue`, and `KeyDir`, what `experimental_keyDir(path)` returns: a directory in a key, which the lock hashes by content rather than by path.
- `AbVerdict`: the `verdict` of an `AbDeltaValue`, `"better"` or `"worse"` (more may be added, so a `switch` keeps a `default`).
- `Eval`: what `defineEval` returns. Pass it to `paid_runEval`, or export it. It has no field to read.
- `EvalOutcome`, `EvalTargetsOutcome` (its `targets` holds one `EvalOutcome` under each target's key), `JudgeOptions`, `JudgeResult`.
- Skill ids: `SkillId` (this project's skill ids), `SkillIdOf` (the generated union, or `string` before `generate types` has run), `Register` (the interface `generate types` fills), `LiteralSkill` (one literal id is checked against them).
