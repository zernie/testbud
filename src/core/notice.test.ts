/**
 * `lineOf` (`./notice.ts`): how each notice prints for a reader shown GitHub
 * annotations or plain lines — the one table every printer renders from.
 */
import { expect, test } from "vitest";

import type { Annotations } from "./github-actions.js";
import { lineOf, type Line, type Notice } from "./notice.js";

const WARN: Notice = { kind: "annotated", level: "warning", text: "w" };
const NOTE: Notice = { kind: "annotated", level: "notice", text: "n" };
const LOG: Notice = { kind: "log", text: "l" };
const PLAIN: Notice = { kind: "warning", text: "p" };
const CAVEAT: Notice = { kind: "caveat", text: "c" };

const cases: readonly (readonly [Notice, Annotations, Line])[] = [
  [WARN, "github", { sink: "log", text: "::warning::w" }],
  [NOTE, "github", { sink: "log", text: "::notice::n" }],
  [LOG, "github", { sink: "error", text: "l" }],
  [PLAIN, "github", { sink: "warn", text: "p" }],
  [CAVEAT, "github", { sink: "stderr", text: "c" }],
  [WARN, "none", { sink: "warn", text: "w" }],
  [NOTE, "none", { sink: "log", text: "n" }],
  [LOG, "none", { sink: "error", text: "l" }],
  [PLAIN, "none", { sink: "warn", text: "p" }],
  [CAVEAT, "none", { sink: "stderr", text: "c" }],
];

test.each(cases)("%o under %s prints as %o", (notice, annotations, line) => {
  // Guards: each notice keeps the console call and the text it printed before notices were data; only an annotated one becomes a workflow command, and only on Actions.
  expect(lineOf(notice, annotations)).toEqual(line);
});
