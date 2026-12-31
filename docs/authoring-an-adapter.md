# Authoring a harness adapter

testbud ships adapters for **Claude Code** and **Codex**. Teaching it a new harness (Gemini CLI,
OpenCode, or your own in-house agent runner) is **writing one
object** against five small port interfaces, then registering it. The core never
changes; the architecture boundary (`core ⊄ adapter`) guarantees it.

> **Experimental.** The kit may change in any release until a third
> agent's adapter ships. Pin the testbud version you build against
> ([Stability](../STABILITY.md)).

Everything you need is one import:

<!-- testbud:check -->

```ts
import {
  type HarnessAdapter,
  type HarnessDialect,
  type PluginLayout,
  type HarnessRuntime,
  type HookProtocol,
  type ModelMock,
  conformance,
} from "testbud/harness/kit";
```

The built-in adapters are held to the same import: testbud's own lint lets an
adapter in its tree reach testbud only through this kit. So the kit is the
whole API. If you need something it lacks, so did we, and it belongs in the kit.

## The five ports

A harness differs from Claude Code along two axes — **format** (what it reads and
writes) and **transport** (how it runs) — captured by five descriptors:

| Port             | Axis      | What it describes                                                                                                                |
| ---------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `HarnessDialect` | format    | built-in tool catalog, never-available tools, MCP tool shape, hook event names, instruction-file targets, SKILL.md keys it reads |
| `PluginLayout`   | format    | where the instruction file / skills / agents / commands / hooks / settings live on disk, and which instruction files it loads    |
| `HarnessRuntime` | transport | the agent binary to spawn, how to point it at a no-key mock model, and which binary versions can run a test                      |
| `HookProtocol`   | transport | how a hook signals block/deny (exit code, decision values) and the shape of one hook entry in the settings file                  |
| `ModelMock`      | transport | the mock model's wire format (`anthropic-messages` / `openai-responses`) + endpoints                                             |

Each port is a value object with a few methods. `dialect` and `layout` are
always required. The other three depend on what your harness can do, and the
adapter's capability flags decide which: the type refuses an adapter that
declares a capability without its ports, and the conformance kit says which
one is missing.

## Write the adapter

A `HarnessAdapter` bundles the ports plus three methods: `detect(exists)`,
which the CLI uses to recognize a repo; `claims(path)`, which labels a surface
the audit found on its own; and `advisories(read)`, which reports problems with
your harness's install on this machine.

CI type-checks this adapter against the current kit on every change. It has
shell hooks and no integration tests yet, the smallest shape that still runs your
users' hooks:

<!-- testbud:check -->

```ts
import {
  experimental_mergeAsRegistered,
  layouts,
  settingsCodecs,
  type HarnessAdapter,
  type HarnessDialect,
  type HookProtocol,
  type InstructionChain,
  type PluginLayout,
  joinedMcpNames,
} from "testbud/harness/kit";

const dialect: HarnessDialect = {
  name: "my-harness",
  builtinAgentTools: ["Run", "Edit", "Search"],
  neverAvailableTools: [],
  // The effect classes `purity` reads (see "Optional: effect classes" below).
  sideEffectingTools: ["Run", "Edit"],
  unboundedTools: ["Run"],
  // Spells `mcp__github__search`, and reads it back.
  mcpTool: joinedMcpNames("mcp__", "__"),
  hookEvents: ["PreToolUse", "PostToolUse", "Stop"],
  instructionTargets: ["AGENTS.md"],
  // The SKILL.md frontmatter keys your harness reads. `compile` writes only
  // these, so a skill compiled for your harness carries no inert keys.
  skillFrontmatterKeys: ["name", "description"],
};

const layout: PluginLayout = {
  name: "my-harness",
  // Every list is ordered highest precedence first. Folders are spelled in full,
  // from the repository root. Omit a kind your harness does not have.
  surfaces: {
    skill: [
      { dir: ".myagent/skills", scope: "project" }, // <dir>/<name>/SKILL.md
      { dir: "skills", scope: "plugin" },
    ],
    agent: [
      {
        dir: ".myagent/agents",
        scope: "project",
        // `review.agent.md` and `review.md` are both read as `review`.
        suffixes: [".agent.md", ".md"],
      },
    ],
    command: [{ dir: ".myagent/commands", scope: "project" }],
  },
  // `repo` is committed, and testbud writes the first one. `local` belongs to
  // one machine. A codec is `{ label, parse, render }`; `settingsCodecs` has
  // `json`, `jsonc` and `toml`.
  settings: {
    repo: [{ path: ".myagent/settings.json", codec: settingsCodecs.json }],
    local: [
      { path: ".myagent/settings.local.json", codec: settingsCodecs.json },
    ],
  },
  // The first manifest that exists is the manifest. `[]`: no manifests.
  manifests: [{ path: ".myagent/config.json", codec: settingsCodecs.json }],
  // Expanded to the plugin's root in hook commands. `[]`: no such variable.
  pluginRootTokens: ["${MY_PLUGIN_ROOT}"],
  // The files that declare MCP servers, and the keys that lead to them.
  // `[]`: your harness has no MCP servers.
  mcpFiles: [
    { path: ".mcp.json", codec: settingsCodecs.json, key: ["mcpServers"] },
  ],
  // Executable hook SCRIPTS, distinct from where hooks are REGISTERED. Omit it
  // when the harness has no scripts dir (in-process code-module hooks).
  hookScriptsDir: ".myagent/hooks",
  // What a hook event calls your shell tool, when it is not `Bash`. Without it a
  // compiled guard is wired on a name your harness never sends.
  experimental_hookShellTool: "Run",
  instructionFile: "AGENTS.md",
  // What says a repository uses YOUR harness. Leave out what other tools read
  // too: `AGENTS.md`, `.agents/`, `.mcp.json`.
  owns: { files: [], dirs: [".myagent"] },
  // Which of the instruction files testbud found your harness loads, in load
  // order. `files` maps each repo-relative path to its text. A harness that
  // reads only its root AGENTS.md answers like this; the API reference covers
  // the `unloaded`, `imports` and `patterns` lists.
  instructionChain(files): InstructionChain {
    const root = files["AGENTS.md"] === undefined ? [] : ["AGENTS.md"];
    return {
      loaded: root.map((path) => ({ path, role: "root", scope: "repo" })),
      unloaded: [],
      imports: [],
      patterns: [],
      redirects: [],
    };
  },
};

// One command on one event, in your settings file's entry shape. This one nests
// commands under a matcher, as Claude Code does.
const registration: HookProtocol["registration"] = (on, matcher, command) => {
  const handler = { type: "command", command };
  const entry =
    matcher === undefined
      ? { hooks: [handler] }
      : { matcher, hooks: [handler] };
  return { hooks: { [on]: [entry] } };
};

const hookProtocol: HookProtocol = {
  name: "my-harness",
  blockExitCode: 2,
  denyDecisionValues: ["block", "deny"],
  // Optional: what your harness DOES with an answer. Write it from runs of the
  // real program. Without it testbud goes by the words alone, and may call an
  // answer your harness drops a block.
  // experimental_answerEffect: ({ event, exitCode, stdout, stderr }) => …
  eventEnvVars: [],
  // Events that honor `additionalContext` injection; a shell-hook adapter must
  // declare at least one. Deprecated in favour of `dialect.eventCapabilities`,
  // but still required until a future major (the two must agree).
  injectableEvents: ["PostToolUse"],
  registration,
  // What `compile` installs, made from `registration`, so the two cannot differ.
  mergeRegistrations: experimental_mergeAsRegistered(
    registration,
    layout.projectRootTokens,
  ),
};

// `satisfies`, not a `: HarnessAdapter` annotation: the annotation widens
// `name` to `string`, and a registry of widened names cannot say which
// harnesses exist.
export const myHarnessAdapter = {
  name: "my-harness",
  // What this harness can drive. These are DISCRIMINANTS: declaring a
  // capability makes its ports required and denying one makes them forbidden,
  // both at compile time.
  harnessTesting: false, // true requires runtime, modelMock and the drivers (below)
  shellHooks: true, // requires hookProtocol
  subagents: true, // false makes the subagent rules report n/a
  dialect,
  layout,
  hookProtocol,
  // detect gets an `exists` predicate, never a root: it may only ask about
  // paths, so registering your adapter cannot widen what testbud reads. It
  // returns a *specificity score* (0 = not this harness; higher wins) and
  // which kind of marker matched. A strong signal (your own config file)
  // should outscore a weak one (a shared AGENTS.md).
  detect(exists) {
    if (exists(".myagent/config.json")) {
      return { specificity: 3, via: "manifest" };
    }
    if (exists("AGENTS.md")) {
      return { specificity: 1, via: "instruction-file" };
    }
    return { specificity: 0, via: "instruction-file" };
  },
  // claims answers "is this repo-relative path one my harness reads?" — a PATH,
  // never a root. The audit discovers surfaces by shape on its own and asks
  // every registered adapter to label what it found. A surface NO adapter
  // claims is reported as a finding rather than silently graded around.
  // `layouts.claims` derives the answer from your layout, so a layout that moves
  // takes its claim with it. `detect` may only ask about paths `claims` accepts.
  claims: (path) => layouts.claims(layout, path),
  // Problems with your harness's install that bear on how far the report can
  // be trusted, one line each. `[]` when there is nothing to say.
  advisories: () => [],
} satisfies HarnessAdapter;
```

### The lists in a layout

A layout names files and folders in lists. Every list is ordered **highest
precedence first**. testbud reverses a list itself when it needs to.

| List                  | What the order decides                                            |
| --------------------- | ----------------------------------------------------------------- |
| `surfaces.*`, `rules` | precedence; testbud puts a new file in the first `project` folder |
| `settings.repo`       | testbud writes the first one                                      |
| `manifests`           | the first one that exists is the manifest                         |
| `marketplaces`        | the first one that is a marketplace is read                       |
| `hookFiles`           | every one that exists is read, its entries in list order          |
| `mcpFiles`            | a server name declared twice: the first file wins                 |
| `pluginRootTokens`    | every one is expanded; put the main spelling first                |
| a folder's `suffixes` | nothing: a name loses the longest suffix it ends with             |

Hooks belong to one of two sessions, and neither hides the other's. A person who
installed the plugin runs the manifest's `hooks` and the `plugin` hook files. A
person who works in the repository runs the `project` hook files and the
committed settings. When a hook file or a folder loads only in some repositories,
say so with [`experimental_load`](#optional-files-that-load-only-sometimes).

A folder and a hook file have a `scope`:

| `scope`     | Where the path is                                 |
| ----------- | ------------------------------------------------- |
| `"project"` | in the repository a session runs in               |
| `"plugin"`  | at the root of a plugin that the harness installs |

A repository that is a plugin alone has no project files. testbud then keys the
files of the first `plugin` folder under the first `project` folder of that kind.

When your harness lacks something:

| Your harness has no               | Write                                      |
| --------------------------------- | ------------------------------------------ |
| plugin manifest                   | `manifests: []`                            |
| plugin-root variable              | `pluginRootTokens: []`                     |
| MCP config file                   | `mcpFiles: []`                             |
| surface kind, rules folder        | no key                                     |
| settings file, hook file          | no `settings` key, no `hookFiles` key      |
| marketplace, LSP servers          | no `marketplaces` key, no `lspServers` key |
| plugins switched on in settings   | no `experimental_enabledPlugins` key       |
| a setting that switches hooks off | no `experimental_hookSwitches` key         |

`manifests`, `pluginRootTokens` and `mcpFiles` are required, so an empty list
says "none". Elsewhere leave the key out. The kit refuses an empty `surfaces`
list, `rules`, `hookFiles` or `settings.repo`. The
conformance kit also refuses:

- a path with `./`, `..`, or a leading or trailing `/`;
- one path twice in a list;
- `""` among a folder's suffixes;
- a `kind: "file"` hook file with no extension;
- a codec that cannot read back what it wrote;
- a `manifestSurfaces` key for a kind with no folder.

`owns` is not one of these lists. It names only your tool's own files and
folders, not everything your tool reads (see [Wire it up](#wire-it-up)).

### Optional: what `init` installs

Set `install` on the adapter, and `testbud init` installs for your harness too.
Without it, `init` writes no agent into the CI workflow and links no skills.

```ts
import type { HarnessInstall } from "testbud/harness/kit";

export const myInstall: HarnessInstall = {
  // The agent your users' CI installs, at one exact version.
  cli: { name: "my-agent", version: "1.4.2" },
  // Only when your vendor documents it. A link the agent skips is a missing skill.
  followsSkillLinks: true,
};
```

If your agent installs plugins with its own command, add `installPlugin`. It
gets testbud's repository and release tag and returns the commands. `init` runs
them only when it cannot link the skills into the repository.

### Optional: plugins the settings switch on

If a project's committed settings can switch plugins on, add
`experimental_enabledPlugins` to the layout. It gets a function that reads a file
by its path in the repository, and returns one entry per plugin that is on: its
`id` as the settings write it, its `plugin` and `marketplace` names, the settings
file (`by`), and where the marketplace is (`source`). `audit` finds the folder
from there and [names it](audit.md#a-repository-with-more-than-one-setup).

- Read committed settings only, never the user's own. The answer has to be the
  same on every machine.
- Never throw. Settings you cannot parse switch nothing on.

### Optional: settings that switch hooks off

If a project's files can switch its hooks off, add `experimental_hookSwitches`
to the layout. testbud calls it with each settings and hook file you listed, one
at a time, and it returns the switches that file sets. Each switch says how far
it reaches:

| The setting stops            | Return                             |
| ---------------------------- | ---------------------------------- |
| every hook of the project    | `{ reach: "all", off: true, key }` |
| the hooks of its own file    | `{ reach: "file", key }`           |
| one hook, by name or command | `{ reach: "hook", hook, key }`     |

`key` is the setting as the user finds it in the file. This harness has one
setting for every hook:

<!-- testbud:check -->

```ts
import type { HookSwitchesReader } from "testbud/harness/kit";

export const hookSwitches: HookSwitchesReader = ({ settings }) =>
  typeof settings["hooksOff"] === "boolean"
    ? [{ reach: "all", off: settings["hooksOff"], key: "hooksOff" }]
    : [];
```

- Return `off: false` too when a file says hooks are on. A later file may switch
  back on what an earlier one switched off.
- Run the real program before you write this. Give it two hooks that each write
  a file, change the setting, and look at which files are there.
- Without the key testbud says nothing about switched-off hooks. It never
  guesses that they run.

### Optional: what your tool does without a field, and what it calls a server

Two facts on the dialect let `audit` take points off. Without them it takes none:

| Key                        | Says                                                                                                        | Without it                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `experimental_agentFiles`  | whether a subagent file with no `name` or no `description` loads, in a project and in a plugin              | a missing field is named and costs nothing      |
| `experimental_mcpRunNames` | the name a plugin's MCP server runs under, and how a server's name is written inside the names of its tools | no server name in a hook or a matcher is judged |

Each has a `capturedFrom`: the program, its version and the date. Fill it from a run
of the real program, not from its docs: they can be out of date.

The conformance kit checks that an empty file sets no switch. When your driver
declares `hooksOn` for intercepted tools, it checks that this function reads
those settings as hooks switched on.

### Optional: skills that are not one markdown file each

By default testbud reads each skill, agent and command as one markdown file with
a YAML header, in the folders `surfaces` lists. If your harness keeps them in
another way, tell testbud with `experimental_sources` on the layout. Each kind
(`skill`, `agent`, `command`) takes two functions, both optional:

- `discover` says which entries exist. An entry is a file, plus an `id` when one
  file holds several.
- `parse` turns one entry into a record: its name, description, instructions and
  tools.

This harness keeps all its skills in `.myagent/skills.json`:

<!-- testbud:check -->

```ts
import type {
  FoundSurface,
  SkillRecord,
  SurfaceSource,
} from "testbud/harness/kit";

const FILE = ".myagent/skills.json";

interface Row {
  about: string;
  text: string;
  draft?: boolean;
}

// The file may be missing or broken: then it holds no skills.
function rowsIn(text: string | null): Record<string, Row> {
  try {
    return JSON.parse(text ?? "{}")?.skills ?? {};
  } catch {
    return {};
  }
}

export const skills: SurfaceSource<SkillRecord> = {
  discover: ({ repo, listed }) => [
    ...listed, // what the folders in `surfaces` hold
    ...Object.entries(rowsIn(repo.read(FILE))).map(
      ([id, row]): FoundSurface => {
        const entry = { path: FILE, id };
        return row.draft
          ? { kind: "not-loaded", entry, why: "it is a draft" }
          : { kind: "loaded", entry };
      },
    ),
  ],
  parse({ entry, text, asMarkdown }) {
    if (entry.id === undefined) return asMarkdown(); // a file from a folder
    const row = rowsIn(text)[entry.id];
    return { name: entry.id, description: row?.about, body: row?.text ?? "" };
  },
};
```

Then add it to the layout: `experimental_sources: { skill: skills }`. Every check
now reads these skills like any other, and the report names each one
`.myagent/skills.json#deploy`.

- **Start from the default.** `listed` and `asMarkdown()` are what testbud would
  have done without your code. Leave out a function to keep its default.
- **testbud reads the files.** `repo` never shows an excluded path or one outside
  the repository. Both functions are synchronous.
- **Say what you skip.** A `not-loaded` entry is shown in the report with your
  reason, and it is not graded.
- **A folder may load only sometimes.** `surfaces` cannot say so: see
  [the next section](#optional-files-that-load-only-sometimes).
- **Do not throw.** If `discover` throws, only the listed entries are read. If
  `parse` throws, that entry is not loaded. The report says so in both cases, and
  the conformance kit tries both functions on an empty repository and on broken
  files.
- **Line numbers.** Set `linesBefore` when `body` is whole lines of the file, so a
  finding can name the line. Leave it out otherwise.

The name starts with `experimental_`, so it may still change in any release.

### Optional: files that load only sometimes

A list of paths says the same thing in every repository. If your harness reads a
root `skills/`, `hooks/hooks.json` or `.mcp.json` only in a plugin, add
`experimental_load` to the layout. It is one function for skills, agents, commands,
hooks and MCP servers. It gets the repository and says what loads:

<!-- testbud:check -->

```ts
import type { Load, SessionLoad } from "testbud/harness/kit";

const WHY = "this harness reads it only in a plugin";

const namesIn = ({ skills, agents, commands, hooks, mcp }: SessionLoad) => [
  ...skills.map((entry) => ({ surface: "skill" as const, entry, why: WHY })),
  ...agents.map((entry) => ({ surface: "agent" as const, entry, why: WHY })),
  ...commands.map((entry) => ({
    surface: "command" as const,
    entry,
    why: WHY,
  })),
  ...hooks.map(({ file }) => ({
    surface: "hook" as const,
    entry: { path: file },
    why: WHY,
  })),
  ...mcp.map(({ file }) => ({
    surface: "mcp" as const,
    entry: { path: file },
    why: WHY,
  })),
];

export const load: Load = ({ repo, roots, pluginBy, listed }) => {
  const isPlugin =
    repo.read("plugin.json") !== null ||
    pluginBy !== undefined ||
    roots.includes(".");
  if (isPlugin || listed.plugin === undefined) return listed;
  return {
    project: listed.project,
    notLoaded: [...listed.notLoaded, ...namesIn(listed.plugin)],
  };
};
```

The answer has two sessions, because two people have two: `project` is someone who
works in the repository, `plugin` is someone who installed it.

- **`listed` is the default answer**: the files of your listed folders and what the
  manifest names, in the two sessions. Without the function it is the whole answer.
- **Return `plugin` only when the repository is one.** What either session has is
  checked.
- **`mcp` is ordered.** Of a server two files declare, the first file's starts.
  `servers` is the object as written, one value by server name. Give anything else
  when the servers are in a place you did not follow: then testbud calls no server
  undeclared.
- **Name what you leave.** Each `notLoaded` file is shown in the report with your
  reason, and is not graded. An entry you put nowhere is dropped without a word.
- **`kinds` says what is asked.** A run that needs only the hooks asks for nothing
  else, and the other lists are empty. You can skip their work.
- **Who says it is a plugin.** `pluginBy` names a file outside your own manifests
  that does (a marketplace above it, or a neutral `plugin.json`), and `roots` holds
  `.` when the owner asked for the root to be read anyway.
- **Do not throw.** A function that throws stops the run. The conformance kit tries
  it on an empty repository and on broken files.

### Optional: integration tests

Set `harnessTesting: true` once testbud can spawn your binary against a mock
model. The type then requires five more fields on the adapter: `runtime` and
`modelMock` (below), the `harnessTest` record of what one run can be asked for
(see [Prove what your `harnessTest` record declares](#prove-what-your-harnesstest-record-declares)),
and two async thunks, `harnessTestDriver` and `liveDriver`, returning a
`HarnessTestDriver` and a `HarnessLiveDriver`. The drivers are documented in
[the kit reference](api/harness-kit.md#drivers).

<!-- testbud:check -->

```ts
import type { HarnessRuntime, ModelMock } from "testbud/harness/kit";

export const runtime: HarnessRuntime = {
  name: "my-harness",
  agentBinary: "myagent",
  modelBaseUrlEnv: "MYAGENT_BASE_URL",
  modelApiKeyEnv: "MYAGENT_API_KEY",
  mockApiKey: "sk-mock",
  // How to point the binary at a mock served at `baseUrl`: extra argv, extra env.
  wireMock: (baseUrl) => ({
    args: [],
    env: { MYAGENT_BASE_URL: baseUrl, MYAGENT_API_KEY: "sk-mock" },
  }),
  // The part of `myagent --version` that changes agent behaviour, so a cached
  // replay goes stale on a real upgrade. `""` opts out.
  versionKey: (raw) => /\d+\.\d+/.exec(raw)?.[0] ?? "",
  // Can this binary run a test? `supported`, `too-old` (with a cure) or
  // `unparsable`.
  versionCheck(raw) {
    const version = /\d+\.\d+\.\d+/.exec(raw)?.[0];
    return version === undefined
      ? { kind: "unparsable", raw }
      : { kind: "supported", version };
  },
  // Optional. What a child run may inherit: the auth a scrubbed run keeps, and
  // the variables that mark YOUR harness's live session (never passed to a child).
  runEnv: {
    keep: ["MYAGENT_API_KEY"],
    keepHomeFiles: [".myagent/auth.json"],
    sessionIdentity: ["MYAGENT_SESSION_ID"],
  },
  // Optional. Other files under HOME that hold your harness's login or keys,
  // beside `keepHomeFiles`. The sandbox denies them, with `keepHomeFiles`, to
  // a confined integration test run with this adapter (harness-kit.md).
  credentialFiles: [".myagent/config.json"],
  // Optional. Declare it once your binary, run inside the sandbox, reaches the
  // mock through the egress proxy. Without it every integration test of this
  // harness runs unconfined, and one that must be confined throws.
  // confinedRun: true,
  // Optional, read only with `confinedRun`. How the confined binary reaches the
  // mock. Leave it out for `{ kind: "base-url" }`: `wireMock` points the binary at
  // the mock and the proxy allows only the mock's loopback address. Declare
  // `impersonate-host` when your binary ignores a base URL inside the sandbox:
  // the proxy then answers for `modelHost` itself, with TLS from a CA made for
  // the one run, and `trust` tells your binary to trust that CA's file.
  // confinedMockRoute: {
  //   kind: "impersonate-host",
  //   modelHost: "api.myagent.example",
  //   trust: (caPath) => ({ env: { SSL_CERT_FILE: caPath }, args: [] }),
  // },
};

export const modelMock: ModelMock = {
  name: "my-harness",
  wireApi: "openai-responses",
  modelEndpoint: "/v1/responses",
};
```

### Give your users a harness

Users never pass your adapter to `runHarnessTest`. They pass what your function
returns, as in `runHarnessTest(acme({ tone: "short" }), spec)`. Make that function
with `harnessOf`:

<!-- testbud:check -->

```ts
import { harnessOf, type SharedHarnessOptions } from "testbud/harness/kit";
import type { Harness, TestableAdapter } from "testbud";

declare const acmeAdapter: TestableAdapter; // the adapter you wrote above

/** Pick the shared options your CLI has, and add your own. */
export interface AcmeOptions extends Pick<
  SharedHarnessOptions,
  "allowedTools" | "settings" | "userSettings"
> {
  readonly tone?: "short" | "long";
}

export const acme: (options?: AcmeOptions) => Harness = harnessOf<AcmeOptions>(
  acmeAdapter,
  {
    options: {
      // A shared option has one meaning on every harness, so testbud reads it.
      allowedTools: true,
      settings: true,
      userSettings: true,
      // An option of your own: return the value, or throw a short sentence.
      tone: (value) => {
        if (value === "short" || value === "long") return value;
        throw new TypeError('must be "short" or "long"');
      },
    },
    // Optional. Why these options cannot stand together, or in this run.
    refuse: ({ userSettings }, { level }) =>
      level === "eval" && userSettings !== undefined
        ? "userSettings do not reach an eval: put them in settings"
        : undefined,
  },
);
```

| Shared option                                             | What you declare for it                                      |
| --------------------------------------------------------- | ------------------------------------------------------------ |
| `tools`                                                   | your built-in tool names: `{ name, why, reportedAs }`        |
| `permissionMode`                                          | your modes: the `passed` arm of `runDefaults.permissionMode` |
| `allowedTools`, `settings`, `userSettings`, `outputStyle` | `true`                                                       |

An option you do not declare is a type error for your users, and in JavaScript it
throws a line that lists the options you have.

### Say early that a run cannot start

Your eval driver's runner may carry `refusal(env)`. Return why it would start
nothing on this machine, such as a missing login, or `undefined`:

<!-- testbud:ignore -->

```ts
const runner: AgentRunner = Object.assign(startAgent, {
  refusal: (env) =>
    env.MY_CLI_TOKEN
      ? undefined
      : "MY_CLI_TOKEN is not set: run `my-cli login`",
});
```

testbud asks before the first run. An eval on several targets is then refused
before one of them spends.

### Let the driver act on the options

Your driver must act on every option you offer, or refuse the run. This is where
it reads them:

| Field             | Where                                                                 | Holds                                                                                              |
| ----------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `options`         | `HarnessWorld` (`prepareWorld`), `HarnessDriverContext` (`buildArgs`) | the options of this run. `outputStyle` is left out: testbud delivers it                            |
| `runDir`          | both                                                                  | the run's own directory. Write a settings file there in `prepareWorld`, and name it in `buildArgs` |
| `extensions`      | both                                                                  | the plugins and skill folders to load: `{ kind, dir }`, each a snapshot                            |
| `skillsNamespace` | `HarnessWorld`                                                        | the name to give the plugin you generate around loose skills, if your CLI loads them that way      |

```ts
prepareWorld: ({ runDir, options }) => ({
  kind: "ready",
  writes: [
    {
      path: join(runDir, "settings.json"),
      text: JSON.stringify(options.settings ?? {}),
    },
  ],
  env: {},
}),
buildArgs: ({ runDir, prompt, mockArgs }) => [
  "run",
  "--settings",
  join(runDir, "settings.json"),
  ...mockArgs,
  prompt,
],
```

If your parser can read which tools and which permission mode a run started with,
return them as `experimental_startedWith` from `parseRun`. testbud compares them with
what the user asked for and throws on a difference.

### Load extensions

`harnessTest.extensionKinds` lists what a run can load:

| Kind                | `dir` holds                     |
| ------------------- | ------------------------------- |
| `"plugin"`          | one whole plugin                |
| `"skills"`          | a folder of `<name>/SKILL.md`   |
| `"<vendor>:<kind>"` | something only your harness has |

Write `[]` when it loads none. Any other kind a test names is refused with
`extension-not-supported`.

- **Your CLI has a flag that loads one.** Read `extensions` in `buildArgs`.
- **It has none.** Write `installExtensions(world)`. It puts each extension into
  the project copy, where your harness looks for it. Never overwrite a file:
  return the refusal.

```ts
installExtensions: ({ extensions, projectDir }) => {
  const taken = copySkills(extensions, projectDir); // yours: copies nothing on a clash
  return taken === undefined
    ? { kind: "ready" }
    : {
        kind: "adapter-refused",
        harness: "acme",
        why: `the project already has a skill named "${taken}"`,
        cure: "rename one of the two",
      };
},
```

### Optional: the always-loaded context

If your harness lists skills to the model at session start, give the dialect a
`skillListing` — `entry(skill, settings)` returns one listed skill exactly as
the harness renders it (or `null` when it hides that skill) — and if it has
output styles, give `layout.outputStyles` a `selected(settings)` that reads
which style a settings object switches on. `testbud audit` then prints both
under the instruction weight, and the `context-creep` rule counts them. If
your harness drops or cuts descriptions past a size for the whole listing, give
`skillListing` a `budget` too — `limit(settings)` returns that size in your
unit for one commit (and `setBy`, the committed setting that moved it) — and
`context-creep` checks the listing against it. Leave any of them out and the
report says that part is not modelled for your harness, rather than counting
it as zero or inventing a limit. See
[the adapter API reference](api/harness-kit.md#the-always-loaded-context-dialectskilllisting-and-outputstylesselected).

### Optional: effect classes

`purity` (on agents and skills) reads two lists off your dialect. Leave them
out and every tool in `builtinAgentTools` counts as read-only, so a `pure` unit
could hold your shell.

| Field                | Holds                                                               | What `purity` does with it |
| -------------------- | ------------------------------------------------------------------- | -------------------------- |
| `sideEffectingTools` | every tool that changes something: writes, runs, fetches, delegates | `pure` refuses them        |
| `unboundedTools`     | the side-effecting tools whose name does not bound what they do     | `bounded` refuses them too |

A shell belongs in both, and so does a tool that starts an agent or a skill with
tools of its own. A file edit belongs only in the first: its name says what it
touches. Every `unboundedTools` entry must also be in `sideEffectingTools`; the
conformance kit fails the adapter otherwise.
Leave `unboundedTools` out only when your harness has no such tool: without it,
testbud reads every side-effecting tool as bounded, a shell included.

### Optional: pure skills

If your harness can run a skill with a restricted tool set, give the adapter a
`skillFence` port (`SkillFencePort`): `lower(request)` takes a `SkillFenceRequest` and returns a `SkillFenceLowering`: the skill fields and the companion agent that make the restriction hold, or a refusal saying why it cannot hold
for that skill. A spec opts in with `purity: "pure"` plus an entry in
`harnesses` built by your adapter. Your `lower` gets the options exactly as the
author wrote them, untyped, so parse them (a strict Zod schema) and refuse
anything that would not keep the promise. Without the port, compile refuses any such
skill your harness reads. See [pure skills](skills.md#pure-skills--purity--experimental)
and `SkillFencePort` in [the kit reference](api/harness-kit.md#pure-skills).

## Validate it

Drop the conformance checks in your test suite. `conformance.assert`
verifies every port is populated, the cross-port invariants hold (names agree,
`instructionFile` is a declared target, the layout's lists are well formed), **and**
that your dialect drives the compiler. `conformance.assertLoadsHooks` is the
behavioural one — it round-trips a real settings file through your `layout`, so
a layout that points at the right file in the wrong format (the JSON-vs-TOML
trap) fails loudly instead of silently running zero hooks:

```ts
import { test } from "vitest";
import { conformance } from "testbud/harness/kit";
import { myHarnessAdapter } from "./my-harness-adapter.js";

test("my adapter conforms", () => {
  conformance.assert(myHarnessAdapter); // ports + invariants + compiler
  conformance.assertLoadsHooks(myHarnessAdapter); // settings-format round-trip
});
```

### Prove what your `harnessTest` record declares

If your adapter declares `harnessTesting: true`, its `harnessTest` record makes
four promises: `scriptedToolCalls`, `toolSelection`, `extensionKinds` and
`replies` (can a run tell the agent's replies apart?). Run a **capability probe** for each one, on the function you gave your users. A key declared present is driven through your real binary and must
show up in the run; a key declared absent must be refused by the runner by name
(`tool-turn-not-supported`, `tools-not-supported`, `extension-not-supported`),
or, for `replies: false`, the reply check must answer "cannot tell … on
<your harness>". Leave `replies` undeclared and its probe fails: say which it is.

```ts
import { test, expect } from "vitest";
import { runHarnessTest } from "testbud";
import { experimental_runCapabilityProbe } from "testbud/harness/kit";
import { acme } from "./acme.js"; // your `harnessOf` function

for (const key of [
  "scriptedToolCalls",
  "toolSelection",
  "extensionKinds",
  "replies",
] as const) {
  test(`my adapter: ${key} holds as declared`, async () => {
    const r = await experimental_runCapabilityProbe(acme, key, runHarnessTest);
    expect(r.kind, r.kind === "failed" ? r.why : "").not.toBe("failed");
  }, 150_000);
}
```

A probe proves the declaration is not an over-claim. It does not catch an
under-claim (a capability your harness has but you declared absent): that only
costs your users a feature, never a silent wrong result.

### How the registry tests your adapter automatically

You don't have to remember to write the calls above for an adapter you _ship_.
Once it's in the registry (`ADAPTERS`), the **contract suite**
(`src/adapter-contract.test.ts`) runs the whole conformance kit over **every**
registered adapter in a loop — so registering a harness auto-subjects it to every
contract, and you cannot leave a new harness untested. The suite is
**capability-gated**: a contract for a capability your adapter declares it lacks
(`shellHooks: false`, `harnessTesting: false`) becomes a **visible `it.skip(… n/a
…)`**, never a silent pass. A companion meta-test asserts every
`src/adapters/<dir>/` is either registered **or** a declared prototype — so an
adapter directory that exists but was never wired in **fails the build**. This is
the structural half of the [test-both-harnesses](harnesses.md) discipline: the
gap is caught by the registry, not by reviewer memory.

(Genuinely harness-_specific_ behaviour — your wire-format SSE renderer, a
real-binary integration test — still lives in your `src/adapters/<harness>/`
suite, gated/skipped loudly when the binary isn't on PATH.)

## Wire it up

- **Tests:** export the function `harnessOf` returns. Users pass it to `runHarnessTest`.
- **Library use:** validate it with `conformance.assert(myHarnessAdapter)`
  and pass its layout to the loader — `loadPlugin(path, myHarnessAdapter.layout)`
  from `testbud/harness/claude-code`, whose second argument takes any layout.
  Compiling specs goes through the CLI (`testbud compile`), not a library call.
- **CLI detection:** add it to the registry (`src/adapter-registry.ts`
  `ADAPTERS`) so the CLI knows its name and finds it by the paths your layout
  `owns`. `detect`'s specificity ranks those files. Users name it in
  `.testbudrc.json#harnesses` or with `--harness=<name>`.
- **`owns`** (required) is `{ files, dirs }`, repo-relative: what makes a repo
  yours. A path has one owner among all harnesses, or none. Leave out what other
  tools read (`AGENTS.md`, `.agents/`, `.mcp.json`) and generic folders
  (`skills/`, `hooks/`). Registering your adapter adds only your own evidence: it
  never changes what an existing repo is read as.

## What's not a descriptor (yet)

Three seams still carry harness-specific _behaviour_, not just facts, and are
extracted opportunistically as a second real implementation lands: the instruction-file/skill **renderers**
in the compiler, the hook **decision-decode** beyond exit-code/values, and the
model-mock **HTTP server** (the `ModelMock` descriptor names the wire format; the
SSE renderer is per-harness). For a harness whose model can't be pointed at a
custom endpoint (a closed, hosted agent), integration tests don't apply
— you still get the full **reference-verification** layer.

## See also

- [`docs/api/harness-kit.md`](api/harness-kit.md) — the full **API reference**: every port field (with Claude Code + Codex example values), the conformance functions, and the registry API.
- [`docs/harnesses.md`](harnesses.md) — how a consumer _selects_ a harness.
