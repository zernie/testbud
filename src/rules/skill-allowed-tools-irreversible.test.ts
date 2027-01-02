/**
 * `skill-allowed-tools-irreversible` end to end over a SKILL.md: core resolves
 * the file's `allowed-tools` against an adapter's dialect (`resolveAllowedTools`),
 * and the rule module judges and phrases what it found. Fires on a restricted
 * grant that pre-approves a command that cannot be undone, silent on every
 * other entry.
 */
import { describe, expect, it } from "vitest";

// eslint-disable-next-line local/harness-scope -- the subject is how a finding reads over one catalog's names; the per-harness scope is pinned over every adapter in ../core/skill-allowed-tools.test.ts
import { defaultAdapter } from "../adapter-registry.js";
import type { HarnessDialect } from "../core/dialect.js";
import type { AnyFinding } from "../core/rule.js";
import { resolveAllowedTools } from "../core/allowed-tools.js";
import { MARKDOWN } from "../core/markdown-surfaces.js";
import { RULE_GROUPS } from "./groups.js";
import { findingsOf } from "../core/apply-rules.js";
import { skillAllowedToolsIrreversible } from "./skill-allowed-tools-irreversible.js";
import { CLEAN_SKILL, ruleInput } from "../testing/rule-input.test-support.js";

const PATH = "skills/cleanup/SKILL.md";
const KEY = "allowed-tools";
const HOLDS = ["reads-it"] as const;

/** A SKILL.md whose frontmatter carries `allowed-tools:` as written. */
function skill(allowed: string): string {
  return `---\nname: cleanup\ndescription: Clean a workspace of build leftovers.\n${KEY}:${allowed}\n---\n\nBody.\n`;
}

/** The rule's findings for one SKILL.md read under `dialect`. */
function lint(
  md: string,
  dialect: HarnessDialect = defaultAdapter.dialect,
): readonly AnyFinding[] {
  return findingsOf(
    skillAllowedToolsIrreversible,
    ruleInput({
      skills: [
        {
          ...CLEAN_SKILL,
          name: "cleanup",
          path: PATH,
          allowedTools: resolveAllowedTools(
            MARKDOWN.skill(md, dialect).allowedTools ?? [],
            dialect,
          ).map((entry) => ({
            ...entry,
            harnesses: HOLDS,
          })),
          harnesses: ["loads-it", ...HOLDS],
        },
      ],
    }),
  );
}

describe("skill-allowed-tools-irreversible — declaration", () => {
  it("is experimental, off by default, and never graded", () => {
    // Guards: an unmeasured check must not move the score or fail a build.
    expect(skillAllowedToolsIrreversible.group).toBe("experimental");
    expect(skillAllowedToolsIrreversible.defaultSeverity).toBe("off");
    expect(RULE_GROUPS[skillAllowedToolsIrreversible.group].graded).toBe(false);
  });
});

describe("skill-allowed-tools-irreversible — fires on pre-approved destructive commands", () => {
  it("Bash(rm -rf:*) pre-approves deleting files", () => {
    const found = lint(skill(" Bash(rm -rf:*), Read"));
    // Guards: the finding names the file, the skill and the harness that reads the entry.
    expect(found.map((f) => [f.kind, f.path, f.subject])).toEqual([
      ["finding", PATH, "cleanup"],
    ]);
    expect(found[0]?.harnesses).toEqual(HOLDS);
    expect(found[0]?.message).toBe(
      'allowed-tools entry "Bash(rm -rf:*)" pre-approves a command that cannot be undone: it deletes files',
    );
  });

  it.each([
    [
      " Bash(git push --force:*)",
      "Bash(git push --force:*)",
      "force-pushes, which can overwrite remote history",
    ],
    [
      " Bash(git push -f:*)",
      "Bash(git push -f:*)",
      "force-pushes, which can overwrite remote history",
    ],
    [
      " Bash(git reset --hard:*)",
      "Bash(git reset --hard:*)",
      "resets hard, which discards uncommitted work",
    ],
    [" Bash(sudo rm -rf:*)", "Bash(sudo rm -rf:*)", "deletes files"],
    [" Bash(git clean -fdx:*)", "Bash(git clean -fdx:*)", "deletes files"],
    [
      " Bash(psql -c 'DROP TABLE users':*)",
      "Bash(psql -c 'DROP TABLE users':*)",
      "drops or truncates database objects",
    ],
  ])("reports %s", (allowed, entry, what) => {
    expect(lint(skill(allowed)).map((f) => f.message)).toEqual([
      `allowed-tools entry "${entry}" pre-approves a command that cannot be undone: it ${what}`,
    ]);
  });

  it("a forced clean in a YAML list is caught too", () => {
    expect(lint(skill("\n  - Read\n  - Bash(rm -rf:*)"))).toHaveLength(1);
  });
});

describe("skill-allowed-tools-irreversible — silent on everything else", () => {
  it.each([
    ["a real tool", " Read, Grep"],
    ["a read-only grant", " Bash(git status:*)"],
    ["a force-with-lease push", " Bash(git push --force-with-lease:*)"],
    ["a reset that keeps work", " Bash(git reset --soft:*)"],
    ["a bare Bash grant", " Bash"],
    ["a grant that unlocks nothing", " Bash(*)"],
    ["a non-Bash tool with a scary name", " Read(rm -rf)"],
    ["a harmless SQL client call", " Bash(psql -c 'SELECT 1':*)"],
  ])("silent on %s", (_name, allowed) => {
    expect(lint(skill(allowed))).toEqual([]);
  });
});
