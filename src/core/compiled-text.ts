/**
 * What may be asked about compiled text without getting it (./sealed-text.ts
 * says why it is sealed).
 */
import { openText, type CompiledText } from "./sealed-text.js";

export type { CompiledText, StampedMarkdown } from "./sealed-text.js";

/** Two compiles that render the same file; both absent counts as the same. */
export const sameText = (
  a: CompiledText | undefined,
  b: CompiledText | undefined,
): boolean =>
  a === undefined || b === undefined ? a === b : openText(a) === openText(b);

/** How big the file is, in the two units the harnesses cap. */
export interface TextSize {
  readonly chars: number;
  readonly bytes: number;
}

export function sizeOfText(text: CompiledText): TextSize {
  const opened = openText(text);
  return {
    chars: opened.length,
    bytes: new TextEncoder().encode(opened).length,
  };
}
