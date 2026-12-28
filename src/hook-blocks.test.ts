/** Which hook registrations of a repository a harness runs, and for whom. */
import { describe, expect, test } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import { thirdHarness } from "./third-harness.test-support.js";
import type { PluginLayout } from "./core/layout.js";
import { mapView } from "./core/map-view.js";
import type { HookBlock } from "./core/hook-normalize.js";
import { settingsCodecs } from "./core/settings-codec.js";
import { hookBlocksOf, hookFilePaths, manifestNameIn } from "./hook-blocks.js";
import { committedSettings } from "./testing/layout-files.test-support.js";

type Files = Readonly<Record<string, string>>;

const viewOf = (files: Files) => mapView(files, "/repo");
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
    expect(hookBlocksOf(viewOf(files), { layout })).toEqual({
      loaded: [
        {
          declaredBy: "project",
          file: path,
          hooks: block("from-settings"),
        },
      ],
      notLoaded: [],
    });
  });

  test("no file, no blocks", () => {
    expect(hookBlocksOf(viewOf({}), { layout })).toEqual({
      loaded: [],
      notLoaded: [],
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
  /** A hook file of a plugin runs only where the repository is one. */
  const claim: Files =
    scope === "plugin" ? { [layout.manifests[0]?.path ?? ""]: "{}" } : {};

  test("the hook file alone is what a session runs", () => {
    // Guards: a repository with a hook file and nothing else read as empty.
    const got = hookBlocksOf(viewOf({ ...claim, [path]: hookFile("own") }), {
      layout,
    });
    expect(filesOf(got.loaded)).toEqual([path]);
  });

  test("beside the settings, both are read, each as its own session's", () => {
    const files = {
      ...claim,
      ...settingsWith(layout, "from-settings"),
      [path]: hookFile("own"),
    };
    const { loaded, notLoaded } = hookBlocksOf(viewOf(files), { layout });
    // Guards (#1566): the hooks of one session left out because of the other's.
    expect(loaded.map((b) => [b.file, b.declaredBy])).toEqual([
      [path, scope],
      [committedSettings(layout).path, "project"],
    ]);
    expect(notLoaded).toEqual([]);
  });

  test.each(["{ not json", "null", "[]"])(
    "a hook file holding %s declares nothing and does not throw",
    (text) => {
      // Guards: one broken file stopping the whole scan.
      expect(hookBlocksOf(viewOf({ [path]: text }), { layout }).loaded).toEqual(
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
    expect(filesOf(hookBlocksOf(viewOf(files), { layout }).loaded)).toEqual([
      "ci/hooks/1.json",
      "ci/hooks/2.json",
      "a.json",
      "b.json",
    ]);
  });

  test("a harness with no manifest and no settings has no hooks, and does not throw", () => {
    const files = { "a.json": hookFile("x") };
    expect(hookBlocksOf(viewOf(files), { layout: bare })).toEqual({
      loaded: [],
      notLoaded: [],
    });
    expect(manifestNameIn(viewOf(files), bare)).toBeNull();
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
    const nameIn = (files: Files) => manifestNameIn(viewOf(files), layout);
    expect(nameIn({ "b.json": named("b") })).toBe("b");
    expect(nameIn({ "a.json": named("a"), "b.json": named("b") })).toBe("a");
    expect(nameIn({ "a.json": "{ broken" })).toBeNull();
  });
});

describe("hookFilePaths", () => {
  const view = viewOf({
    "ci/hooks/a.json": "{}",
    "ci/hooks/b.json": "{}",
    "ci/hooks/README.md": "",
    "ci/file": "",
  });
  const folder = (dir: string) =>
    ({ kind: "folder", dir, suffix: ".json", scope: "project" }) as const;

  test("a folder stands for every hook file in it", () => {
    // Guards: only the first file of a hook folder being read.
    expect(hookFilePaths(view, folder("ci/hooks"))).toEqual([
      "ci/hooks/a.json",
      "ci/hooks/b.json",
    ]);
  });

  test("a folder that is not there, or is a file, holds none", () => {
    expect(hookFilePaths(view, folder("ci/none"))).toEqual([]);
    expect(hookFilePaths(view, folder("ci/file"))).toEqual([]);
  });

  test("a file stands for itself", () => {
    expect(
      hookFilePaths(view, { kind: "file", path: "h.json", scope: "plugin" }),
    ).toEqual(["h.json"]);
  });
});
