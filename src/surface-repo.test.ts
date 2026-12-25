import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { diskView } from "./host/disk-view.io.js";
import { repoOf } from "./surface-repo.js";
import { repoOnDisk } from "./testing/shared-repo.test-support.js";

const outer = repoOnDisk({
  files: { "secret.json": "{}", "far/x.json": "{}", "repo/.odd/a.json": "{}" },
  links: {
    "repo/.odd/out.json": "secret.json",
    "repo/.odd/up": "repo",
    "repo/.odd/far": "far",
    "repo/.odd/b.json": "repo/.odd/a.json",
  },
});
afterAll(() => {
  rmSync(outer, { recursive: true, force: true });
});

describe("what an adapter's own source may read", () => {
  const repo = repoOf({ view: diskView(join(outer, "repo")) });

  // Guards: an adapter reading a file the scanned repository does not hold.
  it.each([".odd/out.json", "../secret.json", ".odd/far/x.json"])(
    "%s is absent: it is outside the repository",
    (path) => {
      expect(repo.read(path)).toBeNull();
    },
  );

  // Guards: a link back up walked for ever.
  it("lists a folder without what links lead out to, or back up", () => {
    expect(repo.files(".odd")).toEqual([".odd/a.json", ".odd/b.json"]);
    expect(repo.files("..")).toEqual([]);
  });
});
