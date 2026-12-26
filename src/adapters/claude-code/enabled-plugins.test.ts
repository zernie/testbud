/** Which plugins a settings file switches on, and where it says each is from. */
import { describe, expect, it } from "vitest";

import { claudeCodeLayout } from "./layout.js";

const FILE = ".claude/settings.json";
const enabledIn = (settings: unknown) =>
  claudeCodeLayout.experimental_enabledPlugins?.((path) =>
    path === FILE ? JSON.stringify(settings) : undefined,
  );
const from = (source: unknown) =>
  enabledIn({
    enabledPlugins: { "ty@shelf": true },
    extraKnownMarketplaces: { shelf: { source } },
  })?.map((p) => p.source);

describe("the plugins the settings switch on", () => {
  it("are the ones that are on, a list of versions included", () => {
    const enabled = enabledIn({
      enabledPlugins: { "a@m": true, "b@m": false, "c@m": ["1.0.0"] },
    });
    // Guards: a plugin that is switched off listed as one that is on.
    expect(enabled?.map((p) => p.id)).toEqual(["a@m", "c@m"]);
  });

  it("carry the plugin, its marketplace and the file that says so", () => {
    expect(enabledIn({ enabledPlugins: { "@org/kit@shelf": true } })).toEqual([
      {
        id: "@org/kit@shelf",
        plugin: "@org/kit",
        marketplace: "shelf",
        source: { kind: "not-said" },
        by: FILE,
      },
    ]);
  });

  it("carry an empty marketplace when the settings name none", () => {
    expect(enabledIn({ enabledPlugins: { kit: true } })?.[0]).toMatchObject({
      plugin: "kit",
      marketplace: "",
    });
  });

  it.each([
    { source: { source: "directory", path: ".agents" }, kind: "folder" },
    { source: { source: "file", path: "x/market.json" }, kind: "file" },
    { source: { source: "github", repo: "a/b" }, kind: "remote" },
    { source: { source: "directory" }, kind: "remote" },
    { source: "nonsense", kind: "remote" },
  ])("from $source are $kind", ({ source, kind }) => {
    // Guards: a marketplace on this disk taken for one that is not.
    expect(from(source)).toMatchObject([{ kind }]);
  });

  it.each([{}, { enabledPlugins: ["a@m"] }, []])("are none in %j", (it_) => {
    expect(enabledIn(it_)).toEqual([]);
  });
});
