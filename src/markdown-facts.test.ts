/** The facts read from documents, over a folder on disk: the detector walks it. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { excludeSet } from "./exclude.js";
import { diskView } from "./host/disk-view.io.js";
import { repoFacts } from "./repo-facts.js";
import type { RepoSource } from "./repo-source.js";
import { repoSource } from "./testing/repo-source.test-support.js";

const FILES = {
  "README.md": '[a](docs/a.md)\n\n```ts\nfile("no-such.md");\n```\n',
  "docs/a.md": "# A\n",
  "docs/b.md": "# B\n",
  "old/c.md": '```ts\nfile("gone.md");\n```\n',
  "package.json": '{"scripts":{"build":"tsc","test":"vitest"}}',
};
let dir = "";
beforeAll(() => {
  dir = makeTmpDir("markdown-facts");
  Object.entries(FILES).forEach(([path, text]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  });
});
afterAll(() => {
  cleanupTmpDir(dir);
});
const facts = (over: Partial<RepoSource> = {}) =>
  repoFacts(
    repoSource(
      {},
      { view: diskView(dir), excludes: excludeSet(dir, ["old"]), ...over },
    ),
  );

describe("docs", () => {
  it("is off where the config names no folder", () => {
    expect(facts().docs()).toEqual({ kind: "off" });
  });

  it("gives the documents nothing points at, and how many were read", () => {
    expect(facts({ docs: {} }).docs()).toEqual({
      kind: "read",
      unreferenced: ["docs/b.md"],
      total: 2,
      include: ["docs/**/*.md"],
    });
    const docs = { include: ["old/**/*.md"] };
    expect(facts({ docs }).docs()).toMatchObject({ total: 0 });
  });
});

describe("scripts", () => {
  it("gives the share a spec names, and none for a package.json that does not parse", async () => {
    expect(await facts().scripts()).toEqual({ percent: 0 });
    const broken = makeTmpDir("broken-package");
    writeFileSync(join(broken, "package.json"), "{");
    const at = { view: diskView(broken), excludes: excludeSet(broken, []) };
    expect(await facts(at).scripts()).toHaveProperty("unreadable");
    cleanupTmpDir(broken);
  });
});
