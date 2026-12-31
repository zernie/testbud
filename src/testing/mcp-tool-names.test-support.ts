/**
 * The probe `mcp-tool-names`: what an agent calls the tools of each declared MCP
 * server. The fact is two functions, so it is held to a table of answers.
 */
import { join } from "node:path";

import * as Schema from "effect/Schema";

import type { HarnessDialect } from "../core/dialect.js";
import { layDown } from "./mcp-repositories.test-support.js";

/** One declared server, and the full name of its tool as the agent offered it. */
const RowSchema = Schema.Struct({
  by: Schema.Literals(["project", "plugin"]),
  /** The name it is declared with. */
  server: Schema.String,
  /** The tool only this server has. */
  tool: Schema.String,
  /** Null: declared, and never offered. */
  offered: Schema.NullOr(Schema.String),
});
type Row = typeof RowSchema.Type;
const decode = Schema.decodeUnknownSync(Schema.Array(RowSchema));

/** The plugin that declares the `plugin` servers. */
export const PLUGIN = "my-plug";

/** The same for every agent. Nothing here reads a dialect: it is what is asked. */
const DECLARED = {
  project: ["good", "my-dash", "my.srv", "a:b", "under_score", "a b"],
  plugin: ["pgood", "p-dash", "p.srv"],
} as const;
type By = keyof typeof DECLARED;

const toolAt = (by: By, index: number): string => `${by}${String(index)}`;

/** The full name the dialect gives a row's tool. */
function stated(dialect: HarnessDialect, { by, server, tool }: Row): string {
  const names = dialect.experimental_mcpRunNames;
  if (names === undefined)
    throw new Error(`${dialect.name} states no name for a running MCP server`);
  const running =
    by === "plugin" ? names.pluginServer({ plugin: PLUGIN, server }) : server;
  return dialect.mcpTool.name({
    server: names.inToolName(running),
    tool,
    place: "model",
  });
}

export const mcpToolNames = {
  differences: (
    dialect: HarnessDialect,
    recorded: unknown,
  ): readonly string[] =>
    decode(recorded)
      .filter(({ offered }) => offered !== null)
      .map((row) => ({ ...row, says: stated(dialect, row) }))
      .filter(({ offered, says }) => offered !== says)
      .map(
        ({ by, server, offered, says }) =>
          `${by} server "${server}": the agent offers ${String(offered)}, the dialect says ${says}`,
      ),
};

/** A server with `ping` and one tool named by its first argument. */
const SERVER = `
const say = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
const [tool] = process.argv.slice(2);
const one = (name) => ({ name, description: "Answers.", inputSchema: { type: "object", properties: {} } });
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize")
    return say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: tool, version: "1" } });
  if (method === "tools/list") return say(id, { tools: [one("ping"), one(tool)] });
  if (method !== "tools/call") return say(id, {});
  say(id, { content: [{ type: "text", text: "pong" }] });
});
`;

/** The user's own server: its tool shows in every session that worked. */
const CONTROL = "control";

/** Writes the server below `at`; the MCP configs an agent's session declares. */
export function declaredServers(at: string) {
  layDown(at, { "server.cjs": SERVER });
  const running = (tool: string) => ({
    command: process.execPath,
    args: [join(at, "server.cjs"), tool],
  });
  const of = (by: By) =>
    Object.fromEntries(
      DECLARED[by].map((name, i) => [name, running(toolAt(by, i))]),
    );
  return {
    user: { fx: running(CONTROL) },
    project: of("project"),
    plugin: of("plugin"),
  };
}

/** The answer, given the full name of every tool a session offered. */
export function answerFrom(offered: readonly string[]): readonly Row[] {
  const named = (tool: string) =>
    offered.find((name) => name.endsWith(`__${tool}`)) ?? null;
  if (named(CONTROL) === null)
    throw new Error(
      `the user's own MCP server was not offered, so this session answers nothing. It offered: ${offered.join(", ") || "(no tool)"}`,
    );
  return (["project", "plugin"] as const).flatMap((by) =>
    DECLARED[by].map((server, i) => {
      const tool = toolAt(by, i);
      return { by, server, tool, offered: named(tool) };
    }),
  );
}
