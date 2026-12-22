/**
 * The landing terminal shows what `npx testbud audit` prints by default, whole.
 * That the text IS the CLI's print is held elsewhere: `bake-demos.ts --check`
 * for the examples, `browser-parity.browser.test.ts` for a typed repo. Here:
 * the component shows every line of it unedited.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { FEATURED } from "@/demo/featured";
import { cliPaint, plainOf, spansOf } from "@/demo/screen";
import { AuditLines, hangOf, plainText } from "./AuditTerminal";

afterEach(cleanup);

describe("the landing terminal shows the CLI's default screen", () => {
  for (const f of FEATURED) {
    it(f.slug, () => {
      const { container } = render(<AuditLines screen={f.screen} />);
      const shown = [...container.querySelectorAll("[data-hang]")].map((l) =>
        l.textContent === "\u00a0" ? "" : l.textContent,
      );
      // Guards: a line cut, retyped or reordered, or a colour code left in.
      expect(shown.join("\n")).toBe(plainOf(f.screen));
      expect(container.textContent).not.toContain("\u001b");
      // Guards: the prompt naming a flag this output does not come from.
      expect(plainText(f.screen).split("\n")[0]).toBe("$ npx testbud audit");
      // Guards: the screen and the example's report being baked from
      // different scores.
      const { grade, overall } = f.report.score;
      expect(plainOf(f.screen)).toContain(
        `${String(grade)}  ${String(overall)}/100`,
      );
    });
  }
});

describe("a colour round-trips", () => {
  it("from the CLI's codes to spans", () => {
    // Guards: a tone read back as plain text, or its code shown as text.
    expect(spansOf(`a ${cliPaint("warn", "b")} c`)).toEqual([
      { code: null, text: "a " },
      { code: 33, text: "b" },
      { code: null, text: " c" },
    ]);
  });
});

describe("a wrapped line hangs under its own text", () => {
  it.each([
    ["  1. 9 agents can leak secrets", 5],
    ["     → remove Bash from their `tools:`", 7],
    ["  ⚠ always-loaded instructions 72,620 chars", 4],
    ["  Integrity    90  ⚠ 1 folder is in the wrong place", 2],
    ["     agent-expert, catalog-generator", 5],
    ["                                   lethal-trifecta", 0],
    ["Fix first", 0],
  ])("%j continues at column %i", (line, col) => {
    // Guards: a wrapped fix restarting at column 0, under its number.
    expect(hangOf(line)).toBe(col);
  });
});
