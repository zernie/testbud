/**
 * The plugins a repository names, each found in it or named with the reason it
 * is not, whichever harness names them.
 */
import { mergeAll } from "remeda";
import { describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { mapView } from "./core/map-view.js";
import { namedPlugins } from "./plugin-setups.js";
import {
  enabling,
  MARKET,
  market,
  owning,
  SETTINGS,
  type Files,
} from "./testing/setup-files.test-support.js";
import { THREE } from "./third-harness.test-support.js";

const named = (files: Files) =>
  namedPlugins(mapView(files, "/r"), [owning.layout]);
const whyNot = (files: Files) => named(files).unresolved.map((u) => u.why);
const dirsOf = (files: Files) => named(files).found.map((m) => m.real);
const settings = (value: unknown): Files => ({
  [SETTINGS]: JSON.stringify(value),
});

describe("a listed plugin", () => {
  it("is the folder its path names", () => {
    const files = { ...market(MARKET, { p: "./one" }), "one/a.md": "x" };
    expect(named(files)).toEqual({
      found: [
        {
          abs: "/r/one",
          real: "/r/one",
          origin: { kind: "listed", by: MARKET },
          harness: owning.name,
        },
      ],
      unresolved: [],
    });
  });

  it.each([
    { path: "./gone", why: "folder-missing" },
    { path: "../sibling", why: "outside-repository" },
    { path: "~/plugin", why: "outside-repository" },
  ])("at $path is named with the reason: $why", ({ path, why }) => {
    // Guards: a plugin that is not here left out without a word.
    expect(whyNot(market(MARKET, { p: path }))).toEqual([why]);
  });

  it("kept in another repository is named as remote", () => {
    const remote = JSON.stringify({
      name: "m",
      plugins: [{ name: "p", source: { source: "github", repo: "a/b" } }],
    });
    expect(whyNot({ [MARKET]: remote })).toEqual(["remote-source"]);
  });
});

const FILES = { "kit/ty/a.md": "x" };

describe("a plugin the settings switch on", () => {
  it("is found through a marketplace in a folder", () => {
    const files = {
      ...FILES,
      ...enabling("ty@shelf", "kit"),
      ...market(`kit/${MARKET}`, { ty: "./ty" }),
    };
    expect(named(files).found).toMatchObject([
      { real: "/r/kit/ty", origin: { kind: "enabled", id: "ty@shelf" } },
    ]);
  });

  const byFile = (path: string): Files => ({
    ...settings({
      enabledPlugins: { "ty@shelf": true },
      extraKnownMarketplaces: { shelf: { source: { source: "file", path } } },
    }),
    ...FILES,
  });

  it.each([
    { path: `kit/${MARKET}`, source: "./ty" },
    { path: MARKET, source: "./kit/ty" },
    { path: "kit/market.json", source: "./ty" },
  ])("is found through the marketplace file $path", ({ path, source }) => {
    // Guards: a member's path read from the folder of the file in the usual
    // place, where a marketplace starts one level up.
    expect(
      dirsOf({ ...byFile(path), ...market(path, { ty: source }) }),
    ).toContain("/r/kit/ty");
  });

  it("is found by the name of the repository's own marketplace", () => {
    const files = {
      ...FILES,
      ...settings({ enabledPlugins: { "ty@shelf": true } }),
      ...market(MARKET, { ty: "./kit/ty" }),
    };
    expect(named(files).found.map((m) => m.origin.kind)).toEqual([
      "listed",
      "enabled",
    ]);
  });
});

describe("a plugin the settings switch on that is not here", () => {
  it.each([
    { id: "ty@shelf", files: {}, why: "folder-missing" },
    { id: "ty@shelf", files: FILES, why: "unknown-marketplace" },
    {
      id: "no@shelf",
      files: { ...FILES, ...market(`kit/${MARKET}`, { ty: "./ty" }) },
      why: "no-such-plugin",
    },
  ])("is named with the reason: $why", ({ id, files, why }) => {
    expect(whyNot({ ...files, ...enabling(id, "kit") })).toEqual([why]);
  });

  it("from a repository elsewhere is named as remote", () => {
    const files = settings({
      enabledPlugins: { "ty@far": true },
      extraKnownMarketplaces: {
        far: { source: { source: "github", repo: "a/b" } },
      },
    });
    expect(whyNot(files)).toEqual(["remote-source"]);
  });

  it("from a marketplace of another name is not this repository's", () => {
    const files = {
      ...settings({ enabledPlugins: { "ty@other": true } }),
      ...market(MARKET, { ty: "./kit/ty" }),
      ...FILES,
    };
    // Guards: a stranger's plugin taken for the one here of the same name.
    expect(whyNot(files)).toEqual(["unknown-marketplace"]);
  });
});

describe("listings of several harnesses", () => {
  const listingOf = ({ name }: HarnessAdapter): string =>
    `.${name}/market.json`;
  const layouts = THREE.map((a) => ({
    ...a.layout,
    marketplaces: [listingOf(a)],
  }));

  it.each(THREE)("$name's own listing is found, and is its own", (adapter) => {
    const files = {
      ...market(listingOf(adapter), { p: "./one" }),
      "one/a": "",
    };
    const { found } = namedPlugins(mapView(files, "/r"), layouts);
    expect(found.map((m) => m.harness)).toEqual([adapter.name]);
  });

  it("the same folder in each is one mention per harness", () => {
    const files = {
      ...mergeAll(THREE.map((a) => market(listingOf(a), { p: "./one" }))),
      "one/a": "",
    };
    const { found } = namedPlugins(mapView(files, "/r"), layouts);
    expect(found.map((m) => m.harness)).toEqual(THREE.map((a) => a.name));
  });
});

it("a repository that names no plugin has none", () => {
  expect(named({ "README.md": "x" })).toEqual({ found: [], unresolved: [] });
});
