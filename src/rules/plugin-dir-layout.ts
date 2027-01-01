/**
 * `plugin-dir-layout` — a folder of skills, agents or commands inside the
 * plugin's manifest directory, where the harness never looks. See
 * docs/rules/plugin-dir-layout.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

const findings = (scan: ScanInput): readonly Finding<"unread-folder">[] =>
  scan.pluginLayoutIssues.map((p) => ({
    kind: "finding",
    path: p.path,
    subject: `${p.dir}/`,
    message: p.message,
    weighedAs: "unread-folder",
    brief: {
      problem: `the harness never loads \`${p.path}\``,
      edit: `move \`${p.dir}/\` to the plugin root`,
    },
    harnesses: p.harnesses,
  }));

export const pluginDirLayout = defineRule({
  id: "plugin-dir-layout",
  runs: "per-plugin",
  group: "nudge",
  bucket: "external-decidable",
  surface: ["plugin"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "No functional surface dir is nested inside the manifest dir.",
  detector: "pluginDirLayoutIssues",
  upstreamPrevention: "init scaffolds surfaces at the plugin root",
  weights: { "unread-folder": { price: "plugin-layout" } },
  findings,
});
