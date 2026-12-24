/**
 * The guide pages, as pure functions from a guide's markdown to the static HTML the build serves.
 * `gen-guide-pages.ts` is the edge that reads `docs/guides/*.md` and writes the files; this module
 * reads and writes nothing, so its tests run it over the real guides without touching the disk.
 *
 * A guide is written once, as markdown in `docs/guides/`, and is readable on GitHub as it is. Here
 * it becomes a page at `/guides/<slug>/`:
 *
 *   - its `title` and `description` come from the frontmatter, read by the repository's one
 *     frontmatter reader;
 *   - the body is rendered by markdown-it and BAKED into the HTML, so a crawler sees the text
 *     without running a script;
 *   - a relative link is rewritten from the parsed tokens, never from the text: a link to another
 *     guide becomes that guide's page, and any other relative link becomes the file on GitHub,
 *     because the site does not serve `docs/`.
 */
import GithubSlugger from "github-slugger";
import MarkdownIt from "markdown-it";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  frontmatterBody,
  readFrontmatter,
} from "../../src/core/frontmatter-read.ts";
import { docHref, isRelativeHref, REPO_BLOB, REPO_RAW } from "../doc-links";
import type { Day } from "../guide-dates";
import {
  GUIDES_DIR,
  GUIDES_SOURCE,
  pageUrl,
  robotsMeta,
  type PageDir,
} from "../site-pages";
import {
  GuideArticle,
  GuideIndex,
  type GuideSection,
  type GuideSummary,
} from "../src/guides/GuidePage";

/** The page directory of one guide. */
export function guideDir(slug: string): PageDir {
  return `${GUIDES_DIR}/${slug}`;
}

/** A guide, parsed and rendered. */
export interface Guide extends GuideSummary {
  /** The body (everything after the frontmatter) rendered to HTML, links rewritten. */
  readonly bodyHtml: string;
  /** Every link target in {@link bodyHtml}, read from the same tokens that rendered it. */
  readonly links: readonly string[];
  /** The second-level headings, in order: the "On this page" list. */
  readonly sections: readonly GuideSection[];
}

/** A required frontmatter string, or an error naming the file and the key. */
function field(
  data: Record<string, unknown> | null,
  key: string,
  slug: string,
): string {
  const value = data?.[key];
  if (typeof value !== "string" || value.trim() === "")
    throw new Error(
      `${GUIDES_SOURCE}${slug}.md: the frontmatter needs a non-empty \`${key}\` string`,
    );
  return value.trim();
}

/**
 * Where a link in a guide points on the site: another guide's page when it names a guide, the
 * file on GitHub for any other relative link, and an absolute or anchor link as written.
 */
function guideHref(href: string, slug: string): string {
  if (!isRelativeHref(href)) return href;
  const url = new URL(docHref(href, `${GUIDES_SOURCE}${slug}.md`));
  const guidesPath = new URL(GUIDES_SOURCE, REPO_BLOB).pathname;
  const rest = url.pathname.startsWith(guidesPath)
    ? url.pathname.slice(guidesPath.length)
    : "";
  const isGuide = rest.endsWith(".md") && !rest.includes("/");
  return isGuide ? `../${rest.slice(0, -".md".length)}/${url.hash}` : url.href;
}

type MdToken = ReturnType<InstanceType<typeof MarkdownIt>["parse"]>[number];

/** The heading's visible text, as GitHub slugs it: text and code spans, markup dropped. */
const headingText = (inline: MdToken | undefined): string =>
  (inline?.children ?? [])
    .filter((c) => c.type === "text" || c.type === "code_inline")
    .map((c) => c.content)
    .join("");

/** Gives every heading the id GitHub gives it, so a `#section` link written for GitHub lands on the site too; returns the second-level ones, the page's sections. */
function addHeadingIds(tokens: MdToken[]): GuideSection[] {
  const slugger = new GithubSlugger();
  return tokens.flatMap((t, i) => {
    if (t.type !== "heading_open") return [];
    const text = headingText(tokens[i + 1]);
    const id = slugger.slug(text);
    t.attrSet("id", id);
    return t.tag === "h2" ? [{ id, text }] : [];
  });
}

/** Parses one guide's markdown. Throws, naming the file, when the title or description is missing. */
export function parseGuide(slug: string, markdown: string): Guide {
  const { data } = readFrontmatter(markdown);
  const title = field(data, "title", slug);
  const description = field(data, "description", slug);
  const md = new MarkdownIt();
  const tokens = md.parse(frontmatterBody(markdown), {});
  const links = tokens
    .flatMap((t) => t.children ?? [])
    .filter((c) => c.type === "link_open")
    .map((c) => {
      const href = guideHref(String(c.attrGet("href") ?? ""), slug);
      c.attrSet("href", href);
      return href;
    });
  const sections = addHeadingIds(tokens);
  return {
    slug,
    title,
    description,
    sections,
    bodyHtml: md.renderer.render(tokens, md.options, {}),
    links,
  };
}

/** The faces the guide pages set, loaded rather than hoped for: the site names Inter but ships no font file. */
const FONTS =
  "https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&display=swap";

/** The site's social card, the one the homepage uses, so a shared guide link shows a preview. */
const OG_IMAGE = `${pageUrl("")}og.png`;

const esc = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** The site as the author and publisher of its guides. */
const TESTBUD = {
  "@type": "Organization",
  name: "testbud",
  url: pageUrl(""),
  logo: `${pageUrl("")}logo.png`,
};

/** What a guide is and where it sits on the site, for search engines: schema.org Article and BreadcrumbList. */
export function guideJsonLd(guide: Guide, updated: Day | undefined): object {
  const url = pageUrl(guideDir(guide.slug));
  const trail = [
    { name: "testbud", item: pageUrl("") },
    { name: "Guides", item: pageUrl(GUIDES_DIR) },
    { name: guide.title, item: url },
  ];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Article",
        headline: guide.title,
        description: guide.description,
        ...(updated === undefined ? {} : { dateModified: updated }),
        author: TESTBUD,
        publisher: TESTBUD,
        image: OG_IMAGE,
        mainEntityOfPage: url,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: trail.map((step, i) => ({
          "@type": "ListItem",
          position: i + 1,
          ...step,
        })),
      },
    ],
  };
}

/** A JSON-LD script tag. `<` is escaped, so no text in the data can close the tag. */
const jsonLdTag = (data: object): string =>
  `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;

/** A whole static page: the head every indexable page carries, and a body rendered at build. */
function page(p: {
  dir: PageDir;
  base: string;
  title: string;
  description: string;
  type: "article" | "website";
  body: string;
  /** The page's markdown source, linked for agents that read markdown rather than HTML. */
  markdown?: string;
  /** The page's structured data. */
  jsonLd?: object;
}): string {
  const robots = robotsMeta(p.dir);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/png" href="${p.base}logo.png" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(p.title)}</title>
    <meta name="description" content="${esc(p.description)}" />${robots === "" ? "" : `\n    ${robots}`}
    <meta property="og:title" content="${esc(p.title)}" />
    <meta property="og:description" content="${esc(p.description)}" />
    <meta property="og:type" content="${p.type}" />
    <meta property="og:site_name" content="testbud" />
    <meta property="og:url" content="${esc(pageUrl(p.dir))}" />
    <meta property="og:image" content="${OG_IMAGE}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${OG_IMAGE}" />
    <link rel="canonical" href="${esc(pageUrl(p.dir))}" />${p.markdown === undefined ? "" : `\n    <link rel="alternate" type="text/markdown" href="${esc(p.markdown)}" />`}${p.jsonLd === undefined ? "" : `\n    ${jsonLdTag(p.jsonLd)}`}
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="${FONTS}" />
    <link rel="stylesheet" href="/src/index.css" />
  </head>
  <body>
    ${p.body}
  </body>
</html>
`;
}

/** The page of one guide, last changed on `updated` when that is known. */
export function guidePageHtml(guide: Guide, updated: Day | undefined): string {
  return page({
    dir: guideDir(guide.slug),
    base: "../../",
    title: `${guide.title} | testbud`,
    description: guide.description,
    type: "article",
    markdown: new URL(`${GUIDES_SOURCE}${guide.slug}.md`, REPO_RAW).href,
    jsonLd: guideJsonLd(guide, updated),
    body: renderToStaticMarkup(
      createElement(GuideArticle, {
        bodyHtml: guide.bodyHtml,
        sections: guide.sections,
      }),
    ),
  });
}

/** The `/guides/` index, listing every guide by its frontmatter. */
export function guidesIndexHtml(guides: readonly GuideSummary[]): string {
  return page({
    dir: GUIDES_DIR,
    base: "../",
    title: "Guides for Claude Code skills and instruction files | testbud",
    description:
      "Common Claude Code problems, each answered with the testbud command that checks it.",
    type: "website",
    body: renderToStaticMarkup(createElement(GuideIndex, { guides })),
  });
}
