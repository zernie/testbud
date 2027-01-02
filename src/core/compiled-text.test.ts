/** Questions about compiled text answered without handing the text over. */
import assert from "node:assert/strict";
import { test } from "vitest";

import { sameText, sizeOfText } from "./compiled-text.js";
import { sealText } from "./sealed-text.js";

test("two renders are the same file only when every byte is", () => {
  // Guards: two harnesses that want other bytes at one path are told so.
  assert.equal(sameText(sealText("a"), sealText("a")), true);
  assert.equal(sameText(sealText("a"), sealText("b")), false);
  assert.equal(sameText(sealText("a"), undefined), false);
  assert.equal(sameText(undefined, undefined), true);
});

test("a size is given in both units", () => {
  assert.deepEqual(sizeOfText(sealText("é")), { chars: 1, bytes: 2 });
});
