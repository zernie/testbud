/**
 * Test support: Cursor CLI as a harness adapter, written the way a third party
 * would write one: from `testbud/harness/kit` alone (held by
 * `eslint.config.mjs`). It is in no registry and no release. Of the agents tried
 * so far it differs most from Claude Code: its shell tool is `Shell`, events are
 * camelCase, entries are flat beside a `version`, a matcher is an unanchored
 * regex, one event's matcher is searched in the command text, and an MCP name
 * does not say its server.
 *
 * Facts: cursor.com/docs/hooks and cursor-agent 2026.12.23-045d656, both read or
 * run 2026-12-27.
 */
import {
  experimental_mergeAsRegistered,
  layouts,
  settingsCodecs,
  type DetectSignal,
  type HarnessAdapter,
  type HarnessDialect,
  type HookMatcherSubject,
  type HookProtocol,
  type InstructionChain,
  type McpToolNames,
  type PluginLayout,
} from "../entries/harness/kit.js";

const { json } = settingsCodecs;

const HOOKS_JSON = ".cursor/hooks.json";
const AGENTS_MD = "AGENTS.md";
const SHELL = "Shell";

const TOOL_NAME: HookMatcherSubject = { kind: "tool-name" };
const COMMAND_TEXT: HookMatcherSubject = { kind: "command-text" };
const word = (value: string): HookMatcherSubject => ({
  kind: "source",
  values: [value],
});

const MATCHED_EVENTS: Readonly<Record<string, HookMatcherSubject>> = {
  preToolUse: TOOL_NAME,
  postToolUse: TOOL_NAME,
  postToolUseFailure: TOOL_NAME,
  beforeShellExecution: COMMAND_TEXT,
  afterShellExecution: COMMAND_TEXT,
  beforeReadFile: word("Read"),
  afterFileEdit: word("Write"),
  beforeSubmitPrompt: word("UserPromptSubmit"),
  stop: word("Stop"),
};

const MCP_PREFIX = "MCP:";

/** `MCP:<tool>`: the server is not in the name, and the tool's own name is. */
const mcpTool: McpToolNames = {
  name: ({ tool }) => MCP_PREFIX + tool,
  read: ({ token }) =>
    token.startsWith(MCP_PREFIX)
      ? { kind: "mcp", server: null, tool: token.slice(MCP_PREFIX.length) }
      : { kind: "not-mcp" },
};

const dialect: HarnessDialect = {
  name: "cursor",
  builtinAgentTools: [SHELL, "Read", "Write", "Grep", "Delete", "Task"],
  neverAvailableTools: [],
  sideEffectingTools: [SHELL, "Write", "Delete", "Task"],
  unboundedTools: [SHELL, "Task"],
  mcpTool,
  hookEvents: [
    ...Object.keys(MATCHED_EVENTS),
    "sessionStart",
    "sessionEnd",
    "subagentStart",
    "subagentStop",
    "beforeMCPExecution",
    "afterMCPExecution",
    "preCompact",
  ],
  instructionTargets: [AGENTS_MD],
  skillFrontmatterKeys: ["name", "description", "disable-model-invocation"],
  // Held to the real program by `../skill-load.real-agent.test.ts`. It refuses a
  // number and takes a line of spaces, the opposite of what one would guess.
  experimental_skillLoad: {
    byGap: {
      "no-header": "left-out",
      "no-description": "left-out",
      "null-description": "left-out",
      "empty-description": "left-out",
      "blank-description": "listed",
      "date-description": "left-out",
      "non-text-description": "left-out",
    },
    capturedFrom:
      "the skills cursor-agent 2026.12.23-045d656 reports to its server, 2026-12-28",
  },
  // Every file is an agent, one with no name under its file name: the reverse of
  // Claude Code. Held to the real program by `../agent-load.real-agent.test.ts`. A
  // project's file with no header at all is left out, which this cannot say (#1717).
  experimental_agentFiles: {
    unnamed: { project: "agent", plugin: "agent" },
    undescribed: { project: "agent", plugin: "agent" },
    capturedFrom:
      "the subagents cursor-agent 2026.12.23-045d656 reports to its server, 2026-12-31; cursor.com/docs/subagents calls both fields optional",
  },
  experimental_hookMatcherSubjects: {
    events: MATCHED_EVENTS,
    toolNames: {
      readMatcher: (matcher) => ({
        kind: "pattern",
        source: matcher === "*" ? "" : matcher,
        syntax: "javascript",
      }),
      // A server's own tool name arrives unchanged, whatever it holds.
      nameHolds: () => true,
    },
    capturedFrom: "cursor-agent 2026.12.23-045d656, run 2026-12-27",
  },
};

const layout: PluginLayout = {
  name: "cursor",
  surfaces: {
    skill: [
      { dir: ".cursor/skills", scope: "project" },
      { dir: "skills", scope: "plugin" },
    ],
    agent: [
      { dir: ".cursor/agents", scope: "project" },
      { dir: "agents", scope: "plugin" },
    ],
    command: [
      { dir: ".cursor/commands", scope: "project" },
      { dir: "commands", scope: "plugin" },
    ],
  },
  hookFiles: [
    { kind: "file", path: HOOKS_JSON, scope: "project" },
    { kind: "file", path: "hooks/hooks.json", scope: "plugin" },
  ],
  settings: { repo: [{ path: HOOKS_JSON, codec: json }] },
  mcpFiles: [{ path: ".cursor/mcp.json", codec: json, key: ["mcpServers"] }],
  manifests: [{ path: ".cursor-plugin/plugin.json", codec: json }],
  pluginRootTokens: ["${CURSOR_PLUGIN_ROOT}"],
  hookScriptsDir: ".cursor/hooks",
  // No `hookFailureWiring`: `failClosed` blocks a call whose hook printed
  // nothing, which is what a compiled gate prints to allow one.
  experimental_hookShellTool: SHELL,
  instructionFile: AGENTS_MD,
  owns: { files: [], dirs: [".cursor", ".cursor-plugin"] },
  instructionChain(files): InstructionChain {
    return {
      loaded:
        files[AGENTS_MD] === undefined
          ? []
          : [{ path: AGENTS_MD, role: "root", scope: "repo" }],
      unloaded: [],
      imports: [],
      patterns: [],
      redirects: [],
    };
  },
};

/** One malformed entry, or an unknown event, switches every hook of the file off. */
const registration: HookProtocol["registration"] = (on, matcher, command) => ({
  version: 1,
  hooks: {
    [on]: [matcher === undefined ? { command } : { matcher, command }],
  },
});

const hookProtocol: HookProtocol = {
  name: "cursor",
  blockExitCode: 2,
  denyDecisionValues: ["deny"],
  matcherStyle: "regex",
  eventEnvVars: ["CURSOR_PROJECT_DIR", "CURSOR_VERSION"],
  injectableEvents: ["sessionStart", "postToolUse"],
  registration,
  mergeRegistrations: experimental_mergeAsRegistered(
    registration,
    layout.projectRootTokens,
  ),
};

export const cursorPrototype = {
  name: "cursor",
  harnessTesting: false,
  shellHooks: true,
  subagents: true,
  dialect,
  layout,
  hookProtocol,
  claims: (path: string): boolean => layouts.claims(layout, path),
  detect: (exists: (path: string) => boolean): DetectSignal =>
    exists(HOOKS_JSON)
      ? { specificity: 3, via: "settings" }
      : {
          specificity: exists(AGENTS_MD) ? 1 : 0,
          via: "instruction-file",
        },
  advisories: (): readonly string[] => [],
} as const satisfies HarnessAdapter;
