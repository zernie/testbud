/**
 * Tests for `src/core/reported.ts`: a reported fact, or the harness's reason
 * for holding none, read through one exhaustive helper.
 */
import { describe, expect, it } from "vitest";

import { reported, reportedOr, type Reported } from "./reported.js";

// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the arm's whole point is that the type refuses this value.
const LATER: never = { state: "~future" } as never;
const zero = (): number => 0;

describe("reportedOr", () => {
  it("gives the reported value", () => {
    expect(reportedOr<number | string>(reported(3), () => "none")).toBe(3);
  });

  it("gives what `none` makes of the reason when nothing was reported", () => {
    // Guards: an unreported fact is never read as a value (never a 0).
    const silent: Reported<number> = {
      state: "unreported",
      harness: "h",
      why: "no cost in its output",
    };
    expect(
      reportedOr<number | string>(silent, (r) => `${r.harness}: ${r.why}`),
    ).toBe("h: no cost in its output");
  });

  it("throws on a state from a later release", () => {
    // Guards: a state this release does not know is not guessed at.
    expect(() => reportedOr<number>(LATER, zero)).toThrow(/upgrade testbud/);
  });
});
