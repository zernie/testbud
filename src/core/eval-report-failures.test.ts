/**
 * `./eval-report-failures.ts` on the served record: a report whose runs two
 * models served under one request is lost evidence in every mode, whatever
 * else it holds.
 */
import { describe, expect, test } from "vitest";

import { lostEvidenceIn, mixedServedIn } from "./eval-report-failures.js";

const MIXED = {
  kind: "mixed",
  why: 'the runs asked for "opus" were served by a, b, so the eval measured none of them',
} as const;

describe("a mixed served tally", () => {
  test("is lost evidence, before anything else is read", () => {
    // Guards (P0): an average over two models never passes and never writes a lock.
    expect(lostEvidenceIn({ errored: 0, experimental_served: MIXED })).toMatch(
      /served by a, b.*\n.*no lock is written, and the eval is incomplete/,
    );
  });

  test("a recorded tally, or none, adds no failure", () => {
    const recorded = { kind: "recorded", groups: [] } as const;
    expect(mixedServedIn({ experimental_served: recorded })).toBeUndefined();
    expect(mixedServedIn({})).toBeUndefined();
    // Guards: a clean report stays clean.
    expect(
      lostEvidenceIn({ errored: 0, experimental_served: recorded }),
    ).toBeUndefined();
  });
});
