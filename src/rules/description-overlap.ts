/**
 * `description-overlap` — two skills the model may pick have near-identical
 * descriptions, so it cannot tell them apart.
 *
 * `experimental`, so off by default and never in the grade: that the wrong one
 * fires is a prediction nobody has measured (testbud#1453). See
 * docs/rules/description-overlap.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

/** The entry of a file that holds several, or nothing. */
const entry = (id: string | undefined): { readonly id?: string } =>
  id === undefined ? {} : { id };

const findings = (scan: ScanInput): readonly Finding[] =>
  scan.descriptionOverlaps.map((o) => ({
    kind: "finding",
    path: o.paths[0],
    ...entry(o.ids?.[0]),
    related: [{ path: o.paths[1], ...entry(o.ids?.[1]) }],
    subject: `${o.a} ↔ ${o.b}`,
    message: o.message,
    harnesses: o.harnesses,
  }));

export const descriptionOverlap = defineRule({
  id: "description-overlap",
  runs: "per-plugin",
  group: "experimental",
  bucket: "heuristic-behavioral",
  surface: ["skill"],
  defaultSeverity: "off",
  cure: "edit",
  summary:
    "Two model-invocable skills aren't near-identical (wrong one fires).",
  detector: "findDescriptionOverlaps",
  weights: "free",
  findings,
});
