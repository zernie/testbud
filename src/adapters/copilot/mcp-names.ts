/**
 * How Copilot spells an MCP tool. It has two spellings: the model calls
 * `<server>-<tool>`, and an agent's `tools:` list says `<server>/<tool>`.
 *
 * A server may be named with spaces and punctuation, which become `-` in the
 * name the model sees, so `joinedMcpNames` of the kit does not fit: it reads a
 * name only when nothing in it was replaced.
 *
 * Not modelled: a name over 64 characters is cut, with a number added when two
 * collide, and letters outside ASCII are Punycode-encoded.
 */
import type {
  McpNamePlace,
  McpToolNames,
  McpToolRef,
} from "../../entries/harness/kit.js";

const UNKNOWN: McpToolRef = { kind: "unknown" };

const sanitized = (name: string): string =>
  name.replaceAll(/[^A-Za-z0-9_-]/g, "-");

const toolOf = (tool: string): string | null => (tool === "*" ? null : tool);

/** `<server>-<tool>`: only a declared server says where to split. */
function readModelName(token: string, servers: readonly string[]): McpToolRef {
  const server = servers
    .filter((s) => token.startsWith(`${sanitized(s)}-`))
    .sort((a, b) => b.length - a.length)
    .at(0);
  if (server === undefined) return UNKNOWN;
  const tool = token.slice(sanitized(server).length + 1);
  return tool === "" ? UNKNOWN : { kind: "mcp", server, tool };
}

/** `<server>/<tool>`; an editor extension (`publisher.name/tool`) looks alike. */
function readListName(token: string, servers: readonly string[]): McpToolRef {
  const at = token.lastIndexOf("/");
  if (at === -1) return { kind: "not-mcp" };
  const server = token.slice(0, at);
  return servers.includes(server) || !server.includes(".")
    ? { kind: "mcp", server, tool: toolOf(token.slice(at + 1)) }
    : UNKNOWN;
}

const READ: Readonly<
  Record<
    McpNamePlace,
    (token: string, servers: readonly string[]) => McpToolRef
  >
> = { model: readModelName, config: readListName };

export const copilotMcpNames: McpToolNames = {
  name: ({ server, tool, place }) =>
    place === "config"
      ? `${server}/${tool}`
      : `${sanitized(server)}-${sanitized(tool)}`,
  read: ({ token, servers, place }) => READ[place](token, servers),
};
