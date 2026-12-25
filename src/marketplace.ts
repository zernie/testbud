/**
 * A plugin MARKETPLACE (one of the layout's `marketplaces` files) read through a file view and decomposed into its members. Moved out of
 * `scan.ts`: it is a question about OTHER directories, asked by `audit` before
 * it decides what to scan, and not part of a scan.
 */
import { basename, join, resolve } from "node:path";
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

/** The first of the layout's marketplace files that is one. */
const readMarketplace = (
  view: FileView,
  { marketplaces }: PluginLayout,
): z.infer<typeof MarketplaceFile> | undefined =>
  marketplaces
    ?.map((path) => marketplaceAt(view, path))
    .find((found) => found !== undefined);

/**
 * The absolute directory a member names, or `undefined` for an external one: an
 * object source (url/git/github), or a path that does not resolve to a directory.
 */
function memberDir(view: FileView): (entry: unknown) => string | undefined {
  const isDirectory = isDirectoryIn(view);
  return (entry) => {
    const got = PathSource.safeParse(entry);
    if (!got.success) return undefined;
    const abs = resolve(view.root, got.data.source);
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
  layout: PluginLayout,
): MarketplaceInfo | null {
  const parsed = readMarketplace(view, layout);
  if (parsed === undefined) return null;
  // Dedupe by resolved path: a marketplace may map several named entries to the
  // SAME plugin dir (TheBushidoCollective/han aliases 338 names onto 159 dirs).
  // Scanning a dir twice is pure noise, so each on-disk member counts once.
  const resolved = parsed.plugins.map(memberDir(view));
  const onDisk = [
    ...new Set(resolved.filter((p): p is string => p !== undefined)),
  ];
  return {
    name: typeof parsed.name === "string" ? parsed.name : basename(view.root),
    onDisk,
    external: resolved.filter((p) => p === undefined).length,
    total: parsed.plugins.length,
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
