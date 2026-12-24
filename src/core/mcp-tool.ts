/**
 * MCP-tool resolution — the cross-referencing moat ("valid is not true") applied
 * to an MCP tool reference's SERVER. A contract that lists a tool of the server
 * `linear` is dead when the plugin declares its own MCP servers and `linear`
 * isn't among them. This completes the tool moat: `subagent-tool-contract`
 * (tool-contract.ts) verifies BUILT-IN tools but passes any MCP tool unchecked;
 * this verifies the MCP half.
 *
 * Calibrated HIGH-PRECISION — three guards, each learned from a real plugin in
 * the mid-2026 sweep (research/plugin-structural-findings.md):
 *
 * 1. GATE on a declared set. Only flag when the plugin SHIPS a `mcpServers`
 *    declaration (a non-empty `declaredServers`). A plugin that declares no
 *    servers reaches user-global / project-level ones (the normal pattern —
 *    ananddtyagi's agents reference the `ide` server with no `.mcp.json`), so
 *    flagging there would cry wolf. No declared set → return nothing.
 * 2. ALLOWLIST built-ins. A harness-provided server (`dialect.knownMcpServers`,
 *    e.g. Claude Code's `ide`) is available without a declaration — never flag it.
 * 3. SKIP a name that does not say its server. A harness may rename the tools of
 *    a plugin's own server so that the server cannot be read back; such a ref is
 *    the plugin's OWN server, and guessing one would be a false-positive factory.
 *    The dialect says so (`mcpTool.read` gives `server: null`).
 *
 * Pure + ONE detector reused by `scan` + the `mcp-tool-resolves` lint rule
 * (one-detector-no-drift). The dialect is injected (core ⊄ adapter).
 */
import type { HarnessDialect } from "./dialect.js";
import type { McpToolRef } from "./mcp-names.js";

export interface McpToolIssue {
  readonly tool: string;
  readonly server: string;
  readonly message: string;
}

/** A tool list's entry without its `(restriction)`. */
const tokenOf = (raw: string): string => raw.split("(")[0].trim();

/** What an entry of a tool list says about MCP, in the harness's own spelling. */
export const readMcpTool = (
  raw: string,
  dialect: Pick<HarnessDialect, "mcpTool">,
  servers: readonly string[] = [],
): McpToolRef =>
  dialect.mcpTool.read({ token: tokenOf(raw), servers, place: "config" });

/**
 * The server and the tool an entry names, or null when it does not name one
 * tool of one server: not an MCP tool, every tool of a server, or a name that
 * does not say its server (guard 3). `servers` are the known ones: they decide
 * where a name that could be split in two places is split.
 */
export function mcpToolParts(
  raw: string,
  dialect: HarnessDialect,
  servers: readonly string[] = [],
): { readonly server: string; readonly tool: string } | null {
  const ref = readMcpTool(raw, dialect, servers);
  if (ref.kind !== "mcp" || ref.server === null || ref.tool === null)
    return null;
  return { server: ref.server, tool: ref.tool };
}

/** The server of {@link mcpToolParts}, or null when it declines the entry. */
export const mcpToolServer = (
  raw: string,
  dialect: HarnessDialect,
  servers: readonly string[] = [],
): string | null => mcpToolParts(raw, dialect, servers)?.server ?? null;

/**
 * Verify the MCP tool references in a contract against the plugin's declared MCP
 * servers. Returns one {@link McpToolIssue} per tool
 * whose server is neither declared nor a known built-in. Returns `[]` when no
 * servers are declared (guard 1 — we can't know the resolvable set).
 */
export function verifyMcpToolServers(
  tools: readonly string[],
  declaredServers: readonly string[],
  dialect: HarnessDialect,
): McpToolIssue[] {
  // Guard 1: no declared set → the plugin relies on global/project servers; we
  // can't tell a dead reference from a legitimate global one. Flag nothing.
  if (declaredServers.length === 0) return [];
  const known = new Set<string>([
    ...declaredServers,
    ...(dialect.knownMcpServers ?? []),
  ]);
  const issues: McpToolIssue[] = [];
  const seen = new Set<string>();
  for (const raw of tools) {
    const server = mcpToolServer(raw, dialect, [...known]);
    if (server === null) continue; // not one tool of a server the name says
    if (known.has(server)) continue;
    const tool = tokenOf(raw);
    if (seen.has(tool)) continue; // de-dupe a repeated entry
    seen.add(tool);
    issues.push({
      tool,
      server,
      message: `MCP tool "${tool}" references server "${server}", which the plugin doesn't declare (declared: ${declaredServers.join(", ")}) — it resolves only if the user's or project's MCP config provides it.`,
    });
  }
  return issues;
}
