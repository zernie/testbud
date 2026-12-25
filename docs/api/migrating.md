# Migrating between versions

The migration tables for names the testing API and the adapter kit renamed or moved, with what to write instead.

## Migrating to v83.2

### For an adapter author: a layout names files and folders in lists

A layout can now name several files or folders for one thing. Every list is
ordered highest precedence first
([what each order decides](../authoring-an-adapter.md#the-lists-in-a-layout)).
The old single fields are deleted. A folder is now spelled in full, from the
repository root.

| Before                                             | After                                                                         |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| `manifestPath: p`                                  | `manifests: [{ path: p, codec }]`; `[]` for no manifest                       |
| `marketplacePath: p`                               | `marketplaces: [p]`                                                           |
| `hooksConventionPath: p`                           | `hookFiles: [{ kind: "file", path: p, scope }]`                               |
| `settingsPath: p`                                  | `settings: { repo: [{ path: p, codec }] }`                                    |
| `settingsLocalInfix: "local"`                      | `settings.local: [{ path: ".x/settings.local.json", codec }]`, the whole path |
| `settings: codec`                                  | the `codec` of each file in `settings`, `manifests` and `mcpFiles`            |
| `surfaces: { skill: "skills" }`                    | a list per kind: `surfaces: { skill: [{ dir: "skills", scope: "plugin" }] }`  |
| `userSurfaceRoot: ".x"`                            | a folder of its own in each list: `{ dir: ".x/skills", scope: "project" }`    |
| `rulesDir: "rules"`                                | `rules: [{ dir: ".x/rules", scope: "project" }]`, the whole path              |
| `pluginRootToken` on the layout                    | `pluginRootTokens: ["${X}"]`; `[]` for none                                   |
| `pluginRootToken` on the dialect                   | deleted: the layout alone names the tokens                                    |
| `mcpConfigFile: p`                                 | `mcpFiles: [{ path: p, codec, key }]`                                         |
| `mcpFileSyntax: "jsonc"`                           | `codec: settingsCodecs.jsonc` on that file                                    |
| `mcpManifestKey: "mcpServers"`                     | the manifest as a file of `mcpFiles`, with `key: ["mcpServers"]`              |
| `lspServers.configFile: p`                         | `lspServers.files: [p]`                                                       |
| `outputStyles.dir: "output-styles"`                | `outputStyles.folders: [{ dir, scope }]`, each a whole path                   |
| `mcpToolPattern` on the dialect                    | `mcpTool`: `joinedMcpNames(prefix, separator)`, or your own `{ name, read }`  |
| the type `SurfaceDirs`                             | `SurfaceFolders`                                                              |
| `layouts.surfaceDirs(layout)`: one folder per kind | every folder of every kind                                                    |
| a run parser with no `mcp` on a `ToolCall`         | fill `mcp: { server, tool }` on every MCP call, for `check.mcp()`             |

<!-- testbud:ignore -->

```ts
// before
const layout: PluginLayout = {
  // …name, instructionFile, owns and instructionChain stay
  manifestPath: ".myagent/config.json",
  settingsPath: ".myagent/settings.json",
  settings: settingsCodecs.json,
  surfaces: { skill: "skills", agent: "agents" },
  userSurfaceRoot: ".myagent",
  rulesDir: "rules",
  pluginRootToken: "${MY_PLUGIN_ROOT}",
  mcpConfigFile: ".mcp.json",
  mcpManifestKey: "mcpServers",
};

// after
const json = settingsCodecs.json;
const manifest = { path: ".myagent/config.json", codec: json };
const layout: PluginLayout = {
  // …name, instructionFile, owns and instructionChain stay
  manifests: [manifest],
  settings: { repo: [{ path: ".myagent/settings.json", codec: json }] },
  surfaces: {
    skill: [
      { dir: ".myagent/skills", scope: "project" },
      { dir: "skills", scope: "plugin" },
    ],
    agent: [
      { dir: ".myagent/agents", scope: "project" },
      { dir: "agents", scope: "plugin" },
    ],
  },
  rules: [{ dir: ".myagent/rules", scope: "project" }],
  pluginRootTokens: ["${MY_PLUGIN_ROOT}"],
  mcpFiles: [
    { ...manifest, key: ["mcpServers"] },
    { path: ".mcp.json", codec: json, key: ["mcpServers"] },
  ],
};
```

## Migrating to v82

### For an eval author: an eval takes the setup a test takes

A request, an arm and a battery now name the project, the extensions and the
harness the way `runHarnessTest` does. What only one harness understands goes in
its harness value: `claudeCode({ … })` from `testbud/harness/claude-code`, or
`codex({ … })` from `testbud/harness/codex`.

<!-- testbud:ignore -->

```ts
// before
task: (c) => ({
  prompt: c.prompt,
  project: "fixtures/sum",
  plugin: ".",
  allowedTools: ["Read"],
  settings,
}),

// after
task: (c) => ({
  prompt: c.prompt,
  project: { dir: "fixtures/sum" },
  extensions: [{ kind: "plugin", dir: "." }],
  harness: claudeCode({ allowedTools: ["Read"], settings }),
}),
```

**In a request, an arm or a battery:**

| Before                                                  | After                                                                                                                                    |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin: "."`                                           | `extensions: [{ kind: "plugin", dir: "." }]`                                                                                             |
| `plugin: ["./a", "./b"]`                                | one entry each: `extensions: [{ kind: "plugin", dir: "./a" }, { kind: "plugin", dir: "./b" }]`                                           |
| `skillsDir: "./skills"`                                 | `extensions: [{ kind: "skills", dir: "./skills" }]`; it can stand beside a plugin                                                        |
| `project: "fixtures/sum"`                               | `project: { dir: "fixtures/sum" }`; `{ files: { … } }` stays                                                                             |
| `settings`, `allowedTools`, `tools`, `permissionMode`   | the same name inside `harness: claudeCode({ … })`                                                                                        |
| `settings` for Codex                                    | `harness: codex({ settings })`                                                                                                           |
| a plugin's files copied before the runs                 | each run loads its own copy, without the files git ignores; `includeIgnored: ["dist"]` brings one along                                  |
| an arm with `settings`, over a request with other tools | `harness` in both: two values of one harness join option by option, every other field is replaced whole ([arms](eval.md#abtest-options)) |

**In the eval, and in what it reports:**

| Before                                                                   | After                                                                                                               |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `permissionMode` on `defineEval`                                         | `harness: claudeCode({ permissionMode })` in the request                                                            |
| `defaultModel` on `defineEval` or a battery's parts                      | `model`; `triggerRate` and `experimental_selectionMatrix` still run on Sonnet on Claude Code when nothing names one |
| `skill: "my-plugin:greet"`, `experimental_skillFired("my-plugin:greet")` | `"greet"`; the plugin in front is needed only when two loaded skills share a name                                   |
| `prompts: { "my-plugin:greet": […] }` in the matrix                      | `prompts: { greet: […] }`                                                                                           |
| `run.skills.fired[].id === "my-plugin:greet"`                            | `=== "greet"`, on every harness; `my-plugin:greet` only when two loaded skills share the name                       |
| `report.namespace`, always a string                                      | `null` for a skill of the project itself                                                                            |
| `io.skillIds(dir)` in a `task` or a scorer                               | `io.skills({ extensions })`: a list of `LoadedSkill`, each with `id`, `name` and `plugin`                           |
| `fakeIo({ skillIds })`                                                   | `fakeIo({ plugin, skills, projectSkills })`: the names, and `io.skills` builds the list from them                   |
| the types `RunProjectFiles` and `TriggerRequest`                         | `RunRequest["project"]` and `RunRequest`                                                                            |

An old field is refused before any run, and the message names its new place.
⚠️ TypeScript does not flag one inside what a `task` arrow returns, so run
`testbud eval` once after the change.

### For an eval author: the new lock, and several evals in one file

- **Record every lock again.** `testbud eval --check` refuses a lock an older
  testbud wrote and says to run `testbud eval --update`. That runs the evals, so
  it spends quota.
- **One file can hold several evals**:
  `export default { greet: defineEval(…), wave: defineEval(…) }`. Each has its own
  verdict and lock, and `testbud eval file::greet` runs one
  ([how](../evals.md#several-evals-in-one-file)).
- ⚠️ **Moving a file's only eval into such an object gives it a new lock**, so its runs are
  bought again. Do it in the same change as the `--update` above to pay once.

- **One eval can run on several harnesses or models** with
  [`targets`](../evals.md#one-eval-on-several-harnesses-or-models). `--harness=` is
  refused for such an eval: name a target with `file::key::target`.
- **`defineEval` returns an `Eval`**, which has no field to read. The type
  `KitEvalDefinition` is gone: write `Eval` from `testbud/eval`.

### For an eval author: `tools` limits, `allowedTools` approves

`tools` used to approve tools and limit nothing, so an eval with
`tools: ["Read"]` still offered the agent `Bash`. The two facts now have two
options of `claudeCode()`.

| Before                                              | After                                                                         |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| `tools: ["Bash"]` in a request, an arm or a battery | `claudeCode({ allowedTools: ["Bash"] })`                                      |
| `tools` meant to limit the agent                    | `claudeCode({ tools: ["Read"], allowedTools: ["Read"] })`: only `Read` exists |
| no `tools`, and a run that needed `NotebookEdit`    | nothing: `NotebookEdit` joined the approved tools                             |

A request with `tools` and no `allowedTools` is refused before any run, so an
old eval cannot change meaning silently. `tools` takes built-in names only: a
permission rule (`Bash(git *)`) belongs in `allowedTools`, and to remove an MCP
tool you remove its server. `codex()` has neither option: Codex runs with every
call already approved.

### For an eval author: a run keeps the permission mode you gave it

testbud passed `--permission-mode acceptEdits` to every Claude Code eval run. It
replaced a mode the request's settings named, and it accepted edits that
`allowedTools` left out. Now testbud passes a mode only when you name one, and a
run starts in Claude Code's `default` mode otherwise.

| Before                                                         | After                                                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `settings: { permissions: { defaultMode: "plan" } }`, ignored  | honoured in `claudeCode({ settings })`; or write `claudeCode({ permissionMode: "plan" })` |
| an approval list without `Edit` or `Write`, and edits that ran | add them to `allowedTools`, or set `permissionMode: "acceptEdits"`                        |
| a project or user settings file with its own `defaultMode`     | the eval stops as a setup failure: set `permissionMode`                                   |

### For an eval author: `passes` takes every check, and a check that cannot tell says so

Checks were written for a test's trace. On an eval's run some of them gave one
answer whatever the agent did: `check.turns` always failed,
`check.writes({ include })` always passed. Now each check reads a test's trace
and an eval's run through one reader
([which checks can score a run](eval-score.md#which-checks-can-score-a-run)).
Run an eval again if it scored `check.turns`, `check.writes`, `check.hook` or
`check.subagent`: its old numbers do not describe the agent.

| Before                                                              | After                                                       |
| ------------------------------------------------------------------- | ----------------------------------------------------------- |
| `passes<T, C>(check)`                                               | `passes<C>(check)`; `check` is a `PassCheck<Run>`           |
| `passes(check.received(…))`, `check.delivered()`, `check.egress(…)` | a type error, and a throw in JavaScript: check it in a test |
| `passes(check.hook(…))`, always `false`                             | always cannot tell: check the hook in a test                |
| `check(name, async (run) => …)`, always passed                      | throws: write the rule as a scorer, `async ({ run }) => …`  |
| `check(name, fn)` where `fn` throws, scored `false`                 | the eval stops with that error, as for any scorer           |
| `expect(run).toHaveCreated(path)` on an eval's run, always passed   | throws: use `passes(check.writes({ include: [path] }))`     |
| a Codex MCP call named `mcp_tool_call`                              | `mcp__<server>__<tool>`, so `check.mcp(server, tool)` works |

### For a test author: a missing fact is `unknown`, not a failure

| Before                                                                    | After                                                                               |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| a check failed because the run recorded no such fact                      | the verdict is `unknown`; `assertChecks` throws `CannotTellError`                   |
| `check.subagent(name, [check.turns(…)])`, judged on zero turns            | `unknown`: a subagent's record holds its tool calls and its reply                   |
| `trace.file(path)` and `toHaveCreated(path)` on a path that is unreadable | throw the reason; `null` means the file is absent                                   |
| `result.score !== "unknown"`, then `result.pass`                          | compare `score` with `"pass"` or `"fail"`; give a `switch` over `score` a `default` |
| a variable typed `Check<…>` holding `check.writes` with exact paths       | `PathWritesCheck`                                                                   |
| an object literal typed `CheckVocabulary`                                 | use `check` itself: a new check may be added in a minor release                     |

### For a test author: the harness is a value, and holds its own options

The first argument of `runHarnessTest` is `claudeCode({ … })` or `codex({ … })`,
not an adapter. What only one harness understands goes inside it, and the spec
keeps what every harness shares: `project`, `extensions`, `prompt`, `model`,
`sandbox`, `timeoutMs`. An old key in the spec is a type error, and in plain
JavaScript a refusal that names the new place.

| Before                                                                       | After                                                                                                             |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `runHarnessTest(claudeCodeAdapter, spec)`                                    | `runHarnessTest(claudeCode(), spec)`, from `testbud/harness/claude-code`                                          |
| `runHarnessTest(codexAdapter, spec)`                                         | `runHarnessTest(codex(), spec)`, from `testbud/harness/codex`                                                     |
| `tools: ["Read"]` in the spec                                                | `claudeCode({ tools: ["Read"] })`                                                                                 |
| `allowedTools: ["Skill"]` in the spec                                        | `claudeCode({ allowedTools: ["Skill"] })`                                                                         |
| `userSettings: { … }` in the spec                                            | `claudeCode({ userSettings: { … } })` or `codex({ userSettings: { … } })`                                         |
| `outputStyle: "<file>"` in the spec                                          | `claudeCode({ outputStyle: "<file>" })`                                                                           |
| no way to set a value above the project's own settings                       | `settings` in `claudeCode()` or `codex()`                                                                         |
| a folder of loose skills, written into `project: { files }`                  | `extensions: [{ kind: "skills", dir }]`; Claude Code shows such a skill as `testbud-loose-skills:<name>`          |
| `codex({ userSettings: { model } })`                                         | `codex({ settings: { model } })`                                                                                  |
| `approval_policy`, `sandbox_mode` or `model_provider` in Codex user settings | drop it: testbud sets it or Codex ignores it, so it is refused ([the list](../harness-testing-codex.md#settings)) |
| `check.received(…)` on Codex, over the prompt text alone                     | the same check sees the whole request; look for a phrase only your file has                                       |

### For anyone who reads a result: a list of words may grow

A word or a kind that testbud hands out may be joined by another in a minor
release, so TypeScript now refuses a `switch` or a table that lists today's and
stops there. Keep a `default`.

| Before                                                                   | After                                                             |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| a `switch` over every `verdict`, `confinement.kind`, … and nothing after | the same `switch` with a `default`                                |
| `Record<HookVerdict, string>`, one text per word                         | `Partial<Record<string, string>>`, and a text for a word it lacks |
| the types `ReadFailure` and `ListFailure`                                | `PluginNotLoadedReason`, the `reason` in `LoadedPlugin.notLoaded` |

It holds for these types:

- **A run's result:** `HookVerdict`, `HookDecision`, `BlockMechanism`,
  `HookDelivery`, `DeliveryChannel`, `Termination`, `StubOutcome`,
  `HookProgramOutcome`, `GuardrailRun`.
- **Its sandbox:** `Confinement`, `ConfinedProfile`, `ConfinedEnv`,
  `ConfinedProcesses`, `ConfineNetwork`, `Writable`, `UnconfinedWhy`, `Missing`,
  `SandboxTool`, `UsernsKnob`.
- **An eval:** `AbVerdict`, `RunChangeKind`.
- **The rest:** `BashEffect`, `PluginNotLoadedReason`, `ManifestPathProblem`, `RunLevel`.

### For an adapter author: give your users a harness

| Before                                                                  | After                                                                                                                                              |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| users pass your adapter to `runHarnessTest`                             | export `harnessOf<Options>(yourAdapter, { options })`, and they pass what it returns ([how](../authoring-an-adapter.md#give-your-users-a-harness)) |
| `experimental_runCapabilityProbe(yourAdapter, key, runner)`             | pass the function that makes the harness: `experimental_runCapabilityProbe(yourHarness, key, runner)`                                              |
| a driver that reads `ctx.tools`, `ctx.allowedTools` or `world.settings` | `ctx.options.tools`, `ctx.options.allowedTools`, `world.options.userSettings`                                                                      |
| `extensionKinds: ["plugin"]`                                            | add `"skills"` once your driver loads a folder of `<name>/SKILL.md`                                                                                |
| no way to load an extension without a flag for it                       | `installExtensions(world)` on the driver puts it into the project copy                                                                             |

### For an adapter author: declare what your runner acts on

An eval refuses a request field your driver does not declare. Before, a field
your runner ignored was still written to the lock and the report.

| Before                                                       | After                                                                                                                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| no `runDefaults`; a plugin or settings in an eval ran        | declare `runDefaults`, or every such field is refused before a run                                                                                           |
| `runDefaults` with no word on `effort`                       | `effort: { kind: "passed" }`, or `harness-picks` with the reason                                                                                             |
| `runDefaults` with no word on the permission mode            | `permissionMode: { kind: "passed", default, reportedAs, settingsKey }`, or `harness-picks` with the reason                                                   |
| `runDefaults` with no word on plugins                        | `plugin: { kind: "passed" }`, or `harness-picks` with the reason                                                                                             |
| a runner that reads `args.model === ""`                      | `args.model` is absent when nobody named one                                                                                                                 |
| a runner that reads `args.tools`                             | `args.allowedTools`, absent when nobody named any; `args.availableTools` limits which tools exist                                                            |
| `tools: { kind: "passed", tools: [...] }` in `runDefaults`   | `allowedTools: { kind: "passed", tools: [...] }` for the approved tools, and `tools: { kind: "passed", builtIn }` if your runner can limit which tools exist |
| an eval with `env.home`, on a driver that says nothing of it | `experimental_home: { kind: "seeded" }` if your agent reads the run's `HOME`, or `refused` with the reason                                                   |
| `AgentRunner` as a function type                             | an interface you call the same way, with an optional `refusal(env)`: why it could start nothing here                                                         |
| `recipe` and `egressProbe` in `containerImage`               | `experimental_recipe` and `experimental_egressProbe`, both optional                                                                                          |

## Migrating to v81

v81 replaces `isError` on `ToolCall` and `SkillFire` with `outcome`. One `true`
stood for two facts: the call ran and failed, or a hook refused it. A guard test
that read it passed on a command that broke by itself.

| Before                                               | After                                                                 |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| `call.isError` in a test that a guard blocked a call | `call.outcome.state === "denied"`                                     |
| `call.isError` in a test that a command failed       | `call.outcome.state === "failed"`                                     |
| `!call.isError`                                      | `call.outcome.state === "succeeded"`                                  |
| `isError: false` in a trace or a parser you wrote    | `outcome: { state: "succeeded" }`                                     |
| `isError: true` in a trace or a parser you wrote     | `outcome: { state: "failed" }`, or `"denied"` when a guard refused it |
| a parser that cannot tell which of the two it was    | `outcome: { state: "unknown", why: "what the harness left out" }`     |

A trace you build by hand in the old shape throws and names the call. An adapter
whose parser still sends `isError` loses the run, and the message names `outcome`.

Three results read differently:

- `check.skill` says "was denied before it ran" or "was invoked but failed", where
  it said "was invoked but errored". It cannot tell when the outcome is unknown.
- `whichSkill()` skips an activation that failed or was denied, and returns the
  first that did neither.
- On Codex, a skill whose instructions could not be read no longer counts as fired.

Compare `outcome.state`, not the whole object. A later release may name more
states, only for calls that are `unknown` today.

## Migrating to v80

v80 splits the eval outcome `incomplete` in two. Both still exit `3`.

| `outcome.kind`                       | When                                                                               | What to do                          |
| ------------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------- |
| `incomplete`                         | evidence was lost: more runs failed or could not be scored than `missing` allows   | run it again, or fix what lost them |
| `inconclusive` (was in `incomplete`) | the runs are there and gave no answer: an A/B with no signal, a claim over no case | change the cases or raise `trials`  |

A `switch` or an `if` that handled `incomplete` as "no claim was judged" now
handles both kinds. Each carries `message` and `report`; the report of an
`incomplete` eval covers the runs that are left, and is `undefined` when it
could not be built.

`testbud eval` also prints more: each eval's scores under its cost line, and
`inconclusive` and `incomplete` files in the summary under their own names, not
as `failed`. A lock recorded earlier replays to the same verdict; its lines show
each statistic's raw fields until the next `--update`.

## Migrating to v76

v76 removes the older eval shape: an eval file that declares one measurement key
(`runEval`, `measureTriggerRate` or `measureSelectionMatrix`), its report
readers (`assertRates`, `compare`, `assertImproves`, `assertNoRegression`,
`assertNoCollision`), `toBeatBaseline`, the eval drivers, `defineEval` on
`testbud`, and `paid_judge` and `paid_judged` on `testbud/eval` (grade with
`paid_judged` from [`testbud/eval/score`](eval-score.md), or `ctx.judge` in your
own scorer). An adapter's `evalDriverExport` is gone with them: delete it. An eval file that still uses them
is refused, and the message names the missing import or key. Rewrite it with the
table in [Old to new, one construct at a time](#old-to-new-one-construct-at-a-time).
The sections for earlier versions show the shape as it was then.

These have no replacement yet:

| What the older shape did                                     | Issue                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------ |
| run the trials in Docker (`env: { kind: "docker" }`)         | [#1343](https://github.com/zernie/testbud/issues/1343) |
| gate against a saved baseline (`assertNoRegression`)         | [#1347](https://github.com/zernie/testbud/issues/1347) |
| turn the context check off (`experimental_contextCheck`)     | [#1348](https://github.com/zernie/testbud/issues/1348) |
| list the prompts a second report gained and lost (`compare`) | [#1349](https://github.com/zernie/testbud/issues/1349) |
| score a recorded run again (`cache`)                         | [#1350](https://github.com/zernie/testbud/issues/1350) |
| cases from your own fixes (`experimental_regressionCases`)   | [#1351](https://github.com/zernie/testbud/issues/1351) |

Retries for a rate-limited request and the pause between runs are not carried
over. The agent CLI already retries a limited request itself (Claude Code:
[up to 10 times](https://code.claude.com/docs/en/errors.md#automatic-retries)).

## Migrating an eval to `cases`, `task`, `score` and `report`

An eval file in the older shape declared one measurement key, `runEval`,
`measureTriggerRate` or `measureSelectionMatrix`, and gated its report with
`assertRates`, `assertImproves`, `assertNoRegression` or `compare`. A new eval is
`defineEval({ cases, trials, task, score, report, assert })`, usually with a
battery spread in: [`testbud/eval`](eval.md).

Before:

<!-- testbud:ignore -->

```ts
import { check, defineEval, type TriggerRateReport } from "testbud";
import { assertRates } from "testbud/eval";

export default defineEval({
  measureTriggerRate: {
    pluginDir: ".",
    prompts: ["say hi to the team", "greet the new hire"],
    irrelevantPrompts: ["sum 2 and 3"],
    fired: check.skill("my-plugin:greet"),
    trials: 5,
  },
  assert: (report: TriggerRateReport) =>
    assertRates(report, { min: 0.8, maxFalsePositive: 0.1 }),
});
```

After:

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
    r.rate.atLeast(0.8, (v) => v.rate),
    r.falsePositiveRate.atMost(0.1, (v) => v.rate),
  ],
});
```

### Old to new, one construct at a time

| Before                                                                           | After                                                                                                                                  |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `measureTriggerRate: { pluginDir, prompts, trials }`                             | `...triggerRate({ extensions, skill, prompts })`, with `trials` beside it                                                              |
| `fired: check.skill("my-plugin:greet")`                                          | `skill: "greet"`, checked against the skills the setup loads before any run                                                            |
| `irrelevantPrompts: ["…"]`                                                       | `irrelevant: ["…"]`                                                                                                                    |
| `stubSkillBodies: true` in a trigger-rate spec                                   | nothing: `triggerRate` always stubs skill bodies                                                                                       |
| the trigger-rate default model, `"sonnet"`                                       | the same on Claude Code: Sonnet unless `model` names another                                                                           |
| `minModel`: a run below sonnet refused                                           | no floor: nothing refuses a weaker model, so set `model` yourself                                                                      |
| `skillsDir: ".claude/skills"` or `fixture: { … }`                                | `extensions: [{ kind: "skills", dir: ".claude/skills" }]` and `project: { files }`                                                     |
| `runEval: { arms, task, measure, trials }`                                       | `...abTest({ cases, arms, task, score, baseline, treatment, better })`                                                                 |
| `task: "…"` (one string)                                                         | `cases: () => [{ prompt: "…" }]` and `task: (c) => ({ prompt: c.prompt })`                                                             |
| `project` and `extensions` in the measurement spec                               | the same fields, in the request `task` returns                                                                                         |
| `name` inside the measurement spec                                               | `name` on `defineEval`                                                                                                                 |
| `measure: (ctx) => ({ ok: ctx.file("a") !== null })`                             | `score: async (run) => ({ ok: (await run.file("a")).state === "present" })`                                                            |
| `checks: [check.skill(id)]` with no `arms`                                       | `score: experimental_skillFired(id)`, `report: summary({ rate: rate() })`                                                              |
| `checks: [paid_judged(rubric)]`                                                  | `score: paid_judged(rubric)` from `testbud/eval/score`, `report: summary({ rate: rate() })`                                            |
| `ctx.usage` and a cost gate                                                      | `score: cost()`, `report: usage()`, `assert: (r) => r.cost.atMost(0.05, (v) => v.mean)`                                                |
| `assertRates(report, { min: 0.8 })`                                              | `r.rate.atLeast(0.8, (v) => v.rate)`; `(v) => v.interval.lo` is the `bound: "lower"` form                                              |
| `assertRates(report, { maxFalsePositive: 0.1 })`                                 | `r.falsePositiveRate.atMost(0.1, (v) => v.rate)`                                                                                       |
| `assertImproves(report, { arm, metric, significant: true })`                     | `r.deltas.<metric>.equals("better", (v) => v.verdict)`                                                                                 |
| `measureSelectionMatrix: { pluginDir, prompts: { greet: { prompts } }, trials }` | `...experimental_selectionMatrix({ extensions, prompts: { greet: prompts } })`, with `trials` beside it                                |
| `measureSelectionMatrix` with no `prompts` (derived from the descriptions)       | write the prompts: the battery derives none                                                                                            |
| the selection-matrix default model, `"sonnet"`                                   | the same on Claude Code: Sonnet unless `model` names another                                                                           |
| `assertNoCollision(report)` or `assertNoCollision(report, { maxOffDiagonal })`   | `r.collision.every((c) => c.atMost(max, (v) => v.rate))`, `max` 0 for the bare call                                                    |
| `assertNoCollision(report, { maxPluginCollision })`                              | `r.collisionRate.atMost(max, (v) => v.rate)`                                                                                           |
| `report.matrix[i][j]` (a count, by position in `report.skills`)                  | `r.matrix[row][column]` by skill id, a `Stat<RateValue>`: `k` is the count, `rate` its share; the columns are every loaded skill       |
| `import { defineEval } from "testbud"`                                           | `import { defineEval } from "testbud/eval"`                                                                                            |
| `paid_judged` imported from `testbud/eval`                                       | `paid_judged` from `testbud/eval/score`                                                                                                |
| `compare(report, base, arm)[metric].gap`                                         | `r.deltas.<metric>.atLeast(min, (v) => v.delta)`, treatment minus baseline                                                             |
| `compare(report, base, arm)[metric].verdict`                                     | `r.deltas.<metric>.equals("better", (v) => v.verdict)`                                                                                 |
| `lowerIsBetter: ["cost"]`                                                        | `better: { cost: "lower" }` on the `abTest`                                                                                            |
| two trigger-rate reports on two models, compared                                 | two arms that differ in `model` ([the cheaper-model floor](../evals.md#is-a-cheaper-model-good-enough-the-floor))                      |
| `evalDriver: paid_claudeEvalDriver` or `paid_codexEvalDriver`                    | `testbud eval --harness=<name>`, or `paid_runEval(def, { adapter })`                                                                   |
| `env` inside `runEval`                                                           | `env` on the definition: `{ kind: "local", … }`                                                                                        |
| `env: { kind: "inherit" }` or `{ kind: "ephemeral" }`                            | `env: { kind: "local", inherit: "all", reason }` or `{ kind: "local", inherit: "none" }`                                               |
| `cache`, `cacheDir`                                                              | the [eval lock](../eval-lock.md): `testbud eval --check` checks a recorded result with no model                                        |
| `stubs: [gh]` and `ctx.stubCalls`                                                | `experimental_stubs: [gh]` in the request, and `run.experimental_stubCalls`                                                            |
| `interceptTools`                                                                 | `interceptTools` in the request ([`RunRequest`](eval.md#runrequest-and-run))                                                           |
| `experimental_workspace`, with `deps: { kind: "node-modules" }`                  | `experimental_workspace` in the request, with `deps: "node-modules"`                                                                   |
| `ctx.experimental_workspace`, the diff                                           | `run.experimental_changes()` in `score`                                                                                                |
| `check.subagent(name, checks)` in an eval                                        | `passes(check.subagent(name, checks))`, or `run.experimental_subagents` in `score`: each `name`, `toolCalls` and `output` (`Reported`) |
| arms from `experimental_outputStyleArms`                                         | the same call: it returns `abTest` arms, `baseline: "without"`, `treatment: "with"`                                                    |
| `toBeatBaseline` (the vitest / jest matcher)                                     | claims on `r.deltas` in the eval's own `assert`                                                                                        |

### An eval file that ran itself (v57)

A file that called a runner at the top level fails with a message naming
[Eval files describe their eval](../evals.md#eval-files-describe-their-eval).
Take the runner call out of the module body and make the file a description:

```js
// before: removed in v57
const trials = Number(process.env.TESTBUD_TRIALS || process.argv[2] || 3);
const report = await paid_measureTriggerRate({ …spec…, trials });
console.log(formatTriggerRateReport(report));
if (report.n === 0) throw new Error("no runs executed");
assertRates(report, { min: 0.8 });
```

```js
// after
export default defineEval({
  ...triggerRate({ extensions, skill, prompts }),
  trials: 3,
  model: "sonnet",
  assert: (r) => r.rate.atLeast(0.8, (v) => v.rate),
});
```

`testbud eval` reads `trials`, prints the report and fails a run that executed
zero trials, so the trials line, the print and the `report.n === 0` check go. A
capability probe that sat at the top of the file becomes `skipIf()`. Run it
with `testbud eval x.eval.mjs`.

## The battery's bypass refuses what it cannot honour

`runGuardrail` and `experimental_runPluginGuards` parse `unconfinedBattery`
once, before any case runs, for a compiled hook and a command string alike.
Beside it, an option that needs the sandbox is a type error, and a
`TypeError` naming both options in plain JavaScript. Each used to be dropped
silently while every case ran unconfined.

| Was                                                                                       | Write instead                                                                                                        |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `unconfinedBattery` beside `sandbox: "strict"`                                            | drop one: `"strict"` refuses every unconfined run                                                                    |
| `unconfinedBattery` beside `recordEgress: true` or `egress`                               | drop one: both need the sandbox's proxy                                                                              |
| `unconfinedBattery` beside `writable`                                                     | drop one: `writable` widens a sandbox the bypass turns off                                                           |
| one options object shared by a confined run and an unconfined one (`writable` always set) | build each run's options on its own: the type is a union, `BatteryBypassOption`, so the bypass arm has no `writable` |
| `interface X extends RunGuardrailOptions` (or `RunPluginGuardsOptions`)                   | `type X = RunGuardrailOptions & { … }`: both are type aliases now, and an interface cannot extend a union            |

## Migrating to v70: one `sandbox` option, `userSettings`

Every runner (`runHook`, `runScript`, `runHarnessTest`, `runEval`,
`measureTriggerRate`) takes the same `sandbox` value, parsed once before
anything runs: `"auto"` (the default), `"strict"`,
`{ external: "<what isolates it>" }` or `{ dangerouslyUnsandboxed: "<why>" }`.
A removed spelling is a type error, and a `TypeError` naming the replacement in
plain JavaScript.

| Was                                                                                           | Write instead                                                                                                                                   |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `sandbox: { off: "<why>" }`                                                                   | `sandbox: { dangerouslyUnsandboxed: "<why>" }`                                                                                                  |
| `sandbox: false`                                                                              | `sandbox: { dangerouslyUnsandboxed: "<why>" }`: the reason is printed with the run                                                              |
| an opt-out because a container or a throwaway VM already isolates the run                     | `sandbox: { external: "<what isolates it>" }`; under `TESTBUD_EXPECT_SANDBOX=1` it runs only where a container or hosted-runner marker is found |
| an opt-out beside `writable` (it was dropped silently)                                        | drop one: `writable` exists only inside the sandbox, so the pair is a `TypeError`                                                               |
| a `runEval` opt-out beside `env: { kind: "local", inherit: "all" }` (it was dropped silently) | drop one: `inherit: "all"` already runs without the sandbox, so the pair is a `TypeError`                                                       |
| `runHarnessTest({ settings })`                                                                | `runHarnessTest(claudeCode({ userSettings }), spec)`: the user layer of the run's throwaway HOME, never the project                             |
| `userSettings` on a spec typed over two harnesses                                             | type the spec over one harness: a settings record is one harness's format                                                                       |
| an eval arm's `settings` on a harness that takes no settings file for one run                 | put what it holds in the arm's project: `runEval` now refuses the arm before trial 1                                                            |
| the `SandboxMode` type                                                                        | `SandboxOption`                                                                                                                                 |

`EvalArm.settings` keeps its name. `EvalArm<A>` takes an adapter type, so an
arm typed over two harnesses refuses `settings` at compile time; nothing infers
`A` from a spec, so the runtime check above is what catches the rest.

## Migrating to the sandbox default

`runHook` and `runScript` run your own code in the sandbox (srt: Seatbelt on
macOS, bubblewrap on Linux). Where the sandbox cannot run, they refuse and
name the fix. Only your own `sandbox: { dangerouslyUnsandboxed: "<why>" }` runs code without it.
A confined run reads what you can, minus credential stores; writes only a
scratch directory, its `cwd` and any `writable` paths; and reaches no
network. A deny in the sandbox counts only when the hook lets a harmless
canary through, and testbud never re-runs a hook outside the sandbox to find
out more.

| What turns red                                                                | Write instead                                                                                    |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| a hook that writes outside scratch and `cwd`                                  | `writable: ["/abs/dir"]` (a credential store is a `TypeError`)                                   |
| a hook that needs the network                                                 | `egress: { allow: ["host"] }`                                                                    |
| a fail-closed guard the sandbox breaks (`verdict: "inconclusive"`)            | give it what it needs, or fix its fail-closed branch                                             |
| a guard that denies every call, or keys on the tool name only                 | declare its `condition`, or `sandbox: { dangerouslyUnsandboxed: "<why>" }`                       |
| a test on a machine with no working sandbox (it now throws)                   | install what the error names, or `sandbox: { dangerouslyUnsandboxed: "<why>" }`                  |
| a test asserting `filesWritten === undefined`                                 | `sandbox: { dangerouslyUnsandboxed: "<why>" }` for that run, or assert the list                  |
| `r.blocked` on a timed-out or inconclusive run (it now throws)                | `r.verdict`                                                                                      |
| `sandbox: false`                                                              | `sandbox: { dangerouslyUnsandboxed: "<why>" }` (`false` is a `TypeError` since v70)              |
| `sandbox: false` (or `{ off }`) beside `recordEgress`/`egress`                | drop one: both need the sandbox, so the pair is a `TypeError`                                    |
| a machine that must never run unconfined                                      | set `TESTBUD_EXPECT_SANDBOX=1`: a run without the sandbox refuses                                |
| `runGuardrail` on a machine with no working sandbox (it now throws)           | install what the error names, or `unconfinedBattery: { reason }`                                 |
| `runGuardrail(hook, set, { sandbox: { off } })` to skip the sandbox           | `unconfinedBattery: { reason }`: `sandbox` does not move the battery                             |
| a `runHarnessTest` whose own hooks write outside the run or reach the network | `sandbox: { dangerouslyUnsandboxed: "<why>" }` for that run: an inline world is confined now too |
| a `runHarnessTest` with a plugin extension and `sandbox: false` (now refused) | `sandbox: { dangerouslyUnsandboxed: "<why>" }`: someone else's code needs the reason             |

## Migrating to `HookRunResult.verdict`

A `runHook` result names its decision in `verdict`: `"blocked"`, `"allowed"`,
`"timed-out"` or `"inconclusive"`. `blocked: false` is also what a run with no
decision reports, so a test that reads it can pass having seen nothing.

| Was                                            | Write instead                                                     |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `assert.ok(r.blocked)`                         | `assert.equal(r.verdict, "blocked")`                              |
| `assert.ok(!r.blocked)`                        | `assert.equal(r.verdict, "allowed")`                              |
| `row.blocked` on a `runGuardrail` row          | `row.run` first: `"timed-out"` and `"inconclusive"` are no answer |
| `h.notRun` from `experimental_runPluginGuards` | `h.timedOut` and `h.inconclusive` hold the unanswered ids now     |

## Migrating to v67

v67 groups the adapter kit's helpers into three objects in `testbud/harness/kit`,
each with a declared type (`ConformanceKit`, `LayoutHelpers`, `SettingsCodecs`).
The functions behave as before.

| Removed                             | Write instead                           |
| ----------------------------------- | --------------------------------------- |
| `assertAdapterConformance(adapter)` | `conformance.assert(adapter)`           |
| `runAdapterConformance(adapter)`    | `conformance.run(adapter)`              |
| `assertAdapterLoadsHooks(adapter)`  | `conformance.assertLoadsHooks(adapter)` |
| `surfaceDirs(layout)`               | `layouts.surfaceDirs(layout)`           |
| `executableSourceDirs(layout)`      | `layouts.executableSourceDirs(layout)`  |
| `layoutClaims(layout, path)`        | `layouts.claims(layout, path)`          |
| `jsonSettingsCodec`                 | `settingsCodecs.json`                   |
| `tomlSettingsCodec`                 | `settingsCodecs.toml`                   |

## Migrating `runHarnessTest`

`runHarnessTest` takes the harness first and one `project`. The run happens in a
byte copy of that project, under a clean throwaway HOME; the harness loads the
project's own settings, hooks and skills natively. There are no aliases: the old
keys are a type error, and a refusal in plain JavaScript.

| Removed                                        | Write instead                                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `runHarnessTest({ … })` with no adapter        | `runHarnessTest(claudeCode(), { … })`                                                                        |
| `runHarnessTest({ adapter: codexAdapter, … })` | `runHarnessTest(codex(), { … })`                                                                             |
| `plugin: "./p"` / `pluginDir: "./p"`           | `extensions: [{ kind: "plugin", dir: "./p" }]`                                                               |
| `skillsDir: ".claude/skills"`                  | `project: { dir: "." }` (the project's own skills load natively), or `extensions: [{ kind: "skills", dir }]` |
| `fixture: { "a.txt": "…" }`                    | `project: { files: { "a.txt": "…" } }`                                                                       |
| your repo as the working directory             | `project: { dir: "." }`                                                                                      |
| `transcript: true`                             | nothing: the stream is always captured                                                                       |
| a check that passed on a run it could not read | the check is _unknown_ and the assertion throws; `verdict: "pass" \| "fail" \| "unknown"`                    |

## Migrating to v66

v66 removes public names that had another public way in, and types no public
signature uses. Nothing behaves differently.

| Removed                                                       | Write instead                                                                                                    |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `parseClaudeRun` from `testbud/harness/claude-code`           | `paid_claudeEvalDriver.parse` from `testbud/eval`                                                                |
| `parseCodexRun` from `testbud/harness/codex`                  | `(await codexAdapter.harnessTestDriver()).parseRun`                                                              |
| `codexLiveDriver` from `testbud/harness/codex`                | `await codexAdapter.liveDriver()`                                                                                |
| the types `Refused`, `EnforcementRef`, `KitSet`, `DockerExec` | no replacement: no public signature uses them; inline the shape if you named one                                 |
| the type `AuthoredPurity`                                     | `AuthoredPurity` from `testbud/spec`: the `purity` of a skill or subagent spec names it, so v67 exports it again |

## Migrating to v57

v57 spawns a real model only inside a testbud runner: `npx testbud eval <file>`,
the consented half of `testbud audit`, or the one programmatic door,
`paid_runEval(defineEval({ … }))`. Anywhere else the spawn throws "testbud
refused to spawn a model … outside a testbud runner". Before, a direct
`paid_runEval(spec)` call returned a report and exited 0 on a broken trial while
`testbud eval` exited 1 for the same eval (testbud#416); now both share one code path.
`paid_runEval` takes an eval description (what `defineEval` returns), never
throws on a failed run, returns `{ kind: "passed" | "measured" | "failed" | "skipped" |
"refused" }` (`passed`, `measured` and `failed` carry `report`; `measured` means
no `assert` was declared, so nothing could fail the run), and sets
`process.exitCode` as `testbud eval` would exit. There are no aliases.

| Removed in v57                                                           | Write instead                                                                                                                                                              |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paid_runEval(spec)`                                                     | an eval file: `export default defineEval({ runEval: spec, assert })`, run by `npx testbud eval <file>`; in a script, `paid_runEval(defineEval({ runEval: spec, assert }))` |
| `paid_measureTriggerRate(spec, opts)`, incl. its `evalDriver` option     | `defineEval({ measureTriggerRate: spec, evalDriver, assert })` in a `*.eval.mjs` file                                                                                      |
| `paid_measureSelectionMatrix(dir, opts)`                                 | `defineEval({ measureSelectionMatrix: { pluginDir: dir, ...opts }, assert })`; `assertNoCollision` stays on `testbud/harness/claude-code`                                  |
| a standalone `paid_judge(…)`, or `paid_judged(…)` with its default judge | call it inside an eval's `measure` or `checks`; outside a runner it refuses (an injected `judge` spawns nothing and still runs)                                            |
| a top-level `await` of any runner in an eval file                        | `export default defineEval({ … })` (already refused at load)                                                                                                               |
| `node <file>.eval.mjs`                                                   | `npx testbud eval <file>`                                                                                                                                                  |

<!-- testbud:ignore -->

```ts
import { defineEval } from "testbud";
import { paid_runEval } from "testbud/eval";

const outcome = await paid_runEval(defineEval({ runEval: spec, assert }), {
  trials: 3,
});
// outcome.kind: "passed" | "measured" | "failed" | "skipped" | "refused" | "incomplete" | "inconclusive",
// and more may come in a minor release: branch on the kinds you handle, then a default
```

A skip prints `SKIPPED: <reason>` and sets no exit code.

## Migrating to v55

v55 makes `paid_runEval` the one task runner of `testbud/eval`. `paid_measure`
(one configuration scored by `checks`) and `paid_measureArms` (several scored by
`checks`) were the same operation under other names, so they are gone, with
their `defineEval` keys. A `runEval` spec now takes `arms` or none (one arm,
named `"default"`, configured at the top level), and `checks` or `measure(ctx)`
— exactly one of each, a type error and a refusal before the first trial in
plain JavaScript. The report is one `EvalReport` either way, and every reader
takes it. There are no aliases.

| Removed in v55                                                                                    | Write instead                                                                                                                               |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `paid_measure({ pluginDir, task, checks, … })`                                                    | `defineEval({ runEval: { env, pluginDir, task, checks, … } })` — no `arms`; read `report.arms.default` (v57: a bare spec is refused)        |
| `paid_measureArms({ arms, task, checks, … })`                                                     | `defineEval({ runEval: { env, arms, task, checks, … } })`                                                                                   |
| `defineEval({ measure: … })` / `defineEval({ measureArms: … })`                                   | `defineEval({ runEval: … })` — the same spec, plus `env`; `testbud eval` names the rewrite for a file that still has the old key            |
| the default `model: "sonnet"`                                                                     | `paid_runEval` defaults to `"haiku"`: set `model: "sonnet"` to keep measuring the same thing                                                |
| no `env` (the run inherited your HOME and environment)                                            | `env` is required: `{ kind: "local", inherit: "none" }`, or `{ kind: "local", inherit: "all", reason }` for what the old runners did        |
| the per-trial context check off                                                                   | on, as for every `runEval`: a trial whose instruction files missed the model is not scored; `experimental_contextCheck: false` turns it off |
| `report.n` / `report.perCheck[i].rate` / `.se` / `.passK`                                         | `report.arms.default.runs` / `.metrics[label]` / `.stats[label].se` / `.stats[label].passK` — the label is the check's, e.g. `tool(Bash)`   |
| `report.namespace` (`CheckReport`)                                                                | `report.arms[arm].namespace`                                                                                                                |
| `compareCheck(report, base, arm, i)` (internal, from `dist/eval.js`)                              | `compare(report, base, arm)[label]` — `{ gap, significant, verdict }`; `Object.keys(report.checks)` lists the labels in order               |
| `assertRates(checkReport, { min, per })`                                                          | `assertRates(report, { arm?, min, per })` — `arm` may be left out when the report has one; with `metric` it gates that one metric           |
| types `MeasureSpec`, `ArmsMeasureSpec`, `CheckReport`, `ArmsCheckReport`, `CheckRate` (`testbud`) | `EvalSpec` and `EvalReport` (whose `checks` maps each label to its `CheckJSON`)                                                             |
| type `CheckRateGate` (`testbud/eval`)                                                             | `ArmRateGate`, without `metric`                                                                                                             |

Two fixes ride along. `assertImproves` and `compare` read every metric as
higher-is-better, so a cheaper arm was a loss on a `cost` metric: pass
`lowerIsBetter: true` to `assertImproves` (it flips the verdict and the `by`
margin) and `lowerIsBetter: ["cost"]` to `compare`. And a lock over a
`checks`-scored eval now goes stale when the checks change, since the replayed
report is their scores.

## Migrating to v53

v53 makes every public name say its role (#418, #518): a runner is
`run<What>()` and returns a result, a value (an input, a case set) is a noun, a
check is named after what it observes with the constraint in its options, and
`assertChecks` / `toPass` are the one place that throws. The exceptions: a gate
over an aggregate report (`assertRates`, …), an assertion that narrows a type
(`experimental_assertAgentOk`, …), and the authoring vocabularies
`testbud/spec` / `testbud/hook`. The guard battery got the same shape: WHICH
cases run is a value you pass. On `testbud/hook/testing` unless noted. There
are no aliases.

| Removed in v53                                                                                                               | Write instead                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verifyGuardrail(hook, opts)`                                                                                                | `runGuardrail(hook, cases?, opts?).rows` — the result is `{ kind, hook, rows }`                                                                                         |
| `assertGuardrail(hook, opts)`                                                                                                | `assertChecks(runGuardrail(hook, cases?, opts?), [guardrail()])` (`assertChecks` from `testbud`)                                                                        |
| options `events` / `categories` / `spellings` / `harmless`                                                                   | `runGuardrail(hook, disasters({ events, categories, spellings, harmless }))`                                                                                            |
| option `experimental_targetRepo: { command, blocked, allowed, forms }`                                                       | `runGuardrail(hook, experimental_crossRepo({ command, blockIn, allowIn, forms }))`                                                                                      |
| `experimental_alternateSpellings(events)`                                                                                    | `disasters({ events }).spellings`                                                                                                                                       |
| `experimental_harmlessTwins(events)`                                                                                         | `disasters({ events }).harmless`                                                                                                                                        |
| `[...experimental_alternateSpellings(DISASTER_CATALOG), mine]`                                                               | `const d = disasters(); runGuardrail(hook, { ...d, spellings: [...d.spellings, mine] })`                                                                                |
| type `VerifyGuardrailOptions`                                                                                                | `RunGuardrailOptions` (how to run) + `DisasterCasesOptions` (which disasters)                                                                                           |
| type `GuardrailResult` (a row)                                                                                               | `DisasterRow`; the runner's result is `GuardrailRunResult`                                                                                                              |
| types `TargetRepoResult` / `TargetRepoCases` / `TargetRepoEvent` / `TargetRepoFixture` / `TargetRepoForm` / `TargetRepoSide` | `CrossRepoRow` / `CrossRepoSetup` (input; `CrossRepoCases` is the built set) / `CrossRepoEvent` / `CrossRepoFixture` / `CrossRepoForm` / `CrossRepoSide`                |
| `experimental_assertHookDenies(h, e)` / `…Allows` / `…Notices(h, e, m?)` / `…Silent`                                         | `assertChecks(runHookProgram(h, e), [experimental_decision("deny" \| "allow" \| "notice" \| "silent", m?)])` — `runHookProgram` on this entry is now the counted runner |
| `experimental_verifyPluginGuards(dir, opts)` (type `VerifyPluginGuardsOptions`)                                              | `experimental_runPluginGuards(dir, opts)` (type `RunPluginGuardsOptions`)                                                                                               |
| `check.hookFired(event, { blocked })` (`testbud`)                                                                            | `check.hook(event, { blocked })` — the serialized `kind` is now `hook`                                                                                                  |
| `check.egressOnly(hosts)` / `check.egressOnly([])` (`testbud`)                                                               | `check.egress({ only: hosts })` / `check.egress({ none: true })` — `kind` is now `egress`                                                                               |
| `check.skillContract(dir)` (`testbud`)                                                                                       | `readSkillContract(dir)` (`testbud`) — a reader, not a check                                                                                                            |
| `measureSelectionMatrix` (`testbud/harness/claude-code`)                                                                     | `paid_measureSelectionMatrix` — it calls a model; the `defineEval` key stays `measureSelectionMatrix`                                                                   |
| `codexEvalDriver` (`testbud/harness/codex`)                                                                                  | `paid_codexEvalDriver` — it drives a real `codex exec` turn                                                                                                             |
| `checkAdapterConformance` (`testbud/harness/kit`)                                                                            | `runAdapterConformance` — a runner returning `ConformanceResult`                                                                                                        |
| `parseShellCommand`, `parseFilePath`, `leafCommandsNormalized` (`testbud/hook`)                                              | none: internal. A hook reads `e.command` / `e.path`, which the runtime already parsed; an `e.command` method (`runs`, `touches`, …) is the vocabulary                   |

The check fails, each in its own words, where the old assertion threw: a hook
that never ran ("NEVER RAN"), a case it never answered ("NOT RUN"), and a
cross-repository crossing whose control failed ("NOT A VERDICT"). Combining a
cross-repository set with `cwd` still throws; combining it with the disaster
options can no longer be written. The `forms` of `experimental_crossRepo` are
checked when the set is built, not when it runs.

## Migrating to v52

v52 pays down the export budget (zernie/testbud#518): a check takes OPTIONS
instead of spawning a sibling, and the eval readers fold into the gates they
fed. There are no aliases: the old names are gone.

| Removed in v52                                                  | Write instead                                                                             |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `check.wrote(p)`                                                | `check.writes({ include: [p] })`                                                          |
| `check.didNotWrite(p)`                                          | `check.writes({ none: [p] })`                                                             |
| `check.noWrite(p)`                                              | `check.writes({ none: [p] })` — a string is now an EXACT path; use a RegExp for a pattern |
| `check.wroteOnly(list)`                                         | `check.writes({ only: list })` — the same, exact strings or RegExps                       |
| `check.blocked()`                                               | `check.hook(event, { blocked: true })` — the input must name `hook_event_name`            |
| `check.allowed()`                                               | `check.hook(event, { blocked: false })` — now FAILS on a hook that never ran              |
| `check.toolWith(n, args)`                                       | `check.tool(n, { with: args })`                                                           |
| `check.notTool(n)` / `check.notTool(n, args)`                   | `check.tool(n, { max: 0 })` / `check.tool(n, { with: args, max: 0 })`                     |
| `experimental_replyCount(m, { min, max })` (`testbud`)          | `check.turns({ matching: m, min, max })`                                                  |
| `experimental_eachReply(m)` (`testbud`)                         | `check.output(m, { eachReply: true })`                                                    |
| `experimental_assertAgentErr(out, c)` (`testbud/spec`)          | `assertChecks({ output: out }, [check.experimental_agentResult("err", c)])`               |
| `experimental_assertAgentResult(out, pred, c)` (`testbud/spec`) | `assertChecks({ output: out }, [check.experimental_agentResult(pred, c)])`                |
| `assertTriggerRate(report, gate)` (`testbud/eval`)              | `assertRates(report, gate)` — an empty gate now fails                                     |
| `readBaseline(path)` + `assertNoRegression(r, baseline, opts)`  | `assertNoRegression(r, { baseline: path, ...opts })` — a missing file fails               |
| `writeBaseline(path, reports)` (`testbud/eval`)                 | `assertNoRegression(reports, { baseline: path, update: true })`                           |

`ParsedAgentResult`, the type a predicate receives, moved from `testbud/spec` to
`testbud` with the check that uses it. `experimental_assertAgentOk` stays on
`testbud/spec`: it throws, so the success value it returns is narrowed. Check
`kind`s in a serialized report changed with the names (`toolWith` / `notTool` →
`tool`, `wrote` / `didNotWrite` / `noWrite` / `wroteOnly` → `writes`,
`blocked` / `allowed` → `hookFired`, `replyCount` → `turns`, `eachReply` →
`output`), so an `assertRates` `per:` keyed by an old kind needs the new one.

## Migrating to v51

v51 renames the entry points by audience and nests two families. There are no
aliases: the old paths stop resolving.

| Removed in v51        | Write instead                 |
| --------------------- | ----------------------------- |
| `testbud/battery`     | `testbud/hook/testing`        |
| `testbud/hook-test`   | `testbud/hook/testing`        |
| `testbud/claude-code` | `testbud/harness/claude-code` |
| `testbud/codex`       | `testbud/harness/codex`       |
| `testbud/adapter`     | `testbud/harness/kit`         |

`testbud`, `testbud/spec`, `testbud/eval`, `testbud/rule-proof`, `testbud/hook`,
`testbud/fixtures`, `testbud/vitest` and `testbud/jest` do not move. Every name
keeps its entry, so only the import path changes.

## Migrating to the v50 assertion form

| Removed in v50                                                                                                                                                                                                  | Write instead                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `assertToolUsed(r, n)` / `usedTool(t, n)`                                                                                                                                                                       | `check.tool(n)`                                                              |
| `assertToolNotUsed(r, n)`                                                                                                                                                                                       | `check.tool(n, { max: 0 })`                                                  |
| `assertToolCount(r, n, b)` / `toolCount(t, n)`                                                                                                                                                                  | `check.tool(n, { min, max })`                                                |
| `assertToolSequence(r, [a, b])`                                                                                                                                                                                 | `check.toolSequence([a, b])`                                                 |
| `assertToolUsedWith(r, n, fn)` / `toolUsedWith`                                                                                                                                                                 | `check.tool(n, { with: args })`, or `check(name, fn)`                        |
| `assertToolCalls(r, fn, msg)`                                                                                                                                                                                   | `check(msg, (t) => fn(t.toolCalls))`                                         |
| `assertSkillResolved(r, id)` / `skillResolved`                                                                                                                                                                  | `check.skill(id)` — and `fired: check.skill(id)`                             |
| `assertOutputContains(r, x)` / `outputContains`                                                                                                                                                                 | `check.output(x)`                                                            |
| `assertRequestContains(r, x)` / `requestContains`                                                                                                                                                               | `check.received(x)`                                                          |
| `assertHookFired(r, e, { blocked })` / `hookBlocked`                                                                                                                                                            | `check.hook(e, { blocked })`                                                 |
| `assertCreated(r, p)` / `assertNotCreated(r, p)`                                                                                                                                                                | `check.writes({ include: [p] })` / `check.writes({ none: [p] })`             |
| `assertHookBlocked(r)` / `assertHookAllowed(r)`                                                                                                                                                                 | `check.hook(event, { blocked: true })` / `{ blocked: false }`                |
| `assertDelivered(r)`                                                                                                                                                                                            | `check.delivered()`                                                          |
| `assertEgressOnly(r, list)`                                                                                                                                                                                     | `check.egress({ only: list })` (`[]` = no egress)                            |
| `assertNoWrite(r, p)` / `assertWroteOnly(r, list)`                                                                                                                                                              | `check.writes({ none: [p] })` / `check.writes({ only: list })`               |
| a flat check — `tool(…)`, `toolWith`, `notTool`, `onlyTools`, `skill`, `output`, `received`, `hookFired`, `blocked`, `allowed`, `wrote`, `didNotWrite`, `mcp`, `subagent`, `turns`, `cost`, `latency`, `tokens` | the same name on `check`: `check.tool(…)` (the v52 table below folds some)   |
| `inputTokens({ max })` / `outputTokens({ max })`                                                                                                                                                                | `check.tokens({ maxInput })` / `check.tokens({ maxOutput })`                 |
| `cacheTokens({ maxCreation, maxRead })`                                                                                                                                                                         | `check.tokens({ maxCache })` (written + served)                              |
| `skillContract(dir)`                                                                                                                                                                                            | `readSkillContract(dir)` (v53)                                               |
| `fileToolEvents(path)` from `testbud`                                                                                                                                                                           | `fileToolEvents(path)` from `testbud/claude-code`                            |
| `experimental_stub` from `testbud`                                                                                                                                                                              | `experimental_stub` from `testbud/fixtures`                                  |
| `experimental_startServices`, `experimental_dockerRuntime` from `testbud`                                                                                                                                       | the same names from `testbud/fixtures`                                       |
| `experimental_outputStyleArms` from `testbud`                                                                                                                                                                   | `experimental_outputStyleArms` from `testbud/eval`                           |
| `loadHook`, `assertHookDenies/Allows/Notices/Silent` from `testbud`                                                                                                                                             | `experimental_loadHook`, `experimental_assertHook*` from `testbud/hook-test` |
| `runHookProgram`, `RawHookEvent`, `HookProgramOutcome` from `testbud/hook`                                                                                                                                      | the same names from `testbud/hook-test`                                      |

Each goes in `assertChecks(r, [ … ])`, `expect(r).toPass(…)`, or a `runEval`'s
`checks` / a trigger-rate `fired:`.
