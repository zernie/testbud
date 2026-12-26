/**
 * The plugins a repository's own committed settings switch on: what a harness
 * tells testbud about them. Settings of one machine never count, so the answer
 * is the same on every machine.
 */

/**
 * Where the settings say a plugin's marketplace is.
 *
 * @public
 */
export type MarketplaceSource =
  /** A folder that holds a marketplace, as the settings write its path. */
  | { readonly kind: "folder"; readonly path: string }
  /** The marketplace file itself, as the settings write its path. */
  | { readonly kind: "file"; readonly path: string }
  /** Another repository, a package or a URL. */
  | { readonly kind: "remote" }
  /** The settings name a marketplace and do not say where it is. */
  | { readonly kind: "not-said" };

/**
 * One plugin the settings switch on.
 *
 * @public
 */
export interface EnabledPlugin {
  /** As the settings write it. */
  readonly id: string;
  readonly plugin: string;
  readonly marketplace: string;
  readonly source: MarketplaceSource;
  /** The settings file, repo-relative. */
  readonly by: string;
}

/**
 * Lists the plugins the committed settings switch on. `read` gives the text of
 * a repo-relative file, or `undefined` when there is none. Settings it cannot
 * parse switch nothing on; it never throws.
 *
 * @public
 */
export type EnabledPluginsReader = (
  read: (path: string) => string | undefined,
) => readonly EnabledPlugin[];
