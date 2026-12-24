/** Whichever harness lists a directory's plugins, the listing is found. */
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { mapNonEmpty } from "./core/harness-evidence.js";
import { mapView } from "./core/map-view.js";
import { withoutRoots } from "./harness-selection.js";
import { listedPlugins } from "./listed-plugins.js";
import { readerOf, THREE } from "./third-harness.test-support.js";

const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");
const three = mapNonEmpty(THREE, withoutRoots);

const listingOf = ({ layout }: HarnessAdapter): string =>
  layout.marketplacePath ??
  join(dirname(layout.manifestPath), "marketplace.json");

/** `a`'s listing of these plugin sources. */
const lists = (a: HarnessAdapter, ...sources: readonly unknown[]) => ({
  [listingOf(a)]: JSON.stringify({
    name: `of-${a.name}`,
    plugins: sources.map((source) => ({ name: "p", source })),
  }),
});
const VENDORED = { "one/README.md": "x", "two/README.md": "x" };
const found = (files: Readonly<Record<string, string>>) =>
  listedPlugins(mapView({ ...VENDORED, ...files }, "/m"), three);

describe("listedPlugins", () => {
  it.each([md, agents].map((a) => ({ name: a.name, a })))(
    "a listing only $name has is found, and is that harness's",
    ({ a }) => {
      const got = found(lists(a, "./one"));
      expect(got?.listedBy?.name).toBe(a.name);
      expect(got?.market.onDisk).toHaveLength(1);
    },
  );

  it("listings of two harnesses are one market, each directory once, nobody's alone", () => {
    const got = found({
      ...lists(md, "./one", "./two"),
      ...lists(agents, "./one"),
    });
    expect(got?.market.onDisk).toHaveLength(2);
    expect(got?.listedBy).toBeUndefined();
  });

  it("a listing with nothing here does not contest one that has", () => {
    const got = found({
      ...lists(md, { source: "url", url: "https://example.com" }),
      ...lists(agents, "./one"),
    });
    expect(got?.listedBy?.name).toBe(agents.name);
  });

  it("no listing is no marketplace", () => {
    expect(found({})).toBeNull();
  });
});
