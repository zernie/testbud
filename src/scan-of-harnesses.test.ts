/** Where a harness's declared roots apply, and which of them it cannot read. */
import { expect, it } from "vitest";

import { sharedSuite } from "./testing/harnesses.test-support.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { DeclaredHarness } from "./harness-selection.js";
import { badRootsOf, declaredAt, harnessToScan } from "./scan-of-harnesses.js";

sharedSuite("declared roots", (adapter) => {
  const declared: NonEmpty<DeclaredHarness> = [{ adapter, roots: [".extra"] }];

  it("apply where the config is, and nowhere else", () => {
    // Guards: a nested bundle read with roots written for its parent.
    expect(declaredAt(declared, { target: "/r", config: "/r" })).toEqual(
      declared,
    );
    expect(declaredAt(declared, { target: "/r/p", config: "/r" })).toEqual([
      { adapter, roots: [] },
    ]);
  });

  it("are refused by name when nothing is read under them", () => {
    const bad = badRootsOf(declared, () => false);
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain(".extra");
    expect(bad[0]).toContain(adapter.name);
    expect(badRootsOf(declared, () => true)).toEqual([]);
  });

  it("reach the scan with the harness's own readers", () => {
    const scan = harnessToScan(declared[0], () => undefined);
    expect(scan.layout).toBe(adapter.layout);
    expect(scan.dialect).toBe(adapter.dialect);
    expect(scan.roots).toEqual([".extra"]);
  });
});
