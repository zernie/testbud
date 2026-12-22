/**
 * The pure half of the per-trial context check (testbud#416): which pieces of
 * an instruction file must appear in the request, and the evidence that
 * follows. The normalisation mirrors what Claude Code 2.1.330 was measured to
 * do to a file on its way into the request.
 */
import { describe, expect, it } from "vitest";

import {
  contextEvidence,
  deliveredIn,
  instructionSegments,
  unobservableContext,
} from "./context-evidence.js";

describe("instructionSegments", () => {
  it("drops a BOM, CRLF, HTML comments and leading frontmatter", () => {
    expect(
      instructionSegments("\uFEFF---\na: 1\n---\nA\r\n<!-- x -->\r\nB\r\n"),
    ).toEqual(["A", "B"]);
  });
});

describe("deliveredIn", () => {
  it("needs every piece, in order", () => {
    expect(deliveredIn("A\n<!--c-->\nB", "pre A\nB post")).toBe(true);
    expect(deliveredIn("A\n<!--c-->\nB", "B then A")).toBe(false);
    expect(deliveredIn("A", "nothing")).toBe(false);
    expect(deliveredIn("A\n<!--c-->\nB", "only B")).toBe(false);
  });
});

describe("contextEvidence", () => {
  const expected = [
    { path: "CLAUDE.md", text: "rule one" },
    { path: "docs/style.md", text: "rule two" },
  ];
  it("tells the four outcomes apart", () => {
    expect(contextEvidence([], "x")).toEqual({ kind: "nothing-expected" });
    expect(contextEvidence(expected, undefined)).toEqual({
      kind: "unobservable",
      why: "no-request-body",
      files: ["CLAUDE.md", "docs/style.md"],
    });
    expect(contextEvidence(expected, "rule one, rule two")).toEqual({
      kind: "delivered",
      files: ["CLAUDE.md", "docs/style.md"],
    });
    expect(contextEvidence(expected, "rule one")).toEqual({
      kind: "missing",
      files: ["docs/style.md"],
      delivered: ["CLAUDE.md"],
    });
    expect(unobservableContext([], "opted-out")).toEqual({
      kind: "nothing-expected",
    });
  });
});
