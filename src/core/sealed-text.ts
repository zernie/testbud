/**
 * Compiled text, sealed. No compile result is a string, draft or finished, so
 * `writeFileSync(path, result.markdown)` is a type error and nothing reaches
 * the disk around the one writer, which looks at what is there first and keeps
 * a person's text (`src/host/compiled-file.io.ts`, #1763).
 *
 * {@link TEXT} is not exported: {@link openText} is the only way back to a
 * string. Outside core, which has no disk, only that writer may import this
 * module (`n/no-restricted-import`). Everyone else uses ./compiled-text.ts,
 * which answers questions about the text and never hands it over.
 */
import { checkIntegrity } from "./integrity.js";

const TEXT: unique symbol = Symbol("text");
const STAMPED: unique symbol = Symbol("stamped");

/** What a compile rendered, clean or not. */
export interface CompiledText {
  readonly [TEXT]: string;
}

/** Compiled text under a stamp that verifies: what the writer takes. */
export interface StampedMarkdown extends CompiledText {
  readonly [STAMPED]: true;
}

export const sealText = (text: string): CompiledText => ({ [TEXT]: text });

/** Seal a finished file. Throws on text whose stamp does not verify: a caller's bug. */
export function sealStamped(text: string): StampedMarkdown {
  if (checkIntegrity(text).kind !== "intact")
    throw new Error("only text under a stamp that verifies can be sealed");
  return { [TEXT]: text, [STAMPED]: true };
}

/** The text inside. */
export const openText = (sealed: CompiledText): string => sealed[TEXT];
