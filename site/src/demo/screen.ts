/**
 * The default screen of `npx testbud audit` as the demo holds it: the CLI's own
 * text with its colour codes. A baked example's screen was printed by the CLI
 * (`site/scripts/bake-demos.ts`); a typed repo's comes from the same
 * `formatFirstScreen`, painted here with the codes the CLI writes. The page
 * reads the colours back out and never rewrites a word.
 */
import type { Paint, Tone } from "@engine/term-render";

/** The SGR colour codes `src/term-colour.ts` writes (through `util.styleText`). */
const SGR: Record<Tone, number> = {
  bad: 31,
  warn: 33,
  good: 32,
  fix: 32,
  muted: 90,
};

const ESC = "\u001b";

/** Paints as the CLI does under `FORCE_COLOR`. */
export const cliPaint: Paint = (tone, text) =>
  `${ESC}[${String(SGR[tone])}m${text}${ESC}[39m`;

/** A run of text in one colour; `code` is null for uncoloured text. */
export interface Span {
  readonly code: number | null;
  readonly text: string;
}

/** A printed line as coloured runs, empty runs left out. */
export function spansOf(line: string): Span[] {
  const [head = "", ...rest] = line.split(`${ESC}[`);
  const spans = rest.map((part): Span => {
    const end = part.indexOf("m");
    const code = Number(part.slice(0, end));
    return { code: code === 39 ? null : code, text: part.slice(end + 1) };
  });
  return [{ code: null, text: head }, ...spans].filter((s) => s.text !== "");
}

/** The text without its colour codes. */
export function plainOf(text: string): string {
  return spansOf(text)
    .map((s) => s.text)
    .join("");
}
