/** Which hook registrations of a repository a harness runs, and which are hidden. */
import { describe, expect, test } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import { thirdHarness } from "./third-harness.test-support.js";
import type { PluginLayout } from "./core/layout.js";
import { mapView } from "./core/map-view.js";
import type { HookBlock } from "./core/hook-normalize.js";
import { settingsCodecs } from "./core/settings-codec.js";
import {
  hookBlocksOf,
  hookFilePaths,
  hookSourceOf,
  manifestNameIn,
} from "./hook-blocks.js";
import { committedSettings } from "./testing/layout-files.test-support.js";

type Files = Readonly<Record<string, string>>;

const sourceOf = (files: Files) => hookSourceOf(mapView(files, "/repo"));
const block = (command: string) => ({
  PreToolUse: [{ hooks: [{ type: "command", command }] }],
});
const settingsWith = (layout: PluginLayout, command: string): Files => ({
  [committedSettings(layout).path]: committedSettings(layout).codec.render({
    hooks: block(command),
  }),
});

const hookFile = (command: string) => JSON.stringify({ hooks: block(command) });
const filesOf = (blocks: readonly HookBlock[]) => blocks.map((b) => b.file);

describe.each(ADAPTERS)("$name", ({ layout }) => {
  test("the project settings alone are what a session runs", () => {
    const { path } = committedSettings(layout);
    const files = settingsWith(layout, "from-settings");
    expect(hookBlocksOf(sourceOf(files), layout)).toEqual({
      loaded: [{ origin: "loaded", file: path, hooks: block("from-settings") }],
      shadowed: [],
    });
  });

  test("no file, no blocks", () => {
    expect(hookBlocksOf(sourceOf({}), layout)).toEqual({
      loaded: [],
      shadowed: [],
    });
  });
});

const WITH_HOOKS = ADAPTERS.flatMap(({ name, layout }) =>
  (layout.hookFiles ?? []).flatMap((entry) =>
    entry.kind === "file"
      ? [{ name, layout, path: entry.path, scope: entry.scope }]
      : [],
  ),
);

describe.each(WITH_HOOKS)("$name, $path", ({ layout, path, scope }) => {
  test("the hook file alone is what a session runs", () => {
    // Guards: a repository with a hook file and nothing else read as empty.
    const got = hookBlocksOf(sourceOf({ [path]: hookFile("own") }), layout);
    expect(filesOf(got.loaded)).toEqual([path]);
    expect(got.shadowed).toEqual([]);
  });

  test("beside the settings: a project's loads with them, a plugin's hides them", () => {
    const files = {
      ...settingsWith(layout, "from-settings"),
      [path]: hookFile("own"),
    };
    const settings = committedSettings(layout).path;
    const { loaded, shadowed } = hookBlocksOf(sourceOf(files), layout);
    // Guards: hooks a session runs left out of the scan, or ones it does not
    // run counted as if it did.
    expect([filesOf(loaded), filesOf(shadowed)]).toEqual(
      scope === "project" ? [[path, settings], []] : [[path], [settings]],
    );
  });

  test.each(["{ not json", "null", "[]"])(
    "a hook file holding %s declares nothing and does not throw",
    (text) => {
      // Guards: one broken file stopping the whole scan.
      expect(hookBlocksOf(sourceOf({ [path]: text }), layout).loaded).toEqual(
        [],
      );
    },
  );
});

const codec = settingsCodecs.json;
/** Nothing but instruction files, until a case adds a list. */
const bare: PluginLayout = {
  ...thirdHarness.layout,
  manifests: [],
  hookFiles: undefined,
  settings: undefined,
};

describe("the lists of a layout", () => {
  const folder = {
    kind: "folder",
    dir: "ci/hooks",
    suffix: ".json",
    scope: "project",
  } as const;

  test("every file of a hook folder, and every committed settings file, loads", () => {
    const layout: PluginLayout = {
      ...bare,
      hookFiles: [folder],
      settings: {
        repo: [
          { path: "a.json", codec },
          { path: "b.json", codec },
        ],
        local: [{ path: "a.local.json", codec }],
      },
    };
    const files = Object.fromEntries(
      [
        "ci/hooks/2.json",
        "ci/hooks/1.json",
        "a.json",
        "b.json",
        "a.local.json",
      ].map((path) => [path, hookFile(path)]),
    );
    // Guards: only the first file of a list being read; and a hook of one
    // machine reported as if the repository had it.
    expect(filesOf(hookBlocksOf(sourceOf(files), layout).loaded)).toEqual([
      "ci/hooks/1.json",
      "ci/hooks/2.json",
      "a.json",
      "b.json",
    ]);
  });

  test("a harness with no manifest and no settings has no hooks, and does not throw", () => {
    const files = { "a.json": hookFile("x") };
    expect(hookBlocksOf(sourceOf(files), bare)).toEqual({
      loaded: [],
      shadowed: [],
    });
    expect(manifestNameIn(sourceOf(files), bare)).toBeNull();
  });
});

describe("the manifests of a layout", () => {
  test("the first that is there is the one read", () => {
    const layout: PluginLayout = {
      ...bare,
      manifests: [
        { path: "a.json", codec },
        { path: "b.json", codec },
      ],
    };
    const named = (name: string) => JSON.stringify({ name });
    const nameIn = (files: Files) => manifestNameIn(sourceOf(files), layout);
    expect(nameIn({ "b.json": named("b") })).toBe("b");
    expect(nameIn({ "a.json": named("a"), "b.json": named("b") })).toBe("a");
    expect(nameIn({ "a.json": "{ broken" })).toBeNull();
  });
});

describe("hookFilePaths", () => {
  const source = sourceOf({
    "ci/hooks/a.json": "{}",
    "ci/hooks/b.json": "{}",
    "ci/hooks/README.md": "",
    "ci/file": "",
  });
  const folder = (dir: string) =>
    ({ kind: "folder", dir, suffix: ".json", scope: "project" }) as const;

  test("a folder stands for every hook file in it", () => {
    // Guards: only the first file of a hook folder being read.
    expect(hookFilePaths(source, folder("ci/hooks"))).toEqual([
      "ci/hooks/a.json",
      "ci/hooks/b.json",
    ]);
  });

  test("a folder that is not there, or is a file, holds none", () => {
    expect(hookFilePaths(source, folder("ci/none"))).toEqual([]);
    expect(hookFilePaths(source, folder("ci/file"))).toEqual([]);
  });

  test("a file stands for itself", () => {
    expect(
      hookFilePaths(source, { kind: "file", path: "h.json", scope: "plugin" }),
    ).toEqual(["h.json"]);
  });
});
