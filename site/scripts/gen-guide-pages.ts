/**
 * Generate the guide pages: `site/guides/<slug>/index.html` for every `docs/guides/<slug>.md`, and
 * the `site/guides/index.html` that lists them. Runs as a `prebuild`/`predev` step (via tsx), beside
 * `gen-check-pages.ts`, so the Vite MPA inputs in `vite.config.ts` see the pages.
 *
 * This file is only the edge: it reads the markdown and writes the HTML. What a page contains is
 * decided in `guide-pages.ts`, which is pure and tested.
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readGuideDates } from "../guide-dates.ts";
import { GUIDES_DIR, GUIDES_SOURCE } from "../site-pages.ts";
import {
  guideDir,
  guidePageHtml,
  guidesIndexHtml,
  parseGuide,
} from "./guide-pages.ts";

const siteRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(siteRoot, "..", GUIDES_SOURCE);

const dates = readGuideDates();
const guides = readdirSync(source)
  .filter((file) => extname(file) === ".md")
  .sort()
  .map((file) =>
    parseGuide(basename(file, ".md"), readFileSync(join(source, file), "utf8")),
  );

// Clean regen so a removed guide drops its page.
rmSync(join(siteRoot, GUIDES_DIR), { recursive: true, force: true });
mkdirSync(join(siteRoot, GUIDES_DIR), { recursive: true });
for (const guide of guides) {
  const pageDir = guideDir(guide.slug);
  const dir = join(siteRoot, pageDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "index.html"),
    guidePageHtml(guide, dates.get(pageDir)),
  );
}
writeFileSync(
  join(siteRoot, GUIDES_DIR, "index.html"),
  guidesIndexHtml(guides),
);
console.log(
  `[gen-guide-pages] wrote ${String(guides.length)} guide page(s) + the index`,
);
