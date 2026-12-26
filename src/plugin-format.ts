/**
 * What a plugin dir is, for the readers and writers that install one: the
 * folder its skills are in and the manifest that names it, from the layouts of
 * the registered harnesses that have plugins. A harness with no plugins of its
 * own still installs one (its eval driver copies the skills out), so the
 * harness a run drives does not decide how a plugin is read.
 */
import { ADAPTERS } from "./adapter-registry.js";
import { foldersOf } from "./core/layout-lists.js";
import type { ConfigFile } from "./core/layout-files.js";
import type { PluginLayout } from "./core/layout.js";

/** How one harness writes a plugin that carries skills. */
export interface PluginFormat {
  /** Where the plugin keeps its skills. */
  readonly skills: string;
  /** Every other folder the harness reads skills from, the plugin's first. */
  readonly otherSkills: readonly string[];
  readonly manifest: ConfigFile;
}

/** The plugin format of `layout`; none for a harness whose plugins carry no skills or no manifest. */
export function pluginFormatsOf(layout: PluginLayout): readonly PluginFormat[] {
  const folders = foldersOf(layout, "skill", "plugin");
  const skills = folders.at(0);
  const manifest = layout.manifests.at(0);
  if (skills === undefined || manifest === undefined) return [];
  const otherSkills = [
    ...folders.slice(1).map((folder) => folder.dir),
    ...projectSkillsOf(layout),
  ];
  return [{ skills: skills.dir, otherSkills, manifest }];
}

/** The formats of the registered harnesses, in registry order. */
export const pluginFormats = (): readonly PluginFormat[] =>
  ADAPTERS.flatMap((adapter) => pluginFormatsOf(adapter.layout));

/** The folders each registered harness reads a project's skills from, one list per harness. */
export const projectSkillFolders = (): readonly (readonly string[])[] =>
  ADAPTERS.map((adapter) => projectSkillsOf(adapter.layout));

/** The folders the harness of `layout` reads a project's skills from. */
export const projectSkillsOf = (layout: PluginLayout): readonly string[] =>
  foldersOf(layout, "skill", "project").map((folder) => folder.dir);

/** The format a package is written in: the first one a registered harness has. */
export function writtenFormat(formats: readonly PluginFormat[]): PluginFormat {
  const format = formats.at(0);
  if (format === undefined)
    throw new Error("no registered harness has plugins that carry skills");
  return format;
}
