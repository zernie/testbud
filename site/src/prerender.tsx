import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import type { PageDir } from "../site-pages";
import { App } from "@/App";
import { CheckPage } from "@/checks/CheckPage";
import { allChecks } from "@/checks/checks";
import { ComparisonPage } from "@/comparison/ComparisonPage";

/**
 * The React pages whose markup the build writes into their HTML, each the element its entry
 * (`main.tsx`) mounts. Loaded by `vite.prerender.ts` at build time only; no page imports it.
 */
const PAGES: ReadonlyMap<PageDir, ReactElement> = new Map([
  ["", <App />],
  ["comparison", <ComparisonPage />],
  ...allChecks.map(
    ({ slug }) => [`checks/${slug}`, <CheckPage slug={slug} />] as const,
  ),
]);

/** Every page's markup by its directory. `renderToString`, because the browser hydrates it. */
export function renderPages(): ReadonlyMap<PageDir, string> {
  return new Map(
    [...PAGES].map(([dir, page]) => [dir, renderToString(page)] as const),
  );
}
