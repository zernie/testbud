/**
 * The override file Codex loads in place of its main one is in the count `audit` prints
 * of the files it checked, through the built CLI on a real disk. The cases every
 * harness shares are in `src/cli-skipped-files.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { runCliInProcess } from "../../host/cli-in-process.io.js";
import { codexAdapter } from "./adapter.js";

const FILES: Readonly<Record<string, string>> = {
  "AGENTS.override.md": "# Rules\n\nBe brief.\n",
};
const Audit = Schema.fromJsonString(
  Schema.Struct({ coverage: Schema.Struct({ checked: Schema.Number }) }),
);

let dir = "";
beforeEach(() => {
  dir = makeTmpDir("checked");
});
afterEach(() => {
  cleanupTmpDir(dir);
});

const write = (rel: string, text: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};

it("counts every instruction file it loads as checked", async () => {
  write(
    ".testbudrc.json",
    JSON.stringify({ harnesses: { [codexAdapter.name]: {} } }),
  );
  Object.entries(FILES).forEach(([path, text]) => {
    write(path, text);
  });
  const { stdout } = await runCliInProcess(["audit", "--json"], { cwd: dir });
  // Guards: a file the audit read and graded missing from the count.
  expect(Schema.decodeUnknownSync(Audit)(stdout).coverage.checked).toBe(
    Object.keys(FILES).length,
  );
});
