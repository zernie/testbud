/**
 * The marketplace a directory is, whichever of its harnesses lists it (#1438).
 * Each harness keeps its listing in a folder of its own, so reading one layout
 * misses a marketplace written for a second harness.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { FileView } from "./core/file-view.js";
import { inspectMarketplace, type MarketplaceInfo } from "./marketplace.js";

/** A marketplace, and whose plugins its members are. */
export interface ListedPlugins {
  readonly market: MarketplaceInfo;
  /**
   * The harness whose file lists the members. Absent when several harnesses
   * list plugins here: then each member's own files say who reads it.
   */
  readonly listedBy?: HarnessAdapter;
}

/** One harness's listing. */
type Listing = Required<ListedPlugins>;

const unique = (xs: readonly string[]): readonly string[] => [...new Set(xs)];

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** Several harnesses' listings as one: each plugin directory once. */
const together = (markets: readonly MarketplaceInfo[]): MarketplaceInfo => ({
  name: unique(markets.map((m) => m.name)).join(", "),
  onDisk: unique(markets.flatMap((m) => m.onDisk)),
  external: sum(markets.map((m) => m.external)),
  total: sum(markets.map((m) => m.total)),
});

/** What `harnesses` list in `view`, or null when it is no marketplace. */
export function listedPlugins(
  view: FileView,
  harnesses: readonly { readonly adapter: HarnessAdapter }[],
): ListedPlugins | null {
  const all = harnesses.flatMap(({ adapter }): readonly Listing[] => {
    const market = inspectMarketplace(view, adapter.layout);
    return market === null ? [] : [{ market, listedBy: adapter }];
  });
  // A listing whose members are all elsewhere says nothing about these ones.
  const vendored = all.filter((l) => l.market.onDisk.length > 0);
  const listings = vendored.length > 0 ? vendored : all;
  if (listings.length > 1)
    return { market: together(listings.map((l) => l.market)) };
  return listings.at(0) ?? null;
}
