/**
 * Which harnesses `init` sets up, and why (#1025, #1438): the same selection
 * every command reads, with two doors only `init` has — a `--harness=` that
 * names several, and one question at a terminal.
 */
import {
  ADAPTERS,
  basisText,
  enterDefaults,
  harnessEvidenceAt,
  harnessRefusal,
  isNeedsChoice,
  normalizeHarnessName,
  resolveDeclaredHarnesses,
  resolveHarnessSelection,
  selectionFromEvidence,
  type ChosenHarnesses,
  type HarnessSelectionInput,
} from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { HarnessEvidence } from "./core/harness-evidence.js";
import { settled, type Ask, type Decision } from "./core/decision.js";
import { askOr, collectHarnessAnswer } from "./setup-plan.js";

/** The harnesses `init` sets up, or the line to print instead of writing. */
export type InitHarnesses =
  | {
      readonly kind: "chosen";
      readonly harnesses: readonly HarnessAdapter[];
      /** What selected them, for the `Harness: … (from …)` line. */
      readonly basis: string;
      /** The person said so (a flag, an answer, a config), not the repo's files. */
      readonly pinned: boolean;
    }
  | { readonly kind: "refused"; readonly message: string };

/** `--harness=a,b`, as the record a config would declare them in. */
const listed = (flag: string): Readonly<Record<string, object>> =>
  Object.fromEntries(
    flag
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean)
      .map((n) => [n, {}]),
  );

/** The harnesses a flag names; throws on a name testbud does not know. */
const fromFlag = (flag: string): readonly HarnessAdapter[] =>
  resolveDeclaredHarnesses(listed(flag)).map((d) => d.adapter);

/** A selection as `init`'s answer: each harness, and every file that chose one. */
function fromSelection(
  { harnesses }: ChosenHarnesses,
  pinned: boolean,
): InitHarnesses {
  return {
    kind: "chosen",
    harnesses: harnesses.map((h) => h.adapter),
    basis: [...new Set(harnesses.map((h) => basisText(h.basis)))].join(", "),
    pinned,
  };
}

/** The harnesses a flag or an existing declaration pins, if either does. */
function pinnedHarnesses({
  root,
  flag = "",
  declared = {},
}: HarnessSelectionInput): InitHarnesses | undefined {
  const named = fromFlag(flag);
  if (named.length > 0)
    return {
      kind: "chosen",
      harnesses: named,
      basis: "--harness=",
      pinned: true,
    };
  if (Object.keys(declared).length === 0) return undefined;
  const sel = resolveHarnessSelection({ root, declared });
  return isNeedsChoice(sel) ? undefined : fromSelection(sel, true);
}

/** The repo's own files as the answer, or the fix line when they do not choose. */
function fromEvidence(evidence: HarnessEvidence, cwd: string): InitHarnesses {
  const sel = selectionFromEvidence(evidence);
  return isNeedsChoice(sel)
    ? { kind: "refused", message: harnessRefusal(sel, { target: cwd, cwd }) }
    : fromSelection(sel, false);
}

/**
 * Asked, and the answer named nothing: the person meant to choose, so their own
 * files do not choose for them.
 */
function fromNoAnswer(evidence: HarnessEvidence, cwd: string): InitHarnesses {
  const unasked = fromEvidence(evidence, cwd);
  return unasked.kind === "refused"
    ? unasked
    : {
        kind: "refused",
        message: `✗ that answer names no harness testbud knows (${ADAPTERS.map((a) => a.name).join(", ")}) — nothing was written`,
      };
}

/** One question; Enter takes {@link enterDefaults}. */
async function fromQuestion(
  evidence: HarnessEvidence,
  cwd: string,
  ask: Ask,
): Promise<InitHarnesses> {
  const answer = await collectHarnessAnswer(askOr(ask), {
    known: ADAPTERS.map((a) => a.name),
    defaults: enterDefaults(evidence).map((a) => a.name),
    normalize: normalizeHarnessName,
  });
  return answer === undefined
    ? fromNoAnswer(evidence, cwd)
    : {
        kind: "chosen",
        harnesses: fromFlag(answer.join(",")),
        basis: "your answer",
        pinned: true,
      };
}

/**
 * Which harnesses to set up: the flag's list, else an EXISTING
 * `.testbudrc.json#harnesses`, else the repository's OWN files — at a terminal
 * as the pre-selected answer to one question, headless as the answer.
 * With no own files, headless refuses: a shared file never chooses.
 */
export function initHarnesses(
  input: HarnessSelectionInput,
): Decision<InitHarnesses> {
  const pinned = pinnedHarnesses(input);
  if (pinned !== undefined) return settled(pinned);
  const evidence = harnessEvidenceAt(input.root);
  return {
    unattended: fromEvidence(evidence, input.root),
    attended: (ask) => fromQuestion(evidence, input.root, ask),
  };
}
