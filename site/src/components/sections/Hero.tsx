import type { ReactNode } from "react";
import { Check, Copy, ShieldCheck } from "lucide-react";
import { Term, TermLine, useCopy } from "@/components/Term";
import { CommandBlock } from "@/components/CommandBlock";
import { AUDIT_PROMPT } from "@/lib/prompts";
import drawn from "../../../../testbud-audit-terminal.txt?raw";

const REPO = "https://github.com/zernie/testbud";

/**
 * The hero's cut of THE ONE SAMPLE RUN: the text the README picture was drawn
 * from (`testbud-audit-terminal.txt`, written by tools/render-audit-image.ts
 * from a real `audit` of test/fixtures/acme-app, whose test fails when the
 * audit prints something else; docs/audit.md shows the same run). Lines are
 * left out, never edited: the instruction-file note (and its second line) and
 * every fix after the first.
 */
export function heroCut(text: string): string {
  const lines = text.trimEnd().split("\n");
  const second = lines.findIndex((l) => /^ {2}2\. /.test(l));
  const head = second < 0 ? lines : lines.slice(0, second);
  const note = head.findIndex((l) => /^ {2}ℹ \S+: .* unverified$/.test(l));
  const kept =
    note < 0
      ? head
      : head.filter(
          (_, i) =>
            i !== note && !(i === note + 1 && /^ {4}\S/.test(head[i] ?? "")),
        );
  while (kept.at(-1) === "") kept.pop();
  return ["$ npx testbud audit", ...kept, ""].join("\n");
}

const AUDIT_OUTPUT = heroCut(drawn);

/** The title line of the sample run: the project name, then its grade. */
const TITLE = /^(\S+) +([A-F]) +(\d+\/100)$/.exec(
  AUDIT_OUTPUT.split("\n")[1] ?? "",
);

/**
 * The phone card's lines, cut from AUDIT_OUTPUT: the ring rows, then the first
 * fix without its right-aligned rule name (the widest line, 64 columns).
 */
export const PHONE_ROWS: readonly string[] = (() => {
  const lines = AUDIT_OUTPUT.split("\n");
  const rings = lines.filter((l) => /^ {2}\S.*? {2}[⚠✗✓○]/u.test(l));
  const fix = lines.slice(lines.indexOf("Fix first"));
  return [
    ...rings,
    "",
    ...fix.filter((l) => l !== "" && !/^ {6,}\S+$/.test(l)),
  ];
})();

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

const PROMPT_LABEL = {
  idle: "Or copy a Claude Code prompt",
  copied: "Copied. Paste it in your repo.",
  failed: "Couldn't copy. See the README.",
} as const;

const NAV_LINK =
  "ml-[22px] text-sm text-muted-foreground no-underline transition-colors hover:text-foreground";

/** The quiet second way in: the same audit, as a sentence for your agent. */
function CopyPrompt() {
  const { state, copy } = useCopy(AUDIT_PROMPT);
  return (
    <button
      type="button"
      onClick={copy}
      className="flex items-center gap-1.5 text-left text-[13px] font-medium transition-colors hover:text-foreground/70"
    >
      {state === "copied" ? (
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
      ) : (
        <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden />
      )}
      <span aria-live="polite">{PROMPT_LABEL[state]}</span>
    </button>
  );
}

export function Hero() {
  return (
    <header className="mx-auto flex min-h-[100svh] w-full max-w-[1180px] flex-col px-6">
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

      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-center items-start gap-14 pb-16 pt-6 sm:pb-24 sm:pt-16 min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(0,600px)] min-[1000px]:gap-14">
        <div className="min-w-0 min-[1000px]:pt-6">
          <h1 className="mb-8 text-[clamp(34px,4.6vw,44px)] font-bold leading-[1.1] tracking-[-0.03em]">
            Test your CLAUDE.md, skills and hooks.
          </h1>
          <p className="mb-10 max-w-[460px] text-base leading-[1.6] text-foreground/70 sm:text-lg">
            Like ESLint and Jest, for your Claude Code setup. Every import, tool
            and skill checked against your repo before it breaks a session, with
            a grade out of 100.
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-5">
            <CommandBlock command="npx testbud audit" />
            <CopyPrompt />
          </div>
          {/* Apart from the two ways to start, and itself the link: no underline. */}
          <a
            href="./guides/is-testbud-safe/"
            className="mt-10 flex w-fit items-center gap-1.5 text-[13px] text-muted-foreground no-underline transition-colors hover:text-foreground"
          >
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
            <span>Uploads nothing. See what it runs&nbsp;→</span>
          </a>
        </div>

        {/* Phone: the ring rows and the first fix of the same capture, cut, never edited. */}
        <div className="min-w-0 text-left min-[1000px]:hidden">
          <Term
            title={
              TITLE ? `~/${TITLE[1]} · ${TITLE[2]} ${TITLE[3]}` : undefined
            }
            className="term-cli [&_pre]:text-[calc((100vw-72px)/36.6)]"
          >
            {PHONE_ROWS.map((line, n) => (
              <TermLine key={n} line={line}>
                <AuditLine line={line} />
              </TermLine>
            ))}
          </Term>
        </div>

        <div className="hidden min-w-0 text-left min-[1000px]:block">
          <Term
            title={TITLE ? `~/${TITLE[1]}` : undefined}
            className="term-cli"
          >
            {AUDIT_OUTPUT.split("\n").map((line, n) => (
              <TermLine key={n} line={line}>
                <AuditLine line={line} />
              </TermLine>
            ))}
          </Term>
        </div>
      </div>
    </header>
  );
}
