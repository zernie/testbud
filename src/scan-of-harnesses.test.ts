/** Where a harness's declared roots apply, and which of them it cannot read. */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

import { sharedSuite } from "./testing/harnesses.test-support.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { DeclaredHarness } from "./harness-selection.js";
import { mapView } from "./core/map-view.js";
import { declaredRootDirs } from "./core/surface-discovery.js";
import { diskView } from "./host/disk-view.io.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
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
    const bad = badRootsOf(declared, mapView({}, "/r"));
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain(".extra");
    expect(bad[0]).toContain(adapter.name);
  });

  it("are accepted when a linked folder there is one the scan follows", () => {
    // Guards: `.extra/skills -> ../shared` refused although every skill in it is read.
    const repo = makeTmpDir("linked-root");
    const [dir = ""] = declaredRootDirs(adapter.layout, [".extra"]);
    const link = join(repo, dir);
    mkdirSync(join(repo, "shared", "one"), { recursive: true });
    writeFileSync(join(repo, "shared", "one", "SKILL.md"), "# one\n");
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join(repo, "shared"), link);
    const linked = badRootsOf(declared, diskView(repo));
    rmSync(link);
    // Guards: a link the scan refuses (it leads back over the repository) passing as read.
    symlinkSync(repo, link);
    const looping = badRootsOf(declared, diskView(repo));
    cleanupTmpDir(repo);
    expect(linked).toEqual([]);
    expect(looping).toHaveLength(1);
  });

  it("reach the scan with the harness's own readers", () => {
    const scan = harnessToScan(declared[0], () => undefined);
    expect(scan.layout).toBe(adapter.layout);
    expect(scan.dialect).toBe(adapter.dialect);
    expect(scan.roots).toEqual([".extra"]);
  });
});
