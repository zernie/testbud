/**
 * How a harness spells an MCP tool: the pair (server, tool) to its name and
 * back. Each dialect carries one {@link McpToolNames}, so no reader splits a
 * name itself.
 *
 * Pure, and free of any library: a dialect is on the compiled hook's path.
 */

/**
 * Which of a harness's two spellings of one tool. `model`: its name at run
 * time, which the model calls it by and a hook matcher is tested against.
 * `config`: its entry in a tools list (an agent's `tools:`, a skill's
 * `allowed-tools:`), and nowhere else. Most harnesses have one spelling and
 * ignore this.
 *
 * @public
 */
export type McpNamePlace = "model" | "config";

/**
 * What a token says about MCP. `unknown` means "cannot tell", and every check
 * stays silent on it; `not-mcp` is a claim, so a check may go on to judge the
 * token as something else.
 *
 * @public
 */
export type McpToolRef =
  | {
      readonly kind: "mcp";
      /** `null`: an MCP tool whose name does not say its server. */
      readonly server: string | null;
      /** `null`: every tool of the server. */
      readonly tool: string | null;
    }
  | { readonly kind: "not-mcp" }
  | { readonly kind: "unknown" };

/**
 * One harness's spelling of MCP tools, both ways.
 *
 * @public
 */
export interface McpToolNames {
  /** The name of `tool` on `server`. `tool` may be a pattern (`.*`). */
  name(q: {
    readonly server: string;
    readonly tool: string;
    readonly place: McpNamePlace;
  }): string;
  /**
   * What `token` names. `servers` are the servers declared in the repository:
   * a name that could be split in two places is split after one of those.
   */
  read(q: {
    readonly token: string;
    readonly servers: readonly string[];
    readonly place: McpNamePlace;
  }): McpToolRef;
}

const NOT_MCP: McpToolRef = { kind: "not-mcp" };
const UNKNOWN: McpToolRef = { kind: "unknown" };

/** The characters a server or a tool is named with once it is part of a name. */
const isSegment = (s: string): boolean => /^[A-Za-z0-9_-]+$/.test(s);
const isEveryTool = (s: string): boolean => s === "*" || s === ".*";

/** A token's two halves, before either is judged. `tool: null` = no second half. */
interface Halves {
  readonly server: string;
  readonly tool: string | null;
}

function refOf({ server, tool }: Halves): McpToolRef {
  if (!isSegment(server)) return NOT_MCP;
  if (tool === null || isEveryTool(tool))
    return { kind: "mcp", server, tool: null };
  return isSegment(tool) ? { kind: "mcp", server, tool } : NOT_MCP;
}

/** Split after the longest declared server `rest` starts with, if any. */
function atDeclared(
  rest: string,
  servers: readonly string[],
  separator: string,
): Halves | undefined {
  // The separator after `rest` lets a bare server match as its whole self.
  const server = servers
    .filter((s) => (rest + separator).startsWith(s + separator))
    .sort((a, b) => b.length - a.length)
    .at(0);
  if (server === undefined) return undefined;
  const tool = rest.slice(server.length + separator.length);
  return { server, tool: rest === server ? null : tool };
}

/** Split at the first separator; from 1, since a server name is never empty. */
function atFirst(rest: string, separator: string): Halves {
  const at = rest.indexOf(separator, 1);
  return at === -1
    ? { server: rest, tool: null }
    : { server: rest.slice(0, at), tool: rest.slice(at + separator.length) };
}

const startsWithAnyCase = (token: string, prefix: string): boolean =>
  token.toLowerCase().startsWith(prefix.toLowerCase());

/**
 * A name with nothing in front: only a declared server says it is MCP at all,
 * and a server's name alone could be anything. One with no separator in it
 * joins no two names.
 */
function readBare(
  token: string,
  declared: Halves | undefined,
  separator: string,
): McpToolRef {
  if (declared === undefined)
    return token.includes(separator) ? UNKNOWN : NOT_MCP;
  return declared.tool === null ? UNKNOWN : refOf(declared);
}

/**
 * The spelling `<prefix><server><separator><tool>`, e.g. `mcp__github__search`
 * for `joinedMcpNames("mcp__", "__")`.
 *
 * Reading back, a declared server decides where to split, the longest first.
 * With no declared server that fits, a non-empty prefix still says the token
 * is MCP, and it is split at the first separator; with an empty prefix nothing
 * does, so the answer is `unknown`, or `not-mcp` for a token with no separator. A token that has the prefix in another
 * letter case is `unknown`; one with a character no name holds is `not-mcp`.
 *
 * @public
 */
export function joinedMcpNames(
  prefix: string,
  separator: string,
): McpToolNames {
  return {
    name: ({ server, tool }) => prefix + server + separator + tool,
    read: ({ token, servers }) => {
      if (!token.startsWith(prefix))
        return startsWithAnyCase(token, prefix) ? UNKNOWN : NOT_MCP;
      const rest = token.slice(prefix.length);
      const declared = atDeclared(rest, servers, separator);
      return prefix === ""
        ? readBare(rest, declared, separator)
        : refOf(declared ?? atFirst(rest, separator));
    },
  };
}
