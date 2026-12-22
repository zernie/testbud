import { plainOf, spansOf } from "@/demo/screen";

/**
 * What `npx testbud audit` prints by default, whole: the title and grade, the
 * ring rows, the alerts and "Fix first". The text is the CLI's own
 * (`@/demo/screen`); this file only colours it, and hangs a line that still wraps under its own text.
 */

/** The command the screen is the output of. */
const PROMPT = "$ npx testbud audit";

const CLASS: Record<number, string> = {
  31: "t-bad",
  33: "t-warn",
  32: "t-ok",
  90: "t-mut",
};

const RULE = /^─+$/u;

// A line's own indent: leading spaces plus one glyph or a fix's number.
const PREFIX = /^ *(?:(?:[→●◑○✗✓⚠ℹ]|\d+\.) +)?/u;

/** How many columns a wrapped line's continuation sits in, under its own text. */
export function hangOf(line: string): number {
  // Edge padding is not an indent: a rule name alone on its line starts with it.
  if (/^ {8,}/u.test(line)) return 0;
  return PREFIX.exec(line)?.[0].length ?? 0;
}

/** The command and its output with no colour, for the Copy button. */
export function plainText(screen: string): string {
  return `${PROMPT}\n${plainOf(screen)}`;
}

/** The screen, tinted, inside a `<Term>`. A long line wraps under its own
 *  text (a hanging indent), not at column 0. */
export function AuditLines({ screen }: { screen: string }) {
  return (
    <pre>
      <div>
        <span className="t-mut">$</span>
        {PROMPT.slice(1)}
      </div>
      <div>{"\u00a0"}</div>
      {screen.split("\n").map((line, i) => {
        const plain = plainOf(line);
        const hang = hangOf(plain);
        return (
          <div
            key={i}
            data-hang={hang}
            className={
              RULE.test(plain) ? "overflow-hidden !whitespace-pre" : ""
            }
            style={{ paddingLeft: `${hang}ch`, textIndent: `-${hang}ch` }}
          >
            {line === ""
              ? "\u00a0"
              : spansOf(line).map((s, at) => (
                  <span
                    key={at}
                    className={s.code === null ? undefined : CLASS[s.code]}
                  >
                    {s.text}
                  </span>
                ))}
          </div>
        );
      })}
    </pre>
  );
}
