/**
 * Asking an adapter what loads (`PluginLayout.experimental_load`): the one
 * place that does, for hooks, skills, agents and commands alike.
 */
import { isDefined, pickBy } from "remeda";

import type { FileView } from "./core/file-view.js";
import type { PluginLayout } from "./core/layout.js";
import type { LoadAnswer, LoadKind, SessionLoad } from "./core/load.js";
import type { SurfaceRepo } from "./core/surface-source.js";
import { pluginBy } from "./plugin-by.js";

/** The repository one harness is asked about. */
export interface AskedAt {
  readonly view: FileView;
  readonly layout: PluginLayout;
  readonly roots: readonly string[];
  readonly repo: SurfaceRepo;
}

/** A session with nothing in it. */
export const NOTHING: SessionLoad = {
  hooks: [],
  skills: [],
  agents: [],
  commands: [],
};

/** What the adapter says loads, or the default answer where it says nothing. */
export function answerOf(
  { view, layout, roots, repo }: AskedAt,
  kinds: readonly LoadKind[],
  listed: LoadAnswer,
): LoadAnswer {
  const load = layout.experimental_load;
  if (load === undefined) return listed;
  const by = pickBy({ pluginBy: pluginBy(view, layout) }, isDefined);
  return load({ repo, layout, roots, kinds, listed, ...by });
}
