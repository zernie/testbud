/**
 * TODO(#1438): deleted with the helper. Until then the harness it reads is the
 * one declared first, and the line names every harness there is.
 */
import { describe, expect, it } from "vitest";

import { mapNonEmpty } from "./core/harness-evidence.js";
import { firstHarnessUntilMergedScan } from "./first-harness-until-merged-scan.js";
import type { ChosenHarnesses } from "./harness-selection.js";
import { THREE } from "./third-harness.test-support.js";

const declared: ChosenHarnesses = {
  kind: "chosen",
  harnesses: mapNonEmpty(THREE, (adapter) => ({
    adapter,
    roots: [],
    basis: { kind: "config" },
  })),
};

describe("firstHarnessUntilMergedScan", () => {
  it.each(THREE.map((a) => ({ name: a.name })))(
    "$name declared first is read, and every harness is named",
    ({ name }) => {
      const { harness, notice } = firstHarnessUntilMergedScan(declared, [name]);
      expect(harness.adapter.name).toBe(name);
      for (const a of THREE) expect(notice).toContain(a.name);
    },
  );

  it.each(THREE.map((a) => ({ name: a.name, adapter: a })))(
    "$name alone has no notice",
    ({ adapter }) => {
      const alone: ChosenHarnesses = {
        kind: "chosen",
        harnesses: [{ adapter, roots: [], basis: { kind: "config" } }],
      };
      expect(firstHarnessUntilMergedScan(alone, []).notice).toBeUndefined();
    },
  );
});
