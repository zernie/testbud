/**
 * `skill-allowed-tools-typo` — a SKILL.md `allowed-tools:` entry that is a
 * one-character slip of a real tool (`Bsh` for `Bash`). The field pre-approves
 * what it lists, so the slip approves nothing and the agent stops on a
 * permission prompt the author meant to remove.
 *
 * The scan carries each skill's `allowed-tools` entries resolved against the
 * scanning adapter's catalog (core's `resolveAllowedTools`; a harness whose
 * skills do not read the key yields none). The DETECTOR is core's
 * `allowedToolTypos` over those entries. This module is the POLICY around it.
 *
 * In the `structural` group beside its subagent twin `subagent-tool-contract`:
 * it fires only on a near miss of a real tool, and it drew no finding on the 31
 * SKILL.md files in the dogfood corpus that declare `allowed-tools`. It warns by
 * default and gates at `error` under `testbud:recommended`. See
 * docs/rules/skill-allowed-tools-typo.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import { allowedToolTypos } from "../core/skill-allowed-tools.js";

/** Every mistyped `allowed-tools:` entry of every skill. */
function findings(scan: ScanInput): readonly Finding<"typo">[] {
  return scan.skills.flatMap((skill) =>
    skill.allowedTools.flatMap((entry) =>
      allowedToolTypos([entry]).map((t) => ({
        kind: "finding" as const,
        path: skill.path,
        ...(skill.id === undefined ? {} : { id: skill.id }),
        subject: skill.name,
        message: `allowed-tools entry "${t.tool}" is not a tool, so it pre-approves nothing; did you mean "${t.suggestion}"?`,
        weighedAs: "typo" as const,
        harnesses: entry.harnesses,
      })),
    ),
  );
}

export const skillAllowedToolsTypo = defineRule({
  id: "skill-allowed-tools-typo",
  runs: "per-plugin",
  group: "structural",
  bucket: "structural-closed",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A skill's allowed-tools entry is not a one-character typo of a real tool.",
  detector: "allowedToolTypos",
  weights: { typo: { price: "allowed-tools-typo" } },
  findings,
});
