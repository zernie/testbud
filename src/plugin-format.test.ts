/** What a plugin dir is, read from a layout: the skills folder and the manifest. */
import { expect, test } from "vitest";

import type { PluginLayout } from "./core/layout.js";
import { jsonSettingsCodec as codec } from "./core/settings-codec.js";
import { pluginFormatsOf, writtenFormat } from "./plugin-format.js";
import { thirdHarness } from "./third-harness.test-support.js";

const layout: PluginLayout = {
  ...thirdHarness.layout,
  surfaces: {
    skill: [
      { dir: ".one/abilities", scope: "project" },
      { dir: "abilities", scope: "plugin" },
      { dir: "more", scope: "plugin" },
    ],
  },
  manifests: [
    { path: "pack.json", codec },
    { path: "old.json", codec },
  ],
};

test("a plugin's folder is the first plugin one, its manifest the first listed", () => {
  // Guards: a folder or a manifest spelled in the installer, not read from the layout.
  expect(pluginFormatsOf(layout)).toEqual([
    {
      skills: "abilities",
      otherSkills: ["more", ".one/abilities"],
      manifest: { path: "pack.json", codec },
    },
  ]);
});

test("a harness whose plugins carry no manifest, or no skills, has no format", () => {
  expect(pluginFormatsOf({ ...layout, manifests: [] })).toEqual([]);
  expect(pluginFormatsOf({ ...layout, surfaces: {} })).toEqual([]);
  expect(() => writtenFormat([])).toThrow(/no registered harness has plugins/);
});
