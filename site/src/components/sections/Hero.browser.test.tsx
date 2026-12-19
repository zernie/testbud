/**
 * The hero. Contracts: the headline wraps inside its own box at phone width,
 * and the terminal is a cut of the one sample run, never an edit of it.
 * No stylesheet loads here, so the terminal's own sideways scroll is not
 * visible to this test; e2e/mobile.spec.ts checks page width on the built site.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { page } from "vitest/browser";
import drawn from "../../../../testbud-audit-terminal.txt?raw";
import { Hero, heroCut } from "./Hero";

afterEach(cleanup);

describe("Hero at 390px", () => {
  it("keeps the headline inside its box", async () => {
    await page.viewport(390, 844);
    render(<Hero />);
    const h1 = screen.getByRole("heading", { level: 1 });
    // Guards: the headline never overflows its own box.
    expect(h1.scrollWidth).toBeLessThanOrEqual(h1.clientWidth);
  });
});

describe("Hero terminal", () => {
  it("only leaves lines of the sample run out", () => {
    const [prompt, ...cut] = heroCut(drawn).trimEnd().split("\n");
    const source = drawn.split("\n");
    let at = 0;
    for (const line of cut) {
      at = source.indexOf(line, at) + 1;
      // Guards: a hero line that the real audit run never printed.
      expect(at, line).toBeGreaterThan(0);
    }
    expect(prompt).toBe("$ npx testbud audit");
    // Guards: a cut that dropped the grade or the first fix, the hero's point.
    expect(cut[0]).toMatch(/ [A-F] +\d+\/100$/);
    expect(cut).toContain("Fix first");
  });
});
