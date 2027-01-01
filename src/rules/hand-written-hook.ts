/**
 * `hand-written-hook` — a hook line testbud did not write (or wrote and someone
 * edited beyond recognising). testbud never parses such a line, so it cannot
 * say what it runs; the finding names it and points at compiled hooks.
 *
 * OFF by default: its only cure is a compiled hook, an experimental API. Which
 * line is hand-written is the hook inventory's answer. See
 * docs/rules/hand-written-hook.md.
 */
import { hookByHandMessage } from "../core/hook-by-hand.js";
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

const findings = (scan: ScanInput): readonly Finding[] =>
  scan.handWrittenHooks.map((hook) => ({
    kind: "finding",
    path: hook.file,
    subject: hook.command,
    message: hookByHandMessage(hook),
    harnesses: hook.harnesses,
  }));

export const handWrittenHook = defineRule({
  id: "hand-written-hook",
  runs: "per-plugin",
  needs: "shellHooks",
  // `audit` prints the same scan field its own way (#1755).
  inAudit: false,
  shown: (scan, firesAt) => ({
    handWrittenHooks: scan.handWrittenHooks.filter((h) => firesAt(h.file)),
  }),
  printed: { heading: "Hand-written hooks", annotated: "no-file" },
  // It joins `structural` when compiled hooks leave experimental.
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["hook"],
  defaultSeverity: "off",
  cure: { export: "experimental_defineHook" },
  summary:
    "A hook line testbud did not write is named: a static reader cannot verify it, so compile it.",
  detector:
    "scanHookScripts over the hook inventory (handWritten: no planned line matches)",
  upstreamPrevention: "a compiled hook's line is written by compile itself",
  weights: "free",
  findings,
});
