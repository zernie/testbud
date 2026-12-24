import { describe, expect, it } from "vitest";
import { NOINDEX_PAGES, pageUrl, robotsMeta } from "./site-pages";
import { robotsTxt, sitemapXml } from "./vite.sitemap";

describe("sitemap.xml and robots.txt", () => {
  it("lists each indexable page once, at its canonical URL", () => {
    const xml = sitemapXml(["", "comparison", "comparison"], new Map());
    // Guards: a page listed twice, or at a URL other than its canonical one.
    expect(xml.split(`<loc>${pageUrl("comparison")}</loc>`)).toHaveLength(2);
    expect(xml).toContain(`<loc>${pageUrl("")}</loc>`);
  });

  it("leaves out every page marked noindex", () => {
    const noindex = [...NOINDEX_PAGES];
    // Guards: a noindex page in the sitemap sends search engines two opposite signals.
    expect(noindex.length).toBeGreaterThan(0);
    const xml = sitemapXml(["", ...noindex], new Map());
    for (const dir of noindex) {
      expect(robotsMeta(dir)).toContain("noindex");
      expect(xml).not.toContain(pageUrl(dir));
    }
  });

  it("dates the pages whose last change is known, and no other", () => {
    const xml = sitemapXml(
      ["", "guides/x"],
      new Map([["guides/x", "2026-12-18"]]),
    );
    expect(xml).toContain(
      `<loc>${pageUrl("guides/x")}</loc><lastmod>2026-12-18</lastmod>`,
    );
    // Guards: an invented date on a page nobody dated.
    expect(xml).toContain(`<loc>${pageUrl("")}</loc></url>`);
  });

  it("robots.txt names the sitemap", () => {
    // Guards: a sitemap no crawler is pointed at.
    expect(robotsTxt()).toContain(`Sitemap: ${pageUrl("")}sitemap.xml`);
  });
});
