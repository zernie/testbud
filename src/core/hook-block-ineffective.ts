/**
 * Hook-block-ineffective detector — the #1 verified hook pain ("false confidence").
 *
 * A safety hook that LOOKS like it blocks but SILENTLY DOESN'T. Two shapes:
 *
 * 1. **wrong-event** — the script tries to block (contains `exit 2`, a legacy
 *    `"decision":"block"` JSON, or a `"permissionDecision":"deny"`) but is
 *    registered on an event where a block is SILENTLY IGNORED ENTIRELY —
 *    SessionStart / SessionEnd / Notification, where exit 2 writes
 *    stderr only to the user (no veto, no model feedback). (#19009 names the
 *    class.) That nothing is blocked is certain; that the author meant to block
 *    is a guess, so the rule charges nothing for it. NB `PostToolUse`
 *    is deliberately NOT flagged: there exit 2 feeds stderr back to the model — a
 *    legitimate FEEDBACK channel (a nudge/lint hook), not a failed block, and the
 *    block-vs-feedback intent isn't deterministically separable.
 *
 * 2. **wrong-field** — the hook IS on an event it could stop, and its answer is
 *    one the harness drops: `"decision":"deny"` (that field knows `"block"`), or
 *    a `permissionDecision` with no `hookEventName` beside it. Which answers are
 *    dropped is the adapter's to say (`HookProtocol.experimental_answerEffect`),
 *    the same reader `runHook` asks. It is asked only about JSON the script
 *    writes out whole. Without a reader, only `"decision":"deny"` is known.
 *
 * Both shapes cause identical user-visible behaviour: the hook "works" (exits,
 * no crash) but never actually stops anything. The only signal is "why did this
 * run anyway?" after an incident.
 *
 * FP-SAFETY — conservative literal patterns only, `warn` severity by default:
 *   - `exit 2` is matched by a shell-context regex that requires surrounding
 *     whitespace/control chars to avoid false-positives on `exit 200` or a
 *     `git status --exit-code 2` argument. A sentence that prints `exit 2`
 *     matches too, for a hook line is never parsed: one more reason the
 *     wrong-event finding asks and charges nothing.
 *   - JSON decision patterns are matched literally (no partial JSON walking).
 *   - Nothing is flagged on an unknown event (we only know which events CAN
 *     block because the caller injected that set).
 *
 * HARNESS-NEUTRAL — the sets of blocking events and permission-decision events
 * are INJECTED from the dialect (never hard-coded here). The caller supplies the
 * Claude Code sets; a Codex adapter supplies its own. This is the same
 * dependency-injection pattern used by `verifyHookEvents` and `verifyToolContract`
 * (core ⊄ adapter — one-detector-no-drift).
 *
 * ONE detector reused by scan + the `hook-block-ineffective` lint rule (two
 * callers, no drift). See `research/hook-pain-points.md` for the verified corpus
 * and `docs/compiled-hooks.md` for the authoritative fix (compiled hooks make
 * this whole class unrepresentable).
 *
 * Node-free: the `readFileSync` IO is REQUIRED (injected by the caller — the disk
 * scan passes `node:fs`, the browser engine a map-backed read), so this module
 * never statically imports `node:fs` and bundles clean in a browser.
 */

import { uniqueBy } from "remeda";

import type { HookAnswerReader } from "./hook-answer-effect.js";
import {
  holdsAction,
  literalAnswers,
  type DroppedAnswer,
} from "./hook-literal-answers.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The two "looks like it blocks but doesn't" failure shapes. */
export type HookBlockKind = "wrong-event" | "wrong-field";

/** One false-confidence finding: a hook that appears to block but silently won't. */
export interface HookBlockFinding {
  readonly event: string;
  readonly kind: HookBlockKind;
  /** The hook script that was inspected (path if resolved from a script file, else null = inline command). */
  readonly scriptPath: string | null;
  readonly message: string;
}

/** A single hook registration to inspect. */
export interface HookScriptEntry {
  readonly event: string;
  readonly matcher?: string;
  /** The hook command line as registered. */
  readonly command: string;
  /** Resolved path to the script file the command runs, if known (else null → inspect `command`). */
  readonly scriptPath?: string | null;
}

/** Options for {@link hookBlockIssues}. All fields are injectable for testability. */
export interface HookBlockOptions {
  /**
   * Events on this harness where a block decision (`exit 2` / a deny field) is
   * SILENTLY IGNORED ENTIRELY — no veto AND no feedback to the model (Claude
   * Code's `SessionStart`/`SessionEnd`/`Notification`: exit 2 there
   * only writes stderr to the user). These are the ONLY events the "wrong-event"
   * check fires on, so it stays FP-safe.
   *
   * Deliberately EXCLUDES `PostToolUse`: a `PostToolUse` exit 2 feeds stderr back
   * to the model — a legitimate FEEDBACK channel, NOT a failed block — so flagging
   * it would cry wolf on every nudge/lint hook. A hook that exits 2 on `PostToolUse`
   * intending to BLOCK is misguided, but that intent is not deterministically
   * distinguishable from feedback, so we don't flag it.
   */
  readonly noEffectEvents: ReadonlySet<string>;
  /**
   * Events with a structured `permissionDecision` field (e.g. `PreToolUse`),
   * where a deny can be written into the wrong one of the two fields.
   */
  readonly permissionDecisionEvents: ReadonlySet<string>;
  /** How the harness reads an answer, when its adapter says. */
  readonly answerEffect?: HookAnswerReader;
  /**
   * REQUIRED file read (the disk caller injects `node:fs`
   * `readFileSync(p, "utf8")`; the browser engine a map-backed read). Should
   * return `""` on any error so a missing / unreadable script doesn't crash the
   * detector — it simply produces no findings for that entry.
   */
  readonly readFileSync: (p: string) => string;
}

// ---------------------------------------------------------------------------
// Block-mechanism patterns (conservative / FP-safe)
// ---------------------------------------------------------------------------

/**
 * An `exit 2` statement.
 *
 * Requires a shell-context separator before `exit` (start-of-line, whitespace,
 * `;`, `&`, `|`) and word-boundary / separator after `2` — so `exit 200` and
 * `--exit-code 2` are NOT matched.
 */
const EXIT_2 = /(^|[\s;&|])exit\s+2(\s|;|$|['")])/m;

/**
 * A status-2 exit in a NON-shell hook script (a hook file may be `.js`/`.mjs`/
 * `.py`/`.rb`): `process.exit(2)` (Node), `sys.exit(2)` / `exit(2)` (Python),
 * `Process.exit(2)` / `exit(2)` (Ruby), `os._exit(2)`. So a guard written in
 * Node/Python on a no-effect event isn't shown clean.
 */
const EXIT_2_CODE =
  /\b(?:process\.exit|sys\.exit|os\._exit|Process\.exit|exit)\s*\(\s*2\s*\)/;

/** The top-level `"decision":"block"`, or `"deny"`, which that field ignores. */
const DECISION_BLOCK = /"decision"\s*:\s*"block"/;
const DECISION_DENY = /"decision"\s*:\s*"deny"/;

/** The structured answer: `"permissionDecision":"deny"` or `"ask"`. */
const PERMISSION_DENY = /"permissionDecision"\s*:\s*"(deny|ask)"/;

// ---------------------------------------------------------------------------
// Detector
// ---------------------------------------------------------------------------

/**
 * Drop FULL-LINE comments (a line whose first non-whitespace char is `#` — shell /
 * Python / Ruby — or `//` — JS) before scanning for block mechanisms, so an
 * `exit 2` merely MENTIONED in a comment/shebang isn't read as a real block
 * attempt (dogfood D2). Deliberately full-line only: a real `exit 2` statement
 * never starts with `#`, and stripping inline `# …` would risk removing a `#`
 * inside a quoted string (under-detecting a genuine block).
 */
function stripFullLineComments(text: string): string {
  return text
    .split("\n")
    .filter((line) => {
      const t = line.trimStart();
      return !t.startsWith("#") && !t.startsWith("//");
    })
    .join("\n");
}

/** The ways a script's text says it blocks. */
interface Attempts {
  /** It holds an answer that may block. */
  readonly blocks: boolean;
  /** It answers `"decision":"deny"`, which no harness reads. */
  readonly denies: boolean;
}

const attemptsIn = (text: string): Attempts => ({
  // `"continue": false` is no block attempt: it ends the turn, which a hook on
  // any event may want (#174).
  blocks: [EXIT_2, EXIT_2_CODE, DECISION_BLOCK, PERMISSION_DENY].some((p) =>
    p.test(text),
  ),
  denies: DECISION_DENY.test(text),
});

/** How to refuse, in words every harness measured acts on. */
const REFUSE = `Write {"decision":"block","reason":"<why>"}, or exit 2 with the reason on stderr`;

const droppedText = (event: string, { text, why }: DroppedAnswer): string =>
  `This hook answers ${text.replace(/\s+/g, " ")} on "${event}", and nothing is blocked. ${why}. ${REFUSE}.`;

/** The message of an answer the harness's reader drops, when that is all the script says. */
function readerFinding(
  text: string,
  event: string,
  reads: HookAnswerReader,
): string | undefined {
  if (!holdsAction(reads, event)) return undefined;
  const { dropped, rest } = literalAnswers(text, event, reads);
  // Any other answer that may block, and the dropped one may be a spare:
  // silence, not a false alarm.
  return dropped === undefined || attemptsIn(rest).blocks
    ? undefined
    : droppedText(event, dropped);
}

/** What is known without a reader: the top-level field takes no "deny". */
function denyFinding(
  { blocks, denies }: Attempts,
  event: string,
  permissionEvents: ReadonlySet<string>,
): string | undefined {
  return permissionEvents.has(event) && denies && !blocks
    ? `This hook answers "decision":"deny" on "${event}". The top-level ` +
        `"decision" field knows only "block", so the answer is dropped and ` +
        `nothing is blocked. ${REFUSE}.`
    : undefined;
}

/**
 * A block on an event that ignores it. A question, because the same `exit 2`
 * also shows the user a message, and only the author knows which was meant.
 */
const noEffectText = (event: string): string =>
  `This hook has an exit 2 or a block answer in it, and on "${event}" ` +
  `nothing can be blocked: at most the user sees its message. Was it meant ` +
  `to stop something? Then move it to an event that can, such as PreToolUse.`;

/** The finding about one hook, or none. */
function findingOf(
  { event, command, scriptPath = null }: HookScriptEntry,
  opts: HookBlockOptions,
): readonly HookBlockFinding[] {
  // Full-line comments are dropped first, so an `exit 2` only talked about in a
  // comment or a shebang is no block.
  const text = stripFullLineComments(
    scriptPath === null ? command : opts.readFileSync(scriptPath),
  );
  const said = attemptsIn(text);
  if (!said.blocks && !said.denies) return [];
  if (opts.noEffectEvents.has(event))
    return [
      { event, kind: "wrong-event", scriptPath, message: noEffectText(event) },
    ];
  const message =
    (opts.answerEffect && readerFinding(text, event, opts.answerEffect)) ??
    denyFinding(said, event, opts.permissionDecisionEvents);
  return message === undefined
    ? []
    : [{ event, kind: "wrong-field", scriptPath, message }];
}

/**
 * Detect false-confidence "blocks" across a set of hook entries.
 *
 * Returns one {@link HookBlockFinding} per entry (at most one per entry —
 * `wrong-event` takes precedence over `wrong-field`). Identical
 * (event, kind, scriptPath) pairs are de-duped.
 *
 * @param entries - The hook registrations to inspect (event + command/script).
 * @param opts    - Injected sets of blocking/permission events, and the required
 *                  `readFileSync` (disk caller: node:fs; browser: map-backed).
 */
export function hookBlockIssues(
  entries: readonly HookScriptEntry[],
  opts: HookBlockOptions,
): HookBlockFinding[] {
  return uniqueBy(
    entries.flatMap((entry) => findingOf(entry, opts)),
    ({ event, kind, scriptPath }) => `${event}:${kind}:${scriptPath ?? ""}`,
  );
}
