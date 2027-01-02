/**
 * What `tools/compare-lint.ts` calls a difference, and when it refuses to say
 * "the same". The builds themselves are compared by hand, never here.
 */
import { describe, expect, it } from "vitest";

import {
  saidIn,
  verdictOf,
  type Asked,
  type Said,
} from "./compare-lint.test-support.js";
import {
  lintCases,
  pathsOf,
  trialsOf,
  type Trial,
} from "./lint-cases.test-support.js";

const TRIAL: Trial = {
  of: { rule: "a-rule", name: "a", harness: "h", expect: "fires", files: {} },
  setting: "error",
  config: {},
  asks: [],
};

const facts = (...said: readonly string[]): Said => ({
  kind: "facts",
  facts: said,
});
const SAYS = facts("exit 2", "error a-rule ×1");
const SILENT = facts("exit 0");

const whole = (old: Said, now: Said): Asked => ({
  trial: TRIAL,
  ask: { by: "lint", args: [] },
  answers: [{ as: "", old, new: now }],
});
const named = (...pairs: readonly (readonly [Said, Said])[]): Asked => ({
  trial: TRIAL,
  ask: { by: "lint-named", file: "X.md" },
  answers: pairs.map(([old, now], n) => ({
    as: `way ${String(n)}`,
    old,
    new: now,
  })),
});

describe("the verdict on two builds", () => {
  it("is 0 when a case that fires says the same in both", () => {
    expect(verdictOf([whole(SAYS, SAYS)]).exit).toBe(0);
  });

  it("is 1 and lists what is gone and what is new", () => {
    const { exit, lines } = verdictOf([whole(SAYS, SILENT)]);
    expect(exit).toBe(1);
    expect(lines).toContain("    - error a-rule ×1");
    expect(lines).toContain("    + exit 0");
  });

  // Guards: a file answered by how it is named, in both builds alike.
  it("is 1 when the new build answers one file in two ways", () => {
    const { exit, lines } = verdictOf([named([SAYS, SAYS], [SILENT, SILENT])]);
    expect(exit).toBe(1);
    expect(lines.join("\n")).toContain("depends on how the file is named");
  });

  it("is 1 when only the old build broke: that is a change", () => {
    const broke: Said = { kind: "no-report", printed: "ENOENT" };
    expect(verdictOf([whole(broke, SAYS)]).exit).toBe(1);
  });

  it("lists one change once, however many names the file was given", () => {
    const { lines } = verdictOf([named([SAYS, SILENT], [SAYS, SILENT])]);
    const changed = lines.filter((line) => line.startsWith("✗ changed"));
    expect(changed).toEqual([expect.stringContaining("way 0, way 1")]);
  });

  // Guards: "no difference" from a run that compared nothing.
  it.each([
    ["nothing was asked", []],
    ["a case that must fire is silent", [whole(SILENT, SILENT)]],
    [
      "neither build printed a report",
      [
        whole(
          { kind: "no-report", printed: "" },
          { kind: "no-report", printed: "" },
        ),
      ],
    ],
  ] as const)("is 2 when %s", (_, asked) => {
    expect(verdictOf(asked).exit).toBe(2);
  });
});

const AT = { at: "/at", files: ["X.md", "sub/X.md"] };
const report = (findings: readonly object[]) =>
  `note: read me\n{\n"findings": ${JSON.stringify(findings)}, "fatal": []}`;

describe("what a build said", () => {
  it("counts each finding, and names its file from the root", () => {
    const said = saidIn(
      {
        by: "lint",
        report: {
          exit: 2,
          out: report([
            { rule: "r", kind: "error", message: "/at/X.md:3: no" },
            { rule: "r", kind: "error", message: "see ./X.md." },
          ]),
        },
        annotated: {
          exit: 2,
          out: "words\n::error file=/at/X.md::[r] no\n::error file=./X.md::[r] no\n::warning::hm\n",
        },
      },
      AT,
    );
    expect(said).toEqual(
      facts(
        "exit 2, annotated 2, fatal 0",
        "error r about X.md ×2",
        "error r in X.md ×2",
        "warning no rule in no file ×1",
      ),
    );
  });

  it("is no report when the output is not one", () => {
    const broken = { exit: 2, out: "✗ broken" };
    expect(
      saidIn({ by: "lint", report: broken, annotated: broken }, AT).kind,
    ).toBe("no-report");
  });

  it("keeps the words of the edit hook", () => {
    const said = [
      { exit: 0, out: "" },
      { exit: 2, out: "/at/X.md is wrong" },
    ];
    expect(saidIn({ by: "edit-hook", said }, AT)).toEqual(
      facts("exit 0 for edit 1", "exit 2 for edit 2: /X.md is wrong"),
    );
  });
});

describe("the file a finding is about", () => {
  // Guards: a rule that names its file in its message alone, moved to another file.
  it("tells two findings apart by the file their messages name", () => {
    const about = (file: string): Said => {
      const message = `[r] ${file}: no`;
      const printed = {
        exit: 2,
        out: report([{ rule: "r", kind: "error", message }]),
      };
      return saidIn(
        { by: "lint", report: printed, annotated: { exit: 2, out: "" } },
        AT,
      );
    };
    expect(verdictOf([whole(about("X.md"), about("sub/X.md"))]).lines).toEqual(
      expect.arrayContaining([
        "    - error r about X.md ×1",
        "    + error r about sub/X.md ×1",
      ]),
    );
  });
});

describe("the cases", () => {
  // Guards: a rule whose cases are all silent, which no change can break.
  it("hold one that fires for every rule they are about", () => {
    const cases = lintCases();
    const rules = new Set(cases.map(({ rule }) => rule));
    const firing = new Set(
      cases.filter((c) => c.expect === "fires").map(({ rule }) => rule),
    );
    expect(rules.size).toBeGreaterThan(0);
    expect(firing).toEqual(rules);
  });

  it("name a file in a linked folder by both its paths", () => {
    const links = { "a/skills": "../shared" };
    const files = { "shared/SKILL.md": "" };
    expect(pathsOf({ ...TRIAL.of, files, links })).toEqual([
      "shared/SKILL.md",
      "a/skills",
      "a/skills/SKILL.md",
    ]);
  });

  it("name the file a spec compiles to, there or not", () => {
    const files = { "X.md.spec.ts": "" };
    expect(pathsOf({ ...TRIAL.of, files })).toEqual(["X.md.spec.ts", "X.md"]);
  });

  it("are run at the rule's own setting, at error, and off in their folder", () => {
    const { of } = TRIAL;
    const folder = { ...of, folder: "sub/**", files: { "sub/SKILL.md": "" } };
    expect(trialsOf(of).map(({ setting }) => setting)).toEqual([
      "default",
      "error",
    ]);
    const [, atError, off] = trialsOf(folder);
    expect(atError?.asks).toContainEqual({
      by: "lint-named",
      file: "sub/SKILL.md",
    });
    expect(off?.config).toMatchObject({
      overrides: [{ files: ["sub/**"], rules: { "a-rule": false } }],
    });
  });
});
