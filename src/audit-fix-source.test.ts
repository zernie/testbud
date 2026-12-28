/**
 * Where a "Fix first" slot comes from (`src/audit-fix-source.ts`): a rule id
 * is named only when exactly one rule owns the row's detector, every row that
 * names a detector is owned by one rule of the set, and the words of the two
 * located rows keep what the reader must find (the matcher, the file and the
 * token) and the fix the finding knows.
 */
import { describe, expect, it } from "vitest";
import {
  hookMatcherBrief,
  importBrief,
  ruleOf,
  type RuleOwner,
} from "./audit-fix-source.js";
import type { ImportResolution } from "./core/instruction-imports.js";
import { RULES } from "./rules/index.js";
import type { ScanHookMatcherFinding } from "./scan.js";
import { reportDeductions } from "./score-core.js";
import { FINDINGS, reportWith } from "./score-fixtures.test-support.js";

describe("the rule a slot names", () => {
  it("every row that names a detector names one rule of the set", () => {
    const r = reportWith(Object.values(FINDINGS).map((finding) => finding(1)));
    const owners = reportDeductions(r).flatMap((d) =>
      d.detector === undefined ? [] : [ruleOf(RULES, d.detector)],
    );
    // Guards: the probe saw rows that name a detector, not an empty list.
    expect(owners.length).toBeGreaterThan(0);
    // Guards: a row whose detector drifted from its rule, so its slots name none.
    expect(owners.filter((o) => o.kind !== "rule")).toEqual([]);
  });

  it("names no rule when several share the detector, or none has it", () => {
    const rules = [
      { id: "a", detector: "shared" },
      { id: "b", detector: "shared" },
      { id: "c", detector: "own" },
    ];
    const shared: RuleOwner = { kind: "shared", ids: ["a", "b"] };
    // Guards: a slot naming one of two rules that share a detector, a guess.
    expect(ruleOf(rules, "shared")).toEqual(shared);
    expect(ruleOf(rules, "own")).toEqual({ kind: "rule", id: "c" });
    expect(ruleOf(rules, "absent")).toEqual({ kind: "none" });
  });
});

/** Every matcher kind, so a new kind without words shows up here too. */
const EVERY_MATCHER_KIND: readonly ScanHookMatcherFinding["kind"][] = [
  "tool-typo",
  "invalid-regex",
  "permission-syntax",
  "no-tool-name",
  "mcp-form",
  "mcp-narrow",
  "mcp-undeclared",
  "not-a-source",
];

describe("a dead hook matcher names the matcher and its fix", () => {
  it.each(EVERY_MATCHER_KIND)("%s", (kind) => {
    const said = hookMatcherBrief({
      kind,
      matcher: "Wrte",
      suggestion: "Write",
    });
    // Guards: words that lose the matcher the reader must find.
    if (said !== null) expect(said.problem).toContain('"Wrte"');
    // Guards: a known fix dropped from the edit.
    if (said?.edit?.startsWith("use")) expect(said.edit).toContain('"Write"');
  });

  it("keeps the full message where only it names the fix", () => {
    // Guards: a source matcher's message (it names the event to move to) shortened away.
    expect(
      hookMatcherBrief({ kind: "not-a-source", matcher: "init" }),
    ).toBeNull();
  });

  it("keeps the full message of an MCP form with no server to suggest", () => {
    // Guards: the way forward, which only the message spells as the agent does.
    expect(hookMatcherBrief({ kind: "mcp-form", matcher: "mcp_" })).toBeNull();
  });

  it.each(["permission-syntax", "no-tool-name"] as const)(
    "invents no fix for %s when no tool was recognised",
    (kind) => {
      expect(hookMatcherBrief({ kind, matcher: "a b" })?.edit).toBeNull();
    },
  );

  it("invents no fix for a typo with no near tool", () => {
    // Guards: a typo with no near tool inventing a replacement.
    expect(
      hookMatcherBrief({ kind: "tool-typo", matcher: "zzz" })?.edit,
    ).toBeNull();
  });
});

describe("an import that loads nothing names its file and token", () => {
  const issue = (resolution: ImportResolution) => ({
    path: "notes.md",
    token: "@notes.md",
    from: "AGENTS.md",
    fromScope: "repo" as const,
    line: 2,
    resolution,
    seenIn: "both" as const,
  });

  it.each<ImportResolution>([
    { kind: "missing" },
    { kind: "case-mismatch", actual: "Notes.md" },
    { kind: "not-a-file", is: "dir" },
    { kind: "not-a-file", is: "other" },
  ])("$kind", (resolution) => {
    const said = importBrief(issue(resolution));
    // Guards: a slot that does not say which file imports what.
    expect(said.problem).toContain("AGENTS.md");
    expect(said.problem).toContain("@notes.md");
    // Guards: the real spelling dropped from a case mismatch.
    if (resolution.kind === "case-mismatch")
      expect(said.edit).toContain("Notes.md");
  });
});
