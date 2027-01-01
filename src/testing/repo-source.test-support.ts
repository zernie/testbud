/** A repository made of literals, for a test of one fact read from it. */
import { ADAPTERS } from "../adapter-registry.js";
import { mapView } from "../core/map-view.js";
import { frameAt } from "../core/frame.js";
import { excludeSet } from "../exclude.js";
import type { RepoSource } from "../repo-source.js";

const ROOT = "/repo";

/** A repository of `files`, path to text, read by every harness, with `over` in place. */
export const repoSource = (
  files: Readonly<Record<string, string>> = {},
  over: Partial<RepoSource> = {},
): RepoSource => ({
  view: mapView(files, ROOT),
  harnesses: ADAPTERS,
  excludes: excludeSet(ROOT, []),
  scope: frameAt(ROOT).repo(ROOT),
  named: null,
  known: ADAPTERS,
  docs: undefined,
  quotedCalls: () => ({
    filesScanned: 0,
    filesIgnored: 0,
    blocksIgnored: 0,
    placeholders: 0,
    unverified: 0,
    refs: [],
    errors: [],
  }),
  linterRules: () => ({ enabled: 0, documented: 0 }),
  runs: {
    load: () => Promise.resolve(null),
    compile: () => Promise.resolve(null),
  },
  folderFiles: () => ({}),
  ...over,
});
