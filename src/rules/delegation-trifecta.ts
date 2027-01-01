/**
 * `delegation-trifecta` — a subagent that holds the lethal trifecta only
 * together with what it delegates to: private data, outside content and a way
 * out, split across the chain so that `lethal-trifecta` sees no single unit.
 *
 * Asked on every harness: it follows the subagent graph, and an empty graph
 * says nothing. The DETECTOR and its sentence are core's
 * (`src/core/delegation-trifecta.ts`). See docs/rules/delegation-trifecta.md.
 */
import { defineRule, type Answer, type ScanInput } from "../core/rule.js";

/**
 * A finding about a name two agent files share comes with no path: naming one
 * of them would send the reader to the wrong file, so it is the repository's.
 */
const findings = (scan: ScanInput): Answer =>
  scan.delegationRisks.map(({ path, id, finding, harnesses }) => {
    const message = `${finding.name}: ${finding.message}`;
    return path === ""
      ? { kind: "repository", message, harnesses }
      : {
          kind: "finding",
          path,
          ...(id === undefined ? {} : { id }),
          subject: finding.name,
          message,
          harnesses,
        };
  });

export const delegationTrifecta = defineRule({
  id: "delegation-trifecta",
  runs: "per-plugin",
  // `audit` prints the same scan field its own way (#1755).
  inAudit: false,
  printed: {
    heading: "Data-leak-through-delegation check (delegation-trifecta)",
  },
  group: "nudge",
  bucket: "structural-closed",
  surface: ["subagent"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "No subagent can, with what it delegates to, read private data, take in outside content and send data out.",
  detector: "delegationTrifectaIssues",
  weights: "free",
  findings,
});
