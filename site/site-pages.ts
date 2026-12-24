/**
 * The site's pages as search engines see them: one canonical URL per page directory, and the one
 * set of pages kept out of search. The generators spell a page's canonical and robots tags from
 * here and the sitemap lists pages from here, so a page cannot be in the sitemap and marked
 * `noindex`, or canonical at one URL and listed at another.
 */

/** The host every canonical URL is on. The same build is also served from zernie.github.io/testbud/. */
export const SITE_ORIGIN = "https://testbud.dev";

/** A page directory relative to the site root, without slashes at either end: `""` is the landing. */
export type PageDir = string;

/** Where the guides' markdown lives in the repository. */
export const GUIDES_SOURCE = "docs/guides/";

/** The page directory every guide sits under; also the index page. */
export const GUIDES_DIR: PageDir = "guides";

/** The canonical URL of a page directory, with the trailing slash GitHub Pages serves it at. */
export function pageUrl(dir: PageDir): string {
  return dir === "" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}/${dir}/`;
}

/** The HTML file of a page directory, relative to the site root. */
export function pageFile(dir: PageDir): string {
  return dir === "" ? "index.html" : `${dir}/index.html`;
}

/**
 * The empty root of a page React renders. The build writes the page's markup into it
 * (`vite.prerender.ts`), matching this exact text, so every such page spells its root like this.
 */
export const ROOT_SLOT = '<div id="root"></div>';

/**
 * Pages that are built and kept out of search. `/report/` shows whichever repository its link names,
 * so it has no content of its own to index.
 */
export const NOINDEX_PAGES: ReadonlySet<PageDir> = new Set(["report"]);

/** The robots tag a page carries: the `noindex` line for a page in {@link NOINDEX_PAGES}, else nothing. */
export function robotsMeta(dir: PageDir): string {
  return NOINDEX_PAGES.has(dir)
    ? '<meta name="robots" content="noindex" />'
    : "";
}
