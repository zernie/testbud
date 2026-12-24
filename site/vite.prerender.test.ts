import { describe, expect, it } from "vitest";
import { NOINDEX_PAGES, ROOT_SLOT } from "./site-pages";
import { prerendered } from "./vite.prerender";

const page = `<body>${ROOT_SLOT}<script></script></body>`;

describe("a page's markup in its built HTML", () => {
  it("goes into the root as written", () => {
    // Guards: `$&` in the markup read as a replacement pattern and doubled.
    expect(prerendered("a", page, new Map([["a", "<p>$&</p>"]]))).toBe(
      '<body><div id="root"><p>$&</p></div><script></script></body>',
    );
  });

  it("fails the build when the page would ship an empty root", () => {
    // Guards: a page that renders nothing, and a new page nobody renders.
    expect(() => prerendered("a", page, new Map([["a", ""]]))).toThrow(
      /a\/index\.html would ship an empty page/,
    );
    expect(() => prerendered("a", page, new Map())).toThrow(/empty page/);
  });

  it("fails the build when a rendered page has no root to fill", () => {
    // Guards: a root spelled another way, whose markup would be dropped silently.
    const other = '<body><div id="root" class="x"></div></body>';
    expect(() => prerendered("a", other, new Map([["a", "<p>a</p>"]]))).toThrow(
      /needs exactly one/,
    );
  });

  it("leaves a static page and a noindex page alone", () => {
    const article = "<body><article>text</article></body>";
    expect(prerendered("guides/a", article, new Map())).toBe(article);
    for (const dir of NOINDEX_PAGES)
      expect(prerendered(dir, page, new Map())).toBe(page);
  });
});
