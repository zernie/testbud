/**
 * LIVE MCP tool resolution, moved out of `scan.ts` so the scan carries no
 * process-spawning dependency: the scan is a deterministic read, and this is
 * the one MCP check that starts servers. It runs only under the audit's
 * consent, on the user's own repository (`src/cli-main.ts`).
 */
import { join } from "node:path";
import { uniqueBy } from "remeda";

import type { FileView } from "./core/file-view.js";
import type { HarnessDialect } from "./core/dialect.js";
import { inOrder } from "./core/in-order.js";
import type { PluginLayout } from "./core/layout.js";
import type { McpServer, McpServers } from "./core/mcp-servers-file.js";
import {
  mcpRefMessage,
  verifyMcpContractTools,
  verifyMcpRefs,
  type McpRefError,
  type McpServerConfig,
} from "./core/mcp.js";
import {
  mcpContractToolMessage,
  type McpContractToolError,
} from "./core/mcp-contract-message.js";
import { declaredMcp } from "./mcp-declared.js";
import { declaredMcpServers } from "./mcp-sources.js";
import type { ScanReport } from "./scan.js";

/**
 * LIVE MCP tool resolution for a scanned plugin — the dynamic check no static
 * linter can do: it STARTS each declared MCP server and checks every
 * MCP tool the plugin's agents reference actually exists on it
 * (catching rename/removal rot, e.g. `create_issue`→`issue_write`). Reuses the
 * already-computed `report` (its agents' tool lists) + the server configs
 * declared in `view`; returns `[]` when the plugin declares no MCP servers
 * (nothing to start). Async + side-effecting (spawns servers) — so `audit` runs
 * it only under consent and only for the user's OWN repo; a FOREIGN plugin's
 * servers are never spawned. See `verifyMcpContractTools` (core/mcp.ts).
 */
export async function verifyLiveMcpTools(
  view: FileView,
  report: Pick<ScanReport, "agents">,
  harness: {
    readonly layout: PluginLayout;
    readonly dialect: HarnessDialect;
    readonly timeoutMs?: number;
  },
): Promise<McpContractToolError[]> {
  const servers = serverConfigs(
    declaredMcpServers(view, harness.layout).servers,
  );
  if (Object.keys(servers).length === 0) return [];
  const tools = report.agents.flatMap((a) => a.tools ?? []);
  return verifyMcpContractTools(
    tools,
    servers,
    harness.dialect,
    harness.timeoutMs ?? 10000,
  );
}

/** One instruction file's `testbud:mcp` marks the live servers did not confirm. */
export interface McpMarkFileErrors {
  readonly file: string;
  readonly errors: readonly McpRefError[];
}

/** Servers one harness has, and how long one may take to answer. */
interface LiveServers {
  readonly servers: McpServers;
  readonly timeoutMs: number;
}

/** What `layouts` declare, each distinct set of servers once. */
const declaredSets = (
  view: FileView,
  layouts: readonly PluginLayout[],
): readonly McpServers[] =>
  uniqueBy(
    layouts.map((l) => declaredMcpServers(view, l).servers),
    (servers) => JSON.stringify(servers),
  );

const sameMark = (a: McpRefError, b: McpRefError): boolean =>
  a.line === b.line && a.server === b.server && a.tool === b.tool;

/**
 * The marks no config confirmed, each once: `runs` holds one file's errors
 * against each config. A config that has the server says more than one that
 * does not, so its reason is the one kept.
 */
const unconfirmed = (
  runs: readonly (readonly McpRefError[])[],
): readonly McpRefError[] =>
  (runs[0] ?? []).flatMap((mark) => {
    const said = runs.map((run) => run.find((e) => sameMark(e, mark)));
    const telling = said.find(
      (e) => e !== undefined && e.reason !== "server-undeclared",
    );
    return said.includes(undefined) ? [] : [telling ?? mark];
  });

/**
 * LIVE check of the `testbud:mcp server#tool` marks in `marks.files` (paths relative
 * to `view.root`) against the servers the harnesses' MCP configs declare — the
 * half of the `mcp-refs` rule `lint` leaves as "not checked", because it STARTS
 * each server a mark names (#949). So, like `verifyLiveMcpTools`, `audit` runs
 * it only under consent and only for the user's own repository. A mark says
 * nothing about who reads it, so it holds when any harness's servers confirm it,
 * which is how `lint` judges it (`declaredMcp`). A file the `mcp-refs` rule is
 * off for (`marks.ruleOn` false) is not read, so its servers never start. A
 * config that does not parse starts nothing: `lint` already names it.
 */
export async function verifyLiveMcpMarks(
  view: FileView,
  marks: {
    readonly files: readonly string[];
    readonly ruleOn: (file: string) => boolean;
  },
  read: {
    readonly layouts: readonly PluginLayout[];
    readonly timeoutMs?: number;
  },
): Promise<readonly McpMarkFileErrors[]> {
  const declared = declaredMcp(view, read.layouts);
  if (declared.kind !== "declared" || declared.servers.size === 0) return [];
  const sets = declaredSets(view, read.layouts);
  // One file and one config at a time, never `Promise.all`: each check starts
  // the servers its marks name, and N files naming one server must not start N
  // copies at once (a server that cannot run twice would read as unreachable).
  const checked = await inOrder(
    marks.files.filter(marks.ruleOn),
    async (file) => {
      const runs = await inOrder(sets, (servers) =>
        marksOf(view, file, { servers, timeoutMs: read.timeoutMs ?? 10000 }),
      );
      return { file, errors: unconfirmed(runs) };
    },
  );
  return checked.filter(({ errors }) => errors.length > 0);
}

/** One file's marks checked live; an unreadable file has none. */
async function marksOf(
  view: FileView,
  file: string,
  live: LiveServers,
): Promise<readonly McpRefError[]> {
  const read = view.read(join(view.root, file));
  if (read.kind !== "text") return [];
  const errors = await verifyMcpRefs(
    read.text,
    { ...serverConfigs(live.servers) },
    live.timeoutMs,
  );
  // An override has no config of its own to start, so a mark of it is not
  // checked here: reporting it as undeclared would be false.
  return errors.filter((e) => live.servers[e.server]?.kind !== "override");
}

/** Render the live `testbud:mcp` mark check (human-readable). */
export function formatMcpMarksReport(
  files: readonly McpMarkFileErrors[],
): string {
  if (files.length === 0) {
    return "Live MCP mark check: every testbud:mcp mark resolves ✓";
  }
  return [
    "Live MCP mark check:",
    ...files.flatMap((f) =>
      f.errors.map(
        (e) => `  ✗ ${f.file}:${String(e.line)} ${mcpRefMessage(e)}`,
      ),
    ),
  ].join("\n");
}

/**
 * An entry that is not a startable server (no command): it fails to start and
 * is reported as `server-unreachable`, as it was when passed through raw.
 */
const UNSTARTABLE: McpServerConfig = { command: "" };

function startOf(server: McpServer): readonly McpServerConfig[] {
  switch (server.kind) {
    case "stdio":
      return [server.config];
    case "override":
      return [];
    case "remote":
    case "unstartable":
      return [UNSTARTABLE];
  }
}

/**
 * How to start each declared server. One that cannot start keeps its name; an
 * override is left out, since how to start it is in a file of the user's.
 */
export const serverConfigs = (
  servers: McpServers,
): Readonly<Record<string, McpServerConfig>> =>
  Object.fromEntries(
    Object.entries(servers).flatMap(([name, server]) =>
      startOf(server).map((config) => [name, config] as const),
    ),
  );

/** Render the live MCP tool-check result (human-readable). */
export function formatMcpContractReport(
  errors: readonly McpContractToolError[],
): string {
  if (errors.length === 0) {
    return "Live MCP tool check: every referenced MCP tool resolves ✓";
  }
  return [
    `Live MCP tool check — ${String(errors.length)} issue(s):`,
    ...errors.map((e) => "  ✗ " + mcpContractToolMessage(e)),
  ].join("\n");
}
