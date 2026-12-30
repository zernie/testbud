/**
 * The terminal layout's contract: when colour is on (the two conventions other
 * CLIs honour, in their order), that colour never changes the text, and a
 * finding group is three lines — problem after its mark, edit, units — so a
 * reader sees the edit apart from the problem it fixes.
 */
import { describe, it, expect } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { groupBlock, plain } from "./term-render.js";
import { terminalPaint } from "./term-colour.js";
import { NAMES_SHOWN, type FindingGroup } from "./core/finding-groups.js";

describe("groupBlock", () => {
  const group = (
    names: readonly string[],
  ): Omit<FindingGroup, "harnesses"> => ({
    problem: "P",
    edit: "E",
    names,
  });

  it("lays a group out as problem, edit, units — each under the indent", () => {
    const lines = groupBlock(group(["a", "b"]), {
      indent: "  ",
      mark: "⚠",
      tone: "warn",
      paint: plain,
    });
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.startsWith("  "))).toBe(true);
    expect(lines[0]).toMatch(/^ {2}⚠ P$/);
    expect(lines[1]).toContain("E");
    expect(lines[1]).not.toContain("P");
    expect(lines[2]?.trim().split(" · ")).toEqual(["a", "b"]);
  });

  it("caps the units it spells out, and counts the rest", () => {
    const names = Array.from({ length: NAMES_SHOWN + 3 }, (_, i) => `u${i}`);
    const [, , units] = groupBlock(group(names), {
      indent: "",
      mark: "✗",
      tone: "bad",
      paint: plain,
    });
    for (const n of names.slice(0, NAMES_SHOWN)) expect(units).toContain(n);
    expect(units).not.toContain(`u${NAMES_SHOWN}`);
    expect(units).toContain("3");
  });

  it("colour changes no character of the layout", () => {
    const o = { indent: "  ", mark: "⚠", tone: "warn" } as const;
    const g = group(["a"]);
    expect(
      groupBlock(g, {
        ...o,
        paint: terminalPaint(false, { FORCE_COLOR: "1" }),
      }).map(stripVTControlCharacters),
    ).toEqual(groupBlock(g, { ...o, paint: plain }));
  });
});

describe("a group with no edit", () => {
  it("leaves the edit's line out when there is no edit", () => {
    const o = { indent: "", mark: "⚠", tone: "warn", paint: plain } as const;
    // Guards: `→ null`, or an arrow with nothing after it.
    expect(groupBlock({ problem: "P", edit: null, names: ["a"] }, o)).toEqual([
      "⚠ P",
      "  a",
    ]);
  });
});
