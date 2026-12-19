import { useState } from "react";
import { CodeBlock } from "@/components/CodeBlock";
import { cn } from "@/lib/utils";
import { Term } from "@/components/Term";
import { Section } from "@/components/Section";

const DOCS = "https://github.com/zernie/testbud/blob/main/docs";

// The same rule written two ways (docs/lint.md): a
// comment in CLAUDE.md, checked by `lint`, or a typed spec (`testbud/spec`),
// checked when `compile` writes CLAUDE.md. Markdown is the first tab.
const MARK = `<!-- testbud:enforce eslint/no-console "Route output through logger.ts" -->`;

// Real output of `npx testbud lint CLAUDE.md`, captured 2026-12-18 in a project
// whose eslint config turns `no-console` off and whose CLAUDE.md holds MARK on
// line 3. Exit code 2. Lines are cut, never edited: the other checks' sections
// are left out.
const MARK_OUTPUT = `✗ [mark-refs] line 3: Rule "eslint/no-console" exists but is disabled in eslint config

1 finding: 1 error, 0 warnings (exit 2)`;

const SPEC = `import { instructionFile, enforce } from "testbud/spec";

export default instructionFile({
  rules: {
    logging: enforce("eslint/no-console",
      "Route output through logger.ts"),
  },
});`;

// Real output of `npx testbud compile` on SPEC, captured 2026-12-15 in a
// project whose eslint config turns `no-console` off. Lines are cut, never
// edited: the blank line and the closing summary are left out. Exit code 1.
const RULE_OUTPUT = `✗ CLAUDE.md.spec.ts: 1 error
  [invalid-rule] Rule "eslint/no-console" exists but is disabled in eslint config
  → CLAUDE.md was not written; the previous version is left in place.`;

// Real output of `testbud lint`, captured 2026-12-15: a 63,011-char CLAUDE.md
// with a recorded baseline, then two lines added. Exit code 2. Lines are cut,
// never edited: the other checks' sections and the advice list are left out.
// Do not hand-edit the numbers.
const CREEP_OUTPUT = `$ npx testbud lint
  ✗ [context-creep] always-loaded context is over the harness's limit: instructions (with the selected output style) 63,091 chars, limit 40,000 (the harness's own), 23,091 over; the harness warns and still loads it, so every character is paid on every request
  Grew 63,011 → 63,091 chars (+80) over the recorded baseline. Changed: CLAUDE.md (instructions) +80.

1 finding: 1 error, 0 warnings (exit 2)`;

function DocLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-4 inline-block text-[15px] font-medium text-foreground underline decoration-zinc-300 underline-offset-4 transition-colors hover:decoration-zinc-900"
    >
      {children}
    </a>
  );
}

type Way = "md" | "spec";

const WAYS: ReadonlyArray<{ way: Way; label: string }> = [
  { way: "md", label: "CLAUDE.md" },
  { way: "spec", label: "CLAUDE.md.spec.ts" },
];

function Output({ text }: { text: string }) {
  return (
    <pre className="mt-1 whitespace-pre-wrap">
      {text.split("\n").map((line, i) => (
        <span key={i} className={i === 0 ? "t-bad block" : "block"}>
          {line === "" ? "\u00a0" : line}
        </span>
      ))}
    </pre>
  );
}

function MarkPanel() {
  return (
    <Term title="CLAUDE.md" copyText={MARK} className="h-full">
      <pre className="whitespace-pre-wrap break-words text-[12px]">{MARK}</pre>
      <pre className="mt-5">
        <span className="t-mut">$</span> npx testbud lint
      </pre>
      <Output text={MARK_OUTPUT} />
    </Term>
  );
}

function SpecPanel() {
  return (
    <Term title="CLAUDE.md.spec.ts" copyText={SPEC} className="h-full">
      <CodeBlock
        code={SPEC}
        language="typescript"
        className="rounded-none border-0 bg-transparent! p-0! text-[12px]"
      />
      <pre className="mt-5">
        <span className="t-mut">$</span> npx testbud compile
      </pre>
      <Output text={RULE_OUTPUT} />
    </Term>
  );
}

/** The same rule as a markdown comment or a typed spec. Both panels sit in
 * one grid cell, so the box keeps the taller panel's height and the page does
 * not jump when the tab changes. */
function RuleTabs() {
  const [way, setWay] = useState<Way>("md");
  return (
    <div>
      <div
        role="tablist"
        aria-label="Where the rule is written"
        className="mb-2 flex gap-1"
      >
        {WAYS.map((w) => (
          <button
            key={w.way}
            type="button"
            role="tab"
            aria-selected={way === w.way}
            onClick={() => setWay(w.way)}
            className={cn(
              "rounded-md px-2.5 py-1 font-mono text-[13px] transition-colors",
              way === w.way
                ? "bg-zinc-900 text-white"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {w.label}
          </button>
        ))}
      </div>
      <div className="grid">
        <div
          role="tabpanel"
          className={cn(
            "col-start-1 row-start-1 min-w-0",
            way !== "md" && "invisible",
          )}
        >
          <MarkPanel />
        </div>
        <div
          role="tabpanel"
          className={cn(
            "col-start-1 row-start-1 min-w-0",
            way !== "spec" && "invisible",
          )}
        >
          <SpecPanel />
        </div>
      </div>
    </div>
  );
}

export function Lint() {
  return (
    <Section
      id="lint"
      verb="lint"
      title="keeps CLAUDE.md honest and small."
      lead="Every file, script and linter rule your CLAUDE.md marks is real and on. It loads your linter config, calls no model, and fails CI."
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-14 min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] min-[1000px]:gap-16">
        <div className="min-w-0">
          <h3 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">
            A rule your linter has disabled
          </h3>
          <p className="mb-5 mt-1.5 text-muted-foreground">
            Your CLAUDE.md says &quot;route output through logger.ts&quot;, and
            ESLint&apos;s no-console rule enforces it. Switch that rule off and
            nothing enforces the instruction anymore. testbud fails until the
            rule is back on. Name the rule in a comment in CLAUDE.md, or in a
            typed spec.
          </p>
          <RuleTabs />
          <DocLink href={`${DOCS}/lint.md`}>How rule checks work →</DocLink>
        </div>
        <div className="min-w-0">
          <h3 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">
            A CLAUDE.md that keeps growing
          </h3>
          <p className="mb-5 mt-1.5 text-muted-foreground">
            Claude Code sends all of it with every request. You pay for each
            line every time, and a long file buries the rules that matter. Once
            it is over Claude Code&apos;s limit,{" "}
            <code className="font-mono text-[15px]">init</code> records its
            size, and <code className="font-mono text-[15px]">lint</code> fails
            when it grows past that.
          </p>
          <Term>
            {CREEP_OUTPUT.split("\n").map((line, n) => (
              <pre key={n} className="whitespace-pre-wrap">
                {line.startsWith("$ ") ? (
                  <>
                    <span className="t-mut">$</span>
                    {line.slice(1)}
                  </>
                ) : line.trimStart().startsWith("✗") ? (
                  <span className="t-bad">{line}</span>
                ) : (
                  line
                )}
                {"\n"}
              </pre>
            ))}
          </Term>
          <DocLink href={`${DOCS}/rules/context-creep.md`}>
            How the context check works →
          </DocLink>
        </div>
      </div>
    </Section>
  );
}
