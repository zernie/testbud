/**
 * `mcp-config` — a declared MCP server with neither a command nor a URL, which
 * cannot start, or a config file its harness cannot read either, so none of its
 * servers load (#742). See docs/rules/mcp-config.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import type { WeightByKind } from "../core/weight-by-kind.js";

type Kind = ScanInput["mcpIssues"][number]["kind"];

const WEIGHTS = {
  server: { price: "mcp-server" },
  "config-unread": { price: "mcp-server" },
} as const satisfies WeightByKind<Kind, "mcp-server">;

const findings = (scan: ScanInput): readonly Finding<Kind>[] =>
  scan.mcpIssues.map((i) => ({
    kind: "finding",
    path: i.configFile,
    subject: i.server ?? "MCP config",
    message: i.message,
    weighedAs: i.kind,
    harnesses: i.harnesses,
  }));

export const mcpConfig = defineRule({
  id: "mcp-config",
  runs: "per-plugin",
  group: "structural",
  bucket: "structural-closed",
  surface: ["mcp"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A declared MCP server can start (has a command or url).",
  detector: "serverIssues",
  weights: WEIGHTS,
  findings,
});
