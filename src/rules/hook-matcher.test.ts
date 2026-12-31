/**
 * `hook-matcher` as a rule module: where a dead matcher is said to be, and its
 * short words, which must keep the matcher the reader looks for and the fix the
 * finding knows. Which matchers are dead is `../core/hook-matcher.test.ts`'s.
 */
import { range } from "remeda";
import { describe, expect, it } from "vitest";

import type { ScanInput } from "../core/rule.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import { findingsOf } from "../core/apply-rules.js";
import { hookMatcherIssues } from "../core/hook-matcher.js";
import { sharedSuite } from "../testing/harnesses.test-support.js";
import { hookMatcher } from "./hook-matcher.js";

type Matcher = ScanInput["hookMatcherFindings"][number];

const DEAD: Matcher = {
  kind: "tool-typo",
  event: "PreToolUse",
  matcher: "Wrte",
  message: "the long message",
  at: { path: "hooks.json", line: { kind: "line", line: 4 } },
  harnesses: ["reads-it"],
};
const said = (over: Partial<Matcher>) =>
  findingsOf(
    hookMatcher,
    ruleInput({ hookMatcherFindings: [{ ...DEAD, ...over }] }),
  )[0];

/** Every matcher kind, so a new kind without words shows up here too. */
const EVERY_KIND: readonly Matcher["kind"][] = [
  "tool-typo",
  "invalid-regex",
  "permission-syntax",
  "no-tool-name",
  "mcp-form",
  "mcp-unlikely",
  "mcp-narrow",
  "mcp-misses-declared",
  "mcp-other-name",
  "mcp-undeclared",
  "not-a-source",
];

describe("a dead hook matcher names the matcher and its fix", () => {
  it("sits at the matcher's own file and line", () => {
    expect(said({})).toMatchObject({ path: "hooks.json", line: 4 });
    // Guards: a guessed line where the file is not JSON.
    expect(
      said({ at: { path: "x.toml", line: { kind: "not-json" } } })?.line,
    ).toBeUndefined();
  });

  it.each(EVERY_KIND)("%s", (kind) => {
    const brief = said({ kind, suggestion: "Write" })?.brief;
    // Guards: words that lose the matcher the reader must find.
    if (brief !== undefined) expect(brief.problem).toContain('"Wrte"');
    // Guards: a known fix dropped from the edit.
    if (brief?.edit?.startsWith("use")) expect(brief.edit).toContain('"Write"');
  });

  it("costs nothing where the author may have meant it", () => {
    expect(said({ kind: "mcp-undeclared" })).not.toHaveProperty("price");
    // Guards: points taken because none of the names we made up matched (#1716).
    expect(said({ kind: "mcp-unlikely" })).not.toHaveProperty("price");
    expect(said({ kind: "mcp-narrow" })).not.toHaveProperty("price");
    expect(said({ kind: "mcp-misses-declared" })).not.toHaveProperty("price");
    expect(said({ kind: "mcp-other-name" })?.price).toBe("dead-matcher");
  });

  it("keeps the full message where only it names the fix", () => {
    // Guards: a source matcher's message (it names the event to move to) shortened away.
    expect(said({ kind: "not-a-source", matcher: "init" })?.brief).toBe(
      undefined,
    );
    // Guards: the way forward, which only the message spells as the agent does.
    expect(said({ kind: "mcp-form", matcher: "mcp_" })?.brief).toBe(undefined);
  });

  it.each(["tool-typo", "permission-syntax", "no-tool-name"] as const)(
    "invents no fix for %s when no tool was recognised",
    (kind) => {
      expect(said({ kind, matcher: "a b" })?.brief?.edit).toBeNull();
    },
  );
});

/*
 * No matcher that fires costs points, over random matchers for MCP tools instead
 * of the ones somebody thought of. testbud#1716 was a class (`[-_]`) that no
 * example held: testbud tried a dozen names of its own on the pattern, none
 * matched, and it called a working hook dead. The oracle is this Node's RegExp
 * over the names below, some of which hold the prefix a second time: an
 * unanchored pattern finds it there. What it cannot show is a matcher that fires
 * only on a name that is not among them.
 */
const PIECES = [
  ..."mcp__ mcp__ mcp_ mcp- Mcp__ __ _ - my my-server memory run git".split(
    " ",
  ),
  ..."[-_] [a-z]+ [^_]+ \\w+ .* .+ . ^ $ | ( ) (batch_)? (?: (?! (?<!".split(
    " ",
  ),
  "(?![\\s\\S])",
  "(?<![^])",
];
const NAMES = [
  ..."mcp__my__run mcp__my-server__run mcp__my_server__run".split(" "),
  ..."mcp__memory__run mcp__git__git mcp__xmcp_memory__run".split(" "),
  ..."mcp__xMcp__run__my mcp__mcp-my__run mcp__my__mcp__memory".split(" "),
];
const RUNS = 20_000;

/** A repeatable random number below `below`, for draw `n` (a mixed counter). */
function draw(n: number, below: number): number {
  const a = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  const b = Math.imul(a ^ (a >>> 12), 0x297a2d39);
  return ((b ^ (b >>> 15)) >>> 0) % below;
}

const matchers = range(0, RUNS).map((run) =>
  range(0, 2 + draw(run * 16, 7))
    .map((i) => PIECES[draw(run * 16 + i + 1, PIECES.length)] ?? "")
    .join(""),
);

sharedSuite("random MCP matchers", ({ dialect }) => {
  const read = dialect.experimental_hookMatcherSubjects?.toolNames?.readMatcher;
  const fires = (matcher: string): boolean => {
    const form = read?.(matcher);
    if (form?.kind === "names")
      return form.names.some((name) => NAMES.includes(name));
    try {
      const re = new RegExp(matcher);
      return NAMES.some((name) => re.test(name));
    } catch {
      return false;
    }
  };
  const charged = (matcher: string): boolean =>
    findingsOf(
      hookMatcher,
      ruleInput({
        hookMatcherFindings: hookMatcherIssues(
          [{ path: "f", event: "PreToolUse", matcher }],
          { declared: { project: [] }, by: "project" },
          dialect,
        ).map(({ path, ...f }) => ({
          ...f,
          at: { path, line: { kind: "line", line: 1 } },
          harnesses: ["h"],
        })),
      }),
    ).some((f) => f.price !== undefined);

  it("the sample holds both kinds, so the next test can fail", () => {
    expect(matchers.some(fires)).toBe(true);
    expect(matchers.some(charged)).toBe(true);
  });

  // Guards: points taken for a hook that works.
  it("one that selects a tool costs nothing", () => {
    expect(matchers.filter((m) => fires(m) && charged(m))).toEqual([]);
  });
});
