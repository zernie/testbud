/**
 * The CONTEXT CHECK of a six-concept eval run: did the instruction files the
 * harness loads from the run's project reach the model? A run answers "how
 * does the model behave with these instructions", so a run whose first
 * request lacks one measured something else: it is lost
 * (`instructions-missing`), never scored.
 *
 * On by default ({@link CONTEXT_CHECK_DEFAULT}), and pinned in
 * `api-surface/lock-inputs.json`: turning it off by default later changes
 * which runs count, so that edit is a breaking change. Each eval lock hashes
 * the policy it ran under ({@link ContextCheckPolicy}), so a lock recorded
 * before the check, on a harness that gained or lost its channel, or with the
 * check turned off, goes stale. A field that turns it off for one eval may
 * come later, and leaves the lock of an eval that does not set it as it is.
 *
 * What "reached the model" means is the harness's own: its adapter's
 * `requestCapture` reads the first request it sent. A harness with no such
 * channel runs unchecked, and says so: the lock records it
 * (`contextCheckPolicy`) and the eval prints one note ({@link ContextLedger}).
 */
import {
  startContextCapture,
  type TrialContextCapture,
} from "./eval-context.js";
import { LostRun } from "./core/eval-kit/execute.js";
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { RunUsage } from "./core/eval-driver.js";
import type { RequestCapture } from "./core/runtime.js";
import {
  unobservableLines,
  type ContextEvidence,
} from "./core/context-evidence.js";

/** Whether the context check runs when nothing turns it off. */
export type ContextCheckState = "on" | "off";

/** The context check's default: on. Pinned by the lock inputs. */
export const CONTEXT_CHECK_DEFAULT: ContextCheckState = "on";

/** What the check does on a harness: read its first request, or why it cannot. */
export type ContextCheckOn =
  | { readonly kind: "checked" }
  | { readonly kind: "not-checked"; readonly why: string };

/** What the context check does on a harness with this channel (or none). */
export function contextCheckOn(
  capture: RequestCapture | undefined,
): ContextCheckOn {
  return capture === undefined
    ? {
        kind: "not-checked",
        why: "its adapter cannot read the request the harness sent the model",
      }
    : { kind: "checked" };
}

/**
 * What an eval's lock records of the context check on its harness: whether
 * the check runs (`state`) and whether the harness can read what reached the
 * model (`harness`). Both decide which runs count, so a lock recorded under
 * one policy never replays under another. A later opt-out sets `state` to
 * `"off"` here, and only where it is set.
 */
export interface ContextCheckPolicy {
  readonly state: ContextCheckState;
  readonly harness: ContextCheckOn["kind"];
}

/** The policy of an eval on a harness with this channel (or none). Pure. */
export function contextCheckPolicy(
  capture: RequestCapture | undefined,
  state: ContextCheckState = CONTEXT_CHECK_DEFAULT,
): ContextCheckPolicy {
  return { state, harness: contextCheckOn(capture).kind };
}

/**
 * Open the check for one run whose project is laid at `cwd`. The project is
 * read only where a channel can check it: a harness with none walks nothing.
 */
export function openRunContext(
  capture: RequestCapture | undefined,
  machine: Pick<KitRunMachine, "textFiles">,
  cwd: string,
): TrialContextCapture {
  return startContextCapture({
    runtime: { requestCapture: capture },
    world: capture === undefined ? {} : machine.textFiles(cwd),
    enabled: CONTEXT_CHECK_DEFAULT === "on",
  });
}

/**
 * Run `use` with the check open for the run laid at `cwd`, and delete what
 * the channel read when it returns: the request bodies hold the whole prompt
 * and never outlive the run.
 */
export async function withRunContext<T>(
  capture: RequestCapture | undefined,
  at: {
    readonly machine: Pick<KitRunMachine, "textFiles">;
    readonly cwd: string;
  },
  use: (context: TrialContextCapture) => Promise<T>,
): Promise<T> {
  const context = openRunContext(capture, at.machine, at.cwd);
  try {
    return await use(context);
  } finally {
    context.dispose();
  }
}

/**
 * What an eval's finished runs showed of their context, and the note it
 * prints: one `⚠ context not checked` line per reason a run went unchecked
 * (a harness with no channel, a run that wrote no request body), with how
 * many. None when every run was checked or expected nothing, and none for a
 * replay, which starts no run.
 */
export interface ContextLedger {
  /** Note what one finished run showed. */
  readonly record: (evidence: ContextEvidence) => void;
  /** The note's lines, for what was recorded so far. */
  readonly notes: () => readonly string[];
}

/** What each ledger recorded, keyed by the ledger itself. */
const SEEN = new WeakMap<ContextLedger, readonly ContextEvidence[]>();

/** An empty ledger, for one eval. */
export function contextLedger(): ContextLedger {
  const ledger: ContextLedger = {
    record: (evidence) => {
      SEEN.set(ledger, [...(SEEN.get(ledger) ?? []), evidence]);
    },
    notes: () => unobservableLines(SEEN.get(ledger) ?? []),
  };
  return ledger;
}

/**
 * Throw the run as lost when its first request lacked an expected
 * instruction file; otherwise return what it showed: every file arrived,
 * none was expected, or the harness could not show it.
 */
export function refuseMissingInstructions(
  context: Pick<TrialContextCapture, "finish">,
  harness: string,
  usage: () => RunUsage,
): Exclude<ContextEvidence, { readonly kind: "missing" }> {
  const evidence = context.finish();
  if (evidence.kind !== "missing") return evidence;
  const files = evidence.files.join(", ");
  throw new LostRun(
    `the ${harness} run did not carry its instructions: the model's first request is missing ${files}`,
    usage(),
    { kind: "instructions-missing", files: evidence.files },
  );
}
