/**
 * `hook-block-ineffective` — a hook that looks like it blocks and does not: a
 * block on an event that cannot be blocked, or a `deny` in a field that knows
 * only `block` (#19009). The file to fix follows the cause: the config when the
 * EVENT is wrong, the script when its ANSWER is. See
 * docs/rules/hook-block-ineffective.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import { UNSURE, type WeightByKind } from "../core/weight-by-kind.js";

type Hook = ScanInput["hookBlockFindings"][number];

const WEIGHTS = {
  // That nothing is blocked there is a fact; that the author meant to block is
  // a guess: the same `exit 2` shows the user a message (testbud#1768).
  "wrong-event": UNSURE,
  "wrong-field": { price: "hook-block" },
} as const satisfies WeightByKind<Hook["kind"], "hook-block">;

/** The file to fix first, then the other one; a hook written inline has only its config. */
function filesOf(scan: ScanInput, h: Hook): readonly [string, ...string[]] {
  if (h.scriptPath === null) return [h.configFile];
  const script = scan.repoPath(h.scriptPath);
  switch (h.kind) {
    case "wrong-event":
      return [h.configFile, script];
    case "wrong-field":
      return [script, h.configFile];
  }
}

const findings = (scan: ScanInput): readonly Finding<Hook["kind"]>[] =>
  scan.hookBlockFindings.map((h) => {
    const [path, ...related] = filesOf(scan, h);
    return {
      kind: "finding",
      path,
      ...(related.length === 0
        ? {}
        : { related: related.map((p) => ({ path: p })) }),
      subject: h.event,
      message: h.message,
      weighedAs: h.kind,
      harnesses: h.harnesses,
    };
  });

export const hookBlockIneffective = defineRule({
  id: "hook-block-ineffective",
  runs: "per-plugin",
  needs: "shellHooks",
  group: "nudge",
  bucket: "structural-closed",
  surface: ["hook"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A hook that looks like it blocks actually can (event + field).",
  detector: "hookBlockIssues",
  upstreamPrevention:
    "compiled hooks: deny compiles to exit 2; the field/exit code is never hand-written",
  weights: WEIGHTS,
  findings,
});
