/**
 * One skill or subagent file that several harnesses load and judge differently
 * (vitest, unit tier, nothing spawned): which judgement the merged report keeps.
 */
import { describe, expect, it } from "vitest";

import { mapView } from "./core/map-view.js";
import type { FromHarness } from "./scan-merge-list.js";
import { mergeSkills } from "./scan-merge-units.js";
import type { ScanSkill } from "./scan.js";
import { scanPlugin } from "./scan.js";
import {
  ordersOf,
  REGISTERED,
  skillAt,
  skillText,
} from "./testing/shared-repo.test-support.js";

const [base] = REGISTERED;
const READ_ONCE = scanPlugin(
  mapView({ [skillAt(base, "s").file]: skillText("s") }, "/repo"),
  base.layout,
  base.dialect,
).skills;

type Judged = Partial<ScanSkill>;

/** The one skill, as three harnesses judge it. */
const mergedOf = (judged: readonly [Judged, Judged, Judged]) =>
  ordersOf([
    { harness: "a", own: judged[0] },
    { harness: "b", own: judged[1] },
    { harness: "c", own: judged[2] },
  ]).map((order) =>
    mergeSkills(
      { real: (path) => path, linked: () => false, paths: (path) => [path] },
      order.map(
        ({ harness, own }): FromHarness<readonly ScanSkill[]> => ({
          harness,
          item: READ_ONCE.map((s) => ({ ...s, ...own })),
        }),
      ),
    ),
  );

describe("a skill three harnesses judge differently", () => {
  it("has a description only when every one of them finds it", () => {
    // Guards: a skill one harness cannot trigger shown as fine because another can.
    const mixed = mergedOf([{}, { hasDescription: false }, {}]);
    for (const [skill, ...others] of mixed) {
      expect(others).toEqual([]);
      expect(skill?.hasDescription).toBe(false);
    }
    for (const [skill] of mergedOf([{}, {}, {}]))
      expect(skill?.hasDescription).toBe(true);
  });

  it("is started by the user alone only when no harness lets the model start it", () => {
    // Guards: a skill the model can start under one harness left out of its checks.
    const user = { userInvoked: true };
    for (const [skill] of mergedOf([user, { userInvoked: false }, user]))
      expect(skill?.userInvoked).toBe(false);
    for (const [skill] of mergedOf([user, user, user]))
      expect(skill?.userInvoked).toBe(true);
  });
});
