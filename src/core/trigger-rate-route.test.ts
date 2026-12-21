/**
 * The trigger-rate route is derived from the live driver's `installsStubs`,
 * and its remedy names the eval that runs on that harness. Driven with
 * hand-built live-driver facts, so it pins the derivation, not one adapter.
 */
import { describe, expect, it } from "vitest";
import {
  triggerRateApi,
  triggerRateEvalRemedy,
  triggerRateRoute,
} from "./trigger-rate-route.js";

describe("triggerRateRoute", () => {
  it("is the current battery wherever stub bodies install", () => {
    const route = triggerRateRoute({ installsStubs: true }, "fake");
    // Guards: the route follows the capability.
    expect(route.kind).toBe("current");
    expect(triggerRateEvalRemedy(route)).toMatch(/triggerRate\(/);
    expect(triggerRateApi(route)).toMatch(/triggerRate/);
  });

  it("names no route, and says why, without stubs or a live driver", () => {
    const noStubs = triggerRateRoute({ installsStubs: false }, "fake");
    const noDriver = triggerRateRoute(null, "fake");
    // Guards: a missing fact is a `none` with a reason, never another harness's API.
    expect([noStubs.kind, noDriver.kind]).toEqual(["none", "none"]);
    for (const route of [noStubs, noDriver]) {
      const text = triggerRateEvalRemedy(route);
      expect(text).toContain("fake");
      expect(text).not.toMatch(/defineEval/);
    }
  });
});
