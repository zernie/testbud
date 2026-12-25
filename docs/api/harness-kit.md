# `testbud/harness/kit`

> **Beta.** Usable, but may change in a minor release until a third agent's
> adapter ships on it. See [STABILITY.md](../../STABILITY.md).

The authoring kit for teaching testbud a new harness. It holds the five port
interfaces you implement, the `HarnessAdapter` bundle that groups them, the
conformance checks that validate your adapter, and the driver ports the test and
eval runners call.

**For:** people adding a harness beyond Claude Code and Codex (Gemini CLI,
OpenCode, an in-house agent runner). Almost nothing here is a function to call in
a normal test; most names are types you implement. If you only test a harness
that already ships, you do not need this entry.

Walkthrough: [authoring a harness adapter](../authoring-an-adapter.md). Field by
field: the [port reference](#port-reference-field-by-field) below. Signatures are in the
[generated API reference](https://zernie.github.io/testbud/api/).

## Typical tasks

### Describe your harness with the five ports

Each port is a plain object. `layouts.claims` derives the adapter's `claims(path)`
from its layout.

```ts
import {
  layouts,
  type HarnessAdapter,
  type HarnessDialect,
  type PluginLayout,
} from "testbud/harness/kit";

export const myDialect: HarnessDialect = {
  name: "my-harness",
  builtinAgentTools: ["Run", "Edit", "Search"],
  neverAvailableTools: [],
  mcpToolPattern: /^mcp__[a-z0-9_-]+__[a-z0-9_-]+$/i,
  hookEvents: ["PreToolUse", "PostToolUse", "Stop"],
  instructionTargets: ["AGENTS.md"],
  skillFrontmatterKeys: ["name", "description"],
  pluginRootToken: "${MY_PLUGIN_ROOT}",
};
// ...then a PluginLayout, HarnessRuntime, HookProtocol and ModelMock, bundled
// as a HarnessAdapter whose `claims` is (path) => layouts.claims(layout, path).
```

The full adapter, with every required field, is in
[authoring a harness adapter](../authoring-an-adapter.md#write-the-adapter).

### Validate the adapter in your test suite

```ts
import { test } from "vitest";
import { conformance } from "testbud/harness/kit";
import { myHarnessAdapter } from "./my-harness-adapter.js";

test("my adapter conforms", () => {
  conformance.assert(myHarnessAdapter); // pure: ports present and consistent
  conformance.assertLoadsHooks(myHarnessAdapter); // does IO: a rendered hook loads back
});
```

### Get the failures as data

```ts
import { conformance } from "testbud/harness/kit";

const { ok, failures } = conformance.run(myHarnessAdapter);
if (!ok) console.error(failures.join("\n"));
```

### Read a layout the way testbud does

```ts
import { layouts } from "testbud/harness/kit";
import { claudeCodeAdapter } from "testbud/harness/claude-code";

layouts.surfaceDirs(claudeCodeAdapter.layout); // ["skills", "agents", "commands"]
layouts.executableSourceDirs(claudeCodeAdapter.layout); // the same plus "hooks"
```

## Exports

### Adapter bundle

- `HarnessAdapter`: the bundle of ports, drivers and predicates (`detect`, `claims`) that makes up a harness.
- `AdapterCapabilities`: what an adapter can do: `harnessTesting`, `shellHooks`, `subagents`.
- `DetectSignal`: what `detect` returns: how strongly a repo looks like this harness.
- `InstallReader`: what `advisories` receives: the repo files this adapter claims, plus the facts it needs from `package.json`.
- `AdapterBase`: the fields every adapter has, whatever it can drive: `name`, `dialect`, `layout`, `subagents`, `detect`, `claims`, `advisories`.
- `TestingPorts`: the harness-test ports (`harnessTestDriver`, `harnessTest`, `liveDriver`), present exactly when `harnessTesting` is `true`, so a flag without its ports does not compile.
- `HarnessTestCaps`: the `harnessTest` record: what one harness-test run can be asked for, measured against the driver. Keep the adapter `as const satisfies HarnessAdapter` and these literals type the spec.
- `ShellHookPorts`: the shell-hook port, present exactly when `shellHooks` is `true`.

### Harness value

- `harnessOf`: make the function your users call to choose your harness, with its options: `harnessOf<AcmeOptions>(acmeAdapter, { options })`. `claudeCode` and `codex` are made with it.
- What that function returns is a [`Harness`](testbud.md#types-evals), exported from `testbud`: a harness with its options, already checked. Only its `name` is readable. It is the first argument of `runHarnessTest`.
- `HarnessDefinition`: your options, and `refuse`, which says why they cannot stand together or beside what the run says.
- `HarnessOptionReaders`: one entry per option. An option several harnesses share takes its vocabulary (`tools` the tool names, `permissionMode` the modes) or `true`. An option of your own takes a function that reads it.
- `SharedHarnessOptions`: the options several harnesses have, each with one meaning everywhere. `Pick` the ones your CLI has.
- `HarnessRun`: what `refuse` is told of the run: its `level`, `model` and `effort`, each absent until it is known.
- `RunLevel`: that `level`, `"test"` or `"eval"`. A minor release may add one: compare with the levels you know, and let the rest run.
- `OfferedModes`: what `permissionMode` takes in the definition: the `passed` arm of your `RunPermissionModeDefault`.

### Format ports

- `HarnessDialect`: the built-in tool catalog, hook event names, instruction targets, skill frontmatter keys and plugin-root token.
- `PluginLayout`: where the instruction file, skills, agents, commands, hooks and settings live on disk.
- `OwnedPaths`: the files and folders that are this harness's own (`PluginLayout.owns`): one of them in a repo means the repo uses it.
- `SurfaceDirs`: the directory of each surface kind.
- `SurfaceKind`: a surface kind: `skill`, `agent` or `command`.
- `SurfaceFolders`: the folders the harness reads each surface kind from (`PluginLayout.surfaces`). Every list in a layout is ordered highest precedence first.
- `SurfaceFolder`: one of them: its path from the repository root, and its scope.
- `FileFolder`: a `SurfaceFolder` whose entries are files (agents, commands, rules). `suffix` says how a file the harness reads ends; `.md` when it is left out.
- `FolderScope`: who a folder or a hook file belongs to: `project` (the repository a session runs in) or `plugin` (the root of an installed plugin).
- `ConfigFile`: a config file and the codec it is written in.
- `SettingsFiles`: the settings files (`PluginLayout.settings`): `repo` for the committed ones, the first of which testbud writes, and `local` for the ones of one machine, which are never scored.
- `HookFile`: where hooks are read from beside the settings (`PluginLayout.hookFiles`): `kind: "file"` for one file, or `kind: "folder"` for every file of a folder with the given suffix.
- `McpFile`: a `ConfigFile` that declares MCP servers, with the keys that lead to them (`PluginLayout.mcpFiles`).
- `ManifestSurfaces`: which manifest keys list surface paths, per kind (`PluginLayout.manifestSurfaces`). A harness that reads no such keys leaves it unset.
- `ManifestSurfaceKey`: one such key: its name, whether it replaces or adds to the default directory, and what a listed path may name: a file, a directory holding entries (`entryMarker` says what makes a directory one entry), or either.
- `ManifestKeyBase`, `ManifestSurfaceCombine`: the name and the `replaces`/`adds` choice every `ManifestSurfaceKey` carries.
- `LspServerSources`: where a plugin declares language servers (`PluginLayout.lspServers`): the manifest key and the config file.
- `SkillDiscovery`: how skills are found on disk, including depth and hidden directories.
- `HarnessVocabulary`: a named set of platform terms, with where and when it was captured (`HarnessDialect.hookEventVocabulary`).
- `RetiredTerm`: a name the platform once had and no longer provides, with the evidence it is gone (`HarnessVocabulary.retired`). A retired name is noted, never scored, and never suggested as a fix.
- `VocabularyTerm`: one term and what the platform does with it.
- `TermStatus`: that status: `available`, `withheld` or `conditional`.
- `EventCapabilityTable`: what each hook event carries and honours, with the vendor artifact it was read from (`HarnessDialect.eventCapabilities`).
- `EventCapability`: one event's row: its payload, the channels it honours, and how a deny is spelled.
- `EventPayload`: what an event hands the hook: `tool`, `prompt`, `stop`, `session` or `none`.
- `HookChannel`: a channel a hook reaches the harness through, such as `veto`, `ask`, `inject` or `feedback`.
- `DenyShape`: how a deny is spelled on an event: `exit-code` or `permission-decision`.
- `InstructionBudget`: what the harness counts in its instruction files and what it does past the limit (`HarnessDialect.instructionBudget`).
- `OnDemandFileLimit`: the per-file cut for files the harness loads after launch (`HarnessDialect.onDemandFileLimit`). Its `ExcludeSetting` says where a repository turns such a file off.
- `FrontmatterLoadRules`: how the harness loads a skill's or subagent's frontmatter block that strict YAML rejects: `strict` drops it, `retry` reads it again with named leniencies and the probe that proved them (`HarnessDialect.experimental_frontmatterLoad`, `strict` when absent). It decides whether `frontmatter-valid` reports a block as dropped or only warns that strict parsers reject it.
- `FrontmatterLeniency`: one rewrite in a `retry`: `quote-plain-value`, `tab-indented-list-item` or `last-duplicate-key-wins`.
- `HookMatcherSubjects`: what each hook event's matcher is compared against, with the vendor artifact it was read from (`HarnessDialect.experimental_hookMatcherSubjects`). An event it leaves out is not judged; with no table, every matcher is read as a tool name. `hook-matcher` reads it so a `SessionStart` matcher is judged against the event's sources, not the tool catalog.
- `HookMatcherSubject`: one event's row: `tool-name`, or `source` with the closed list of values the event reports.
- `AgentFileRules`: which files in an agents directory the harness registers, per scope, with the vendor artifact it was read from (`HarnessDialect.experimental_agentFiles`). With no rules, every file there is an agent. The scan reads it before counting, charging or grading an agent, so a project's `README.md` beside its agents is not one.
- `AgentFileScope`: `project` (only the project reads the file: it sits under the layout's `userSurfaceRoot` and no plugin directory or manifest listing reaches it) or `plugin` (a plugin loads it).
- `UnnamedAgentFile`: what a file with no `name` is in a scope: `documentation` or `agent`.
- `McpToolNames`: how the harness spells an MCP tool, both ways (`HarnessDialect.mcpTool`): `name` builds the name of a server's tool, `read` says what a name stands for.
- `McpToolRef`: the answer of `read`: `mcp` with its server and tool (`tool: null` is every tool of the server, `server: null` is a server the name does not tell), `not-mcp`, or `unknown` when the name alone cannot say. A check stays silent on `unknown`.
- `McpNamePlace`: which spelling is asked for, in a harness that has two: `model` (what the model calls) or `config` (what a tool list or a hook matcher says).
- `joinedMcpNames`: make an `McpToolNames` for a harness that joins the server and the tool: `joinedMcpNames("mcp__", "__")` spells `mcp__github__search`.
- `HookFailureWiring`: how the harness's settings carry a hook's failure policy (`PluginLayout.hookFailureWiring`).
- `layouts`: the layout helpers, typed `LayoutHelpers`:
  - `layouts.surfaceDirs`: the surface directories a layout declares.
  - `layouts.executableSourceDirs`: the surface directories plus the hook scripts directory.
  - `layouts.claims`: whether a path belongs to a layout; use it to build `claims`.
- `LayoutHelpers`: the type of `layouts`.
- `SettingsCodec`: how a harness reads and writes its settings file.
- `settingsCodecs`: the ready-made codecs, typed `SettingsCodecs`:
  - `settingsCodecs.json`: the codec for JSON settings.
  - `settingsCodecs.jsonc`: the codec for JSON with comments and trailing commas. An edit keeps the comments.
  - `settingsCodecs.toml`: the codec for TOML settings.
- `SettingsCodecs`: the type of `settingsCodecs`.

### Transport ports

- `HarnessRuntime`: the agent binary to spawn and how a keyless mock model is reached (`wireMock` returns a `MockWiring`: the args and env to add).
- `VersionCheck`: what `HarnessRuntime.versionCheck` returns for the binary's version output.
- `RequestCapture`: how to make a run record its model requests.
- `RequestChannel`: one run's request channel, from `open()`.
- `RunEnvPolicy`: which environment variables and home files a child run keeps.
- `KeptHomeFile`: one entry of `RunEnvPolicy.keepHomeFiles`: a HOME-relative path, or the path with a `sanitizer` that loads a `HomeFileSanitizer` on first use. The loader keeps the sanitiser's parser off a compiled hook's path, which reaches the adapter: write it as `async () => (await import("./my-sanitizer.js")).sanitize`.
- `HomeFileSanitizer`: turns a real auth file into the copy a throwaway HOME gets, or refuses a file the run cannot use.
- `SanitizedHomeFile`: what a sanitizer returns: the copy, or a refusal with its cure.
- `ModelEgress`: what `HarnessRuntime.modelEgress` returns: the model hosts a confined eval may reach, or why they cannot be named.
- `HookProtocol`: how a hook signals block, deny and injection, and how hooks are registered. Set the optional `writtenHooksDoNotRun` to the reason when your harness does not run the hooks testbud writes: `init` and `compile` print it.
- `InitHookRow`: one hook row `testbud init` writes into the harness's settings (`HookProtocol.initHooks`): an event, a matcher and which kind of testbud hook runs.
- `InitHookKind`: that kind: `pre-edit`, `post-edit` or `session-start`.
- `InitRowFacts`: the pure facts behind those rows (`initHooks`, `projectDirExpr`, `projectDirBase`, `legacyInitHooks`); an adapter spreads one value into its `HookProtocol` and sets it as `PluginLayout.initRows`, so the scan reads the rows `init` writes as testbud's own wiring.
- `InitHookCommand`: a row as written, with its command rendered; what an adapter's own `mergeInitHooks` receives.
- `LegacyHookPlugin`: a global plugin an earlier `init` installed, so `init` can say how to remove it once the rows replace it (`HookProtocol.legacyHookPlugin`).
- `HookFailurePolicy`: what a failed hook does to the action it fired on: `block` or `continue`.
- `HookConditionSupport`: the optional `HookProtocol.condition`: how the harness decides whether a conditional hook runs. Absent, every hook is unconditional.
- `HookConditionCall`: the tool call a condition is evaluated against.
- `HookConditionVerdict`: whether a conditional hook runs for one call, and the reason.
- `HookCanaryTable`: the optional `HookProtocol.canary`: which events carry a tool call, a prompt or a stop, and a harmless `tool_input` per tool. A confined deny counts as the hook's decision only when the hook lets this canary through. Absent, every tool gets an empty `tool_input`, a weak canary.
- `CanaryContext`: where a canary may point a harmless path: the run's start directory and a scratch file.
- `ModelMock`: the mock model's wire format and endpoints.
- `ContainerImageDeclaration`: the `HarnessRuntime.containerImage` field: how a run without your login can authenticate (`authEnv`, `authCure`), and, experimental until an eval can run in a container, the image to build (`experimental_recipe`) and the URL a container must reach (`experimental_egressProbe`).
- `HarnessImageRecipe`: what `experimental_recipe` returns for one run: the base image, the npm packages that put the harness binary in it, and the binary. Experimental.

### Output styles and skill listing

- `OutputStyleRules`: how a harness stores output styles and switches one on.
- `OutputStyle`: one style as read from its file.
- `StyleSelection`: what a settings object says about the output style: absent, the default, or a named style.
- `SkillListingRules`: how a harness renders skills into its session-start listing.
- `SkillListingBudget`: how a harness sizes that whole listing.
- `ListedSkill`: one skill as the harness would list it.
- `ListingLimit`: the listing's budget for one commit and what set it.

### Pure skills

- `SkillFencePort`: how a harness keeps a skill's `purity: "pure"`: the agent globs it resolves a companion against, and `lower`, which fences a skill or refuses. Leave `skillFence` off the adapter when your harness has no way to; compile then refuses such a skill rather than writing it weaker. See [pure skills](../skills.md#pure-skills--purity--experimental).
- `SkillFenceRequest`: what `lower` is asked: the skill's name, path, promise and this harness's options.
- `SkillFenceLowering`: `lower`'s answer: the skill fields plus the companion agent to write, or a refusal. Each file is a `WorldWrite`.
- `SkillFileOnDisk`: a SKILL.md as the scan read it, what `readFork` receives.
- `AgentFileOnDisk`: an agent file found in the repository, the other input of `readFork`.
- `ForkReading`: `readFork`'s answer: the skill runs in the session, in a readable agent, or in an agent the scan cannot read.
- `ForkOpenReason`: why the agent cannot be read, such as `missing`, `unloadable` or `ambiguous`. Each means the fork may run with every tool.

### Instruction chain

- `InstructionChain`: every instruction file a harness loads for a directory, with what is not loaded and why. `ImportSource` says who imported a file, `InstructionRedirect` names a file that holds only imports.
- `LoadedInstruction`: one loaded file, its role and scope.
- `UnloadedInstruction`: a file present but not loaded, with the reason.
- `NotLoadedReason`: why: replaced, on demand, excluded by settings or superseded.
- `InstructionRole`: what a file is to the harness: root, local root, rule, fallback or import.
- `InstructionScope`: whether a file is committed (`repo`) or one machine's (`local`).
- `NamedImport`: a path a loaded file names, with the text that names it.
- `PatternFrom`: a glob or URL a loaded file names.

### Drivers

- `HarnessTestDriver`: what a harness brings so `runHarnessTest` can drive it: arguments, mock, parser.
- `HarnessDriverContext`: what `buildArgs` receives to build the argv of one run: `prompt`, `cwd` (the project copy), `runDir` (where `prepareWorld` put its files), `options`, `extensions` and `mockArgs`.
- `HarnessMockHandle`: what `startMock` returns: the URL to point the binary at and the requests it recorded.
- `ParsedRun`: what `parseRun` returns: the binary's stdout as the unified `Trace` fields.
- `HookSignals`: what `observeHooks` reads hook facts from: the run's output, the accepted version and the declared hooks.
- `HarnessWorld`: the world the runner lays out for one run, with absolute paths and HOME beside the project copy, which `prepareWorld` receives: `runDir`, `projectDir`, `homeDir`, `extensions`, `options`, and `skillsNamespace`, the name to give the plugin you generate around loose skills.
- `HarnessRunOptions`: the harness's own options for one run, which `HarnessWorld` and `HarnessDriverContext` carry. `outputStyle` is not among them: the runner delivers it. A driver acts on every option its harness offers, or refuses the run.
- `PreparedWorld`: what `prepareWorld` returns: the files to write and the env to run with, or a refusal.
- `ExtensionInstall`: what the optional `installExtensions(world)` of a `HarnessTestDriver` returns: `{ kind: "ready" }`, or a refusal with `why` and `cure`. Write it when your CLI has no flag that loads an extension: it puts each one into the project copy, and refuses rather than overwrite a file.
- `FileRead`: a reader rooted at one directory, returning the text at a relative path or `undefined`.
- `EvalDriver`: what a harness brings for the paid runners: a runner, an output parser, and an optional experimental caveat. Its optional `experimental_runLoss(out)` names why a run was lost (`rate-limited`, `setup-failed` or `harness-error`, with why), or returns `null` for no opinion. It is asked of every run that started and cannot make a lost run evidence. Return `rate-limited` or `setup-failed` only for a cause every later run would meet: either stops the eval. Experimental.
- `experimental_setupFailure(why)`: the error a runner throws when it refuses a run for a reason every run shares (a setting the harness cannot honour, a login it lacks), so the eval stops and names `why` instead of failing every trial the same way. Experimental.
- `BuiltInEvalDriver`: a built-in driver; its `parse` returns `PlainParsedModelRun`, the plain numbers an adapter that wraps it reads (`costObserved` false when the cost was not reported).
- `ReportedModelRun`: the richer read the engine takes, where each field says whether the harness reported it. `experimental_withReportedRead(parse, read)` attaches it to a plain `parse`, so a driver keeps the shape its wrappers read and the engine still learns what a plain 0 hides.
- `AgentRunner`: starts the agent once and returns its raw output. One run may start it more than once. It may carry `refusal(env)`: return why nothing could start on this machine (a missing login), or `undefined`. testbud asks it before the first run, so an eval on several targets is refused before one of them spends. Without it, such a refusal is met at that target's first run.
- `AgentRunArgs`: the arguments of one start, which an `AgentRunner` receives. A minor release may add optional fields. testbud sends a new one only when your adapter declares it, so your runner may ignore a field it does not know. A runner that wraps another must pass on the whole object. Its optional `availableTools` are the built-in tools that exist in the run, and `allowedTools` the tools that run without asking: an empty list means none, and an absent one that nobody named any. `permissionMode` is present only when somebody named a mode: pass it, and otherwise pass none, so the harness starts in the mode its settings say. `maxBudgetUsd` caps this one start. Its optional `signal` fires when the eval no longer needs the run, because another trial failed: stop the agent when it fires. The built-in runner kills its process; a runner that ignores the signal runs to its own `timeoutMs`. Its optional `experimental_noTools` asks for a turn with no tool at all and no edit accepted (the judge turn sets it, since it reads untrusted agent output): a runner that cannot remove every tool must refuse such a run, never run it with tools.
- `ModelOutputParser`: maps the raw output of one start to run facts.
- `ParsedModelRun`: those facts: output, tool calls, turns, hooks, subagents and usage, for one start of the agent. When the start resumed a session, the harness may print the whole session's cost: give the number it printed. Set `toolCallsNotCaptured: { why }` (a `NotCaptured`) when the output captured no tool call at all (a run that was not streamed), so an eval reads "not captured" rather than "the agent used no tool". Set `outputNotCaptured: { why }` on a subagent whose returned text the output does not hold (its `output` is then `""`), so an eval reads the reason and not an empty answer. Set `experimental_servedModel` to `{ state: "reported", value }` with a `ServedModel` when the output names the model that answered the run, or `{ state: "unreported", why }` when it cannot; left out, the run reads as unreported. Experimental.
- `StartedWith`: what a parser puts in `ParsedModelRun.experimental_startedWith`, as `{ state: "reported", value }`: the `tools` the harness itself says the run started with, MCP tools included, and the `permissionMode` it started in. testbud compares it with what the run asked for, and a difference stops the eval as a setup failure. Return it when your harness prints it: a value your harness dropped silently is then caught. Without it, nothing is compared. Beta.
- `ServedModel`: what `experimental_servedModel` holds: `answered`, every distinct `ServedId` that answered a main-agent turn in first-seen order, and `asked`, the id the harness printed for what it set out to use. testbud compares the `answered` ids with each other and across the eval's runs, never with `asked` or with the requested model: an alias and its dated snapshot are spelled differently. Beta.
- `ServedId`: one model id, as `{ model }`. An object, so a later field is an addition. Beta.
- `RunOut`: the raw output of one start: exit code, streams and timeout flag. A runner that could not start the process sets `experimental_notStarted: { why, code? }`, with the spawn error's code (`ENOENT`, `E2BIG`, ...) when it has one. The code decides whether the eval or only the case stops.
- `ExtensionInstall`: what `HarnessTestDriver.installExtensions` answers: nothing when every extension is in place, or why the run is refused. Declare the method when your harness reads plugins or skills from files, not from arguments.
- `HarnessMockHandle`: a running mock model, what `HarnessTestDriver.startMock` returns: its URL, the requests it received, and the script turns it served. Its optional `toolCalls` is for a harness whose output does not carry its tool calls: the mock joins each scripted call with the result the agent sent back, and the run reports those calls instead of parsing them from the output.
- `HarnessLiveDriver`: what `liveDriver()` returns, for an adapter whose audit runs executing checks against the real binary. Its `costUsd` is a `CostReporting`: whether the harness reports a run's cost.
- `ModelAccess`: what `HarnessLiveDriver.access` returns: whether a real model is reachable, and on whose bill.
- `SkillFiringSignal`: how a skill firing shows in the harness's trace: a discrete `event`, or `inferred` with a caveat.
- `RunDefaults`, `RunModelDefault`, `RunEffortDefault`, `RunToolsDefault`, `RunAllowedToolsDefault`, `RunPermissionModeDefault`, `RunSettingsDefault`, `RunPluginDefault`: what `HarnessLiveDriver.runDefaults` declares: the model, approved tools and timeout a run gets when neither its request nor its eval names them, and which request fields reach the harness. Each of the model, the effort, the tools that exist, the approved tools, the permission mode, the settings and the plugins is `passed` to the harness, or `harness-picks` where the harness takes none from testbud: a value the eval names for it is then refused before any run, and the lock records none. A field you leave out is refused when an eval names it, so declare each one your runner acts on. A driver without `runDefaults` gives a run 240 seconds, names nothing, and refuses every field. The value is read once, when an eval starts on the adapter: one in another shape (a bare model name, a plain tools list) is refused by the adapter's name before any run, with the shape to write, and driver conformance reports it.
- `RunPermissionModeDefault`, beside `passed`, says three things: `default`, the mode a run starts in when nobody names one; `reportedAs`, every mode a request may name, by the name your harness reports it under; and `settingsKey`, the path in its settings that holds a mode, such as `["permissions", "defaultMode"]`. testbud resolves one mode per run, writes it to the lock and compares it with the one your parser reports.
- `BuiltInToolNames`: what `RunToolsDefault` declares as `builtIn` beside `passed`: `name`, a pattern the whole name of a built-in tool matches and an MCP tool or a permission rule does not, `why`, the sentence a refused name prints, and `reportedAs`, the names your harness accepts for a tool it reports under another name.
- `RunInterceptDefault` (experimental): what `RunDefaults.experimental_interceptTools` declares, how the harness denies a tool call a request's `interceptTools` names. `settings-hook` names the before-a-tool-call hook event testbud writes its deny hook on, and `hooksOff`, the settings keys that turn every hook off (a request setting one to `true` beside `interceptTools` is refused). `refused` carries the sentence a request with `interceptTools` is refused with. A driver that declares nothing is refused too, so a tool the eval promised to deny never runs.
- `RunStubsDefault` (experimental): what `RunDefaults.experimental_stubs` declares, whether the harness can answer a command a request's `experimental_stubs` stubs. `path-stubs` says the agent's shell commands run with the run's PATH, so testbud puts the stub binaries first on it. `refused` carries the sentence a request with `experimental_stubs` is refused with. A driver that declares nothing is refused too, so a stubbed command never reaches the real tool.
- `RunWorkspaceDefault` (experimental): what `RunDefaults.experimental_workspace` declares, whether the harness's agent starts in the run's directory, so a request's `experimental_workspace` copy is what it works on. `in-cwd` says it does, and `laidPaths` lists the paths under that directory testbud itself writes for the harness (an installed skills folder, say), which `run.experimental_changes()` leaves out. `refused` carries the sentence a request with `experimental_workspace` is refused with. A driver that declares nothing is refused too, so an agent never works on some other tree than the copy the lock hashed.
- `RunHomeDefault` (experimental): what `RunDefaults.experimental_home` declares, whether the harness's agent reads the home testbud lays for a run, so the files an eval's `env.home` declares reach it. `seeded` says it does. `refused` carries the sentence an eval with `env.home` is refused with. A driver that declares nothing is refused too, so declared files are never measured as if the agent had read them.

### OpenAI Responses wire

For a harness whose mock speaks the OpenAI Responses API, as Codex's does.

- `experimental_renderResponsesStream`: the SSE stream that answers one request with a text message or a function call. Experimental.
- `experimental_responsesCallOutputs`: the function-call results a request body sends back, keyed by `call_id`. Experimental.
- `ResponsesOutput`: what the stream answers with: `text`, or a `function-call` with its name, arguments and call id.

### Conformance

- `conformance`: the conformance kit, typed `ConformanceKit`:
  - `conformance.run`: run the conformance checks on an adapter without IO and return a `ConformanceResult`; it never throws.
  - `conformance.assert`: throw listing every failure.
  - `conformance.assertLoadsHooks`: write a hook with the adapter's own ports, load it back through its layout, and throw if none loads.
- `ConformanceKit`: the type of `conformance`.
- `ConformanceResult`: `ok` and the list of `failures`.
- `experimental_runCapabilityProbe`: check one key of the adapter's `harnessTest` record against a real run (declared present: it shows up. Declared absent: the runner refuses it by name). Takes the runner, so pass `runHarnessTest`. Experimental.
- `assertHarness`: check the function your users call to choose your harness, `assertHarness(acmeAdapter, acme)`: it returns a harness of your adapter, refuses an unknown option, and offers nothing the adapter says it cannot do. It throws, listing every problem.
- `CapabilityKey`: a key of the `harnessTest` record (`scriptedToolCalls`, `toolSelection`, `extensionKinds`, `replies`).
- `CapabilityProbeResult`: `proven` with evidence, `refused` with the refusal, or `failed` with why.
- `CapabilityRunner`: the runner a probe drives, shaped like `runHarnessTest`: it takes the harness value and a spec.

## Stability

The whole entry is beta: a port, `HarnessAdapter` or a conformance function may
change in a minor release, until an adapter for a third agent, besides Claude Code
and Codex, ships on it. If you publish an adapter, pin the testbud version you
built it against. The registry the
CLI selects from (`ADAPTERS`, `resolveHarnessSelection`, ...) is not exported: an
adapter is a value you pass, e.g. `runHarnessTest(myHarness(), spec)`. The
behaviour _behind_ the descriptors (the renderers, the mock HTTP server) is
internal.

## Port reference (field by field)

A harness differs from Claude Code along two axes — **format** (what it reads and
writes) and **transport** (how it runs). Each port is a plain, fully-`readonly`
value object.

### `HarnessDialect` (format)

The harness vocabulary the compiler verifies against.

| Field                 | Type                 | Meaning                                                         | Claude Code                                              | Codex                                                |
| --------------------- | -------------------- | --------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------- |
| `name`                | `string`             | stable id                                                       | `"claude-code"`                                          | `"codex"`                                            |
| `builtinAgentTools`   | `readonly string[]`  | tools a subagent may list in its contract                       | `["Read","Write","Edit","Bash",…]`                       | `["shell","apply_patch","update_plan","web_search"]` |
| `neverAvailableTools` | `readonly string[]`  | tools the platform never exposes (a listed one is dead)         | `["Agent","ExitPlanMode",…]`                             | `[…]`                                                |
| `sideEffectingTools`  | `readonly string[]?` | tools that change something; `pure` refuses them                | `["Write","Edit","Bash",…]`                              | `["shell","apply_patch","update_plan","web_search"]` |
| `unboundedTools`      | `readonly string[]?` | side-effecting tools no name bounds; `bounded` refuses them too | `["Bash","PowerShell","Monitor","Agent","Task","Skill"]` | `["shell"]`                                          |
| `mcpToolPattern`      | `RegExp`             | matches an MCP tool ref                                         | `/^mcp__[a-z0-9_-]+__[a-z0-9_-]+$/i`                     | same                                                 |
| `hookEvents`          | `readonly string[]`  | hook event names the harness fires                              | `["PreToolUse","PostToolUse",…]`                         | `[…,"PermissionRequest","SubagentStart"]`            |
| `instructionTargets`  | `readonly string[]`  | instruction-file targets (also the h1)                          | `["CLAUDE.md","AGENTS.md"]`                              | `["AGENTS.md"]`                                      |
| `pluginRootToken`     | `string`             | env token expanded to the plugin root                           | `"${CLAUDE_PLUGIN_ROOT}"`                                | `"${PLUGIN_ROOT}"`                                   |

**Consumed by:** the subagent tool-contract check (`testbud compile` / `testbud lint`,
and the conformance kit) — verifies a subagent's `tools:` against
`builtinAgentTools`/`neverAvailableTools`/`mcpToolPattern`; and the `purity` floor,
which reads `sideEffectingTools`/`unboundedTools` (an omitted list reads every tool
as read-only).

### `PluginLayout` (format)

Where the harness keeps things on disk.

| Field                 | Type                                             | Meaning                                                                                                                                                                                       | Claude Code                                                 |
| --------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `name`                | `string`                                         | stable id                                                                                                                                                                                     | `"claude-code"`                                             |
| `manifestPath`        | `string`                                         | plugin manifest                                                                                                                                                                               | `".claude-plugin/plugin.json"`                              |
| `hooksConventionPath` | `string?`                                        | standalone hooks FILE convention; omit when the harness has none (OpenCode's hooks are code modules)                                                                                          | `"hooks/hooks.json"`                                        |
| `settingsPath`        | `string`                                         | repo settings carrying hooks                                                                                                                                                                  | `".claude/settings.json"`                                   |
| `settings`            | `SettingsCodec`                                  | the bytes-to-value CODEC for the manifest and settings files (`label` / `parse` / `render`) — an encoding, not a format name; `settingsCodecs.json` and `settingsCodecs.toml` ship in the kit | `settingsCodecs.json` (Codex: `settingsCodecs.toml`)        |
| `instructionFile`     | `string`                                         | top-level instruction file                                                                                                                                                                    | `"CLAUDE.md"`                                               |
| `surfaces`            | `Readonly<Partial<Record<SurfaceKind, string>>>` | where each model surface lives, keyed by kind (`skill`/`agent`/`command`); an ABSENT key is the only spelling of "this harness has no such surface"                                           | `{ skill: "skills", agent: "agents", command: "commands" }` |
| `userSurfaceRoot`     | `string?`                                        | the second home an END USER keeps the same surfaces under — and the prefix a relocated scope is keyed under                                                                                   | `".claude"` (Codex/OpenCode: omitted)                       |
| `rulesDir`            | `string?`                                        | path-scoped instruction dir (an instruction is READ, not invoked — so not a `SurfaceKind`)                                                                                                    | `"rules"`                                                   |
| `instructionChain`    | `(files) => InstructionChain`                    | METHOD: given the bounded candidate map the domain enumerated, which files this harness LOADS at a repo-root session, in order, and for each one it does not, WHY                             | see below                                                   |
| `hookScriptsDir`      | `string?`                                        | dir holding executable hook SCRIPTS, distinct from where hooks are registered                                                                                                                 | `"hooks"` (OpenCode: omitted)                               |
| `pluginRootToken`     | `string`                                         | the plugin-root token (must match the dialect's)                                                                                                                                              | `"${CLAUDE_PLUGIN_ROOT}"`                                   |
| `mcpConfigFile`       | `string`                                         | standalone MCP config                                                                                                                                                                         | `".mcp.json"`                                               |
| `mcpManifestKey`      | `string`                                         | manifest key declaring MCP servers                                                                                                                                                            | `"mcpServers"`                                              |

Four things the layout no longer carries, because each was a second place
naming a fact the fields above already hold — or, for the last, a mini-language
the core had to interpret:

| was                      | now                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `surfaceDirs: string[]`  | `layouts.surfaceDirs(layout)` — derived from `surfaces`, so a list and a per-kind field can no longer disagree      |
| `intraRefDirs: string[]` | `layouts.executableSourceDirs(layout)` — the surfaces plus `hookScriptsDir`                                         |
| `materializeRoot`        | `layout.userSurfaceRoot ?? ""` — the two fields were equal in every shipped layout and undefined when they differed |

| `alwaysLoaded: string[]` (on the DIALECT's `instructionBudget`) | `layout.instructionChain(files)` — see below |

#### `instructionChain(files)`

The one METHOD on this port, and it is a method for a reason no better data
field fixes: which instruction files load is decided by things a path lookup
cannot see — a rule's own frontmatter (`paths:` scopes it to an on-demand read),
a SIBLING file (Codex's `AGENTS.override.md` takes the directory's one slot), and
the REPOSITORY'S OWN SETTINGS (Claude Code's `claudeMdExcludes`, Codex's
`project_doc_fallback_filenames`).

It receives the map the DOMAIN enumerated and classifies those keys:

```ts
interface InstructionChain {
  loaded: { path; role; scope }[]; // in load order
  unloaded: { path; role; scope; reason }[]; // reason is a tagged union
  imports: { path; from }[]; // `@path` tokens the loaded files NAME
  patterns: { pattern; from }[]; // globs the domain will NOT walk
}
```

- `role` — `root` · `root-local` · `rule` · `fallback` · `import`
- `scope` — `repo` or `local`. A `local` file is READ and LINTED and never
  SCORED: the browser engine reads a GitHub tree and can never see a gitignored
  file, so scoring one would put the CLI and the browser permanently out of
  agreement and make a published grade irreproducible between teammates. The
  weight therefore carries two numbers, `committedTotal` and `effectiveTotal`.
- `reason` — `{kind:"replaced", by}` · `{kind:"on-demand", when}` ·
  `{kind:"excluded-by-settings", key}` · `{kind:"superseded", by, byScope}`. A
  file in `unloaded` without one does not type-check.
  - `superseded` is a CROSS-FAMILY switch, not `replaced`'s same-directory slot:
    Claude Code reads `AGENTS.md` only when no `CLAUDE.md`, `.claude/CLAUDE.md`
    or `CLAUDE.local.md` is present (vendor, v2.1.277+). `byScope` carries
    whether the file that did it is committed — when it is `local`, a gitignored
    file has changed the MEMBERSHIP of the load rather than its size, so
    `committedTotal` keeps a file `effectiveTotal` drops and the effective
    number can come out BELOW the committed one.

**The bound.** The domain enumerates candidates from `INSTRUCTION_SHAPES`
(`core/instruction-chain.ts`): the repo root's markdown, a depth-1
dot-directory's markdown, that dot-directory's `rules` tree read recursively,
plus each layout's own `instructionFile` and settings sources. An adapter cannot
add a root — `registering an adapter must not widen what testbud reads in
anyone's repository`, the same rule `core/surface-discovery.ts` states for
surfaces. `src/adapter-properties.test.ts` asserts it: every path a chain names
is a key of the map it was given.

The one read outside that bound is the IMPORT pass, and what makes it legitimate
is who chose the path: an `@import` token is written by the repository owner in
their own instruction file, and the property tests require every reported import
to literally occur in the file that reports it. It reads ONE level and does not
recurse — measured across 198 real `CLAUDE.md` files, six carry an import at all
and every one is a single concrete path at depth 1, four of them the `@AGENTS.md`
workaround. `core/instruction-chain.ts#resolveImports` carries the numbers and
what one level costs.

**Consumed by:** `loadPlugin(path, layout)` — reads hooks through `settings.parse`,
materializes surfaces, expands `pluginRootToken`. And by
`weighInstructions(chain, files, budget)` — the instruction-weight report.

#### The always-loaded context: `dialect.skillListing` and `outputStyles.selected`

Two OPTIONAL members let the instruction weight grow into the **always-loaded
context** — the instructions plus what else the harness loads at session start
before any decision — measured by `weighAlwaysLoaded` in
`core/always-loaded.ts`, in the dialect's `instructionBudget.unit`:

| Member               | Port                        | Signature                                                           | Claude Code                                                                                                                    | Codex                                                                                                  |
| -------------------- | --------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `skillListing`       | `HarnessDialect`            | `{ entry(skill, settings): string \| null; capturedFrom; budget? }` | `- dir: description - when_to_use` as Claude Code 2.1.187 renders it, cut at 1,536 chars with `…` (`skillListingMaxDescChars`) | `- name: description (file: path)`, description cut at 1,024 with `...`; unparseable skills not listed |
| `selected(settings)` | `PluginLayout.outputStyles` | `→ { kind: "unset" \| "default" } \| { kind: "named"; name }`       | reads `outputStyle`                                                                                                            | — (Codex has no output styles)                                                                         |

The types are exported from `testbud/harness/kit` as `SkillListingRules`,
`ListedSkill`, `SkillListingBudget`, `ListingLimit` and `StyleSelection`. `entry` receives one `ListedSkill` read by
the core (`path`, `dirName`, parsed
`frontmatter` or `null` when its YAML does not parse, `body`) and the
COMMITTED settings object; it returns the line exactly as the harness renders
it, or `null` when the harness does not list that skill. `selected` reads one
settings object; the core resolves the name against the style files in the
session's own style folder, in exact case.

`budget` is optional: the size of the whole listing past which the harness
drops descriptions. `budget.limit(settings)` gets the same COMMITTED settings
and returns `{ limit, setBy? }` in the dialect's unit — `setBy` names the
committed setting that moved it off the default. Claude Code returns 6,000
characters (`skillListingBudgetFraction` moves it); Codex returns 8,000
(`[skills] max_context_tokens` replaces it). The
[`context-creep`](../rules/context-creep.md) rule checks the listing against it.
Without `budget` the listing has no limit of its own, and no number is
invented for it.

Which `SKILL.md` files reach `entry` is a layout fact, `PluginLayout.skillDiscovery`
(`{ minDepth, maxDepth, skipHidden }`, the directories between the skills
folder and the file). Absent means one folder per skill (`1, 1, false`, Claude
Code); Codex declares `0, 6, true`, its recursive walk. The pure filter and the
disk reader both ask `sessionSkillDirs`, so the browser engine and the CLI read
the same skills.

Each absence is its own state in the result, never a silent 0: a dialect
without `skillListing` reports the listing as `not-modelled`, a layout without
`outputStyles` reports the style as `not-supported`, an `outputStyles` without
`selected` reports it as `not-modelled`, and a selected name no repository file
declares is `unresolved`.

### `HarnessRuntime` (transport)

How the test tiers drive the agent against a no-key mock.

| Field             | Type     | Meaning                          | Claude Code            |
| ----------------- | -------- | -------------------------------- | ---------------------- |
| `name`            | `string` | stable id                        | `"claude-code"`        |
| `agentBinary`     | `string` | the CLI that runs the agent      | `"claude"`             |
| `modelBaseUrlEnv` | `string` | env var pointing at the mock     | `"ANTHROPIC_BASE_URL"` |
| `modelApiKeyEnv`  | `string` | env var carrying the (dummy) key | `"ANTHROPIC_API_KEY"`  |
| `mockApiKey`      | `string` | a dummy key the mock ignores     | `"sk-testbud-mock"`    |

`runEnv` (optional, `RunEnvPolicy`) — what a CHILD run of this harness may
inherit from its caller, so a run started inside a live session of the same
harness does not run as that session:

| Field             | Type                      | Meaning                                                                                                                      |
| ----------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `keep`            | `readonly string[]`       | exact names a scrubbed run (throwaway HOME) inherits: the harness's auth and backend switch                                  |
| `keepHomeFiles`   | `readonly KeptHomeFile[]` | auth files under HOME copied into the throwaway HOME; an entry with a `sanitizer` is copied as the function it loads returns |
| `sessionIdentity` | `readonly string[]`       | the parent session's variables: never inherited by any child run, scrubbed or not                                            |

Without it, a scrubbed run inherits no harness variable and an inherited env has
nothing removed. Claude Code's lists are in `src/adapters/claude-code/runtime.ts`.

`credentialFiles` (optional, `readonly string[]`): other files under HOME
(relative paths) that hold the harness's login, keys or tokens. With the
`runEnv.keepHomeFiles` paths, they are the harness's login files, and a
confined run may not read them, whichever harness the run is for. The run's own
HOME is a throwaway, so the copy an eval seeds there stays readable. testbud
denies the lists of the harnesses it registers (Claude Code, Codex) in every
confined run. A third-party adapter's list is denied in a confined harness test
run with that adapter; `runHook` and `runScript` take no adapter, so a hook
run does not deny it.

`modelEgress` (optional, `(env) => ModelEgress`): the hosts a run of this
harness sends its model requests to under `env`, so a confined eval allows
exactly those hosts. Without it the hosts cannot be named, and a local eval
runs without a sandbox and says so in its report (`sandbox: "strict"` refuses
instead).

`confinedEnv` (optional, `Record<string, string>`): variables a confined run
adds, such as switches that stop traffic to hosts the run does not need.

`confinedRun` (optional, `true`): the agent binary has been run inside the
sandbox, wired to the mock through testbud's egress proxy, so `runHarnessTest`
may launch it there. Without it the binary never runs confined: an inline run
goes unconfined and prints one line, and a plugin run or `sandbox: "strict"`
throws. Declare it only once a confined run of your binary reaches the mock.
Claude Code declares it.

`confinedMockRoute` (optional, `MockRoute`): how a confined run reaches the
mock. `{ kind: "base-url" }`, the default, wires the binary with `wireMock` and
lets the proxy through to the mock's loopback address only. `{ kind:
"impersonate-host", modelHost, trust }` is for a binary that ignores a base URL
inside the sandbox: the proxy answers CONNECT `modelHost:443` itself, with TLS
from a CA made for the one run (its private key never leaves the proxy
process), and forwards each request to the mock. `trust(caPath)` returns the
env and argv (a `MockTrust`) that make your binary trust the CA file at `caPath`; a value the
run already had under one of those variables is a CA file kept in that bundle.
Claude Code declares `impersonate-host` for `api.anthropic.com` with
`NODE_EXTRA_CA_CERTS`. Codex declares none.

### `HookProtocol` (transport)

How a hook signals a block/deny, and which events can inject developer context.

| Field                | Type                | Meaning                                                    | Claude Code                                         | Codex                                                                            |
| -------------------- | ------------------- | ---------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------- |
| `name`               | `string`            | stable id                                                  | `"claude-code"`                                     | `"codex"`                                                                        |
| `blockExitCode`      | `number`            | exit code that blocks a tool call                          | `2`                                                 | `2`                                                                              |
| `denyDecisionValues` | `readonly string[]` | decision values meaning "deny"                             | `["block","deny"]`                                  | `["block","deny"]`                                                               |
| `eventEnvVars`       | `readonly string[]` | env vars a synthesized event carries                       | `[]`                                                | `[]`                                                                             |
| `injectableEvents`   | `readonly string[]` | events that honor `additionalContext` (inject/nudge hooks) | `["SessionStart","UserPromptSubmit","PostToolUse"]` | `["SessionStart","UserPromptSubmit","PreToolUse","PostToolUse","SubagentStart"]` |

`injectableEvents` makes "can this harness deliver an inject hook, and on which
events?" a **tested contract** rather than prose — a `shellHooks` adapter that
declares an empty list fails conformance, and `compile` warns when an inject hook
targets an event the harness doesn't honor. A code-module-hook adapter
(`shellHooks:false`, no `hookProtocol`) is exempt.

### `ModelMock` (transport)

The mock model's wire format. (The HTTP/SSE renderer lives in the harness's mock
module; this descriptor names the wire facts the bundle and tooling read.)

| Field                  | Type     | Meaning                                   | Claude Code            | Codex                |
| ---------------------- | -------- | ----------------------------------------- | ---------------------- | -------------------- |
| `name`                 | `string` | stable id                                 | `"claude-code"`        | `"codex"`            |
| `wireApi`              | `string` | the model API wire format                 | `"anthropic-messages"` | `"openai-responses"` |
| `modelEndpoint`        | `string` | URL substring of a turn-consuming request | `"/v1/messages"`       | `"/v1/responses"`    |
| `countTokensEndpoint?` | `string` | token-count endpoint a client probes      | `"count_tokens"`       | _(omit)_             |

### `HarnessAdapter`

The bundle. `name` + the capability flags + the ports + a `detect`. The two
layer-1 ports (`dialect`, `layout`) are always required; the transport ports are
**gated by the flags**, so a reference-only or code-module-hook harness is not
forced to ship a fake transport.

🔴 **The gate is the TYPE, not a convention.** The flags are DISCRIMINANTS of
unions intersected into `HarnessAdapter`, so "declares the capability, ships no
port" and "denies the capability, ships the port" are both compile errors.
They used to live in a nested `capabilities` object, and that nesting is exactly
what made the illegal state expressible: TypeScript narrows a union by a
discriminant on the object itself and never by `a.capabilities.x`. It was not
hypothetical — the OpenCode prototype shipped `harnessTesting: true` with no
`harnessTestDriver`, and the runner threw at run time.

```ts
interface AdapterBase {
  readonly name: string;
  readonly dialect: HarnessDialect; // always
  readonly layout: PluginLayout; // always
  readonly subagents: boolean; // gates the subagent lint rules; no port behind it
  /** Specificity score: 0 = not this harness; higher = a more specific match. */
  detect(root: string): number;
  claims(path: string): boolean;
}

type TestingPorts =
  | {
      readonly harnessTesting: true;
      readonly runtime: HarnessRuntime;
      readonly modelMock: ModelMock;
      readonly harnessTestDriver: () => Promise<HarnessTestDriver>;
    }
  | {
      readonly harnessTesting: false;
      readonly runtime?: never;
      readonly modelMock?: never;
      readonly harnessTestDriver?: never;
    };

type ShellHookPorts =
  | { readonly shellHooks: true; readonly hookProtocol: HookProtocol }
  | { readonly shellHooks: false; readonly hookProtocol?: never };

type HarnessAdapter = AdapterBase & TestingPorts & ShellHookPorts;
```

`AdapterCapabilities` survives as the documented projection of the three flags.
`referenceVerification` does not: it was typed as the literal `true` on every
adapter, so neither the type nor its conformance check could ever fail.

**The conformance kit still checks all of this**, and that is deliberate rather
than redundant: the type reaches an adapter authored in TypeScript, and the kit
reaches a third-party adapter authored in JavaScript or one crossing a package
boundary through a cast. The type is the gate; the kit is the explanation,
because a TypeScript error against a four-member intersection reads badly next
to a sentence naming the field.

**What a run parser must fill.** A `harnessTesting` adapter's parsers —
`harnessTestDriver().parseRun` and `liveDriver().evalDriver.parse` — put two
harness-neutral facts in the trace, so a check reads the fact instead of
knowing your harness's tools:

- `skills` — `{ observable: true, fired: [{ id, outcome, resultText }] }` for
  every skill activation the run shows (possibly none), or `{ observable:
false, harness, why }` when this run cannot show one (it was not streamed,
  the tier captures no commands). `check.skill(id)` reads it, and a "not observable"
  fails with your `harness` name and `why` instead of "did not fire". Leave it
  out and the contract suite fails.
- `shell` on each `ToolCall` that ran a shell command — the command the agent
  asked for, without any wrapper your harness adds to run it.

**What became of a call.** `outcome` on each `ToolCall` and each fired skill is
required. A run without it is refused with a message that names the field:

| `outcome.state` | Send it when                                                                           |
| --------------- | -------------------------------------------------------------------------------------- |
| `succeeded`     | the call ran and did not come back as an error                                         |
| `failed`        | the harness did not refuse it, and it came back as an error                            |
| `denied`        | the harness refused it before it ran: a hook, a rule, no approval                      |
| `unknown`       | the harness did not say which; `why` names what is missing, and the reader cannot tell |

Send `unknown` rather than guess: a guard test reads `denied` as proof. A later
release may split new states out of `unknown`, never out of `failed` or `denied`,
and may add an optional field to a state. So compare `outcome.state` in your
tests, not the whole object.

The layer-2 runners refuse a non-`harnessTesting` adapter up front; that guard
is internal (it was exported as `assertHarnessTestable` before v50).

**`detect` contract.** Return `0` when `root` is not this harness; otherwise a
positive **specificity** — a strong signal (a private config dir / manifest)
should outscore a weak one (a shared `AGENTS.md`). The CLI's registry picks the highest
scorer, so scores let a precise adapter win over a generic one regardless of
registration order.

---

## Conformance checks

### `conformance.run(adapter): ConformanceResult`

Pure (no IO). Returns `{ ok: boolean; failures: readonly string[] }`. Checks:
every port populated; cross-port invariants (all port `name`s equal
`adapter.name`; `layout.instructionFile` ∈ `dialect.instructionTargets`;
`layout.pluginRootToken` === `dialect.pluginRootToken`; `layout.settings`
round-trips its own output); and a behavioural one — the dialect's own first
built-in tool passes the subagent tool-contract check (the same validator
`testbud compile` runs on a subagent's `tools:`).

The enum check that used to sit here — `settingsFormat` is `"json"|"toml"` — is
gone, and its absence is the point: the core re-checking a closed set it had
itself declared is what told you the "data" field was a hidden switch. A codec
has no set to be outside of, so a third-party adapter whose settings are YAML
is legal, and what is checked instead is that its codec can read back what it
wrote.

### `conformance.assert(adapter): void`

Throws an `Error` listing every failure if `conformance.run` isn't `ok`.
Drop it in your adapter's test suite.

### `conformance.assertLoadsHooks(adapter): void`

Does filesystem IO. Writes a minimal settings file built from the adapter's own
ports — `layout.settings.render(hookProtocol.registration(…))`, so the ENCODING
and the entry SHAPE both come from the adapter rather than from a branch inside
the check — to a temp dir, loads it through the adapter's `layout`, and throws
if no hooks came back. This is what catches a layout that points at the right
file in the **wrong format** (the JSON-vs-TOML trap) — the pure check passes it,
but the agent would silently run zero hooks.

The same test, in context, is under [Typical tasks](#validate-the-adapter-in-your-test-suite).

### `experimental_runCapabilityProbe(harness, key, runner): Promise<CapabilityProbeResult>`

Does IO through the `runner` you pass (`runHarnessTest` from `testbud`). Checks
one key of the adapter's `harnessTest` record against what a run does:

- **declared present** (`scriptedToolCalls`, `toolSelection`, a non-empty
  `extensionKinds`, `replies: true`): drives the real binary on a scripted mock
  and needs the capability to show up in the run: a recorded tool call over two
  turns, an offer that withheld a built-in tool, the fixture extension's skill
  loaded, two replies told apart.
- **declared absent**: the runner must refuse before any spawn with the named
  issue (`tool-turn-not-supported`, `tools-not-supported`,
  `extension-not-supported`); for `replies: false` the binary runs once and the
  reply check must answer "cannot tell … on <harness>".
- **`replies` undeclared**: fails without a run.

Returns `{ kind: "proven", evidence }`, `{ kind: "refused", refusal }` or
`{ kind: "failed", why }`. A run that throws comes back as `failed`. It catches an over-claim, never an
under-claim. See [authoring an adapter](../authoring-an-adapter.md#prove-what-your-harnesstest-record-declares).

---

## Registry & detection

The registry is how the **CLI** picks an adapter for a repo: the highest
`detect` score wins, Claude Code when nothing matches, and `--harness <name>`
overrides. It is the CLI's composition root, so it is not exported (since v50):
the library takes the harness or the adapter you pass.

---

## Applying an adapter (the programmatic path)

`testbud/harness/kit` gives you the **contract**; you validate it with the conformance
kit and apply it through the public loaders. This path is fully supported for
third-party adapters today:

```ts
import { conformance } from "testbud/harness/kit";
import { loadPlugin } from "testbud/harness/claude-code";
import { myHarnessAdapter } from "./my-harness-adapter.js";

// every port populated, the ports agree, and the dialect's own built-in tool
// passes the subagent tool-contract check
conformance.assert(myHarnessAdapter);

// load a repo/plugin under your layout (hooks parsed through layout.settings)
const plugin = loadPlugin("./my-project", myHarnessAdapter.layout);
```

Compiling specs is not a library call: the compiler left `testbud/linting` in the
major that moved Python/Ruby/Rust parsing to WebAssembly (#257). Specs compile
through the CLI (`testbud compile`), which picks your adapter from its registry
(above) or `--harness <name>`.

## Third-party adapters

- **Programmatic use — supported now.** Implement the ports, validate with the
  conformance kit, and pass `adapter.layout` to the loaders above. Nothing is
  gated on the adapter living in _our_ tree.
- **CLI auto-detection — partial.** The CLI's registry is internal; the
  `testbud` CLI binary only auto-detects adapters compiled into it. A config-
  based mechanism for the CLI to load an _external_ adapter package is planned
  Until then: use the programmatic
  path, or contribute the adapter upstream so it joins the registry.

## See also

- [Authoring a harness adapter](../authoring-an-adapter.md): the guided tutorial.
- [Harnesses](../harnesses.md): how a consumer _selects_ a harness.
