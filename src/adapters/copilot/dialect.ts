/**
 * copilotDialect — EXPERIMENTAL, internal-only: the names GitHub Copilot CLI
 * gives its tools, hook events and instruction files. Read on 2026-12-24 from
 * docs.github.com/copilot/reference (CLI command reference, hooks reference,
 * custom agents configuration).
 */
import type { HarnessDialect } from "../../entries/harness/kit.js";
import { copilotMcpNames } from "./mcp-names.js";
import { SHARED } from "./shared-paths.js";

/** Aliases a `tools:` list may use. Copilot ignores letter case in them. */
const SHELL = ["execute", "shell", "Bash", "bash", "powershell"];
const AGENT = ["agent", "custom-agent", "Task", "task"];
const EDIT = [
  "edit",
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
  "create",
  "apply_patch",
];
const WEB = ["web", "WebSearch", "WebFetch", "web_fetch"];
const TODO = ["todo", "TodoWrite"];
const READ = [
  "read",
  "Read",
  "NotebookRead",
  "view",
  "search",
  "Grep",
  "grep",
  "Glob",
  "glob",
  "skill",
];

export const copilotDialect = {
  name: "copilot",
  builtinAgentTools: [...SHELL, ...AGENT, ...EDIT, ...WEB, ...TODO, ...READ],
  // None documented: a name it does not know is ignored, not refused.
  neverAvailableTools: [],
  sideEffectingTools: [...SHELL, ...AGENT, ...EDIT, ...WEB, ...TODO],
  unboundedTools: [...SHELL, ...AGENT],
  mcpTool: copilotMcpNames,
  // The first ships with the CLI; the other two with the cloud agent.
  knownMcpServers: ["github-mcp-server", "github", "playwright"],
  hookEvents: [
    "sessionStart",
    "sessionEnd",
    "userPromptSubmitted",
    "userPromptTransformed",
    "preToolUse",
    "postToolUse",
    "postToolUseFailure",
    "permissionRequest",
    "preCompact",
    "subagentStart",
    "subagentStop",
    "agentStop",
    "notification",
    "errorOccurred",
    // The same events in the other spelling it accepts.
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PermissionRequest",
    "PreCompact",
    "SubagentStart",
    "SubagentStop",
    "Stop",
    "Notification",
    "ErrorOccurred",
  ],
  instructionTargets: [
    ".github/copilot-instructions.md",
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
  ],
  skillFrontmatterKeys: [
    "name",
    "description",
    "argument-hint",
    "allowed-tools",
    "disable-model-invocation",
  ],
  // The old fields, each deleted with its last reader.
  mcpToolPattern: /^[^/]+\/[^/]+$/,
  pluginRootToken: SHARED.rootToken,
} satisfies HarnessDialect;
