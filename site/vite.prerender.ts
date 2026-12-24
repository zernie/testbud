import { createServer, type Plugin, type ResolvedConfig } from "vite";
import { NOINDEX_PAGES, pageFile, ROOT_SLOT, type PageDir } from "./site-pages";

type Markup = ReadonlyMap<PageDir, string>;

/** The module that renders the pages, as Vite resolves it from the site root. */
const RENDERER = "/src/prerender.tsx";

/**
 * Renders the pages through a throwaway Vite server on the site's own config, so the aliases, the
 * `?raw` imports and `import.meta.glob` resolve as they do for the browser. It opens no port.
 */
async function renderPages(config: ResolvedConfig): Promise<Markup> {
  const server = await createServer({
    root: config.root,
    configFile: config.configFile,
    mode: config.mode,
    logLevel: "warn",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    // Its own cache, so a build never rewrites the one a running `vite dev` reads.
    cacheDir: "node_modules/.vite-prerender",
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const renderer = await server.ssrLoadModule(RENDERER);
    return (renderer as typeof import("./src/prerender")).renderPages();
  } finally {
    await server.close();
  }
}

/**
 * A page's HTML with its markup in the empty root. A page without a root (a guide) is static
 * already, and a `noindex` page stays the browser's to render; any other page that would ship an
 * empty root throws, which fails the build.
 */
export function prerendered(dir: PageDir, html: string, pages: Markup): string {
  const markup = pages.get(dir);
  const [before, after, ...more] = html.split(ROOT_SLOT);
  const isStatic = after === undefined && markup === undefined;
  if (isStatic || NOINDEX_PAGES.has(dir)) return html;
  if (after === undefined || more.length > 0)
    throw new Error(
      `${pageFile(dir)}: the page needs exactly one ${ROOT_SLOT} to hold its prerendered markup`,
    );
  if (!markup)
    throw new Error(
      `${pageFile(dir)} would ship an empty page: src/prerender.tsx renders no markup for "${dir}"`,
    );
  return [before, ROOT_SLOT.replace("><", () => `>${markup}<`), after].join("");
}

/**
 * Writes each React page's markup into its built HTML, so a reader that runs no script (most
 * crawlers) gets the page's text; the page's entry then hydrates it (`src/mount.tsx`). Build only:
 * `vite dev` serves the empty root and renders in the browser.
 */
export function prerenderPlugin(dirs: readonly PageDir[]): Plugin {
  const dirOf = new Map(dirs.map((dir) => [`/${pageFile(dir)}`, dir]));
  let config: ResolvedConfig;
  let pages: Markup = new Map();
  return {
    name: "testbud-prerender",
    apply: "build",
    configResolved(resolved) {
      config = resolved;
    },
    async buildStart() {
      pages = await renderPages(config);
    },
    transformIndexHtml: {
      order: "post",
      handler(html, { path }) {
        const dir = dirOf.get(path);
        if (dir === undefined)
          throw new Error(`${path} is not one of the site's pages`);
        return prerendered(dir, html, pages);
      },
    },
  };
}
