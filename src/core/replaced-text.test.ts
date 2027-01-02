/** What a compiled file would replace: nothing, testbud's own output, or a person's text. */
import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { addHash } from "./compile.js";
import { sha256short } from "./hash.js";
import { readReplaced } from "./replaced-text.js";

const SPEC = "CLAUDE.md.spec.ts";
const NEXT = addHash("# Rules\n\nFrom the spec.\n", SPEC);
const LAST = addHash("# Rules\n\nAn earlier compile.\n", SPEC);
const read = (onDisk: string | undefined) =>
  readReplaced(onDisk, NEXT, sha256short);

describe("readReplaced", () => {
  it.each([
    ["no file", undefined, "nothing"],
    ["an empty file", " \n\n", "own-output"],
    ["the last compile, unedited", LAST, "own-output"],
    [
      "the last compile after a CRLF checkout",
      LAST.replaceAll("\n", "\r\n"),
      "own-output",
    ],
    [
      "a compile by a release published as vigiles",
      LAST.replace("testbud:", "vigiles:"),
      "own-output",
    ],
    [
      "the adopted original, before its first compile",
      "# Rules\nFrom the spec.  \r\n",
      "own-output",
    ],
  ] as const)("%s: nothing to keep", (_, onDisk, kind) => {
    // Guards: no false "you wrote this" on text the compile holds or wrote.
    assert.equal(read(onDisk).kind, kind);
  });

  it.each([
    ["written by hand", "# Mine\n", "unstamped"],
    ["compiled, then edited", `${LAST}Mine.\n`, "edited"],
    [
      "compiled as vigiles, then edited",
      `${LAST.replace("testbud:", "vigiles:")}Mine.\n`,
      "unstamped",
    ],
    [
      "the same words in another indent",
      "# Rules\n  From the spec.\n",
      "unstamped",
    ],
  ] as const)("%s: a person's text", (_, text, why) => {
    // Guards: the whole text is handed on, so the copy is complete.
    assert.deepEqual(read(text), { kind: "hand-text", text, why });
  });
});
