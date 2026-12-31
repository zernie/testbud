/**
 * Where each featured demo report comes from: one owner for a chip's identity
 * and for the exact tree its report graded. `site/scripts/bake-demos.ts` reads
 * this list to write the reports and `bake.lock.json`, and its `--check` mode
 * (run before the site's browser tests) refuses a report that no longer matches
 * it. The order is the chip order; the first is the default.
 *
 * The commit is not here: `test/real-repos/repos.json` holds it, with every other
 * real repository testbud is held against, and the bake takes the tree from there.
 * This file goes to the browser, so it only names the repository.
 *
 * A report is never edited by hand. To move a demo to a newer commit, change the
 * `commit` in that list and run `npm run bake:demos -w site`. If a pinned commit
 * can no longer be fetched (the repository was deleted or rewritten), replace or
 * drop the entry here and re-bake; editing the JSON instead is what the check refuses.
 */

export interface DemoSource {
  /** The chip's id and label: `owner/repo`, or `owner/plugin` for one plugin of a monorepo. */
  readonly slug: string;
  /** Its `owner/repo` in the list, which the star count is read from too. */
  readonly repo: string;
  /** The stored slice of it that is audited, in `test/dogfood/`; the whole repository when left out. */
  readonly slice?: string;
  /** The report's file name in this folder. */
  readonly file: string;
  /** The directory name the tree is audited under; the report's `meta.dir` and its fix commands show it. */
  readonly name: string;
  /**
   * Passed as `--harness`, never auto-detected: a vendored plugin slice carries
   * none of its repository's harness files, so detection would fail or vary.
   */
  readonly harness: "claude-code" | "codex";
}

export const DEMO_SOURCES: readonly DemoSource[] = [
  {
    slug: "davila7/claude-code-templates",
    repo: "davila7/claude-code-templates",
    harness: "claude-code",
    file: "davila7-templates.json",
    name: "claude-code-templates",
  },
  {
    slug: "disler/claude-code-hooks-mastery",
    repo: "disler/claude-code-hooks-mastery",
    harness: "claude-code",
    file: "disler-hooks-mastery.json",
    name: "claude-code-hooks-mastery",
  },
  {
    slug: "madappgang/frontend",
    repo: "MadAppGang/claude-code",
    slice: "madappgang-frontend@6097ad4",
    harness: "claude-code",
    file: "madappgang-frontend.json",
    name: "frontend",
  },
  {
    slug: "obra/superpowers",
    repo: "obra/superpowers",
    slice: "superpowers@6fd4507",
    harness: "claude-code",
    file: "superpowers.json",
    name: "superpowers",
  },
];

/** Where the default screen the CLI printed for this demo is kept, beside its report. */
export function screenFile(s: Pick<DemoSource, "file">): string {
  return s.file.replace(/\.json$/, ".txt");
}
