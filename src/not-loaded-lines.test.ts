import { describe, expect, it } from "vitest";

import { WIDTH } from "./audit-fix-lines.js";
import { notLoadedLines, notLoadedNote } from "./not-loaded-lines.js";

const doc = (path: string, why = "nothing loads it") => ({
  surface: "agent" as const,
  entry: { path },
  why,
});

describe("what no harness loads, in words", () => {
  it("one file is named with its reason", () => {
    expect(notLoadedLines([doc("agents/a.md")])).toEqual([
      "  · agent agents/a.md: nothing loads it",
    ]);
  });

  it("many files with one reason are one line", () => {
    // Guards: the same sentence printed once for each page in a docs folder.
    const pages = ["a", "b", "c", "d", "e"].map((n) => doc(`agents/${n}.md`));
    expect(notLoadedLines(pages)).toEqual([
      "  · 5 agents (agents/a.md, agents/b.md, agents/c.md and 2 more): nothing loads it",
    ]);
  });

  it("another reason is another line", () => {
    const lines = notLoadedLines([doc("agents/a.md"), doc("b/c.md", "deep")]);
    expect(lines).toHaveLength(2);
  });
});

describe("what no harness loads, on the first screen", () => {
  it("names the file and gives the whole reason, inside the screen", () => {
    const why = "it is read only in a plugin, ".repeat(5).trim();
    const note = notLoadedNote([doc("agents/a.md", why)]);
    expect(note[0]).toContain("agents/a.md");
    // Guards: a reason cut to fit, so the way out of it is lost.
    expect(note.slice(1).join(" ").replace(/\s+/g, " ").trim()).toBe(why);
    expect(note.filter((l) => l.length > WIDTH - 2)).toEqual([]);
  });

  it("counts the reasons past the first few", () => {
    const many = ["a", "b", "c", "d", "e"].map((n) => doc(`${n}.md`, n));
    // Guards: a repository of misplaced files pushing the fixes off the screen.
    expect(notLoadedNote(many).at(-1)).toContain("+2 more");
  });

  it("says nothing when everything loads", () => {
    expect(notLoadedNote([])).toEqual([]);
  });
});
