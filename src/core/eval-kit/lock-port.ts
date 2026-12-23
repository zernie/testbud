/**
 * The eval lock as the ENGINE sees it: a port the runner wires. The engine
 * hands it the plan before any run; it answers with a fresh run it started
 * and recorded, or with a recorded run, whose statistics the engine judges
 * the eval's CURRENT `assert` over (`./record.ts`) rather than a recorded
 * verdict. Which edits reach a replay rather than going stale is the lock's
 * call, not the engine's: the runner's lock (`src/eval-kit-lock.ts`) lets an
 * inline edit of `assert` replay and stales every other one.
 *
 * Pure.
 */
import { gated, type KitOutcome } from "./outcome.js";
import type { ParsedMeta } from "./piece.js";
import type { Plan } from "./plan.js";
import { billOfRecord, type KitRecord, type LockEntry } from "./record.js";
import { restoredReport } from "./restored-report.js";

/** A piece as the eval lock hashes it: its id and its parsed options. */
export interface LockedPiece {
  readonly id: string | null;
  readonly key: unknown;
}

/** The plan as the eval lock hashes it, before any run starts. */
export interface LockedPlan {
  readonly plan: Plan<unknown>;
  /** The declared share of lost runs per case: it decides the verdict too. */
  readonly missing: number;
  /** The scorer's and the aggregator's options: a piece's `key` reaches the lock here. */
  readonly pieces: {
    readonly score: LockedPiece;
    readonly report: LockedPiece;
  };
}

/** A piece as {@link LockedPiece}. */
const lockedPiece = (piece: { readonly meta?: ParsedMeta }): LockedPiece => ({
  id: piece.meta?.id ?? null,
  key: piece.meta?.key ?? null,
});

/** A fresh run, and what the lock records of it. */
export interface KitRan<R> {
  readonly outcome: KitOutcome<R>;
  readonly entry: LockEntry;
}

/** What the eval lock answered: the run it started, or a recorded run. */
export type KitLocked<R> =
  | { readonly kind: "ran"; readonly outcome: KitOutcome<R> }
  | { readonly kind: "replayed"; readonly record: KitRecord };

/**
 * The eval lock, as the engine calls it: given the plan, it hands back a
 * recorded run, refuses, or calls `run` and records its entry.
 */
export type KitLock = <R>(
  planned: LockedPlan,
  run: () => Promise<KitRan<R>>,
) => Promise<KitLocked<R>>;

/** The plan as the eval lock hashes it. */
export function lockedPlan(
  def: {
    readonly missing?: number;
    readonly score: { readonly meta?: ParsedMeta };
    readonly report: { readonly meta?: ParsedMeta };
  },
  plan: Plan<unknown>,
): LockedPlan {
  return {
    plan,
    missing: def.missing ?? 0,
    pieces: { score: lockedPiece(def.score), report: lockedPiece(def.report) },
  };
}

/** Judge the eval's current `assert` over a recorded run's statistics. */
export function replay<R>(
  gate: ((view: never) => unknown) | undefined,
  record: KitRecord,
  missing: number,
): KitOutcome<R> {
  const root = {};
  try {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the record is the report this eval's `report` returned at --update, restored by the lock's encoder; the plan hash proves the eval that recorded it is this one.
    const report = restoredReport(record.report, root) as R;
    const bill = billOfRecord(record);
    return gated(gate, { bill, report, replayed: true }, { root, missing });
  } catch (e) {
    return { kind: "refused", why: e instanceof Error ? e.message : String(e) };
  }
}
