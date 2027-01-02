/**
 * `skill-allowed-tools-irreversible` — a SKILL.md `allowed-tools:` entry that
 * pre-approves, in advance, a command that cannot be undone: `rm -rf`,
 * `git push --force`, `git reset --hard`, `DROP`. While the skill is active
 * that command runs without a permission prompt, and the `audit` report never
 * said what it can destroy: the lethal-trifecta check does not name it, because
 * `rm` deletes and does not read a secret or send data out.
 *
 * The scan carries each skill's `allowed-tools` entries resolved against the
 * scanning adapter's catalog; the DETECTOR is core's `irreversibleApprovals`
 * over those entries (reading the command through the Bash effect classifier in
 * `../core/bash-effects.ts`). This module is the POLICY around it.
 *
 * In the `experimental` group: off by default, never in the audit score, on at
 * `warn` through `testbud:experimental` until the check has been measured. See
 * docs/rules/skill-allowed-tools-irreversible.md.
 */
import { irreversibleApprovals } from "../core/irreversible-approvals.js";
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

/** Every pre-approved command of every skill that cannot be undone. */
function findings(scan: ScanInput): readonly Finding[] {
  return scan.skills.flatMap((skill) =>
    skill.allowedTools.flatMap((entry) =>
      irreversibleApprovals([entry]).map((t) => ({
        kind: "finding" as const,
        path: skill.path,
        ...(skill.id === undefined ? {} : { id: skill.id }),
        subject: skill.name,
        message: `allowed-tools entry "${t.entry}" pre-approves a command that cannot be undone: it ${t.what}`,
        harnesses: entry.harnesses,
      })),
    ),
  );
}

export const skillAllowedToolsIrreversible = defineRule({
  id: "skill-allowed-tools-irreversible",
  group: "experimental",
  bucket: "external-decidable",
  surface: ["skill"],
  defaultSeverity: "off",
  cure: "edit",
  summary:
    "A skill's allowed-tools entry pre-approves a command that cannot be undone.",
  detector: "irreversibleApprovals",
  weights: "free",
  findings,
});
