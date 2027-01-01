/** A repository made of literals, for a test of one fact read from it. */
import { ADAPTERS, withoutRoots } from "../adapter-registry.js";
import { mapNonEmpty } from "../core/harness-evidence.js";
import { mapView } from "../core/map-view.js";
import { frameAt, type RepoPath } from "../core/frame.js";
import { excludeSet } from "../exclude.js";
import { discoveryLayouts } from "../repository-readers.js";
import type { RepoSource } from "../repo-source.js";

const ROOT = "/repo";

/** A file of {@link repoSource}, from its root. */
export const inRepo = (path: string): RepoPath =>
  frameAt(ROOT).repo(`${ROOT}/${path}`);

/** A session start at which nothing is loaded, and no baseline. */
const nothingLoaded: RepoSource["loadedAtStart"] = {
  ruleId: "weighs-it",
  files: {
    read: () => undefined,
    write: () => undefined,
    remove: () => undefined,
    exists: () => true,
    harnessesOf: () => [],
  },
  scope: ".",
  measured: () => [],
};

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
  instructionFiles: [],
  owesSpec: () => true,
  linterRule: () => ({ kind: "pass" }),
  loadedAtStart: nothingLoaded,
  plugins: [
    {
      root: ROOT,
      layouts: discoveryLayouts(mapNonEmpty(ADAPTERS, withoutRoots)),
      notLoaded: () => [],
      canRunTypeScript: () => false,
      label: (words) => words,
    },
  ],
  surfaces: { skills: true, agents: true, hooks: true, outputStyles: true },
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
