/**
 * Tests for `src/core/future.ts`: reaching the `~future` arm of an open union
 * is a value from a later release, and testbud says so instead of guessing.
 */
import { describe, expect, it } from "vitest";

import { futureArm } from "./future.js";
import { liveCapabilities } from "./live-driver.js";

/** A value no testbud code can build: what a later release might hand over. */
// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the arm's whole point is that the type refuses this value.
const FORGED: never = { kind: "~future" } as never;

describe("futureArm", () => {
  it("throws, naming the cure", () => {
    // Guards: an arm from a later release is never read as a known kind.
    expect(() => futureArm(FORGED)).toThrow(/later release.*upgrade testbud/);
  });

  it("is what liveCapabilities reaches on a firing signal from a later release", () => {
    // Guards: a driver from a later release gets no capability by accident.
    expect(() => liveCapabilities({ firing: FORGED })).toThrow(
      /upgrade testbud/,
    );
  });
});
