/** The skills a session loads from a file map, as a listing rule reads them. */
import { sessionSkillFiles } from "../core/always-loaded.js";
import type { PluginLayout } from "../core/layout.js";
import { listedSkill, MARKDOWN } from "../core/markdown-surfaces.js";
import type { ListedSkill } from "../core/skill-listing.js";

export const listedIn = (
  layout: PluginLayout,
  files: Readonly<Record<string, string>>,
): readonly ListedSkill[] =>
  sessionSkillFiles(layout, files).map((f) =>
    listedSkill({ ...f, record: MARKDOWN.skill(f.text, {}) }),
  );
