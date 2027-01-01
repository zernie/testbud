/**
 * `hook-events` — a hook registered under an event the harness does not have,
 * so it never fires. Only a near miss of a real event is reported: an event
 * testbud merely does not know is a note, not a finding. See
 * docs/rules/hook-events.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

const findings = (scan: ScanInput): readonly Finding<"unknown-event">[] =>
  scan.hookEventIssues.map((h) => ({
    kind: "finding",
    path: h.configFile,
    subject: h.event,
    message: h.message,
    weighedAs: "unknown-event",
    fix: {
      surface: h.event,
      cause: h.message,
      edit: h.suggestion
        ? `Change the hook event "${h.event}" to "${h.suggestion}". The harness doesn't define "${h.event}", so the hook never fires.`
        : `Fix the hook event "${h.event}". The harness doesn't define it, so the hook never fires.`,
      confidence: "likely",
    },
    harnesses: h.harnesses,
  }));

export const hookEvents = defineRule({
  id: "hook-events",
  runs: "per-plugin",
  needs: "shellHooks",
  group: "structural",
  bucket: "structural-closed",
  surface: ["hook"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A hook's event name is one the harness defines (it can fire).",
  detector: "verifyHookEvents / scoredIssues",
  upstreamPrevention: "compiled hook on: is dialect-validated at compile",
  weights: { "unknown-event": { price: "hook-event" } },
  findings,
});
