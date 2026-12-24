/**
 * Each instruction file Claude Code loads (nested, imported, local) is in the count `audit` prints
 * of the files it checked, through the built CLI on a real disk. The cases every
 * harness shares are in `src/cli-skipped-files.test.ts`.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { runCliInProcess } from "../../host/cli-in-process.io.js";
import { claudeCodeAdapter } from "./adapter.js";

const FILES: Readonly<Record<string, string>> = {
  ".claude/CLAUDE.md": "# Rules\n\nSee @docs/style.md.\n",
  ".claude/docs/style.md": "# Style\n\nBe brief.\n",
  "CLAUDE.local.md": "# Mine\n\nBe loud.\n",
};
const STYLE = "---\nname: terse\ndescription: Short.\n---\n\nBe brief.\n";
const Audit = Schema.fromJsonString(
  Schema.Struct({
    coverage: Schema.Struct({
      checked: Schema.Number,
      skipped: Schema.Array(Schema.Unknown),
    }),
  }),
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
    JSON.stringify({ harnesses: { [claudeCodeAdapter.name]: {} } }),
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

it("does not count a folder's file that another one there shadows", async () => {
  Object.entries({
    ".testbudrc.json": JSON.stringify({
      harnesses: { [claudeCodeAdapter.name]: {} },
    }),
    "CLAUDE.md": "# Rules\n",
    "pkg/CLAUDE.md": "# Rules here\n",
    "pkg/AGENTS.md": "# Never read\n",
  }).forEach(([path, text]) => {
    write(path, text);
  });
  const { stdout } = await runCliInProcess(["audit", "--json"], { cwd: dir });
  // Guards: a file the harness never loads reported as covered.
  expect(Schema.decodeUnknownSync(Audit)(stdout).coverage.checked).toBe(2);
});

it("does not call a file its main one imports skipped", async () => {
  Object.entries({
    ".testbudrc.json": JSON.stringify({
      harnesses: { [claudeCodeAdapter.name]: {} },
    }),
    // eslint-disable-next-line local/no-harness-names -- the tool, by the name a user knows it under: no adapter for it is registered.
    "CLAUDE.md": "# Rules\n\n@.github/copilot-instructions.md\n",
    // eslint-disable-next-line local/no-harness-names -- the tool, by the name a user knows it under: no adapter for it is registered.
    ".github/copilot-instructions.md": "# Shared\n\nBe brief.\n",
  }).forEach(([path, text]) => {
    write(path, text);
  });
  const { stdout } = await runCliInProcess(["audit", "--json"], { cwd: dir });
  // Guards: one file counted on both sides.
  expect(Schema.decodeUnknownSync(Audit)(stdout).coverage).toEqual({
    checked: 2,
    skipped: [],
  });
});

// Guards: a kind of file the audit reads and checks left out of the count.
it.each([
  ["an output style", ".claude/output-styles/terse.md", STYLE],
  [
    "a style that waives its test",
    ".claude/output-styles/terse.md",
    `${STYLE}\n<!-- testbud:ignore-test -->\n`,
  ],
  ["a rules file", ".claude/rules/api.md", "# API\n\nBe brief.\n"],
  ["settings that register no hook", ".claude/settings.json", "{}"],
  ["a plugin manifest", ".claude-plugin/plugin.json", '{"name":"p"}'],
  ["an MCP file", ".mcp.json", '{"mcpServers":{}}'],
])("counts %s", async (_kind, path, text) => {
  write(
    ".testbudrc.json",
    JSON.stringify({ harnesses: { [claudeCodeAdapter.name]: {} } }),
  );
  write(path, text);
  const { stdout } = await runCliInProcess(["audit", "--json"], { cwd: dir });
  expect(Schema.decodeUnknownSync(Audit)(stdout).coverage).toEqual({
    checked: 1,
    skipped: [],
  });
});

it("counts a file two of its paths lead to once", async () => {
  write(
    ".testbudrc.json",
    JSON.stringify({ harnesses: { [claudeCodeAdapter.name]: {} } }),
  );
  write("CLAUDE.md", "# Rules\n\nBe brief.\n");
  mkdirSync(join(dir, ".claude"));
  symlinkSync("../CLAUDE.md", join(dir, ".claude/CLAUDE.md"));
  const { stdout } = await runCliInProcess(["audit", "--json"], { cwd: dir });
  // Guards: `audit` counting a linked file twice where `lint` counts it once.
  expect(Schema.decodeUnknownSync(Audit)(stdout).coverage.checked).toBe(1);
});
