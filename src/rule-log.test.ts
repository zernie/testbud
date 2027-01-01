/** One printer for every rule: a heading, a line and an annotation per item. */
import { describe, expect, it } from "vitest";

import type { GradedItem } from "./core/grade-answer.js";
import { logLines, remindersIn, findingsIn } from "./lint-findings.js";
import { rulesLog } from "./rule-log.js";
import { onceRule, placed, repoPath } from "./testing/rule-set.test-support.js";

const rule = onceRule();
const printed = (said: readonly GradedItem[], r = rule) =>
  logLines(
    rulesLog([{ rule: r, said }], (words) => `[sub] ${words}`),
    {
      github: true,
    },
  );

describe("rulesLog", () => {
  it("prints a finding at its place, with the files that explain it", () => {
    const found = placed("a.md", {
      line: 3,
      related: [{ path: "b.md" }, { path: "c.md" }],
    });
    expect(printed([{ kind: "finding", sev: "error", found }])).toEqual([
      "\nfixture:\n",
      "  ✗ [fixture] a.md:3: it: is wrong (see also b.md, c.md)",
      "::error file=a.md,line=3::[fixture] it: is wrong",
    ]);
  });

  it("names the plugin only on what names no file", () => {
    expect(
      printed([
        { kind: "repository", message: "all of it", sev: "warn" },
        { kind: "finding", sev: "warn", found: placed("a.md") },
      ]),
    ).toEqual([
      "\nfixture:\n",
      "  ⚠ [fixture] [sub] all of it",
      "::warning::[sub] [fixture] all of it",
      "  ⚠ [fixture] a.md: it: is wrong",
      "::warning file=a.md::[fixture] it: is wrong",
    ]);
  });

  it("counts what was not checked apart, and a note or a remark not at all", () => {
    const said: readonly GradedItem[] = [
      { kind: "not-checked", path: repoPath("a.md"), line: 2, message: "why" },
      { kind: "note", found: placed("b.md") },
      { kind: "holds", message: "fine" },
      { kind: "n/a", message: "not here" },
      { kind: "info", message: "by the way" },
      { kind: "plain", message: "words" },
    ];
    expect(findingsIn(rulesLog([{ rule, said }])).map((f) => f.kind)).toEqual([
      "unchecked",
    ]);
    expect(printed(said)).toEqual([
      "\nfixture:\n",
      "  ? [fixture] a.md:2: why",
      "  ℹ b.md: it: is wrong",
      "::notice file=b.md::it: is wrong",
      "  ✓ fine",
      "  – not here",
      "  ℹ by the way",
      "  words",
    ]);
  });
});

describe("a rule's section of the log", () => {
  it("takes the heading and the place of the annotation from the rule", () => {
    const own = {
      ...rule,
      printed: { heading: "Own words", annotated: "no-file" },
    } as const;
    expect(
      printed([{ kind: "finding", sev: "warn", found: placed("a.md") }], own),
    ).toEqual([
      "\nOwn words:\n",
      "  ⚠ [fixture] a.md: it: is wrong",
      "::warning::[sub] [fixture] it: is wrong",
    ]);
  });

  it("has no heading over nothing, or over a reminder alone", () => {
    expect(rulesLog([{ rule, said: [] }])).toEqual([]);
    const log = rulesLog([
      { rule, said: [{ kind: "reminder", message: "run it" }] },
    ]);
    expect(remindersIn(log)).toEqual(["run it"]);
    expect(logLines(log, { github: false })).toEqual([]);
  });

  it("leaves the harnesses out where the whole run is meant", () => {
    const item = { kind: "repository", message: "m", sev: "warn" } as const;
    const said = [item, { ...item, harnesses: ["one"] as const }];
    expect(
      findingsIn(rulesLog([{ rule, said }])).map((f) => f.harnesses),
    ).toEqual([undefined, ["one"]]);
  });
});

describe("what the log alone leaves out", () => {
  it("cuts a long message in the log, and nowhere else", () => {
    const own = { ...rule, printed: { longest: 6 } } as const;
    const log = rulesLog([
      {
        rule: own,
        said: [{ kind: "finding", sev: "error", found: placed("a.md") }],
      },
    ]);
    expect(logLines(log, { github: true })).toEqual([
      "\nfixture:\n",
      "  ✗ [fixture] a.md: it: i…",
      "::error file=a.md::[fixture] it: is wrong",
    ]);
    expect(findingsIn(log).map((f) => f.message)).toEqual([
      "[fixture] a.md: it: is wrong",
    ]);
  });

  it("shows as many findings as the rule asks, and counts the rest", () => {
    const own = { ...rule, printed: { atMost: 1 } } as const;
    const said = [
      { kind: "plain", message: "before" },
      ...["a.md", "b.md", "c.md"].map((path) => ({
        kind: "finding" as const,
        sev: "error" as const,
        found: placed(path),
      })),
      { kind: "plain", message: "after" },
    ] as const;
    const log = rulesLog([{ rule: own, said }]);
    expect(logLines(log, { github: false })).toEqual([
      "\nfixture:\n",
      "  before",
      "  ✗ [fixture] a.md: it: is wrong",
      "  … and 2 more",
      "  after",
    ]);
    // Guards: a finding past the cap leaving the totals, `--json` or GitHub.
    expect(findingsIn(log)).toHaveLength(3);
    const annotated = logLines(log, { github: true });
    expect(annotated.filter((l) => l.startsWith("::error"))).toHaveLength(3);
    const quiet = {
      ...rule,
      printed: { atMost: 1, annotated: "never" },
    } as const;
    const lines = logLines(rulesLog([{ rule: quiet, said }]), { github: true });
    expect(lines.filter((l) => l.startsWith("::"))).toEqual([]);
  });
});

describe("what a rule asks of GitHub", () => {
  it("writes no annotation for a rule that has none", () => {
    const own = { ...rule, printed: { annotated: "never" } } as const;
    const said = [
      { kind: "finding", sev: "warn", found: placed("a.md") },
      { kind: "note", found: placed("a.md") },
      { kind: "repository", sev: "warn", message: "all of it" },
    ] as const;
    const lines = printed(said, own);
    expect(lines.filter((l) => l.startsWith("::"))).toEqual([]);
    expect(lines).toHaveLength(4);
  });

  it("writes one annotation for all the findings, with their number", () => {
    const own = { ...rule, printed: { annotated: { together: "to fix" } } };
    const at = (path: string, sev: "warn" | "error"): GradedItem => ({
      kind: "finding",
      sev,
      found: placed(path),
    });
    const shown = (said: readonly GradedItem[]) =>
      printed(said, own).filter((l) => l.startsWith("::"));
    expect(shown([at("a.md", "warn"), at("b.md", "error")])).toEqual([
      "::error::2 to fix",
    ]);
    expect(shown([at("a.md", "warn")])).toEqual(["::warning::1 to fix"]);
    expect(shown([{ kind: "holds", message: "fine" }])).toEqual([]);
  });

  it("shows a finding that counts only at error as a warning of its rule", () => {
    const own = { ...rule, atWarn: "note" } as const;
    expect(printed([{ kind: "note", found: placed("a.md") }], own)).toEqual([
      "\nfixture:\n",
      "  ℹ [fixture] a.md: it: is wrong",
      "::warning file=a.md::[fixture] it: is wrong",
    ]);
  });
});

describe("several rules under one heading", () => {
  it("gives rules with one heading one section, and says a shared remark once", () => {
    const heading = { printed: { heading: "Both" } } as const;
    const said = (path: string): readonly GradedItem[] => [
      { kind: "finding", sev: "warn", found: placed(path) },
      { kind: "info", message: "shared" },
    ];
    const other = { ...onceRule(), ...heading, id: "other" };
    const runs = [
      { rule: { ...rule, ...heading }, said: said("a.md") },
      { rule: other, said: said("b.md") },
    ];
    expect(logLines(rulesLog(runs), { github: false })).toEqual([
      "\nBoth:\n",
      "  ⚠ [fixture] a.md: it: is wrong",
      "  ⚠ [other] b.md: it: is wrong",
      "  ℹ shared",
    ]);
  });

  it("keeps two findings that read the same", () => {
    // Guards: a printer that hides a finding, and the exit code with it.
    const twin: GradedItem = { kind: "repository", sev: "error", message: "m" };
    const log = rulesLog([{ rule, said: [twin, twin] }]);
    expect(findingsIn(log)).toHaveLength(2);
  });
});
