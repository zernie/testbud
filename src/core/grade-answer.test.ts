/** Each item of an answer gets its own place's severity, or is gone. */
import { describe, expect, it } from "vitest";

import {
  finding,
  onceRule,
  repoPath,
  settings,
} from "../testing/rule-set.test-support.js";
import { graded, type RuleSettings } from "./grade-answer.js";
import type { Answer, RuleSpec } from "./rule.js";

const grade = (
  answer: Answer<string>,
  s: RuleSettings = settings("warn"),
  rule: RuleSpec = onceRule(),
) =>
  graded(
    {
      rule,
      settings: s,
      at: (p) => repoPath(`sub/${p}`),
      loading: () => ["loads-it"],
    },
    answer,
  );

describe("graded", () => {
  it("says a finding at its path's severity, every path from the root", () => {
    const related = [{ path: "b.md" }];
    expect(
      grade(
        [{ ...finding("a.md"), related }, finding("c.md")],
        settings("warn", { "sub/a.md": "error" }),
      ),
    ).toMatchObject([
      {
        sev: "error",
        found: { path: "sub/a.md", related: [{ path: "sub/b.md" }] },
      },
      { sev: "warn", found: { path: "sub/c.md" } },
    ]);
  });

  it("names the harnesses that load the file where the rule names none", () => {
    const unheld = { ...finding("a.md"), harnesses: undefined };
    expect(grade([unheld])).toMatchObject([
      { found: { harnesses: ["loads-it"] } },
    ]);
  });

  it("drops what is off at its place, whatever kind it is", () => {
    const off = settings("warn", { "sub/a.md": false });
    const note = { ...finding("a.md"), kind: "note" as const };
    const notChecked = {
      kind: "not-checked" as const,
      path: "a.md",
      message: "unread",
    };
    const ofTheRepo = { kind: "repository" as const, message: "all of it" };
    expect(grade([finding("a.md"), note, notChecked], off)).toEqual([]);
    expect(grade([ofTheRepo], off)).toEqual([{ ...ofTheRepo, sev: "warn" }]);
    expect(grade([ofTheRepo], settings(false))).toEqual([]);
    expect(grade([note, notChecked])).toMatchObject([
      { kind: "note" },
      { kind: "not-checked", path: "sub/a.md" },
    ]);
  });
});

describe("a remark beside findings", () => {
  const answer: Answer = [
    finding("a.md"),
    { kind: "plain", message: "the way out", beside: "findings" },
    { kind: "plain", message: "always" },
  ];

  it("is said while a finding is left, and goes with the last one", () => {
    expect(grade(answer)).toHaveLength(3);
    // Guards: a cure printed for findings the config turned off.
    expect(grade(answer, settings("warn", { "sub/a.md": false }))).toEqual([
      { kind: "plain", message: "always" },
    ]);
  });
});

describe("what a rule asks of its own findings", () => {
  it("never raises a finding past its kind's ceiling", () => {
    const rule = {
      ...onceRule(),
      weights: { soft: { ceiling: "warn" } },
    } as const;
    const soft = { ...finding("a.md"), weighedAs: "soft" };
    expect(grade([soft], settings("error"), rule)).toMatchObject([
      { sev: "warn" },
    ]);
  });

  it.each([
    ["silent", []],
    ["note", [{ kind: "note" }]],
  ] as const)("at warn, a rule that says %s does that", (atWarn, said) => {
    const rule = { ...onceRule(), atWarn };
    expect(grade([finding("a.md")], settings("warn"), rule)).toMatchObject(
      said,
    );
    // Guards: at `error` the same rule counts like any other.
    expect(grade([finding("a.md")], settings("error"), rule)).toMatchObject([
      { kind: "finding", sev: "error" },
    ]);
  });

  it("keeps a remark as it is", () => {
    const holds = { kind: "holds", message: "fine" } as const;
    expect(grade([holds], settings(false))).toEqual([holds]);
  });
});
