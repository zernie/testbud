// Relative, not `@/`: the guide pages render this footer too (GuidePage.tsx
// imports it relatively for the same reason).
import { FEATURED_GUIDES } from "../guides/featured";

const REPO = "https://github.com/zernie/testbud";
const DOCS = `${REPO}/blob/main/docs`;

interface Link {
  readonly href: string;
  readonly text: string;
}

/** Every way to check each feature lives in its guide, not on the page. */
const BY_FEATURE: readonly Link[] = [
  { text: "CLAUDE.md", href: `${DOCS}/checking/instruction-files.md` },
  { text: "Skills", href: `${DOCS}/checking/skills.md` },
  { text: "Subagents", href: `${DOCS}/checking/subagents.md` },
  { text: "Hooks", href: `${DOCS}/checking/hooks.md` },
];

const LINK =
  "text-muted-foreground no-underline transition-colors hover:text-foreground";

/** One labelled column of links. */
function Column({ label, links }: { label: string; links: readonly Link[] }) {
  return (
    <div>
      <p className="mb-3 text-[13px] font-medium text-foreground">{label}</p>
      <ul className="space-y-2">
        {links.map((l) => (
          <li key={l.href}>
            <a
              href={l.href}
              {...(l.href.startsWith("http")
                ? { target: "_blank", rel: "noopener noreferrer" }
                : {})}
              className={LINK}
            >
              {l.text}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The site footer and its one sitemap: the site's guides, the docs by feature,
 * the reference docs, then the project's own links. `base` is the relative path from the page to
 * the site root ("./" on the landing, "../../" on a guide), so the site's own
 * links hold under Vite's `base: "./"` on every page.
 */
export function Footer({ base = "./" }: { base?: string }) {
  return (
    <footer className="bg-zinc-50">
      <div className="mx-auto w-full max-w-[1180px] px-6 pb-10 pt-16 text-sm sm:pt-24">
        <nav
          aria-label="Site map"
          className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4"
        >
          <Column
            label="Guides"
            links={[
              ...FEATURED_GUIDES.map((g) => ({
                href: `${base}guides/${g.slug}/`,
                text: g.label,
              })),
              { href: `${base}guides/`, text: "All guides →" },
            ]}
          />
          <Column label="Check by feature" links={BY_FEATURE} />
          <Column
            label="Reference"
            links={[
              {
                href: `${DOCS}/harness-testing.md#whats-covered-today`,
                text: "What you can test",
              },
              {
                href: `${DOCS}/for-plugin-authors.md`,
                text: "For plugin authors",
              },
              {
                href: `${DOCS}/compiled-hooks.md`,
                text: "Compiled hooks (experimental)",
              },
              { href: `${DOCS}/README.md`, text: "All docs →" },
            ]}
          />
          <Column
            label="Project"
            links={[
              { href: REPO, text: "GitHub" },
              {
                href: "https://www.npmjs.com/package/testbud#provenance",
                text: "npm (signed builds)",
              },
              {
                href: `${base}guides/is-testbud-safe/`,
                text: "Is testbud safe?",
              },
              { href: `${base}comparison/`, text: "Compare" },
              {
                href: "https://arxiv.org/abs/2611.04367",
                text: "Study: how often Claude Code breaks a rule",
              },
            ]}
          />
        </nav>
        <p className="mt-14 text-[13px] text-muted-foreground">testbud · MIT</p>
      </div>
    </footer>
  );
}
