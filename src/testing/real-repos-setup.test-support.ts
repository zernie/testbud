/**
 * Vitest global setup of `npm run test:real-repos`: fetches the repositories
 * once, before any part of the run starts, and hands each part what came. One
 * that did not come is named here, and as a skipped test.
 */
import type { TestProject } from "vitest/node";

import {
  cacheDir,
  downloadAll,
  type Download,
} from "./real-repos-download.test-support.js";
import { readRealRepos } from "./real-repos-list.test-support.js";

declare module "vitest" {
  export interface ProvidedContext {
    realRepos: readonly Download[];
    /** Which of how many parts of the list this copy of the test file takes. */
    realReposPart: { readonly part: number; readonly parts: number };
  }
}

/** GitHub shows such a line on the pull request. */
const loud = process.env.GITHUB_ACTIONS === "true" ? "::warning::" : "";

export default async function setup(project: TestProject): Promise<void> {
  const from = Date.now();
  const all = await downloadAll(readRealRepos().repos, { into: cacheDir() });
  const missing = all.filter((d) => d.kind === "not-run");
  for (const { repo, why } of missing)
    console.log(`${loud}NOT RUN: ${repo} was not downloaded (${why})`);
  const seconds = ((Date.now() - from) / 1000).toFixed(1);
  console.log(
    `${String(all.length - missing.length)} of ${String(all.length)} repositories are here, after ${seconds} s`,
  );
  project.provide("realRepos", all);
}
