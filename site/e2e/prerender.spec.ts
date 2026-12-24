import { test, expect, type Page } from "@playwright/test";

import { ROOT_SLOT } from "../site-pages";

/**
 * What a reader that runs no script gets from the built pages (most crawlers are one), and that the
 * browser takes the same markup over. The pages come from the built sitemap, so a new page is
 * covered without an edit here.
 */

/** The path of every page the built sitemap lists. */
async function sitemapPaths(page: Page): Promise<string[]> {
  await page.goto("/sitemap.xml");
  const urls = await page.evaluate(async () => {
    const xml = await (await fetch("/sitemap.xml")).text();
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return [...doc.querySelectorAll("loc")].map((loc) => loc.textContent ?? "");
  });
  // Guards: an empty list, over which every check below passes.
  expect(urls.length).toBeGreaterThan(1);
  return urls.map((url) => new URL(url).pathname);
}

test("every page in the sitemap has its text and pictures without JavaScript", async ({
  page,
  browser,
}) => {
  const paths = await sitemapPaths(page);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const reader = await context.newPage();
  for (const path of paths) {
    await reader.goto(path);
    // A React page's text must be in its root; a guide has no root and is all text.
    const root = reader.locator("#root");
    const text = (await root.count()) > 0 ? root : reader.locator("body");
    const words = (await text.innerText()).split(/\s+/).filter(Boolean);
    // Guards: a page that ships an empty root, which a crawler reads as no page.
    expect(words.length, `words on ${path}`).toBeGreaterThan(50);
    await expect(reader.getByRole("heading", { level: 1 })).toHaveCount(1);
    const broken = await reader
      .locator("img")
      .evaluateAll((imgs) =>
        (imgs as HTMLImageElement[])
          .filter((img) => img.naturalWidth === 0)
          .map((img) => img.src),
      );
    // Guards: an asset URL only the build's own renderer can resolve.
    expect(broken, `broken pictures on ${path}`).toEqual([]);
  }
  await context.close();
});

test("every guide tells search engines when it last changed", async ({
  page,
}) => {
  await page.goto("/sitemap.xml");
  const dated = await page.evaluate(async () => {
    const xml = await (await fetch("/sitemap.xml")).text();
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return [...doc.querySelectorAll("url")].map((url) => ({
      path: new URL(url.querySelector("loc")?.textContent ?? "").pathname,
      day: url.querySelector("lastmod")?.textContent,
    }));
  });
  const guides = dated.filter(({ path }) => /^\/guides\/[^/]+\/$/.test(path));
  expect(guides.length).toBeGreaterThan(0);
  for (const { path, day } of guides) {
    expect(day, `the sitemap's date for ${path}`).toMatch(/^\d{4}-\d\d-\d\d$/);
    await page.goto(path);
    const data: unknown = JSON.parse(
      await page.locator('script[type="application/ld+json"]').innerText(),
    );
    // Guards: a guide shipped without its article data, or dated differently in the two places.
    expect(data, path).toMatchObject({
      "@graph": [
        { "@type": "Article", dateModified: day },
        {
          "@type": "BreadcrumbList",
          itemListElement: [{ position: 1 }, { position: 2 }, { position: 3 }],
        },
      ],
    });
  }
});

test("React takes the served markup over instead of rendering it again", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  // The page's heading as served: `interactive` comes before any module script runs.
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive")
        Object.assign(window, { served: document.querySelector("#root h1") });
    });
  });
  const paths = await sitemapPaths(page);
  let taken = 0;
  for (const path of [...paths, "/?repo=not-a-repo"]) {
    const html = await (await request.get(path)).text();
    if (!html.includes('id="root"')) continue;
    expect(html, path).not.toContain(ROOT_SLOT);
    await page.goto(path);
    // React marks the nodes it owns; until it does, nothing has been taken over.
    await page.waitForFunction(() =>
      Object.keys(document.querySelector("#root h1") ?? {}).some((key) =>
        key.startsWith("__reactFiber"),
      ),
    );
    const kept = await page.evaluate(
      () =>
        document.querySelector("#root h1") ===
        (window as unknown as { served: Element | null }).served,
    );
    // Guards: a mismatch that makes React throw the served page away and draw it again.
    expect(kept, `the served heading is still on ${path}`).toBe(true);
    taken++;
  }
  // Guards: every page skipped as rootless.
  expect(taken).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});
