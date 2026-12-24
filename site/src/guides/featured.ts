/**
 * The guides the homepage links by name, with the short label that fits its "Guides" line. A slug
 * names a file in `docs/guides/`; `site/scripts/guide-pages.test.ts` fails when one does not.
 */
export const FEATURED_GUIDES: readonly {
  readonly slug: string;
  readonly label: string;
}[] = [
  { slug: "claude-skill-not-triggering", label: "Skill not triggering?" },
  { slug: "how-to-test-claude-skills", label: "How to test skills" },
  {
    slug: "claude-plugin-eval-vs-testbud",
    label: "claude plugin eval vs testbud",
  },
  { slug: "skill-creator-vs-testbud", label: "skill-creator vs testbud" },
  { slug: "agents-md-vs-claude-md", label: "AGENTS.md vs CLAUDE.md" },
];
