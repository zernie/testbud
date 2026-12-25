/** Which hook registrations of a repository a harness runs, and which are hidden. */
import { describe, expect, test } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import type { PluginLayout } from "./core/layout.js";
import { mapView } from "./core/map-view.js";
import { hookBlocksOf, hookFilePaths, hookSourceOf } from "./hook-blocks.js";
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

const WITH_HOOKS = ADAPTERS.flatMap(({ name, layout }) =>
  layout.hooksConventionPath === undefined
    ? []
    : [{ name, layout, hookFile: layout.hooksConventionPath }],
);

describe.each(WITH_HOOKS)("$name", ({ layout, hookFile }) => {
  test("the project settings alone are what a session runs", () => {
    const files = settingsWith(layout, "from-settings");
    expect(hookBlocksOf(sourceOf(files), layout)).toEqual({
      loaded: [
        {
          origin: "loaded",
          file: committedSettings(layout).path,
          hooks: block("from-settings"),
        },
      ],
      shadowed: [],
    });
  });

  test("the hook file alone is what a session runs", () => {
    const files = { [hookFile]: JSON.stringify({ hooks: block("own") }) };
    const { loaded, shadowed } = hookBlocksOf(sourceOf(files), layout);
    expect(loaded.map((b) => b.file)).toEqual([hookFile]);
    expect(shadowed).toEqual([]);
  });

  test.each(["{ not json", "null", "[]"])(
    "a hook file holding %s declares nothing and does not throw",
    (text) => {
      // Guards: one broken file stopping the whole scan.
      expect(
        hookBlocksOf(sourceOf({ [hookFile]: text }), layout).loaded,
      ).toEqual([]);
    },
  );

  test("no file, no blocks", () => {
    expect(hookBlocksOf(sourceOf({}), layout)).toEqual({
      loaded: [],
      shadowed: [],
    });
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
