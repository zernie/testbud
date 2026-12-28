/**
 * What outside a harness's own manifests says that a repository is a plugin:
 * the vendor-neutral `plugin.json`, or a marketplace in a folder above it.
 */
import { join } from "node:path";

import { agentPluginsManifest } from "./core/agent-plugins.js";
import type { FileView } from "./core/file-view.js";
import type { PluginLayout } from "./core/layout.js";
import { marketplaceAbove } from "./marketplace.js";

const textOf = (view: FileView, file: string): string | undefined => {
  const got = view.read(join(view.root, file));
  return got.kind === "text" ? got.text : undefined;
};

/** The file that says `view` is a plugin; `undefined` when none does. */
export const pluginBy = (
  view: FileView,
  layout: PluginLayout,
): string | undefined =>
  agentPluginsManifest((file) => textOf(view, file)) ??
  marketplaceAbove(view, layout);
