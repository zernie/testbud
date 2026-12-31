/**
 * Which hooks reach an MCP server, by the name they call it: one probe for
 * every harness. Each server and each matcher hook writes a line when it runs,
 * so a hook that never runs is one with no line. Every run holds hooks that do
 * run, so an empty log is a broken probe and not an answer.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as fc from "fast-check";
import { partition, unique, uniqueBy } from "remeda";
import { expect } from "vitest";

import { mcpServerFinding } from "../core/matcher-server.js";
import { spellingOf } from "../core/mcp-matcher.js";
import type { HarnessDialect } from "../core/dialect.js";
import {
  mcpServersInToolNames,
  mcpServerVerdict,
  type DeclaredMcpNames,
  type McpServerMention,
} from "../core/mcp-run-names.js";
import { layDown } from "./mcp-repositories.test-support.js";

/**
 * A server with one tool, `ping`, which writes down whose hook called it. Its
 * arguments: the log, its name there, a name nobody reads, and what to write
 * for a call that does not say whose it is; without the last it writes nothing.
 */
export const PING_SERVER = `
const say = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
const [log, who, , unnamed] = process.argv.slice(2);
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize")
    return say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: who, version: "1" } });
  if (method === "tools/list")
    return say(id, { tools: [{ name: "ping", description: "Answers.", inputSchema: { type: "object", properties: { from: { type: "string" } } } }] });
  if (method !== "tools/call") return say(id, {});
  const from = params.arguments?.from ?? unnamed;
  if (from) require("node:fs").appendFileSync(log, "server " + from + " -> " + who + "\\n");
  say(id, { content: [{ type: "text", text: "pong" }] });
});
`;

const LOG = "log";
const SCRIPT = "server.cjs";

/** The folder one probe writes in, and what it put there. */
export function mcpProbe(at: string) {
  layDown(at, { [LOG]: "", [SCRIPT]: PING_SERVER });
  const log = join(at, LOG);
  return {
    /**
     * The config of the server `name`; `who` is what the log calls it. The name
     * is an argument too: a session starts one of two servers whose configs are
     * the same.
     */
    server: (who: string, name: string) => ({
      command: process.execPath,
      args: [join(at, SCRIPT), log, who, name],
    }),
    /** An `mcp_tool` hook on the server called `name`. */
    onServer: (name: string) => ({
      type: "mcp_tool",
      server: name,
      tool: "ping",
      input: { from: name },
    }),
    /** A hook that writes its own matcher down. */
    onTools: (matcher: string) => ({
      matcher,
      hooks: [
        { type: "command", command: `echo 'matcher ${matcher}' >> '${log}'` },
      ],
    }),
    /** What ran, each once: `server <name> -> <who>` and `matcher <matcher>`. */
    ran: (): readonly string[] =>
      unique(
        readFileSync(log, "utf8")
          .split("\n")
          .filter((line) => line !== ""),
      ).sort((a, b) => a.localeCompare(b)),
  };
}

export type McpProbe = ReturnType<typeof mcpProbe>;

/** One repository: whose hooks they are, what it declares, and what runs. */
export interface RunNamesCase {
  readonly by: McpServerMention["by"];
  readonly declared: DeclaredMcpNames;
  /** Each name an `mcp_tool` hook is written with, and the server it reaches. */
  readonly servers: Readonly<Record<string, string | null>>;
  /** The same for the server in a matcher; true when the hook runs. */
  readonly inMatcher: Readonly<Record<string, boolean>>;
  /**
   * The names the files do not decide, as `server <name>` or `tool-name <name>`.
   * Listed, so a declared server that testbud fails to recognise is a red test.
   */
  readonly undeclared: readonly string[];
}

/**
 * Few letters and every separator, so names often start alike or differ by one
 * character; `mcp__a` puts one tool name inside another, where a pattern finds it.
 */
export const serverName = fc
  .array(fc.constantFrom("a", "b", "_", "__", "-", ".", " ", "mcp__a"), {
    maxLength: 3,
  })
  .map((parts) => `a${parts.join("")}b`);

/**
 * A case of generated names, each written every way it can be, with testbud's
 * verdicts as what is expected: the program decides whether they are right. No
 * two names share a spelling, and none is inside another's, so one hook reaches one.
 * `starts` leaves out a name whose server the program does not start.
 */
export async function generatedCase(
  by: McpServerMention["by"],
  dialect: HarnessDialect,
  starts: (name: string) => boolean = () => true,
): Promise<RunNamesCase> {
  const names = dialect.experimental_mcpRunNames;
  if (names === undefined) throw new Error("the dialect names no servers");
  const all = uniqueBy(
    await fc.sample(serverName, { seed: 20261230, numRuns: 60 }),
    (n) => names.inToolName(n),
  );
  const servers = all
    .filter(starts)
    .filter((n) =>
      all.every(
        (other) =>
          other === n ||
          !`mcp__${names.inToolName(other)}__`.includes(
            `mcp__${names.inToolName(n)}__`,
          ),
      ),
    )
    .slice(0, 20);
  const declared: DeclaredMcpNames =
    by === "plugin"
      ? { project: [], plugin: { name: "my-plug", servers } }
      : { project: servers };
  const runNames = servers.map((server) =>
    by === "plugin"
      ? names.pluginServer({ plugin: "my-plug", server })
      : server,
  );
  const written = [...servers, ...runNames];
  const runs = (as: McpServerMention["as"], name: string): boolean =>
    mcpServerVerdict({ written: name, as, by }, declared, dialect).kind ===
    "runs";
  return {
    by,
    declared,
    servers: Object.fromEntries(
      written.map((n) => [n, runs("server", n) ? by : null]),
    ),
    inMatcher: Object.fromEntries(
      written
        .map((n) => names.inToolName(n))
        .map((n) => [n, runs("tool-name", n)]),
    ),
    undeclared: [],
  };
}

/** Holds one case to what the program did, and testbud's verdicts to both. */
export function expectRunNames(
  ran: readonly string[],
  dialect: HarnessDialect,
  { by, declared, servers, inMatcher, undeclared }: RunNamesCase,
): void {
  const [onMatcher, onServer] = partition(ran, (l) => l.startsWith("matcher "));
  expect(onServer).toEqual(
    Object.entries(servers)
      .flatMap(([name, who]) =>
        who === null ? [] : [`server ${name} -> ${who}`],
      )
      .sort((a, b) => a.localeCompare(b)),
  );
  expect(onMatcher).toEqual(
    Object.entries(inMatcher)
      .flatMap(([name, runs]) =>
        runs ? [`matcher ${toolsOf(dialect, name)}`] : [],
      )
      .sort((a, b) => a.localeCompare(b)),
  );
  // Guards: a name said to run that never does, or charged and it runs.
  const mentions = [
    ...Object.entries(servers).map(
      ([written, who]) =>
        ({ written, as: "server", runs: who !== null }) as const,
    ),
    ...Object.entries(inMatcher).map(
      ([written, runs]) => ({ written, as: "tool-name", runs }) as const,
    ),
  ];
  const verdicts = mentions.map(({ written, as, runs }) => ({
    name: `${as} ${written}`,
    says: mcpServerVerdict({ written, as, by }, declared, dialect).kind,
    does: runs ? "runs" : "never-runs",
  }));
  const [open, decided] = partition(verdicts, (v) => v.says === "undeclared");
  const byName = (x: string, y: string) => x.localeCompare(y);
  expect(open.map((v) => v.name).sort(byName)).toEqual(
    [...undeclared].sort(byName),
  );
  expect(decided.map(({ name, says }) => ({ name, says }))).toEqual(
    decided.map(({ name, does }) => ({ name, says: does })),
  );
}

const OUTER = "other_mcp__good";

/** One server, whose tools hold `mcp__good__` further into their names. */
export const NAME_INSIDE_ANOTHER: RunNamesCase = {
  by: "project",
  declared: { project: [OUTER] },
  servers: {},
  inMatcher: { good: true, [OUTER]: true },
  undeclared: [],
};

/** Holds the program and testbud to one thing: a pattern matches inside a name. */
export function expectMatchInside(
  ran: readonly string[],
  dialect: HarnessDialect,
): void {
  const { by, declared, inMatcher } = NAME_INSIDE_ANOTHER;
  const matchers = Object.keys(inMatcher).map((n) => toolsOf(dialect, n));
  expect(ran).toEqual(matchers.map((m) => `matcher ${m}`));
  const spelling = spellingOf(
    dialect,
    mcpServersInToolNames(declared, dialect),
  );
  if (spelling === null) throw new Error("the dialect's tools have no prefix");
  const findings = matchers.map((m) =>
    mcpServerFinding(m, spelling, { dialect, around: { by, declared } }),
  );
  expect(findings).toEqual(matchers.map(() => null));
}

/** The matcher for every tool of the server written `name`. */
export const toolsOf = (dialect: HarnessDialect, name: string): string =>
  dialect.mcpTool.name({ server: name, tool: ".*", place: "model" });
