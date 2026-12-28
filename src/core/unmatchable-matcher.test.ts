/**
 * What is said about a matcher that selects nothing, on every registered
 * harness (testbud#1540). What each harness does with a matcher is measured in
 * `./matcher-language.test.ts` and `../hook-matcher-delivery.test.ts`; here the
 * question is the finding: its kind, how far it claims, and that the matcher it
 * proposes draws no finding itself.
 */
import { expect, test } from "vitest";

import type { HarnessDialect } from "./dialect.js";
import type { HookToolNames } from "./matcher-facts.js";
import { namesOf, unmatchableFinding } from "./unmatchable-matcher.js";
import { sharedSuite, suite } from "../testing/harnesses.test-support.js";

const issuesOf = (matcher: string, dialect: HarnessDialect) => {
  const found = unmatchableFinding(matcher, dialect);
  return found === null ? [] : [found];
};

/** The one finding, as `kind → suggestion`. */
const saidOf = (matcher: string, dialect: HarnessDialect): readonly string[] =>
  issuesOf(matcher, dialect).map((f) => `${f.kind} → ${f.suggestion ?? "-"}`);

sharedSuite("a permission rule written as a matcher", ({ dialect }) => {
  test.each([
    ["Bash(git commit*)", "Bash"],
    ["Bash(git:*)", "Bash"],
    ["^Bash(git:*)$", "Bash"],
    ["Edit(src/**)", "Edit"],
    ["Write(*.md)", "Write"],
    ["Bash(git commit*)|Write", "Bash|Write"],
    ["Bash|Edit(src/**)", "Bash|Edit"],
  ])("%j is meant as %j, which draws no finding", (matcher, meant) => {
    expect(saidOf(matcher, dialect)).toEqual([`permission-syntax → ${meant}`]);
    // Guards: a fix is proven by relinting.
    expect(issuesOf(meant, dialect)).toEqual([]);
  });

  test("`Bash(git:*)` could name a tool `Bashgit`, so it is not said to never fire", () => {
    const [{ message }] = issuesOf("Bash(git:*)", dialect);
    expect(message).toContain("selects no Bash call");
    expect(message).not.toContain("never fires");
  });

  test.each(["Bash(.*)", "Bash(git*)", "(Bash)", "W(rit)e", "Bash()"])(
    "%j is a pattern a tool could match, so nothing is said",
    (matcher) => {
      expect(issuesOf(matcher, dialect)).toEqual([]);
    },
  );
});

sharedSuite("a matcher that needs a character no tool name holds", (h) => {
  const { dialect } = h;
  test.each([
    ["Write Bash", "Write|Bash"],
    ["Bash;", "Bash"],
    ["^Bash;$", "Bash"],
    ["Bash;|Write", "Bash|Write"],
  ])("%j is meant as %j, which draws no finding", (matcher, meant) => {
    expect(saidOf(matcher, dialect)).toEqual([`no-tool-name → ${meant}`]);
    expect(issuesOf(meant, dialect)).toEqual([]);
  });

  test("an arm that is no known tool gets no suggestion", () => {
    expect(saidOf("deploy tool", dialect)).toEqual(["no-tool-name → -"]);
  });

  test("a matcher that still fires on the rest is not said to never fire", () => {
    const [{ message }] = issuesOf("Bash;|Write", dialect);
    expect(message).toContain('"Bash;" in hook matcher "Bash;|Write"');
    expect(message).not.toContain("never fires");
  });

  // Guards: Gemini CLI trims a matcher, so ` Bash ` there is no typo.
  test("a harness that trims a matcher is asked about the trimmed name", () => {
    const toolNames: HookToolNames = {
      readMatcher: (matcher) => ({
        kind: "pattern",
        source: matcher.trim(),
        syntax: "javascript",
      }),
      nameHolds: (character) => /\w/.test(character),
    };
    const capturedFrom = "Gemini CLI 0.74.1, run 2026-12-27";
    const trims: HarnessDialect = {
      ...dialect,
      experimental_hookMatcherSubjects: { events: {}, capturedFrom, toolNames },
    };
    expect(namesOf(" Bash ", trims)).toEqual(["Bash"]);
    expect(issuesOf(" Bash ", trims)).toEqual([]);
  });

  test("without the harness's facts nothing is called unmatchable", () => {
    const bare = { events: {}, capturedFrom: "a harness nobody measured" };
    const silent = { ...dialect, experimental_hookMatcherSubjects: bare };
    expect(issuesOf("Bash;", silent)).toEqual([]);
  });
});

suite("the same text on two harnesses", {
  "claude-code": ({ dialect }) => {
    test.each(["Write, Bash", "Write | Bash", " Bash ", "Bash,", "(?i:bash)"])(
      "%j fires, so nothing is said",
      (matcher) => {
        expect(issuesOf(matcher, dialect)).toEqual([]);
      },
    );
    // Guards: Node 22 refuses `(?i:x)` and the harness runs it, so a matcher
    // this Node cannot compile was said to select no Bash call.
    // Cut out of its matcher, `\\2` meant an octal escape, not a group.
    test("an arm is judged where it stands, not on this Node's RegExp", () => {
      expect(issuesOf("Bash((?i:git commit)?)|Write", dialect)).toEqual([]);
      expect(issuesOf("(Read)|Bash(\\2:?)", dialect)).toEqual([]);
      expect(saidOf("Bash(git (?i:commit))", dialect)).toEqual([
        "permission-syntax → Bash",
      ]);
    });
    test("the rule goes to the hook's own field, as written", () => {
      const [{ message }] = issuesOf("Bash|Edit(src/**)", dialect);
      expect(message).toContain('"if": "Edit(src/**)"');
    });
  },
  codex: ({ dialect }) => {
    test.each(["(?i)bash", "Bash\\>", "^[[:alpha:]]+$"])(
      "%j fires, so nothing is said",
      (matcher) => {
        expect(issuesOf(matcher, dialect)).toEqual([]);
      },
    );
    test("a comma is no separator there", () => {
      expect(saidOf("Edit, Write", dialect)).toEqual([
        "no-tool-name → Edit|Write",
      ]);
    });
  },
});
