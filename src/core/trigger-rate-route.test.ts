/**
 * The trigger-rate route is derived from the live driver's `installsStubs`,
 * and its remedy names the eval that runs on that harness. Driven with
 * hand-built live-driver facts, so it pins the derivation, not one adapter.
 */
import { describe, expect, it } from "vitest";
import {
  TRIGGER_RATE_REAL_BODIES_ISSUE,
  triggerRateApi,
  triggerRateEvalRemedy,
  triggerRateRoute,
} from "./trigger-rate-route.js";

const driver = { name: "paid_fakeEvalDriver", from: "fake-harness/eval" };

describe("triggerRateRoute", () => {
  it("is the current battery wherever stub bodies install", () => {
    const route = triggerRateRoute(
      { installsStubs: true, evalDriverExport: driver },
      "fake",
    );
    // Guards: the route follows the capability, not the presence of a driver export.
    expect(route.kind).toBe("current");
    expect(triggerRateEvalRemedy(route)).toMatch(/triggerRate\(/);
    expect(triggerRateApi(route)).toMatch(/triggerRate/);
  });

  it("is the older shape with the harness's own driver where stubs cannot install", () => {
    const route = triggerRateRoute(
      { installsStubs: false, evalDriverExport: driver },
      "fake",
    );
    expect(route.kind).toBe("older-shape");
    const text = triggerRateEvalRemedy(route);
    // Guards: the remedy names the driver export and where it is imported from.
    expect(text).toContain(driver.name);
    expect(text).toContain(driver.from);
    // Guards: the older key is never offered without the issue that retires it.
    expect(text).toContain(TRIGGER_RATE_REAL_BODIES_ISSUE);
    expect(triggerRateApi(route)).toContain(driver.name);
  });

  it("names no route, and says why, without stubs or a driver export", () => {
    const noExport = triggerRateRoute({ installsStubs: false }, "fake");
    const noDriver = triggerRateRoute(null, "fake");
    // Guards: a missing fact is a `none` with a reason, never another harness's API.
    expect([noExport.kind, noDriver.kind]).toEqual(["none", "none"]);
    for (const route of [noExport, noDriver]) {
      const text = triggerRateEvalRemedy(route);
      expect(text).toContain("fake");
      expect(text).not.toMatch(/defineEval/);
    }
  });
});
