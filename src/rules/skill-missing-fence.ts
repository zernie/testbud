/**
 * `skill-missing-fence` — a SKILL.md that opens with `name:` or `description:`
 * and no `---` line above it: the harness reads the header as text, so none of
 * its fields apply.
 *
 * What that costs depends on the harness: one that leaves such a skill out of
 * the model's list has lost it, and the finding shares the price of every other
 * skill that is never offered; one that still lists it has lost only the
 * header. See docs/rules/skill-missing-fence.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import { neverOffered } from "../core/skill-load.js";

type Said = Finding<"left-out" | "header-ignored">;

function found(skill: ScanInput["skills"][number]): readonly Said[] {
  const { name, path, id, fenceIssue, leftOut, harnesses } = skill;
  if (fenceIssue === null) return [];
  const base = {
    kind: "finding" as const,
    path,
    line: fenceIssue.line,
    ...(id === undefined ? {} : { id }),
    subject: name,
    message: fenceIssue.message,
  };
  return leftOut === null
    ? [{ ...base, weighedAs: "header-ignored", harnesses }]
    : [
        {
          ...base,
          weighedAs: "left-out",
          fix: neverOffered(name, leftOut.lacks),
          harnesses: leftOut.harnesses,
        },
      ];
}

export const skillMissingFence = defineRule({
  id: "skill-missing-fence",
  runs: "per-plugin",
  group: "nudge",
  bucket: "structural-closed",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A skill file opens with a --- line (else its header is read as text).",
  detector: "skillMissingFence",
  upstreamPrevention: "skill() compiler always emits the fence",
  weights: {
    "left-out": { price: "skill-left-out" },
    "header-ignored": { price: "fence" },
  },
  findings: (scan) => scan.skills.flatMap(found),
});
