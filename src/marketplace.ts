/**
 * A plugin MARKETPLACE (one of the layout's `marketplaces` files) read through a file view and decomposed into its members. Moved out of
 * `scan.ts`: it is a question about OTHER directories, asked by `audit` before
 * it decides what to scan, and not part of a scan.
 */
import { basename, dirname, join, resolve } from "./posix-path.js";
import { isPlainObject, isString, sumBy, unique } from "remeda";
import { z } from "zod";

import { isDirectoryIn, type FileView } from "./core/file-view.js";
import type { PluginLayout } from "./core/layout.js";

/**
 * A plugin MARKETPLACE (`.claude-plugin/marketplace.json`) decomposed into its
 * members. A marketplace either VENDORS its plugins in-tree (string `source`
 * paths, e.g. wshobson/agents — `onDisk` populated) or CURATES external ones
 * (object `source` with a git/url, e.g. obra/superpowers-marketplace,
 * anthropics/claude-plugins-community — `external` populated, nothing on disk).
 * Distinguishing the two lets `scan` report a curated marketplace honestly
 * instead of mistaking it for an empty repo.
 */
export interface MarketplaceInfo {
  readonly name: string;
  /** Member plugin dirs that exist on disk (string `source` paths). */
  readonly onDisk: readonly string[];
  /** Members referencing an off-disk source (url/git/github) — can't be scanned here. */
  readonly external: number;
  readonly total: number;
}

/** What a `marketplace.json` must hold to be one; any other key is ignored. */
const MarketplaceFile = z
  .object({
    name: z.unknown().optional(),
    plugins: z.array(z.unknown()).readonly(),
  })
  .readonly();

/** A member vendored in-tree: its `source` is a path, not a url/git/github object. */
const PathSource = z.object({ source: z.string() });

/** The marketplace at `path`, or `undefined` when there is none, it is not JSON, or it is not a marketplace. */
function marketplaceAt(
  view: FileView,
  path: string,
): z.infer<typeof MarketplaceFile> | undefined {
  const got = view.read(join(view.root, path));
  if (got.kind !== "text") return undefined;
  try {
    const json: unknown = JSON.parse(got.text);
    const parsed = MarketplaceFile.safeParse(json);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** One entry of a marketplace: its name, and its `source` when that is a path. */
export interface MarketplaceMember {
  readonly name: string;
  /** Absent for a member kept elsewhere: a url, a git repository, a package. */
  readonly source?: string;
}

/** A marketplace file, parsed. */
export interface Marketplace {
  /** The file, relative to the root it was looked for in. */
  readonly by: string;
  readonly name?: string;
  readonly members: readonly MarketplaceMember[];
}

/** The name the marketplace gives a member; empty when it gives none. */
const nameOf = (entry: unknown): string =>
  isPlainObject(entry) && isString(entry.name) ? entry.name : "";

function memberOf(entry: unknown): MarketplaceMember {
  const at = PathSource.safeParse(entry);
  const name = nameOf(entry);
  return at.success ? { name, source: at.data.source } : { name };
}

/** The first of `paths` under `view.root` that is a marketplace. */
export function firstMarketplace(
  view: FileView,
  paths: readonly string[],
): Marketplace | undefined {
  return paths
    .flatMap((by): readonly Marketplace[] => {
      const file = marketplaceAt(view, by);
      if (file === undefined) return [];
      const members = file.plugins.map(memberOf);
      return typeof file.name === "string"
        ? [{ by, name: file.name, members }]
        : [{ by, members }];
    })
    .at(0);
}

/**
 * The absolute directory a member names, or `undefined` for an external one: an
 * object source (url/git/github), or a path that does not resolve to a directory.
 */
function memberDir(
  view: FileView,
): (member: MarketplaceMember) => string | undefined {
  const isDirectory = isDirectoryIn(view);
  return ({ source }) => {
    if (source === undefined) return undefined;
    const abs = resolve(view.root, source);
    return isDirectory(abs) ? abs : undefined;
  };
}

/**
 * Read the layout's marketplace file and classify its members into on-disk vs external. Returns `null` when `view` is not a
 * marketplace. The source of truth behind {@link expandMarketplace} and the
 * curated-marketplace report in `testbud audit`.
 */
export function inspectMarketplace(
  view: FileView,
  layout: Pick<PluginLayout, "marketplaces">,
): MarketplaceInfo | null {
  const parsed = firstMarketplace(view, layout.marketplaces ?? []);
  if (parsed === undefined) return null;
  // Dedupe by resolved path: a marketplace may map several named entries to the
  // SAME plugin dir (TheBushidoCollective/han aliases 338 names onto 159 dirs).
  // Scanning a dir twice is pure noise, so each on-disk member counts once.
  const resolved = parsed.members.map(memberDir(view));
  const onDisk = [
    ...new Set(resolved.filter((p): p is string => p !== undefined)),
  ];
  return {
    name: parsed.name ?? basename(view.root),
    onDisk,
    external: resolved.filter((p) => p === undefined).length,
    total: parsed.members.length,
  };
}

/**
 * The marketplace `view` is when every plugin it lists is kept elsewhere, in
 * whichever harness's file; `null` for any other directory.
 */
export function curatedMarketplace(
  view: FileView,
  layouts: readonly Pick<PluginLayout, "marketplaces">[],
): MarketplaceInfo | null {
  const all = layouts.flatMap((l) => inspectMarketplace(view, l) ?? []);
  const total = sumBy(all, (m) => m.total);
  return total === 0 || all.some((m) => m.onDisk.length > 0)
    ? null
    : {
        name: unique(all.map((m) => m.name)).join(", "),
        onDisk: [],
        external: total,
        total,
      };
}

/**
 * If `view` is a plugin MARKETPLACE (a file the layout lists in `marketplaces`,
 * e.g. `.claude-plugin/marketplace.json`), expand it into the
 * absolute dirs of its member plugins. Returns `null` when there's no
 * marketplace, `[]` when it's a marketplace whose members are all external (not
 * on disk). Used by `testbud audit` to rank a whole marketplace — wshobson/agents
 * alone ships 80+ plugins under one `marketplace.json`. See {@link inspectMarketplace}.
 */
export function expandMarketplace(
  view: FileView,
  layout: PluginLayout,
): readonly string[] | null {
  const mp = inspectMarketplace(view, layout);
  return mp ? mp.onDisk : null;
}

/** `dir` and each folder above it, up to the root of its git repository. */
function upToRepository(view: FileView, dir: string): readonly string[] {
  const parent = dirname(dir);
  const isTop =
    parent === dir || view.entry(join(dir, ".git")).kind === "present";
  return isTop ? [dir] : [dir, ...upToRepository(view, parent)];
}

/**
 * The marketplace file of the same repository, in a folder above `view.root`,
 * that lists the root as a plugin. `undefined` when none does.
 */
export function marketplaceAbove(
  view: FileView,
  { marketplaces = [] }: PluginLayout,
): string | undefined {
  if (marketplaces.length === 0) return undefined;
  return upToRepository(view, view.root)
    .slice(1)
    .flatMap((root) => {
      const above = { ...view, root };
      const market = firstMarketplace(above, marketplaces);
      const lists = (market?.members ?? [])
        .map(memberDir(above))
        .includes(view.root);
      return market !== undefined && lists ? [join(root, market.by)] : [];
    })
    .at(0);
}
