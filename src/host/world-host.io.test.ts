/** The real machine behind a harness-test world (`./world-host.io.ts`). */
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { makeTmpDir } from "../core/tmp-root.js";
import { worldHost } from "./world-host.io.js";

it("a binary that is not there is not installed", () => {
  const missing = { kind: "not-installed" };
  expect(worldHost.agentVersion(join(makeTmpDir("no-bin"), "nope"))).toEqual(
    missing,
  );
  expect(worldHost.agentVersion("testbud-no-such-agent")).toEqual(missing);
});

it.each([
  ["no execute bit", "#!/bin/sh\necho 1.0.0\n", 0o644],
  ["a missing interpreter", "#!/no/such/interpreter\n", 0o755],
  ["a crash", "#!/bin/sh\nexit 3\n", 0o755],
])("a binary broken by %s printed nothing", (_how, text, mode) => {
  const bin = join(makeTmpDir("broken-bin"), "agent");
  writeFileSync(bin, text);
  chmodSync(bin, mode);
  // Guards: a broken install is never read as "not installed", which skips.
  expect(worldHost.agentVersion(bin)).toEqual({ kind: "printed", text: "" });
});

it("removing a run directory takes its contents, and twice is safe", () => {
  const dir = worldHost.runDir();
  worldHost.writeFile(join(dir, "a", "b.txt"), "x");
  worldHost.remove(dir);
  // Guards: a finished run leaves no copy of the project behind.
  expect(existsSync(dir)).toBe(false);
  worldHost.remove(dir);
});
