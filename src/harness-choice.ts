/**
 * The one question `audit` may ask about a harness, and the one write it may
 * make because of the answer (#1025).
 *
 * When no `--harness=`, no `.testbudrc.json#harnesses` and no harness's own
 * files decide, a person at a terminal is asked ONCE which harness the repo is
 * for, and the answer is remembered in the CWD's `.testbudrc.json` — the file
 * every later run reads. Anyone else (headless, `--json`, `--md`,
 * `--no-interactive`) gets the fix line instead, and so does a person auditing
 * ANOTHER directory: the config read is the cwd's, so an answer about
 * `../other` written here would decide this repository's harness for good.
 *
 * The decision is pure: the caller settles it and makes the write.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import { settled, type Decision } from "./core/decision.js";
import {
  harnessRefusal,
  normalizeHarnessName,
  onlyUnsupported,
  type NeedsChoice,
} from "./adapter-registry.js";

/** What the run looks like, as far as asking is concerned. */
export interface HarnessPromptContext {
  /** The audited directory, absolute. */
  readonly target: string;
  /** The directory whose `.testbudrc.json` this run reads, absolute. */
  readonly cwd: string;
}

/** The outcome: a harness to run with (and remembered), or the fix line. */
export type HarnessChoice =
  | { readonly kind: "chosen"; readonly adapter: HarnessAdapter }
  | { readonly kind: "refused"; readonly message: string };

/** The question: why it is asked, and the candidates. */
function harnessQuestion(sel: NeedsChoice): string {
  const names = sel.candidates.map((a) => a.name).join("/");
  const why =
    sel.reason === "shared-only"
      ? `only files several tools read (${sel.paths.join(", ")})`
      : "no harness's own files";
  return `Which harness is this repo for? It has ${why}. [${names}] (Enter = skip): `;
}

/**
 * Decide a `needs-choice` selection. Unattended it is refused with the fix line,
 * and so is a person auditing another directory. Enter declines, and so does a
 * name that is no candidate. No question when only an unsupported tool's files
 * are here: no answer to it would find anything to check. The caller remembers a
 * `chosen` harness in the cwd's config.
 */
export function chooseHarness(
  sel: NeedsChoice,
  ctx: HarnessPromptContext,
): Decision<HarnessChoice> {
  const refused: HarnessChoice = {
    kind: "refused",
    message: harnessRefusal(sel, { target: ctx.target, cwd: ctx.cwd }),
  };
  if (onlyUnsupported(sel) || ctx.target !== ctx.cwd) return settled(refused);
  return {
    unattended: refused,
    attended: async (ask) => {
      const answer = normalizeHarnessName(await ask(harnessQuestion(sel)));
      const adapter = sel.candidates.find((a) => a.name === answer);
      return adapter === undefined ? refused : { kind: "chosen", adapter };
    },
  };
}

/**
 * `existing` with `harnesses` declaring `harness` — the one key the prompt
 * writes; every other key is kept as it was.
 */
export function withHarnessDeclared(
  existing: Readonly<Record<string, unknown>>,
  harness: string,
): Readonly<Record<string, unknown>> {
  return { ...existing, harnesses: { [harness]: {} } };
}
