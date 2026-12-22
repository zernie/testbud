/** `./eval-report-failures.ts`: what a report with lost runs says. */
import { describe, expect, it } from "vitest";

import { erroredInReport } from "./eval-report-failures.js";

describe("a report with lost runs", () => {
  it("says how many were lost, or why the measurement stopped", () => {
    // Guards (P0): a rate over the runs that finished is never read as a pass.
    expect(erroredInReport({ errored: 3 })).toMatch(/^3 run\(s\) were lost/);
    const stopped = { why: "another model answered", notRun: 5 };
    expect(
      erroredInReport({ errored: 1, experimental_stopped: stopped }),
    ).toMatch(/5 run\(s\) never started: another model answered/);
    // Guards: a clean report stays clean.
    expect(erroredInReport({})).toBeUndefined();
    expect(erroredInReport({ errored: 0 })).toBeUndefined();
  });
});
