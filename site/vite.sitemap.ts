import type { Plugin } from "vite";
import type { PageDates } from "./guide-dates";
import {
  NOINDEX_PAGES,
  pageUrl,
  SITE_ORIGIN,
  type PageDir,
} from "./site-pages";

const xmlEscape = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * The sitemap of the given page directories, leaving out every `noindex` page. A page in `dates`
 * says when it last changed; the others say nothing, since a wrong date teaches a crawler to ignore
 * them all.
 */
export function sitemapXml(dirs: readonly PageDir[], dates: PageDates): string {
  const lastmod = (dir: PageDir): string => {
    const day = dates.get(dir);
    return day === undefined ? "" : `<lastmod>${day}</lastmod>`;
  };
  const urls = [...new Set(dirs)]
    .filter((dir) => !NOINDEX_PAGES.has(dir))
    .sort()
    .map(
      (dir) =>
        `  <url><loc>${xmlEscape(pageUrl(dir))}</loc>${lastmod(dir)}</url>`,
    );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

/** `robots.txt`: everything may be crawled (a `noindex` page must be crawled to be seen), and where the sitemap is. */
export function robotsTxt(): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`;
}

/**
 * Emits `sitemap.xml` and `robots.txt` at build from the pages the build is given as inputs, so a
 * new page is listed without an edit here and a `noindex` page never is.
 */
export function sitemapPlugin(
  dirs: readonly PageDir[],
  dates: PageDates,
): Plugin {
  return {
    name: "testbud-sitemap",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: sitemapXml(dirs, dates),
      });
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: robotsTxt(),
      });
    },
  };
}
