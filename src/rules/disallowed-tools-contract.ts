/**
 * `disallowed-tools-contract` — a subagent's `disallowedTools:` entry one slip
 * from a real tool: it blocks nothing, and the tool it meant to deny stays
 * open. See docs/rules/disallowed-tools-contract.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

const findings = (scan: ScanInput): readonly Finding<"typo">[] =>
  scan.agents.flatMap(({ name, path, id, disallowedToolIssues }) =>
    disallowedToolIssues.map((i) => ({
      kind: "finding" as const,
      path,
      ...(id === undefined ? {} : { id }),
      subject: name,
      message: i.message,
      weighedAs: "typo" as const,
      harnesses: i.harnesses,
    })),
  );

export const disallowedToolsContract = defineRule({
  id: "disallowed-tools-contract",
  runs: "per-plugin",
  needs: "subagents",
  group: "structural",
  bucket: "structural-closed",
  surface: ["subagent"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A disallowedTools: entry isn't a typo that blocks nothing.",
  detector: "disallowedToolIssues",
  upstreamPrevention:
    "typed experimental_agent() vocabulary (a typo is a tsc error)",
  weights: { typo: { price: "disallowed-typo" } },
  findings,
});
