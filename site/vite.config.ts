import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readGuideDates } from "./guide-dates";
import { aliases } from "./vite.aliases";
import { llmsTxtPlugin } from "./vite.llms-txt";
import { prerenderPlugin } from "./vite.prerender";
import { sitemapPlugin } from "./vite.sitemap";
import type { PageDir } from "./site-pages";
import { ENGINE_VERSION } from "./vite.engine-version";

// Multi-page inputs: the landing (index.html) + the static pages the `prebuild` step
// generates: one per audit check (checks/<slug>/, from src/checks/checks.ts), the
// comparison and /report pages (scripts/gen-check-pages.ts), and the guides (guides/ and
// guides/<slug>/, from docs/guides/*.md by scripts/gen-guide-pages.ts). Listing them as
// rollup inputs makes each a real, indexable HTML file at a clean URL — no client router; the
// React ones get their markup at build (vite.prerender.ts). Enumerated with readdirSync (Node
// 20-safe — Pages CI runs Node 20; deliberately NOT fs.globSync, which is Node 22+) so adding
// a check or a guide needs no vite.config edit. Guarded by existsSync so `test:browser` (which
// doesn't run the generators) still resolves to just the landing.
const exists = (rel: string): boolean =>
  existsSync(fileURLToPath(new URL(rel, import.meta.url)));
/** A generated page directory, when the generator wrote it. */
const page = (dir: PageDir): PageDir[] =>
  exists(`${dir}/index.html`) ? [dir] : [];
/** Every page directory directly under `dir`. */
const pagesUnder = (dir: string): PageDir[] =>
  exists(dir)
    ? readdirSync(fileURLToPath(new URL(dir, import.meta.url)), {
        withFileTypes: true,
      })
        .filter((e) => e.isDirectory())
        .map((e) => `${dir}/${e.name}`)
    : [];
const pageDirs: PageDir[] = [
  "",
  ...pagesUnder("checks"),
  ...page("comparison"),
  ...page("report"),
  ...page("guides"),
  ...pagesUnder("guides"),
];
const inputs = Object.fromEntries(
  pageDirs.map((dir) => [
    dir === "" ? "index" : dir,
    fileURLToPath(
      new URL(dir === "" ? "index.html" : `${dir}/index.html`, import.meta.url),
    ),
  ]),
);

// Static multi-file build for GitHub Pages. `base: "./"` makes every asset
// reference relative, so the built site works whether it's served at the domain
// root (testbud.dev) OR under a subpath (…github.io/testbud/) — the Pages-routing
// decision is left open without hard-coding a base into the bundle.
export default defineConfig({
  base: "./",
  plugins: [
    react(),
    tailwindcss(),
    llmsTxtPlugin(
      fileURLToPath(new URL("../docs/for-agents.md", import.meta.url)),
    ),
    // The React pages' text in their HTML, for readers that run no script.
    prerenderPlugin(pageDirs),
    // sitemap.xml + robots.txt, from the same page list the build takes as inputs.
    sitemapPlugin(pageDirs, readGuideDates()),
  ],
  resolve: { alias: aliases },
  // The engine version namespaces the persistent grade-cache (site/src/demo/gradeCache.ts).
  define: { __ENGINE_V__: JSON.stringify(ENGINE_VERSION) },
  build: {
    outDir: "dist",
    rollupOptions: { input: inputs },
    commonjsOptions: {
      // The engine dist lives OUTSIDE the site root; let @rollup/plugin-commonjs
      // transform those `require()` graphs too (not just node_modules).
      include: [/dist\//, /node_modules/],
    },
  },
});
