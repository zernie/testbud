/** What a test needs from a layout's lists, failing where the harness has none. */
import type { ConfigFile } from "../core/layout-files.js";
import type { PluginLayout } from "../core/layout.js";
import { projectHome, settingsTarget } from "../core/layout-lists.js";

/** The committed settings file testbud writes for a harness: its path and codec. */
export function committedSettings(
  layout: Pick<PluginLayout, "name" | "settings">,
): ConfigFile {
  const target = settingsTarget(layout);
  if (target === undefined)
    throw new Error(`${layout.name} declares no settings file`);
  return target;
}

/** The folder a project of this harness keeps its skills, subagents or output styles in. */
export function projectFolder(
  layout: PluginLayout,
  kind: "skill" | "agent" | "output-style",
): string {
  const home = projectHome(layout, kind);
  if (home === null)
    throw new Error(`${layout.name} has no project ${kind} folder`);
  return home;
}
