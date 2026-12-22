/** The real machine behind a harness-test world (`./world-host.io.ts`). */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { makeTmpDir } from "../core/tmp-root.js";
import { worldHost } from "./world-host.io.js";

it("a binary that does not start has no version", () => {
  // Guards: a missing agent reads as unparsable ("") and is refused, never a
  // crash on an absent stdout.
  expect(worldHost.agentVersion(join(makeTmpDir("no-bin"), "nope"))).toBe("");
});

it("removing a run directory takes its contents, and twice is safe", () => {
  const dir = worldHost.runDir();
  worldHost.writeFile(join(dir, "a", "b.txt"), "x");
  worldHost.remove(dir);
  // Guards: a finished run leaves no copy of the project behind.
  expect(existsSync(dir)).toBe(false);
  worldHost.remove(dir);
});
