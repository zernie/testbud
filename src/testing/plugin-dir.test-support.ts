/**
 * A temporary folder that is a plugin, for the tests whose files sit in a
 * plugin's own folders (`skills/`, `agents/`). Without a manifest those are
 * ordinary folders, and nothing in them is graded.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { ADAPTERS } from "../adapter-registry.js";
import type { PluginLayout } from "../core/layout.js";
import { makeTmpDir } from "../core/test-utils.js";

/** The manifest of a plugin that says nothing but its name, by path. */
export const pluginManifest = (
  name: string,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    ADAPTERS.filter(({ layout }) => layout.experimental_load !== undefined)
      .flatMap(({ layout }) => layout.manifests)
      .map(({ path }) => [path, JSON.stringify({ name, version: "1.0.0" })]),
  );

export const PLUGIN_MANIFEST = pluginManifest("p");

/** Makes `dir` a plugin. */
export function asPlugin(dir: string): string {
  for (const [path, text] of Object.entries(PLUGIN_MANIFEST)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** The folder `dir`, made, and a plugin when `layout` tells plugins apart. */
export function fixtureDir(dir: string, layout: PluginLayout): string {
  mkdirSync(dir, { recursive: true });
  return layout.experimental_load === undefined ? dir : asPlugin(dir);
}

/** A new temporary folder, already a plugin. */
export const makePluginDir = (label = "plugin"): string =>
  asPlugin(makeTmpDir(label));
