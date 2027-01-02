/**
 * A compiled file's text, sealed: the only thing the writer of compiled files
 * takes (`src/host/compiled-file.io.ts`), and the only thing it takes it from.
 *
 * It is NOT a string. `writeFileSync(path, artifact)` is a type error, so a
 * compile result cannot reach the disk around the writer, which is the one
 * place that looks at what is there first and keeps a person's text (#1763).
 * {@link TEXT} is not exported, so no other module can build one or read one
 * without calling the two functions below.
 */
import { checkIntegrity } from "./integrity.js";

const TEXT: unique symbol = Symbol("text");

/** Compiled text under a stamp that verifies. */
export interface StampedMarkdown {
  readonly [TEXT]: string;
}

/** Seal compiled text. Throws on text whose stamp does not verify: a caller's bug. */
export function sealStamped(text: string): StampedMarkdown {
  if (checkIntegrity(text).kind !== "intact")
    throw new Error("only text under a stamp that verifies can be sealed");
  return { [TEXT]: text };
}

/** The text inside. */
export const stampedText = (sealed: StampedMarkdown): string => sealed[TEXT];
