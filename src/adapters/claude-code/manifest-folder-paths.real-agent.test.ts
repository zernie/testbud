/**
 * Every way a manifest or a marketplace entry can point into the manifest
 * folder, against the real `claude`: what `audit` calls misplaced there is what
 * no session has. The rows of `manifest-folder.real-agent.test.ts` were typed by
 * hand, and `skills: ["./.claude-plugin"]` was not among them.
 */
import { join } from "node:path";

import { chunk, identity, isDeepEqual, sortBy } from "remeda";
import { afterAll, describe, expect } from "vitest";

import { strandedFolders } from "../../core/stranded-folders.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { diskView } from "../../host/disk-view.io.js";
import { scanPlugin } from "../../scan.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { claudeCodeDialect } from "./dialect.js";
import { claudeCodeLayout } from "./layout.js";
import {
  AGENT,
  COMMAND,
  DIR,
  inside,
  listing,
  loadedIn,
  manifest,
  SKILL,
  type Laid,
} from "./manifest-folder.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

const tmp = makeTmpDir("claude-manifest-folder-paths");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const KEYS = ["skills", "commands", "agents"] as const;
const PATHS = [
  "./",
  `./${DIR}`,
  `./${DIR}/`,
  `./${DIR}/skills`,
  `./${DIR}/skills/dig`,
  `./${SKILL}`,
  `./${DIR}/agents`,
  `./${AGENT}`,
  `./${DIR}/commands`,
  `./${COMMAND}`,
  `${DIR}/commands`,
  `./${DIR}/missing`,
];
const ENTRIES = KEYS.flatMap((key) => PATHS.map((path) => ({ key, path })));
type Entry = (typeof ENTRIES)[number];

/**
 * `plugin.json` entries that load nothing, whose folders `audit` does not name:
 * the loader takes all that lies under a folder listed as skills (#1679). Held
 * to what happens both ways, so the list goes when that is fixed.
 */
const KNOWN_MISSES: readonly Entry[] = ["./", `./${DIR}`, `./${DIR}/`].map(
  (path) => ({ key: "skills", path }),
);

const WRITTEN: Readonly<Record<string, (listed: object) => Laid>> = {
  "a manifest": (listed) => ({
    files: (log) => ({ ...inside(log), ...manifest(listed) }),
  }),
  "a marketplace entry": (listed) => ({
    files: (log) => ({
      ...inside(log),
      ...manifest(),
      ...listing({ source: "./", ...listed }),
    }),
    installed: true,
  }),
};

/** How the program refuses to install a listing, in the oldest version tested and the newest. */
const REFUSAL = /marketplace entry is invalid|uses a source type your/;

/** What the program loads; nothing of a plugin it refuses to install. */
const loadedOf = (at: string, laid: Laid): Promise<readonly string[]> =>
  loadedIn(at, laid).catch((e: unknown) => {
    if (REFUSAL.test(String(e))) return [];
    throw e;
  });

/** Whether `audit` calls misplaced the folders the program loads nothing from. */
async function agrees(at: string, laid: Laid): Promise<boolean> {
  const loaded = await loadedOf(at, laid);
  const { pluginLayoutIssues, notLoadedSurfaces = [] } = scanPlugin(
    diskView(join(at, "repo")),
    claudeCodeLayout,
    claudeCodeDialect,
  );
  const lost = strandedFolders(claudeCodeLayout, {
    dir: DIR,
    files: Object.keys(laid.files("")),
    // A skill the report says is a folder too deep is not said twice.
    loaded: [...loaded, ...notLoadedSurfaces.map((s) => s.entry.path)],
    pluginRoots: [],
  });
  const said = pluginLayoutIssues.map(({ dir }) => dir);
  return isDeepEqual(sortBy(said, identity()), sortBy(lost, identity()));
}

/** The entries on which `audit` and the program part ways. */
async function disagreed(
  where: string,
  entries: readonly Entry[],
): Promise<readonly Entry[]> {
  // Several at a time: a session is mostly waiting.
  const agreed = await Promise.all(
    entries.map(({ key, path }) =>
      agrees(
        join(tmp, where.replaceAll(" ", "-"), key, String(PATHS.indexOf(path))),
        WRITTEN[where]({ [key]: [path] }),
      ),
    ),
  );
  return entries.filter((_, i) => !agreed[i]);
}

const isKnownMiss = (where: string, entry: Entry): boolean =>
  where === "a manifest" && KNOWN_MISSES.some((k) => isDeepEqual(k, entry));

const missesIn = (where: string, entries: readonly Entry[]): readonly Entry[] =>
  entries.filter((entry) => isKnownMiss(where, entry));

const PARTS = Object.keys(WRITTEN).flatMap((where) =>
  chunk(ENTRIES, 6).map((entries, i) => ({ where, entries, part: i + 1 })),
);

describe("what audit calls misplaced in the manifest folder", () => {
  const it = testOnAgent(claudeCodeRuntime);
  PARTS.forEach(({ where, entries, part }) => {
    // Guards: a folder called misplaced that loads, or one passed over that does not.
    it(`is what no session loads, by the path in ${where} (${String(part)})`, async () => {
      expect(await disagreed(where, entries)).toEqual(missesIn(where, entries));
    }, 60_000);
  });
});
