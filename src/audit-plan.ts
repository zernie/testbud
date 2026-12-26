/**
 * The plan of one `audit` run, made before anything is graded: which
 * directories it reads, under which harness, and what it leaves out. The
 * choice itself is `auditTarget` (`./audit-target.ts`).
 */
import { unique } from "remeda";

import type { DeclaredHarness } from "./adapter-registry.js";
import { auditTarget, isListed } from "./audit-target.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { relativeUnder, type FileView, type ViewOf } from "./core/file-view.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { PluginLayout } from "./core/layout.js";
import { foldersOf } from "./core/layout-lists.js";
import { alsoExcluding, type ExcludeSet } from "./exclude.js";
import { curatedMarketplace, type MarketplaceInfo } from "./marketplace.js";
import { join, resolve } from "./posix-path.js";
import { repoSetups } from "./repo-setups.js";
import type { OtherSetup, RepoSetups } from "./setup.js";

/** What an audit is asked for. */
export interface AuditRequest {
  readonly dirs: readonly [string, ...string[]];
  /** `--single`: the named directory itself, whatever it lists. */
  readonly single: boolean;
  /** Every harness that may read the directory. */
  readonly readers: NonEmpty<DeclaredHarness>;
  readonly excludes: ExcludeSet;
  readonly viewOf: ViewOf;
  /** Whether the named directory has agent files, leaving out `excludes`. */
  readonly hasFiles: (excludes: ExcludeSet) => boolean;
}

/** One directory to report on in full. */
export interface OneReport {
  readonly kind: "one";
  readonly dir: string;
  /** The harness whose marketplace lists it, when one harness's does. */
  readonly listedBy?: HarnessAdapter;
  readonly setups?: RepoSetups;
  /** The other setups, when the report is on the project. */
  readonly beside: readonly OtherSetup[];
  readonly excludes: ExcludeSet;
  /** The marketplace it is, when every plugin it lists is kept elsewhere. */
  readonly curated: MarketplaceInfo | null;
}

/** Several directories to rank. */
export interface Ranking {
  readonly kind: "ranking";
  readonly dirs: readonly string[];
  readonly listedBy?: HarnessAdapter;
  readonly setups?: RepoSetups;
  readonly hasOwnProject: boolean;
}

export type AuditPlan = OneReport | Ranking;

/** The one harness whose marketplace files list the plugins, or none. */
function listingHarness(
  { project, others }: RepoSetups,
  readers: readonly DeclaredHarness[],
): Pick<Ranking, "listedBy"> {
  const files = unique(
    [project, ...others]
      .flatMap((s) => [...s.origins])
      .flatMap((o) => (o.kind === "listed" ? [o.by] : [])),
  );
  const listing = readers
    .map((r) => r.adapter)
    .filter((a) => files.some((f) => a.layout.marketplaces?.includes(f)));
  const listedBy = listing.at(0);
  return listedBy === undefined || listing.length > 1 ? {} : { listedBy };
}

/** The folders a harness keeps a project's own agent files in. */
const projectFolders = (layout: PluginLayout): readonly string[] =>
  (["skill", "agent", "command", "rule"] as const).flatMap((kind) =>
    foldersOf(layout, kind, "project").map((f) => f.dir),
  );

/**
 * The listed plugins' folders: their files are not the project's own. One that
 * shares files with a folder of the project's is left in, since a harness
 * loads those files for the project too.
 */
function pluginFolders(
  view: FileView,
  { others }: RepoSetups,
  layouts: readonly PluginLayout[],
): readonly string[] {
  const own = layouts.flatMap(projectFolders);
  const isShared = (dir: string): boolean =>
    own.some(
      (o) =>
        relativeUnder(dir, o) !== undefined ||
        relativeUnder(o, dir) !== undefined,
    );
  return others
    .filter((o) => isListed(o) && !isShared(o.dir))
    .map((o) => join(view.root, o.dir));
}

/** One directory, read: what every plan for it starts from. */
interface Reading {
  /** The harness whose marketplace lists the plugins, when one does. */
  readonly under: Pick<Ranking, "listedBy">;
  readonly view: FileView;
  readonly setups: RepoSetups;
  readonly curated: MarketplaceInfo | null;
  /** The run's excludes and the listed plugins' folders. */
  readonly withoutPlugins: ExcludeSet;
}

function readingOf({
  dirs: [dir],
  readers,
  excludes,
  viewOf,
}: AuditRequest): Reading {
  const view = viewOf(dir);
  const layouts = readers.map((r) => r.adapter.layout);
  const setups = repoSetups(view, { layouts, excludes });
  return {
    view,
    setups,
    under: listingHarness(setups, readers),
    curated: curatedMarketplace(view, layouts),
    withoutPlugins: alsoExcluding(
      excludes,
      pluginFolders(view, setups, layouts),
    ),
  };
}

/** The report on the directory named, whatever it lists. */
const onProject = (
  { dirs: [dir], excludes }: AuditRequest,
  { setups, curated }: Reading,
): OneReport => ({
  kind: "one",
  dir,
  setups,
  beside: setups.others,
  excludes,
  curated,
});

/** The report on the one plugin a repository holds and nothing else. */
const onPlugin = (
  { excludes }: AuditRequest,
  { view, setups, curated, under }: Reading,
  plugin: string,
): OneReport => ({
  kind: "one",
  dir: resolve(view.root, plugin),
  ...under,
  setups,
  beside: [],
  excludes,
  curated,
});

/** The plan for the one directory of `request`, by the setups found in it. */
function planFound(request: AuditRequest, read: Reading): AuditPlan {
  const { setups, withoutPlugins, view, under } = read;
  const target = auditTarget(setups, () => request.hasFiles(withoutPlugins));
  switch (target.kind) {
    case "project":
      return {
        ...onProject(request, read),
        excludes: withoutPlugins,
        // A root its own marketplace lists is a plugin of that harness.
        ...(isListed(setups.project) ? { dir: view.root, ...under } : {}),
      };
    case "plugin":
      return onPlugin(request, read, target.dir);
    case "ranking": {
      const dirs = target.dirs.map((d) => resolve(view.root, d));
      return { ...target, dirs, ...under, setups };
    }
  }
}

/** What `request` reports on. */
export function planAudit(request: AuditRequest): AuditPlan {
  if (request.dirs.length > 1)
    return { kind: "ranking", dirs: request.dirs, hasOwnProject: false };
  const read = readingOf(request);
  return request.single ? onProject(request, read) : planFound(request, read);
}
