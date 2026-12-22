/**
 * What a changed submodule or nested repository reaches: git lists it as one
 * path, never by the files in it. The P0 is a test skipped in silence.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, test } from "vitest";
import type { Reach } from "./test-reach.js";
import { DEFAULT_RUN_ALL_ON, selectTests } from "./test-selection.js";
import { cleanupTmpDir, git, initGitRepo, makeTmpDir } from "./test-utils.js";

const EMPTY: Reach = { imports: new Set(), effects: [], unresolved: [] };
const importing = (path: string): Reach => ({
  ...EMPTY,
  imports: new Set([path]),
});
const read = (path: string): Reach => ({
  ...EMPTY,
  effects: [{ path, prefix: false, call: "readFileSync" }],
});
/** A read whose path starts with `path` and whose end is unknown. */
const readFrom = (path: string): Reach => ({
  ...EMPTY,
  effects: [{ path, prefix: true, call: "readFileSync" }],
});

interface Case {
  readonly name: string;
  /** The changed tree. */
  readonly tree: string;
  readonly test?: string;
  readonly reach?: Reach;
  readonly runAllOn?: readonly string[];
  readonly by: string | undefined;
}

const IMPORTS: readonly Case[] = [
  {
    name: "an import from it",
    tree: "sub",
    reach: importing("sub/lib.mjs"),
    by: "import",
  },
  {
    name: "an import from a sibling",
    tree: "sub",
    reach: importing("sub2/lib.mjs"),
    by: undefined,
  },
  {
    name: "an import from a tree outside the cwd",
    tree: "../sub",
    reach: importing("../sub/lib.mjs"),
    by: "import",
  },
];
const READS: readonly Case[] = [
  {
    name: "a read in it",
    tree: "sub",
    reach: read("sub/a/b.json"),
    by: "reads",
  },
  {
    name: "a read of a folder above it",
    tree: "data/sub",
    reach: read("data"),
    by: "reads",
  },
  {
    name: "a read in a sibling",
    tree: "sub",
    reach: read("sub2/b.json"),
    by: undefined,
  },
  {
    name: "a read that starts in it",
    tree: "sub",
    reach: readFrom("sub/da"),
    by: "reads",
  },
  {
    name: "a read that can lead into it",
    tree: "sub",
    reach: readFrom("s"),
    by: "reads",
  },
];
const FOLDERS: readonly Case[] = [
  {
    name: "a test below its root",
    tree: "sub",
    test: "sub/t/y.harness.mjs",
    by: "folder",
  },
  {
    name: "a test at its root",
    tree: "sub",
    test: "sub/y.harness.mjs",
    by: "folder",
  },
  { name: "a test whose folder holds it", tree: "t/sub", by: "folder" },
  {
    name: "a test in a sibling",
    tree: "sub",
    test: "sub2/y.harness.mjs",
    by: undefined,
  },
  {
    name: "a test elsewhere, tree outside the cwd",
    tree: "../sub",
    by: undefined,
  },
  { name: "any test, when the tree is the cwd", tree: "", by: "folder" },
];
const RUN_ALL: readonly Case[] = [
  {
    name: "a run-all glob inside it",
    tree: "sub",
    runAllOn: ["sub/config/*.json"],
    by: "run-all",
  },
  {
    name: "a run-all glob elsewhere",
    tree: "sub",
    runAllOn: ["other/*.json"],
    by: undefined,
  },
  {
    name: "a run-all glob, when the tree is the cwd",
    tree: "",
    runAllOn: ["package.json"],
    by: "run-all",
  },
  {
    name: "the default run-all files",
    tree: "sub",
    runAllOn: DEFAULT_RUN_ALL_ON,
    by: undefined,
  },
];

// Guards: `sub` equals no file in `sub/`, so nothing that uses it ran (#1357).
describe("a changed tree reaches what is inside it", () => {
  test.each([...IMPORTS, ...READS, ...FOLDERS, ...RUN_ALL])(
    "$name → $by",
    (c) => {
      const s = selectTests({
        files: [c.test ?? "t/x.harness.mjs"],
        changed: [{ kind: "tree", path: c.tree }],
        runAllOn: c.runAllOn ?? [],
        reach: () => c.reach ?? EMPTY,
      });
      assert.equal(s.selected[0]?.reason.kind, c.by);
    },
  );
});

const CLI = resolve(import.meta.dirname, "..", "..", "dist", "cli.js");

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0)) cleanupTmpDir(dir);
});

function repoWith(files: Readonly<Record<string, string>>): string {
  const dir = makeTmpDir("changed-tree");
  cleanup.push(dir);
  initGitRepo(dir);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(resolve(join(dir, rel), ".."), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  git(dir, "add .");
  git(dir, "commit -m files");
  return dir;
}

// Guards: the report itself: "0 of 1 selected", exit 0, after a bump (#1357).
test("testbud test --changed runs the test that imports from a bumped submodule", () => {
  const lib = repoWith({ "lib.mjs": "export const n = 1;\n" });
  const dir = repoWith({
    "top/u.harness.mjs": 'import "../sub/lib.mjs";\n',
    "other/o.harness.mjs": "export {};\n",
  });
  git(dir, `-c protocol.file.allow=always submodule add -q ${lib} sub`);
  git(dir, "commit -m submodule");
  writeFileSync(join(dir, "sub", "lib.mjs"), "export const n = 2;\n");
  git(
    join(dir, "sub"),
    "-c user.name=t -c user.email=t@t.test commit -am bump",
  );
  git(dir, "commit -am bump");
  const r = spawnSync("node", [CLI, "test", "--changed=HEAD~1"], {
    cwd: dir,
    encoding: "utf-8",
    timeout: 60_000,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /top\/u\.harness\.mjs — import: sub \(/);
  assert.match(r.stdout, /Selected 1 of 2 test file\(s\); 1 skipped/);
});
