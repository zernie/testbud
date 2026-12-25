# `testbud/harness/claude-code`

The Claude Code pieces of an integration test: `claudeCode()`, the adapter object, the plugin loader,
the scripted Anthropic Messages mock, the parsers of Claude Code's output, and
the typed spec builders checked against Claude Code's tool catalog.

**For:** test authors targeting Claude Code. The harness-agnostic runners and
checks (`runHarnessTest`, `runHook`, `check`) live on the `testbud` root; this
entry is what you pass them when the harness is Claude Code. Codex has its own
entry, [`testbud/harness/codex`](harness-codex.md).

Signatures are in the [generated API reference](https://zernie.github.io/testbud/api/).
Guides: [Claude Code harness testing](../harness-testing-claude-code.md) and the
[testing API](README.md#picking-a-runner).

## Typical tasks

### Script a model and run the real `claude` against it

No key, no cost: `claude` talks to an in-process mock that plays your turns in
order. A run that asks for a turn past the end of the script fails.

```ts
import { runHarnessTest, check, assertChecks } from "testbud";
import { scriptModel, claudeCode } from "testbud/harness/claude-code";

await using r = await runHarnessTest(
  claudeCode({
    userSettings: {
      hooks: {
        Stop: [
          {
            hooks: [
              { type: "command", command: "test -f {cwd}/DONE || exit 2" },
            ],
          },
        ],
      },
    },
  }),
  {
    project: { files: {} },
    model: scriptModel([
      { text: "done?" },
      { tool: "Bash", input: { command: "touch DONE" } },
      { text: "done" },
    ]),
  },
);
assertChecks(r, [check.writes({ include: ["DONE"] })]);
```

### Load a plugin the way Claude Code assembles it

`loadPlugin` reads the manifest and hooks, materializes skills and agents, and
lists the surfaces only a real model can drive in `warnings`.

```ts
import { loadPlugin } from "testbud/harness/claude-code";

const plugin = loadPlugin("./my-plugin");
console.log(plugin.settings.hooks, Object.keys(plugin.files), plugin.warnings);
```

### Unit-test a file hook with both path spellings

Claude Code sends an absolute `file_path`; hand-written relative events hide bugs.
`fileToolEvents` returns both.

```ts
import { runHook } from "testbud";
import { fileToolEvents } from "testbud/harness/claude-code";

for (const event of fileToolEvents("src/index.ts")) {
  const result = runHook("node .claude/hooks/guard.mjs", event);
  console.log(result.verdict); // "blocked", "allowed", "timed-out" or "inconclusive"
}
```

### Catch one skill stealing a sibling's prompts

Per-skill trigger rate asks each skill in isolation, so it cannot catch one skill
taking a **sibling's** prompt. The selection matrix runs each skill's own
prompts against the whole installed set and records which skill fired: its
diagonal is recall and its off-diagonal mass is collision. It is the battery
`experimental_selectionMatrix` on [`testbud/eval`](eval.md#gate-that-a-plugins-skills-do-not-steal-each-others-prompts).
Name each skill as its author did.

<!-- testbud:check -->

```ts
import { defineEval, experimental_selectionMatrix } from "testbud/eval";

export default defineEval({
  ...experimental_selectionMatrix({
    extensions: [{ kind: "plugin", dir: "./my-plugin" }],
    prompts: {
      greet: ["say hi to the team"],
      wave: ["wave at the camera"],
    },
  }),
  trials: 1,
  assert: (r) => [
    r.collision.every((c) => c.atMost(0.2, (v) => v.rate)), // per-skill ceiling
    r.collisionRate.atMost(0.1, (v) => v.rate), // the plugin-wide rate
  ],
});
```

This calls a real model, so it runs only inside `npx testbud eval <file>`. The
battery is experimental: its report's shape may change.

- **Body-stubbed**, so it measures _selection_ cheaply (the skill's procedure
  never runs).
- **Unknown is not a pass.** A run whose firing the harness cannot report is
  cannot tell, and a claim over it is unknown.
- It's the behavioral confirmation of the deterministic
  [`description-overlap`](../rules/description-overlap.md) lint rule: the rule says
  "these two look confusable," the matrix says "they collide X% of the time."

### Get a compile-time error for a bad tool and purity pair

Type the one builder from `testbud/spec` with this harness's tool vocabulary.
The `experimental_agent` and `experimental_skill` this entry still exports are
the same builder typed this way, and are `@deprecated`.

```ts
import { experimental_agent as untyped, type AgentBuilder } from "testbud/spec";
import type { ClaudeCodeToolVocabulary } from "testbud/harness/claude-code";

const experimental_agent: AgentBuilder<ClaudeCodeToolVocabulary> = untyped;

experimental_agent({
  name: "reader",
  description: "Read-only reviewer.",
  purity: "pure",
  tools: ["Read", "Bash"], // tsc error: Bash is side-effecting
});
```

## Exports

### Adapter

- `claudeCodeAdapter`: the Claude Code adapter; its ports (`layout`, `dialect`, `runtime`, `hookProtocol`, `modelMock`, `harnessTestDriver()`) and its tool catalog (`builtinAgentTools`, `sideEffectingTools`, `unboundedTools`) are fields of it. The paid eval runners take it as `{ adapter }`. `runHarnessTest` takes `claudeCode()`.
- `ClaudeCodeAdapter`: the type of `claudeCodeAdapter`, a `HarnessAdapter` with literal capability flags plus the tool catalog. Type a wrapper's parameter with it to keep them.

### Harness value

- `claudeCode`: Claude Code as the harness of a run, with its own options: `claudeCode({ allowedTools: ["Read"], permissionMode: "plan" })`. It throws one line for an option, a tool or a mode Claude Code does not have. It returns a [`Harness`](testbud.md#types-evals), the first argument of `runHarnessTest`.
- `ClaudeCodeOptions`: those options: `tools` (which built-in tools exist), `allowedTools` (which calls run without asking), `permissionMode`, `settings` (above the project's own), `userSettings` (below them) and `outputStyle`.
- `ClaudeCodePermissionMode`: the modes `permissionMode` takes.

### Plugin loader

- `loadPlugin`: read a plugin or repository directory into hooks settings, materialized files, and warnings.
- `LoadedPlugin`: what `loadPlugin` returns.
- `PluginNotLoadedReason`: why a file or a directory in `LoadedPlugin.notLoaded` was not read, by `kind`. More may be added, so keep a `default`.
- `ManifestPathProblem`: why a path `plugin.json` lists was refused: it does not start with `./`, or it resolves outside the plugin. More may be added, so keep a `default`.

### Scripted model

- `scriptModel`: build a turn script from text turns and scripted tool calls.
- `startMock`: start the Anthropic Messages mock on a free port, for driving it directly.
- `MockHandle`: the running mock: `url`, `requests`, `count`, `sideChannelCount` and `close`.
- `TurnInfo`: what the `onTurn` callback of `startMock` receives for each turn.

### Reading a run

- `claudeAvailable`: whether the `claude` binary can be run here; use it to skip or fail loudly.
- `parseToolCalls`: the tool calls of a `stream-json` transcript.
- `fileToolEvents`: both spellings of a file-tool hook event, for `runHook`.
- `FileToolEventOptions`: options of `fileToolEvents`: `tool`, `event`, `input`, `extra` and `root`.

### Typed spec builders

- `experimental_agent` (`@deprecated`): the builder from [`testbud/spec`](spec.md) typed `AgentBuilder<ClaudeCodeToolVocabulary>`; write that annotation yourself, as in the example above.
- `experimental_skill` (`@deprecated`): the skill builder typed `SkillBuilder<ClaudeCodeToolVocabulary>`, the same way.
- `ClaudeCodeToolVocabulary`: Claude Code's tools split by the purity floor that admits each; the type argument that checks a builder's `tools` against this harness.
- `claudeCodeAdapter.experimental_skillTarget({ context: "fork", agent: { tools }, model? })`: the Claude Code entry for a skill's `harnesses`, which makes `purity: "pure"` compile to a forked skill plus an agent with only those tools; see [pure skills](../skills.md#pure-skills--purity--experimental).
- `ClaudeCodeSkillOptions`: what `experimental_skillTarget` takes: `context: "fork"`, `agent.tools` (a non-empty list of read-only built-in tools) and an optional `model` for the fork.
- `ClaudeCodeToolVocabulary`: the tool vocabulary behind that check.
- `ClaudeCodeBuiltinTool`: every built-in Claude Code tool name.
- `ClaudeCodeSideEffectingTool`: the built-in tools that change something.
- `ClaudeCodeReadOnlyTool`: the built-in tools that only read.
- `ClaudeCodeUnboundedTool`: the built-in tools whose name does not bound what they do (`Bash`, `PowerShell`, `Monitor`, `Agent`, `Task`, `Skill`): a shell runs any command, and an agent or skill starter brings tools of its own. `bounded` refuses them; see [why `bounded` refuses a shell](../spec-format.md#three-layers-of-enforcement).
- `ClaudeCodeBoundedTool`: the tools a `bounded` unit may declare: every built-in tool except the `ClaudeCodeUnboundedTool` ones.
