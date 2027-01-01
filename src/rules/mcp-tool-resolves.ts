/**
 * `mcp-tool-resolves` — a subagent lists an MCP tool of a server the plugin
 * does not declare. A nudge, never priced (#1107): the server may come from the
 * user's or the project's MCP config, which is outside the repository, so
 * "undeclared here" is not "dead". See docs/rules/mcp-tool-resolves.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

const findings = (scan: ScanInput): readonly Finding[] =>
  scan.agents.flatMap(({ name, path, id, mcpToolIssues }) =>
    mcpToolIssues.map((m) => ({
      kind: "finding" as const,
      path,
      ...(id === undefined ? {} : { id }),
      subject: name,
      message: m.message,
      fix: {
        surface: name,
        cause: m.message,
        edit: `"${name}" lists the MCP tool "${m.tool}" but its server "${m.server}" isn't declared in the plugin's MCP config. Declare the server, or document that the user must configure it; without either the call can't resolve.`,
        confidence: "possible" as const,
      },
      harnesses: m.harnesses,
    })),
  );

export const mcpToolResolves = defineRule({
  id: "mcp-tool-resolves",
  runs: "per-plugin",
  needs: "subagents",
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["subagent", "mcp"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A subagent's MCP tool names a declared server.",
  detector: "verifyMcpToolServers",
  weights: "free",
  advisory: true,
  findings,
});
