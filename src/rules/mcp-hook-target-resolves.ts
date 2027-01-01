/**
 * `mcp-hook-target-resolves` — a `type: "mcp_tool"` hook with no server or no
 * tool, or that calls a declared server by a name it does not run under. A server
 * declared nowhere is said and costs nothing: the user may have it. See
 * docs/rules/mcp-hook-target-resolves.md.
 */
import { UNSURE, type WeightByKind } from "../core/weight-by-kind.js";
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

type Kind = ScanInput["mcpHookIssues"][number]["kind"];

/** What each kind weighs: a server of the user's own cannot be seen from here. */
const WEIGHTS = {
  incomplete: { price: "mcp-hook" },
  "other-name": { price: "mcp-hook" },
  "undeclared-server": UNSURE,
} as const satisfies WeightByKind<Kind, "mcp-hook">;

const findings = (scan: ScanInput): readonly Finding<Kind>[] =>
  scan.mcpHookIssues.map((i) => ({
    kind: "finding",
    path: i.configFile,
    subject: i.server ?? "mcp_tool hook",
    message: i.message,
    weighedAs: i.kind,
    harnesses: i.harnesses,
  }));

export const mcpHookTargetResolves = defineRule({
  id: "mcp-hook-target-resolves",
  runs: "per-plugin",
  needs: "shellHooks",
  group: "structural",
  bucket: "external-decidable",
  surface: ["hook", "mcp"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A type:mcp_tool hook action is complete + names a server as the session does.",
  detector: "verifyMcpHookTargets",
  weights: WEIGHTS,
  findings,
});
