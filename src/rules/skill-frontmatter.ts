/**
 * `skill-frontmatter` — a SKILL.md with no `name` or `description` of its own.
 *
 * Two findings, by what the harness does with the skill. One that leaves it out
 * of the model's list has lost it: priced, and never told "it still loads". One
 * that falls back to the folder name and the first paragraph still offers it:
 * a recommendation, free. A header that only misses its opening line is
 * `skill-missing-fence`'s to price. See docs/rules/skill-frontmatter.md.
 */
import { hasAtLeast } from "remeda";

import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import { neverOffered, type SkillLack } from "../core/skill-load.js";
import { ADVICE, UNSURE, type WeightByKind } from "../core/weight-by-kind.js";

type Skill = ScanInput["skills"][number];
/** A header without its opening line is another rule's. */
type Kind = Exclude<SkillLack, "opening-line"> | "recommended";
type Said = Finding<Kind>;

const LOST = { price: "skill-left-out" } as const;

const WEIGHTS = {
  "no-header": LOST,
  "no-description": LOST,
  "null-description": LOST,
  "empty-description": LOST,
  "blank-description": LOST,
  // No agent with an audit leaves these two out, so nothing proves the charge.
  "date-description": UNSURE,
  "non-text-description": UNSURE,
  recommended: ADVICE,
} as const satisfies WeightByKind<Kind, "skill-left-out">;

function lost(skill: Skill): readonly Said[] {
  const { name, path, id, leftOut } = skill;
  if (leftOut === null || leftOut.lacks === "opening-line") return [];
  const fix = neverOffered(name, leftOut.lacks);
  return [
    {
      kind: "finding",
      path,
      ...(id === undefined ? {} : { id }),
      subject: name,
      message: fix.cause,
      weighedAs: leftOut.lacks,
      fix,
      harnesses: leftOut.harnesses,
    },
  ];
}

/** The recommendation, for the harnesses that do offer the skill. */
function recommended(
  { skills }: ScanInput,
  issue: ScanInput["skillMetaIssues"][number],
): readonly Said[] {
  const { path, id } = issue;
  const skill = skills.find((s) => s.path === path && s.id === id);
  const leftOutBy: readonly string[] = skill?.leftOut?.harnesses ?? [];
  const harnesses = issue.harnesses.filter((h) => !leftOutBy.includes(h));
  if (!hasAtLeast(harnesses, 1)) return [];
  return [
    {
      kind: "finding",
      path,
      ...(id === undefined ? {} : { id }),
      subject: skill?.name ?? path,
      message: `${issue.message}; recommended for a reliable trigger surface (it still loads via the dir-name / first-paragraph fallback).`,
      weighedAs: "recommended",
      harnesses,
    },
  ];
}

export const skillFrontmatter = defineRule({
  id: "skill-frontmatter",
  runs: "per-plugin",
  group: "nudge",
  bucket: "structural-closed",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A skill file declares an explicit name + description (reliable trigger).",
  detector: "skillMetaIssuesFor",
  upstreamPrevention: "skill() compiler emits name + description",
  weights: WEIGHTS,
  findings: (scan) => [
    ...scan.skills.flatMap(lost),
    ...scan.skillMetaIssues.flatMap((i) => recommended(scan, i)),
  ],
});
