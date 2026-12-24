/** Each harness weighs its own instruction file, in its own unit. */
import { describe, expect, it } from "vitest";

import { measuredPerHarness } from "./always-loaded-measure.js";
import { mapNonEmpty } from "./core/harness-evidence.js";
import { mapView } from "./core/map-view.js";
import { withoutRoots } from "./harness-selection.js";
import { readerOf, THREE } from "./third-harness.test-support.js";

const FILES = { "CLAUDE.md": "short\n", "AGENTS.md": `${"é".repeat(40)}\n` };

describe("measuredPerHarness", () => {
  const measured = measuredPerHarness(
    (dir) => mapView(FILES, dir),
    mapNonEmpty(THREE, withoutRoots),
    [
      { at: ".", abs: "/r" },
      { at: "pkg", abs: "/r/pkg" },
    ],
  );

  it("is every harness, in the order given, over every bundle", () => {
    expect(measured.map((h) => h.harness)).toEqual(THREE.map((a) => a.name));
    for (const h of measured)
      expect(h.measured.map(([at]) => at)).toEqual([".", "pkg"]);
  });

  it("weighs the file that harness reads", () => {
    const weights = measured.map((h) => h.measured.at(0)?.[1]?.committedTotal);
    // Guards: one harness's size recorded as another's.
    expect(weights.map((w) => (w ?? 0) > 40)).toEqual(
      THREE.map((a) => a.name !== readerOf("CLAUDE.md").name),
    );
  });
});
