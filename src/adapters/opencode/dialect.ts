/**
 * opencodeDialect — EXPERIMENTAL, internal-only. A prototype `HarnessDialect` for
 * OpenCode, built to validate that the format axis generalizes to a harness whose
 * hooks are in-process JS/TS plugin modules rather than shell processes. NOT
 * exported from `testbud/*` and NOT registered in the adapter registry — it exists
 * to be run through the conformance kit + real OpenCode-shaped fixtures.
 */
import {
  joinedMcpNames,
  type HarnessDialect,
} from "../../entries/harness/kit.js";

export const opencodeDialect: HarnessDialect = {
  name: "opencode",
  // The tools of the published 1.19.6 (read from the package on 2026-12-24).
  // The documentation of the next major renames `bash` to `shell` and `task`
  // to `subagent`.
  builtinAgentTools: [
    "bash",
    "edit",
    "read",
    "write",
    "apply_patch",
    "grep",
    "glob",
    "webfetch",
    "websearch",
    "task",
    "todowrite",
    "lsp",
    "skill",
    "question",
  ],
  // No documented "never available to a subagent" set — left empty.
  neverAvailableTools: [],
  // Without these the effect ladder read every tool here as read-only, so a
  // `pure` unit could declare `bash`.
  sideEffectingTools: [
    "bash",
    "edit",
    "write",
    "apply_patch",
    "webfetch",
    "websearch",
    "task",
    "todowrite",
  ],
  // `bash` runs any command and `task` starts an agent with its own tools: no
  // name bounds what either does, so `bounded` cannot admit them.
  unboundedTools: ["bash", "task"],
  // `<server>_<tool>`, with nothing in front: only a declared server tells such
  // a name from any other (opencode.ai/docs/mcp-servers).
  mcpTool: joinedMcpNames("", "_"),
  mcpToolPattern: /^mcp__[a-z0-9_-]+__[a-z0-9_-]+$/i,
  // OpenCode's event-bus names, NOT shell hook events: a plugin module subscribes
  // to these in-process (no exit-code/env wire protocol → shellHooks:false).
  hookEvents: [
    "session.created",
    "tool.execute.before",
    "tool.execute.after",
    "session.idle",
  ],
  // The first that is there (see ./instruction-chain.ts).
  instructionTargets: ["AGENTS.md", "CLAUDE.md", "CONTEXT.md"],
  pluginRootToken: "${OPENCODE_PLUGIN_ROOT}",
  // OpenCode reads the minimal cross-tool SKILL.md frontmatter (name +
  // description); the richer keys are not part of its format.
  skillFrontmatterKeys: ["name", "description"],
};
