/** Only text under a stamp that verifies can be sealed, and it comes back whole. */
import { test } from "vitest";
import assert from "node:assert/strict";

import { addHash } from "./compile.js";
import {
  openText,
  sealStamped,
  sealText,
  type StampedMarkdown,
} from "./sealed-text.js";

test("seals compiled text and refuses anything else", () => {
  const text = addHash("# A\n\nBody.\n", "A.md.spec.ts");
  // Guards: the text that goes in is the text that comes out.
  assert.equal(openText(sealStamped(text)), text);
  // Guards: no caller can pass a person's text off as compiled.
  assert.throws(() => sealStamped("# A\n"), /stamp/);
  assert.throws(() => sealStamped(`${text}edited\n`), /stamp/);
});

test("a sealed artifact is not a string", () => {
  // @ts-expect-error -- Guards: it cannot be handed to a file write (#1763).
  const text: string = sealStamped(addHash("# A\n", "A.md.spec.ts"));
  assert.notEqual(typeof text, "string");
});

test("a draft is not a string, and not a finished file", () => {
  // @ts-expect-error -- Guards: a draft cannot be handed to a file write either.
  const text: string = sealText("# A\n");
  // @ts-expect-error -- Guards: the writer does not take a draft that failed to compile.
  const finished: StampedMarkdown = sealText("# A\n");
  assert.notEqual(typeof text, "string");
  assert.equal(openText(finished), "# A\n");
});
