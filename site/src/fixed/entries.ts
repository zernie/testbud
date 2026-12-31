/**
 * Agent-setup fixes in other open source projects, sent or reported: what each one does and how it
 * was checked, written by hand. Whether it is merged comes from `status.json`, which `scripts/refresh-fixes.ts`
 * reads from GitHub at every deploy; `fixes.ts` joins the two. To add a fix: the landing-site
 * skill, "Fixes sent to other projects".
 */
export interface Entry {
  /** `owner/name` on GitHub. */
  readonly repo: string;
  readonly pull: number;
  /** The project's own name, where the repository's name alone does not say it. */
  readonly name?: string;
  /** What the fix does, never a verdict on the project. */
  readonly what: string;
  readonly checked: string;
  /** `testbud audit` reported this exact problem. Set only when a saved run shows it. */
  readonly foundWithTestbud?: true;
  /**
   * Set when zernie reported the problem and the project wrote the fix, so `pull` is theirs.
   * `issue` is the public report; leave it out for a private one, and add that entry only after
   * the project agreed to be listed.
   */
  readonly reported?: { readonly issue?: number };
}

export const ENTRIES: readonly Entry[] = [
  {
    repo: "giuseppe-trisciuoglio/developer-kit",
    pull: 206,
    what: "Removes AskUserQuestion, a tool subagents cannot use, from the tools list of two subagents.",
    checked: "testbud audit names the tool and the fix.",
    foundWithTestbud: true,
  },
  {
    repo: "getsentry/sentry",
    pull: 135929,
    what: "Updates paths and names in six skill files to where the code lives now.",
    checked: "Every new path exists at the base commit.",
  },
  {
    repo: "rails/rails",
    pull: 60979,
    what: "Updates four lines of AGENTS.md: the release task, the Gemfile, the docs command and the tag helpers path.",
    checked: "Each path and command compared with the repository.",
  },
  {
    repo: "mozilla/pdf.js",
    pull: 22835,
    what: "Aligns the code style in AGENTS.md with the project's Prettier config and updates three file names.",
    checked: "Compared with .prettierrc, and Prettier passes.",
  },
  {
    repo: "shadcn-ui/ui",
    pull: 13331,
    name: "shadcn/ui",
    what: "Updates the template list in the shadcn skill to the ones the CLI accepts, adding astro and laravel.",
    checked: "Matches the list the CLI prints, shadcn 4.24.1.",
  },
  {
    repo: "mui/material-ui",
    pull: 50244,
    what: "Updates the prose check in AGENTS.md to pnpm valelint, and the list of Button files.",
    checked: "Ran the command: exit 1 before, 0 after.",
  },
  {
    repo: "strapi/strapi",
    pull: 29325,
    what: "Updates two paths in AGENTS.md: the content types example and the migration script.",
    checked: "Every new path exists at the base commit.",
  },
  {
    repo: "cline/cline",
    pull: 16215,
    what: "Runs two scripts of the Claude Code web setup hook from apps/vscode, where they live now.",
    checked: "Ran both scripts: exit 1 before, 0 after.",
  },
  {
    repo: "continuedev/continue",
    pull: 13622,
    what: "Updates the CLI skill to cn review, the new name of cn check, and three lines of AGENTS.md.",
    checked: "Ran each command on CLI 1.5.47: exit 1 before, 0 after.",
  },
  {
    repo: "Yeachan-Heo/oh-my-claudecode",
    pull: 6173,
    what: "Removes two setup hooks that were registered under an event that never starts them, and cleans up old state when a session ends.",
    checked:
      "The maintainer confirmed the report, and hooks.json on the dev branch no longer lists the two scripts.",
    reported: { issue: 5290 },
  },
];
