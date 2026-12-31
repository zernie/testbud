/**
 * Test support: GitHub Copilot CLI as a harness adapter, written the way a
 * third party would write one: from `testbud/harness/kit` alone (held by
 * `eslint.config.mjs`). It is in no registry and no release. It proves, on every
 * CI run, that Copilot fits the ports as they are; when an adapter for it ships,
 * that adapter takes this one's place.
 *
 * Copilot skips a repository's hooks until the user trusts the folder
 * (`trustedFolders` in `~/.copilot/config.json`), so a wired guard is silent
 * there: seen in a real run, where the call it should have stopped ran.
 *
 * Facts: docs.github.com/en/copilot/reference/hooks-reference and Copilot CLI
 * 1.0.129, both read or run 2026-12-27.
 */
import {
  experimental_mergeAsRegistered,
  joinedMcpNames,
  layouts,
  settingsCodecs,
  type DetectSignal,
  type HarnessAdapter,
  type HarnessDialect,
  type HookMatcherForm,
  type HookProtocol,
  type InstructionChain,
  type PluginLayout,
} from "../entries/harness/kit.js";

const { json } = settingsCodecs;

const COPILOT_SETTINGS = ".github/copilot/settings.json";
const AGENTS_MD = "AGENTS.md";

/** A tool's own name, and the Claude name a PascalCase event reports it by. */
const CLAUDE_NAME: Readonly<Record<string, string>> = {
  bash: "Bash",
  create: "Write",
  edit: "Edit",
  view: "Read",
  glob: "Glob",
  grep: "Grep",
  web_fetch: "WebFetch",
  task: "Task",
};

/**
 * A matcher on a PascalCase event: names, each in either spelling, or a regex
 * that must match the whole Claude name. Spaces around it are cut.
 */
function readMatcher(matcher: string): HookMatcherForm {
  const text = matcher.trim();
  if (text === "**") return { kind: "pattern", source: "", syntax: JS };
  return /^[\w|-]+$/.test(text)
    ? {
        kind: "names",
        names: text.split("|").map((name) => CLAUDE_NAME[name] ?? name),
      }
    : { kind: "pattern", source: `^(?:${text})$`, syntax: JS };
}
const JS = "javascript";

const dialect: HarnessDialect = {
  name: "copilot",
  builtinAgentTools: Object.keys(CLAUDE_NAME),
  neverAvailableTools: [],
  sideEffectingTools: ["bash", "create", "edit", "web_fetch", "task"],
  unboundedTools: ["bash", "task"],
  // `<server>-<tool>`: nothing in the name says it is an MCP tool.
  mcpTool: joinedMcpNames("", "-"),
  // The PascalCase half, whose payload is Claude-shaped. A camelCase event
  // (`preToolUse`) sends `toolName` and `toolArgs`, which no compiled hook reads.
  hookEvents: [
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PreCompact",
    "SubagentStart",
    "SubagentStop",
    "Stop",
  ],
  instructionTargets: [AGENTS_MD],
  skillFrontmatterKeys: ["name", "description"],
  // Held to the real program by `../skill-load.real-agent.test.ts`. The first line
  // of the text stands in for a missing description, and for no other gap.
  experimental_skillLoad: {
    byGap: {
      "no-header": "left-out",
      "no-description": "listed",
      "null-description": "left-out",
      "empty-description": "listed",
      "blank-description": "listed",
      "date-description": "listed",
      "non-text-description": "left-out",
    },
    capturedFrom:
      "the skill list of a session's first model request, Copilot CLI 1.0.129, 2026-12-28",
  },
  experimental_hookMatcherSubjects: {
    events: {
      PreToolUse: { kind: "tool-name" },
      PostToolUse: { kind: "tool-name" },
    },
    toolNames: {
      readMatcher,
      nameHolds: (character) => /[\w-]/.test(character),
      builtin: Object.values(CLAUDE_NAME),
    },
    capturedFrom: "Copilot CLI 1.0.129, run 2026-12-27",
  },
};

/** Copilot CLI: every JSON file of a folder holds hooks, and may switch its own off. */
export const copilotLayout: PluginLayout = {
  name: "copilot",
  surfaces: {
    skill: [{ dir: ".github/skills", scope: "project" }],
    agent: [
      { dir: ".github/agents", scope: "project", suffixes: [".agent.md"] },
    ],
  },
  settings: { repo: [{ path: COPILOT_SETTINGS, codec: json }] },
  hookFiles: [
    { kind: "folder", dir: ".github/hooks", suffix: ".json", scope: "project" },
  ],
  mcpFiles: [],
  manifests: [],
  pluginRootTokens: [],
  instructionFile: AGENTS_MD,
  owns: { files: [], dirs: [".github/copilot"] },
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
  experimental_hookSwitches: ({ path, settings }) => {
    const key = "disableAllHooks";
    const value = settings[key];
    if (typeof value !== "boolean") return [];
    if (path === COPILOT_SETTINGS) return [{ reach: "all", off: value, key }];
    return value ? [{ reach: "file", key }] : [];
  },
};

const registration: HookProtocol["registration"] = (on, matcher, command) => {
  const handler = { type: "command", command };
  const entry =
    matcher === undefined
      ? { hooks: [handler] }
      : { matcher, hooks: [handler] };
  return { hooks: { [on]: [entry] } };
};

const hookProtocol: HookProtocol = {
  name: "copilot",
  blockExitCode: 2,
  denyDecisionValues: ["deny"],
  eventEnvVars: [],
  injectableEvents: ["SessionStart", "PostToolUse"],
  registration,
  mergeRegistrations: experimental_mergeAsRegistered(
    registration,
    copilotLayout.projectRootTokens,
  ),
};

export const copilotPrototype = {
  name: "copilot",
  harnessTesting: false,
  shellHooks: true,
  subagents: true,
  dialect,
  layout: copilotLayout,
  hookProtocol,
  claims: (path: string): boolean => layouts.claims(copilotLayout, path),
  detect: (exists: (path: string) => boolean): DetectSignal =>
    exists(COPILOT_SETTINGS)
      ? { specificity: 3, via: "settings" }
      : {
          specificity: exists(AGENTS_MD) ? 1 : 0,
          via: "instruction-file",
        },
  advisories: (): readonly string[] => [],
} as const satisfies HarnessAdapter;
