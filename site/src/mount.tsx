import { StrictMode, type ReactElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";

/**
 * Puts a page into `#root`, for every page entry. A built page arrives with its markup already
 * there (`vite.prerender.ts`), so React takes it over; `vite dev` and `/report/` serve an empty
 * root, so React renders into it.
 *
 * What a component renders FIRST must be what the build rendered: read the URL, the clock or
 * storage in an effect, never while rendering, or React throws the served markup away.
 */
export function mount(page: ReactElement): void {
  const root = document.getElementById("root");
  if (!root) return;
  const tree = <StrictMode>{page}</StrictMode>;
  if (root.firstElementChild) hydrateRoot(root, tree);
  else createRoot(root).render(tree);
}
