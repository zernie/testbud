import { describe, expect, it } from "vitest";
import { isRelativeHref, REPO_RAW } from "../doc-links";
import { GUIDES_DIR, GUIDES_SOURCE, pageUrl } from "../site-pages";
import { FEATURED_GUIDES } from "../src/guides/featured";
import { sitemapXml } from "../vite.sitemap";
import {
  guideDir,
  guideJsonLd,
  guidePageHtml,
  guidesIndexHtml,
  parseGuide,
} from "./guide-pages";

// Through Vite, not node:fs: the site's config swaps node:fs for the in-browser shim.
const sources = import.meta.glob<string>("../../docs/guides/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});
const guides = Object.entries(sources).map(([path, md]) =>
  parseGuide(path.slice(path.lastIndexOf("/") + 1, -".md".length), md),
);

describe("the guide pages", () => {
  it("finds the guides", () => {
    // Guards: a glob that matches nothing would make every test below pass vacuously.
    expect(guides.length).toBeGreaterThan(0);
  });

  it.each(guides.map((g) => [g.slug, g] as const))(
    "%s has a title and a description in its page head",
    (_slug, guide) => {
      // Guards: a guide whose frontmatter lost a field would ship an untitled, undescribed page.
      expect(guide.title).not.toBe("");
      expect(guide.description).not.toBe("");
      const html = guidePageHtml(guide, "2026-12-18");
      expect(html).toContain(
        `<link rel="canonical" href="${pageUrl(guideDir(guide.slug))}" />`,
      );
      expect(html).toContain(guide.bodyHtml);
      // Guards: a shared guide link with no preview card.
      expect(html).toContain(
        `<meta name="twitter:card" content="summary_large_image" />`,
      );
      // Guards: the markdown link for agents pointing at a file that is not this guide's source.
      expect(html).toContain(
        `<link rel="alternate" type="text/markdown" href="${REPO_RAW}${GUIDES_SOURCE}${guide.slug}.md" />`,
      );
      expect(Object.keys(sources)).toContain(
        `../../${GUIDES_SOURCE}${guide.slug}.md`,
      );
    },
  );

  it.each(guides.map((g) => [g.slug, g] as const))(
    "%s keeps no relative link to a markdown file",
    (_slug, guide) => {
      // Guards: a `../x.md` link valid on GitHub is a 404 on the site, which serves no docs/.
      const relative = guide.links.filter(isRelativeHref);
      expect(relative.filter((href) => href.includes(".md"))).toEqual([]);
      // The only relative link left is to another guide's page.
      const slugs = guides.map((g) => g.slug);
      for (const href of relative) {
        expect(slugs.map((s) => `../${s}/`)).toContain(href.split("#")[0]);
      }
    },
  );

  it("rewrites a link from the parsed tokens, not the text", () => {
    const guide = parseGuide(
      "x",
      "---\ntitle: T\ndescription: D\n---\n\n[a](../cli.md#exit-codes) [b](other.md) [c](https://e.com/y.md) [d](#here) `[e](f.md)`\n",
    );
    // Guards: each kind of link goes where it resolves once served from the site.
    expect(guide.links).toEqual([
      "https://github.com/zernie/testbud/blob/main/docs/cli.md#exit-codes",
      "../other/",
      "https://e.com/y.md",
      "#here",
    ]);
    // A link-shaped string inside a code span is text, so it is left as written.
    expect(guide.bodyHtml).toContain("<code>[e](f.md)</code>");
  });

  it("every link to a section of a guide lands on a heading id", () => {
    // Guards: a `#section` link written for GitHub that lands at the top of the page on the site.
    const bodies = new Map(
      guides.map((g) => [pageUrl(guideDir(g.slug)), g.bodyHtml]),
    );
    const sectionLinks = guides.flatMap((g) =>
      g.links
        .map((href) => new URL(href, pageUrl(guideDir(g.slug))))
        .filter(
          (url) =>
            url.hash !== "" && bodies.has(`${url.origin}${url.pathname}`),
        ),
    );
    for (const url of sectionLinks)
      expect(bodies.get(`${url.origin}${url.pathname}`), url.href).toContain(
        ` id="${url.hash.slice(1)}"`,
      );
  });

  it("structured data cannot close its own script tag", () => {
    const guide = parseGuide(
      "x",
      '---\ntitle: "a </script> b"\ndescription: D\n---\n',
    );
    // Guards: a title that ends the script early and spills the rest onto the page.
    expect(guidePageHtml(guide, undefined).split("</script>")).toHaveLength(2);
    expect(JSON.stringify(guideJsonLd(guide, undefined))).not.toContain(
      "dateModified",
    );
  });

  it("refuses a guide without a title, naming the file", () => {
    // Guards: a missing field fails the build instead of shipping an empty <title>.
    expect(() => parseGuide("x", "---\ndescription: D\n---\n# x\n")).toThrow(
      "docs/guides/x.md",
    );
  });

  it("the index links every guide", () => {
    const html = guidesIndexHtml(guides);
    for (const guide of guides) {
      // Guards: a guide with a page that nothing on the site links to.
      expect(html).toContain(`href="./${guide.slug}/"`);
    }
  });

  it("every guide the homepage names has a page", () => {
    const slugs = new Set(guides.map((g) => g.slug));
    for (const { slug } of FEATURED_GUIDES)
      // Guards: a homepage link to a guide that was renamed or removed.
      expect(slugs, slug).toContain(slug);
  });

  it("the sitemap lists every guide and the index", () => {
    const xml = sitemapXml(
      [GUIDES_DIR, ...guides.map((g) => guideDir(g.slug))],
      new Map(),
    );
    for (const dir of [GUIDES_DIR, ...guides.map((g) => guideDir(g.slug))]) {
      // Guards: a guide page that search engines are never told about.
      expect(xml).toContain(`<loc>${pageUrl(dir)}</loc>`);
    }
  });
});
