import type { ReactNode } from "react";
import { Term } from "@/components/Term";
import { CommandBlock } from "@/components/CommandBlock";

const REPO = "https://github.com/zernie/testbud";

// Real output of `node dist/cli.js audit --no-html --no-json`, captured
// 2026-12-18 on a fixture repo named acme-app (not my-app, the README picture's
// project, so the two grades read as two projects): a CLAUDE.md importing `@docs/conventions.md`
// (the file is not there), a subagent `reviewer` listing tools Read, Grep,
// Bassh (typo) and a skill `release` whose description is "Helps.". Lines are
// cut, never edited: the harness line, the instruction-file note, the
// executing-checks note and every fix after the first are left out. Re-capture it the same way; never hand-edit the numbers.
const AUDIT_OUTPUT = `$ npx testbud audit
acme-app                                               D  64/100
  1 skill · 1 agent
────────────────────────────────────────────────────────────────

  Integrity    74  ⚠ 1 skill lacks a usable description
  Safety       90  ⚠ 1 skill can leak data
  Tests & evals –  ○ 0/2 tested · evals not run

  ℹ 1 info finding, not graded · run with --verbose

Fix first
  1. subagent reviewer asks for "Bassh", which is not a real
     tool
     → use "Bash"
                                          subagent-tool-contract
`;

/** The ring rows of AUDIT_OUTPUT, for the phone card. */
const RING_ROWS = AUDIT_OUTPUT.split("\n").filter((l) =>
  /^ {2}\S.*? {2}[⚠✗✓○]/u.test(l),
);

/** A status glyph's colour: charged, failing, clean, or not graded. */
const GLYPH: Record<string, string> = {
  "⚠": "t-warn",
  "✗": "t-bad",
  "✓": "t-ok",
  "○": "t-mut",
};

/** One output line, tinted by what it is. Colour is presentation only. */
function AuditLine({ line }: { line: string }): ReactNode {
  if (line.startsWith("$ ")) {
    return (
      <>
        <span className="t-mut">$</span>
        {line.slice(1)}
      </>
    );
  }
  // The header: the repo, then a letter and the score out of 100.
  if (/ [A-F] {2}\d+\/100$/.test(line))
    return <b className="t-warn font-bold">{line}</b>;
  if (line === "Fix first") return <b className="font-bold">{line}</b>;
  // A fix's edit, its location and rule, the tip and the "+N more" footer sit deeper.
  if (
    line.startsWith(" ".repeat(5)) ||
    line.startsWith("  +") ||
    line.startsWith("  ℹ")
  )
    return <span className="t-mut">{line}</span>;
  // A ring row: name and number, then one status glyph.
  const row = /^( {2}\S.*? {2})([⚠✗✓○])(.*)$/u.exec(line);
  if (row) {
    return (
      <>
        {row[1]}
        <span className={GLYPH[row[2] ?? ""]}>{row[2]}</span>
        {row[3]}
      </>
    );
  }
  return line;
}

const NAV_LINK =
  "ml-[22px] text-sm text-muted-foreground no-underline transition-colors hover:text-foreground";

export function Hero() {
  return (
    <header className="mx-auto w-full max-w-[1180px] px-6">
      <nav className="flex items-center justify-between py-[22px]">
        <a href="./" className="flex items-center gap-2 no-underline">
          <img
            src="./logo.png"
            alt=""
            className="h-7 w-7 rounded-md"
            width={28}
            height={28}
          />
          <span className="text-sm font-semibold">testbud</span>
        </a>
        <span>
          <a
            href={`${REPO}/blob/main/docs/README.md`}
            target="_blank"
            rel="noopener noreferrer"
            className={NAV_LINK}
          >
            Docs
          </a>
          <a
            href={REPO}
            target="_blank"
            rel="noopener noreferrer"
            className={NAV_LINK}
          >
            GitHub
          </a>
        </span>
      </nav>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-10 pb-20 pt-10 sm:pb-24 sm:pt-16 min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(0,600px)] min-[1000px]:gap-14">
        <div className="min-w-0 min-[1000px]:pt-6">
          <h1 className="mb-6 text-[clamp(34px,4.6vw,52px)] font-bold leading-[1.1] tracking-[-0.03em]">
            Test your CLAUDE.md, skills and hooks before they break a session.
          </h1>
          <p className="mb-8 max-w-[460px] text-base leading-[1.6] text-foreground/70 sm:text-lg">
            Every import, tool and skill checked against your repo, with a grade
            out of 100.
          </p>
          <CommandBlock command="npx testbud audit" />
          <p className="mt-3 text-[13px] text-muted-foreground">
            Runs locally with no API key, uploads nothing, and asks before it
            runs a model.
          </p>
        </div>

        {/* Phone: the three ring rows of the same capture, cut, never edited. */}
        <div className="min-w-0 text-left min-[1000px]:hidden">
          <Term
            title="~/acme-app · D 64/100"
            className="term-cli [&_pre]:text-[calc((100vw-72px)/34)]"
          >
            {RING_ROWS.map((line, n) => (
              <pre key={n}>
                <AuditLine line={line} />
                {"\n"}
              </pre>
            ))}
          </Term>
        </div>

        <div className="hidden min-w-0 text-left min-[1000px]:block">
          <Term title="~/acme-app" className="term-cli">
            {AUDIT_OUTPUT.split("\n").map((line, n) => (
              <pre key={n}>
                <AuditLine line={line} />
                {"\n"}
              </pre>
            ))}
          </Term>
        </div>
      </div>
    </header>
  );
}
