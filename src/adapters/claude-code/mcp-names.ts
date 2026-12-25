/** What Claude Code adds to the plain spelling `mcp__<server>__<tool>`. */
import type { McpToolNames } from "../../entries/harness/kit.js";
// A value of the kit loads the whole kit, and every react hook reaches this file.
import { joinedMcpNames } from "../../core/mcp-names.js";

/** Every MCP tool as Claude Code names it, a plugin's own servers included. */
export const plainMcpNames = joinedMcpNames("mcp__", "__");

/**
 * A plugin's own server reads `mcp__plugin_<plugin>_<server>__<tool>` (seen on
 * han's playwright-mcp). The two names are joined with one `_`, which either
 * may hold, so which server it is cannot be told from the name.
 */
const hidesItsServer = (server: string, servers: readonly string[]): boolean =>
  server.startsWith("plugin_") && !servers.includes(server);

/** `names`, reading no server off a tool of a plugin's own server. */
export const withPluginServers = (names: McpToolNames): McpToolNames => ({
  name: (q) => names.name(q),
  read: (q) => {
    const ref = names.read(q);
    if (ref.kind !== "mcp" || ref.server === null) return ref;
    return hidesItsServer(ref.server, q.servers)
      ? { ...ref, server: null }
      : ref;
  },
});
