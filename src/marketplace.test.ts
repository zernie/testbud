/**
 * A plugin marketplace read through a view: members vendored on disk against
 * external ones, aliases of one directory counted once, and `null` for a
 * directory that is not a marketplace. Fixtures are real temporary directories.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { ADAPTERS } from "./adapter-registry.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { mapView } from "./core/map-view.js";
import { diskView } from "./host/disk-view.io.js";
import {
  curatedMarketplace,
  expandMarketplace,
  inspectMarketplace,
} from "./marketplace.js";

function write(dir: string, rel: string, content: string): void {
  const abs = join(dir, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content);
}

const LISTING = "market.json";
const SECOND = "market/second.json";

/** Every harness, given listings of its own: a registered one may have none. */
const LISTED = ADAPTERS.map(({ name, layout }) => ({
  name,
  layout: { ...layout, marketplaces: [LISTING, SECOND] },
}));

for (const adapter of LISTED) {
  test(`${adapter.name}: expandMarketplace expands a marketplace root into member plugin dirs`, () => {
    const dir = makeTmpDir("scan-mp");
    write(
      dir,
      LISTING,
      JSON.stringify({
        name: "mp",
        plugins: [
          { name: "a", source: "./plugins/a" },
          { name: "b", source: "./plugins/b" },
          { name: "gone", source: "./plugins/gone" }, // dir doesn't exist → skipped
          { name: "ext", source: { source: "github", repo: "x/y" } }, // not on disk → skipped
        ],
      }),
    );
    write(dir, "plugins/a/skills/sa/SKILL.md", "---\nname: sa\n---\n# sa\n");
    write(dir, "plugins/b/skills/sb/SKILL.md", "---\nname: sb\n---\n# sb\n");
    const members = expandMarketplace(diskView(dir), adapter.layout);
    assert.ok(members);
    assert.equal(members.length, 2); // gone + ext skipped
    assert.ok(
      members.every((m) => m.endsWith("plugins/a") || m.endsWith("plugins/b")),
    );
    // a non-marketplace dir returns null
    assert.equal(
      expandMarketplace(diskView(join(dir, "plugins/a")), adapter.layout),
      null,
    );
    cleanupTmpDir(dir);
  });

  test(`${adapter.name}: inspectMarketplace classifies on-disk vs external + dedupes aliased dirs`, () => {
    const dir = makeTmpDir("scan-mp-inspect");
    write(
      dir,
      LISTING,
      JSON.stringify({
        name: "mp",
        plugins: [
          { name: "a", source: "./plugins/a" },
          // two more NAMES aliasing the same dir — must count once (the han shape)
          { name: "a-alias", source: "./plugins/a" },
          { name: "a-again", source: "./plugins/a" },
          { name: "ext1", source: { source: "url", url: "https://x/y.git" } },
          { name: "ext2", source: { source: "github", repo: "p/q" } },
          { name: "gone", source: "./plugins/gone" }, // string path, absent → external
        ],
      }),
    );
    write(dir, "plugins/a/skills/sa/SKILL.md", "---\nname: sa\n---\n# sa\n");
    const mp = inspectMarketplace(diskView(dir), adapter.layout);
    assert.ok(mp);
    assert.equal(mp.name, "mp");
    assert.equal(mp.total, 6);
    assert.equal(
      mp.onDisk.length,
      1,
      "three aliases of plugins/a dedupe to one",
    );
    assert.equal(mp.external, 3, "two url/github + one missing string path");
    // expandMarketplace delegates → also deduped
    assert.deepEqual(expandMarketplace(diskView(dir), adapter.layout), [
      ...mp.onDisk,
    ]);
    assert.equal(
      inspectMarketplace(diskView(join(dir, "plugins/a")), adapter.layout),
      null,
    ); // not a marketplace
    cleanupTmpDir(dir);
  });

  test(`${adapter.name}: inspectMarketplace reports a CURATED marketplace (all external, none on disk)`, () => {
    // obra/superpowers-marketplace, anthropics/claude-plugins-community shape.
    const dir = makeTmpDir("scan-mp-curated");
    write(
      dir,
      LISTING,
      JSON.stringify({
        name: "curated",
        plugins: [
          { name: "p1", source: { source: "url", url: "https://x/1.git" } },
          { name: "p2", source: { source: "url", url: "https://x/2.git" } },
        ],
      }),
    );
    const mp = inspectMarketplace(diskView(dir), adapter.layout);
    assert.ok(mp);
    assert.equal(mp.onDisk.length, 0);
    assert.equal(mp.external, 2);
    assert.equal(mp.total, 2);
    assert.deepEqual(expandMarketplace(diskView(dir), adapter.layout), []); // marketplace, but nothing on disk
    cleanupTmpDir(dir);
  });

  test(`${adapter.name}: a marketplace with no name is named after its directory`, () => {
    const dir = makeTmpDir("scan-mp-unnamed");
    write(
      dir,
      LISTING,
      JSON.stringify({ plugins: [{ name: "a", source: "./plugins/a" }] }),
    );
    write(dir, "plugins/a/skills/sa/SKILL.md", "---\nname: sa\n---\n# sa\n");
    const mp = inspectMarketplace(diskView(dir), adapter.layout);
    cleanupTmpDir(dir);
    // Guards: `name` is optional in marketplace.json; without it the marketplace is still read, named by its directory.
    assert.deepEqual([mp?.name, mp?.onDisk.length], [basename(dir), 1]);
  });

  test(`${adapter.name}: every listing the layout names is looked at, the first that is one wins`, () => {
    const listing = (name: string) =>
      JSON.stringify({ name, plugins: [{ name: "a", source: "./a" }] });
    const nameIn = (files: Readonly<Record<string, string>>) =>
      inspectMarketplace(mapView(files, "/m"), adapter.layout)?.name;
    // Guards: only the first path of the list being read.
    assert.equal(nameIn({ [SECOND]: listing("second") }), "second");
    assert.equal(
      nameIn({ [LISTING]: "{ broken", [SECOND]: listing("second") }),
      "second",
    );
    assert.equal(
      nameIn({ [LISTING]: listing("first"), [SECOND]: listing("second") }),
      "first",
    );
  });

  test(`${adapter.name}: a layout with no listing makes no directory a marketplace`, () => {
    const files = { [LISTING]: JSON.stringify({ name: "m", plugins: [] }) };
    const layout = { ...adapter.layout, marketplaces: undefined };
    // Guards: a path guessed for a harness that declares none.
    assert.equal(inspectMarketplace(mapView(files, "/m"), layout), null);
  });
}

test("a repository is a curated marketplace only when no harness's listing has a plugin here", () => {
  const listing = (name: string, source: unknown) =>
    JSON.stringify({ name, plugins: [{ name: "p", source }] });
  const remote = { source: "url", url: "https://example.com" };
  const layouts = [{ marketplaces: [LISTING] }, { marketplaces: [SECOND] }];
  const curated = (second: unknown) =>
    curatedMarketplace(
      mapView(
        {
          [LISTING]: listing("one", remote),
          [SECOND]: listing("two", second),
          "here/a.md": "x",
        },
        "/r",
      ),
      layouts,
    );
  assert.deepEqual(curated(remote), {
    name: "one, two",
    onDisk: [],
    external: 2,
    total: 2,
  });
  // Guards: "every plugin is elsewhere" said of a repository that holds one.
  assert.equal(curated("./here"), null);
  assert.equal(curatedMarketplace(mapView({}, "/r"), layouts), null);
});
