/** The world the instruction check reads (`./text-files.io.ts`), on a real folder. */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

import { makeTmpDir } from "../core/tmp-root.js";
import { textFilesUnder } from "./text-files.io.js";

it("lists every file with its text, and leaves out git, installs, links and the text of a big file", () => {
  const root = makeTmpDir("text-files");
  const files = {
    "A.md": "root",
    "docs/B.md": "nested",
    ".git/HEAD": "ref",
    "pkg/node_modules/x/C.md": "installed",
    "big.txt": "x".repeat(256 * 1024 + 1),
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  symlinkSync(join(root, "docs"), join(root, "linked"));
  // Guards: a file the run could load is never missing from the world, and a
  // big one is listed without its text rather than dropped.
  expect(textFilesUnder(root)).toEqual({
    "A.md": "root",
    "docs/B.md": "nested",
    "big.txt": "",
  });
});
