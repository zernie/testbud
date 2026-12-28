/** The one writer of a declared file (`./write-text.io.ts`). */
import { accessSync, chmodSync, constants, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { makeTmpDir } from "../core/tmp-root.js";
import { writeText } from "./write-text.io.js";

const starts = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

it("a new script can start, and other text cannot", () => {
  const dir = makeTmpDir("write-text");
  const script = join(dir, "hooks", "block.sh");
  const notes = join(dir, "notes.md");
  writeText(script, "#!/bin/sh\nexit 2\n");
  writeText(notes, "see #!/bin/sh\n");
  // Guards: a hook written by a test starts, instead of failing with "Permission denied".
  expect(starts(script)).toBe(true);
  // Guards: only a script gets the execute bit.
  expect(starts(notes)).toBe(false);
});

it("a file already there keeps its mode", () => {
  const path = join(makeTmpDir("write-text"), "block.sh");
  writeText(path, "#!/bin/sh\nexit 0\n");
  chmodSync(path, 0o644);
  writeText(path, "#!/bin/sh\nexit 2\n");
  // Guards: an overlay never hides that the project's own script cannot start.
  expect(starts(path)).toBe(false);
  expect(readFileSync(path, "utf8")).toContain("exit 2");
});
