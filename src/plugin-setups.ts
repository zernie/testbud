/**
 * The plugins a repository names: the ones its marketplace files list and the
 * ones its committed settings switch on, each resolved to a folder of the
 * repository or to the reason it is not one.
 *
 * Read off the repository alone. Whether a plugin loads on some machine depends
 * on its owner trusting the folder and on what is installed there, so nothing
 * here says that it does.
 */
import type { EnabledPlugin } from "./core/enabled-plugins.js";
import {
  isDirectoryIn,
  relativeUnder,
  type FileView,
} from "./core/file-view.js";
import type { PluginLayout } from "./core/layout.js";
import { firstMarketplace, type Marketplace } from "./marketplace.js";
import { basename, dirname, join, resolve } from "./posix-path.js";
import type {
  Mention,
  SetupOrigin,
  UnresolvedPlugin,
  UnresolvedReason,
} from "./setup.js";

type Place =
  | ({ readonly kind: "folder" } & Pick<Mention, "abs" | "real">)
  | { readonly kind: "unresolved"; readonly why: UnresolvedReason };

const unresolved = (why: UnresolvedReason): Place => ({
  kind: "unresolved",
  why,
});

/** The folder `path` names from `base`, when it is one inside the repository. */
function placeOf(view: FileView, path: string, base: string): Place {
  const abs = resolve(base, path);
  if (path.startsWith("~") || relativeUnder(view.root, abs) === undefined)
    return unresolved("outside-repository");
  if (!isDirectoryIn(view)(abs)) return unresolved("folder-missing");
  const top = view.realpath(view.root) ?? view.root;
  const real = view.realpath(abs) ?? abs;
  return relativeUnder(top, real) === undefined
    ? unresolved("outside-repository")
    : { kind: "folder", abs, real };
}

/** A marketplace, and the folder its members' paths start from. */
interface Shelf {
  readonly base: string;
  readonly market: Marketplace;
}

const memberPlace = (
  view: FileView,
  { base, market }: Shelf,
  plugin: string,
): Place => {
  const member = market.members.find((m) => m.name === plugin);
  if (member === undefined) return unresolved("no-such-plugin");
  return member.source === undefined
    ? unresolved("remote-source")
    : placeOf(view, member.source, base);
};

/** A plugin as one line of the repository names it. */
interface Named {
  readonly id: string;
  readonly harness: string;
  readonly origin: Exclude<SetupOrigin, { readonly kind: "nested" }>;
  readonly at: Place;
}

/** What the marketplace files of `layout` list. */
function listedIn(view: FileView, layout: PluginLayout): readonly Named[] {
  const market = firstMarketplace(view, layout.marketplaces ?? []);
  if (market === undefined) return [];
  return market.members.map(({ name, source }) => ({
    id: name,
    harness: layout.name,
    origin: { kind: "listed", by: market.by },
    at:
      source === undefined
        ? unresolved("remote-source")
        : placeOf(view, source, view.root),
  }));
}

/** Where to look for a marketplace. */
interface ShelfAt {
  /** The folder its members' paths start from. */
  readonly folder: string;
  /** The files it may be in, relative to that folder. */
  readonly files: readonly string[];
}

/** The marketplace file at `path`: in the usual place under a folder, or alone in one. */
const shelfOfFile = (layout: PluginLayout, path: string): ShelfAt => {
  const usual = layout.marketplaces?.find((m) => `/${path}`.endsWith(`/${m}`));
  return usual === undefined
    ? { folder: dirname(path), files: [basename(path)] }
    : { folder: path.slice(0, -usual.length), files: [usual] };
};

/** `plugin` on the marketplace whose file is one of `files` under `folder`. */
function placeOnShelf(view: FileView, at: ShelfAt, plugin: string): Place {
  const place = placeOf(view, at.folder, view.root);
  if (place.kind === "unresolved") return place;
  const base = place.abs;
  const market = firstMarketplace({ ...view, root: base }, at.files);
  return market === undefined
    ? unresolved("unknown-marketplace")
    : memberPlace(view, { base, market }, plugin);
}

/** A marketplace the settings only name: this repository's own, or not known here. */
function placeByName(
  view: FileView,
  { marketplaces = [] }: PluginLayout,
  { marketplace, plugin }: EnabledPlugin,
): Place {
  const market = firstMarketplace(view, marketplaces);
  return market === undefined || market.name !== marketplace
    ? unresolved("unknown-marketplace")
    : memberPlace(view, { base: view.root, market }, plugin);
}

function enabledPlace(
  view: FileView,
  layout: PluginLayout,
  enabled: EnabledPlugin,
): Place {
  const { source, plugin } = enabled;
  switch (source.kind) {
    case "remote":
      return unresolved("remote-source");
    case "not-said":
      return placeByName(view, layout, enabled);
    case "folder":
      return placeOnShelf(
        view,
        { folder: source.path, files: layout.marketplaces ?? [] },
        plugin,
      );
    case "file":
      return placeOnShelf(view, shelfOfFile(layout, source.path), plugin);
  }
}

/** What the committed settings of `layout` switch on. */
function enabledIn(view: FileView, layout: PluginLayout): readonly Named[] {
  const read = (path: string): string | undefined => {
    const got = view.read(join(view.root, path));
    return got.kind === "text" ? got.text : undefined;
  };
  const enabled = layout.experimental_enabledPlugins?.(read) ?? [];
  return enabled.map((plugin) => ({
    id: plugin.id,
    harness: layout.name,
    origin: { kind: "enabled", by: plugin.by, id: plugin.id },
    at: enabledPlace(view, layout, plugin),
  }));
}

/** Every plugin the repository names, in the order it names them. */
export interface NamedPlugins {
  readonly found: readonly Mention[];
  readonly unresolved: readonly UnresolvedPlugin[];
}

/** The plugins `layouts` list or switch on in `view`. */
export function namedPlugins(
  view: FileView,
  layouts: readonly PluginLayout[],
): NamedPlugins {
  const named = [
    ...layouts.flatMap((l) => listedIn(view, l)),
    ...layouts.flatMap((l) => enabledIn(view, l)),
  ];
  return {
    found: named.flatMap(({ at, origin, harness }) =>
      at.kind === "folder"
        ? [{ abs: at.abs, real: at.real, origin, harness }]
        : [],
    ),
    unresolved: named.flatMap(({ at, id, origin }) =>
      at.kind === "unresolved" ? [{ id, by: origin.by, why: at.why }] : [],
    ),
  };
}
