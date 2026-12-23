/**
 * One ring row of the plain `audit` first screen (`audit-first-screen.ts`):
 * its column layout and the few plain words it says for its costliest
 * problem. The row fits {@link WIDTH} columns like the fixes under it; the
 * long label of each deduction (`score-core.ts`) stays in `--verbose`, the
 * HTML report and the JSON.
 */
import { WIDTH } from "./audit-fix-lines.js";
import { PRINTED_RINGS, type DeductionId } from "./score-core.js";

/** The width a ring row must fit: the first screen's. */
export const ROW_WIDTH = WIDTH;

/** A ring row's number: its visible text, and how to paint it. */
export interface RowNumber {
  readonly text: string;
  readonly paint: (text: string) => string;
}

/** What an advisory row prints where a graded row prints its number: it grades nothing. */
export const ADVISORY_NUMBER: RowNumber = { text: "–", paint: (t) => t };

/** The widest number a graded row prints: `100` or `n/a`. */
const GRADED_NUMBER_WIDTH = 3;

/** The number a ring row can print at its widest: a dash for the advisory ring. */
const numberWidth = (advisory: boolean): number =>
  advisory ? ADVISORY_NUMBER.text.length : GRADED_NUMBER_WIDTH;

/**
 * The field the name and the number share. The number is right-aligned to the
 * field's edge, so every number ends in one column and every status starts in
 * one column; the name fills from the left and may run into the blank part of
 * the number column, which only the advisory row's dash leaves. Derived from
 * the printed names, so a longer name widens the field instead of touching the
 * number.
 */
export const NAME_FIELD_WIDTH = Math.max(
  ...PRINTED_RINGS.map((r) => r.label.length + 1 + numberWidth(r.advisory)),
);

/** What a unit holding all three trifecta tools does, in plain words. */
const LEAK = "can leak data";

/** What the Safety ring says when nothing is charged. */
export const SAFETY_ALL_CLEAR = "nothing here can leak your data";

/** The same, beside hook lines no check read: a hook script can send data too. */
export const SAFETY_ALL_CLEAR_CHECKED = "no skill or agent can leak your data";

/**
 * A ring row's words for one deduction, for one and for many. `subject:
 * "count"` reads after the bare count (`1 hook never fires`); `subject:
 * "units"` reads after the count and the kind of unit it is about (`2 skills
 * can leak data`), which only the scan knows.
 */
export type RowPhrase =
  | {
      readonly subject: "count";
      readonly one: string;
      readonly many: string;
    }
  | {
      readonly subject: "units";
      readonly one: string;
      readonly many: string;
    };

/**
 * THE short words a ring row says for its costliest deduction. The row has 64
 * columns, so each phrase is a few plain words; the deduction's own `label`
 * (printed by `--verbose` and the HTML report) keeps the whole explanation.
 * Keyed by every deduction, so a new one without row words does not compile.
 */
export const ROW_PHRASE: { readonly [K in DeductionId]: RowPhrase } = {
  "trifecta-unit": {
    subject: "units",
    one: LEAK,
    many: LEAK,
  },
  "trifecta-session": {
    subject: "units",
    one: LEAK,
    many: LEAK,
  },
  "missing-hook": {
    subject: "count",
    one: "hook script is missing",
    many: "hook scripts are missing",
  },
  "hook-event": {
    subject: "count",
    one: "hook has an unknown event",
    many: "hooks have an unknown event",
  },
  "hook-block": {
    subject: "count",
    one: "hook does not really block",
    many: "hooks do not really block",
  },
  "dead-matcher": {
    subject: "count",
    one: "hook never fires",
    many: "hooks never fire",
  },
  import: {
    subject: "count",
    one: "import names a missing file",
    many: "imports name a missing file",
  },
  "skill-ref": {
    subject: "count",
    one: "name may be a skill typo",
    many: "names may be skill typos",
  },
  "no-description": {
    subject: "count",
    one: "skill lacks a usable description",
    many: "skills lack a usable description",
  },
  overlap: {
    subject: "count",
    one: "pair of skills look alike",
    many: "pairs of skills look alike",
  },
  "dead-tool": {
    subject: "count",
    one: "agent tool does not exist",
    many: "agent tools do not exist",
  },
  "disallowed-typo": {
    subject: "count",
    one: "blocked tool is misspelled",
    many: "blocked tools are misspelled",
  },
  "allowed-tools-typo": {
    subject: "count",
    one: "allowed tool is misspelled",
    many: "allowed tools are misspelled",
  },
  frontmatter: {
    subject: "count",
    one: "required field is missing",
    many: "required fields are missing",
  },
  "frontmatter-value": {
    subject: "count",
    one: "agent has a bad model or color",
    many: "agents have a bad model or color",
  },
  "mcp-server": {
    subject: "count",
    one: "MCP server cannot start",
    many: "MCP servers cannot start",
  },
  "mcp-hook": {
    subject: "count",
    one: "MCP hook is incomplete",
    many: "MCP hooks are incomplete",
  },
  fence: {
    subject: "count",
    one: "skill cannot load (bad header)",
    many: "skills cannot load (bad header)",
  },
  "plugin-layout": {
    subject: "count",
    one: "folder is in the wrong place",
    many: "folders are in the wrong place",
  },
  unclaimed: {
    subject: "count",
    one: "folder is never loaded",
    many: "folders are never loaded",
  },
};

/** What a row phrase is said about: the printed count, the number it agrees with, the unit noun. */
export interface RowCount {
  /** As the row prints it: `6`, or `2 of 15`. */
  readonly count: string;
  readonly n: number;
  /** `skills`, `agent`, …: read only by a `subject: "units"` phrase. */
  readonly unitNoun?: string;
}

/**
 * A ring row's status words: `count`, the unit noun when the phrase needs one,
 * then the phrase agreeing with `n`.
 */
export function rowPhrase(id: DeductionId, at: RowCount): string {
  return phraseText(ROW_PHRASE[id], at);
}

/** {@link rowPhrase} for a phrase in hand: what a test walking the table calls. */
export function phraseText(p: RowPhrase, at: RowCount): string {
  const words = at.n === 1 ? p.one : p.many;
  switch (p.subject) {
    case "count":
      return `${at.count} ${words}`;
    case "units":
      return `${at.count} ${at.unitNoun ?? "units"} ${words}`;
  }
}

/**
 * A ring row from its parts: `  Integrity    77  ⚠ …`, `status` already
 * painted. The one place the row's columns are laid out, so its width is
 * tested here.
 */
export function ringRow(label: string, num: RowNumber, status: string): string {
  const gap = Math.max(1, NAME_FIELD_WIDTH - label.length - num.text.length);
  return `  ${label}${" ".repeat(gap)}${num.paint(num.text)}  ${status}`;
}
