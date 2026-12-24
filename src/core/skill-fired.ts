/**
 * Whether a skill FIRED, from the activations a run recorded and what became of
 * each. The one definition, read by `check.skill`, the trigger rate, the
 * selection runs and the built-in scorers, so they never disagree.
 *
 * Pure.
 */
import { callOutcome, type CallOutcome } from "./call-outcome.js";
import type { SkillFacts, SkillFire } from "./harness-driver.js";

/** Whether a skill fired, or why the run cannot say. */
export type Fired =
  | { readonly kind: "fired" }
  | { readonly kind: "not-fired" }
  | { readonly kind: "unknown"; readonly why: string };

/** Whether `word` names the skill of `f`: by its id, or by its plugin and name. */
export const answersTo = (f: SkillFire, word: string): boolean =>
  f.id === word || (f.plugin !== undefined && `${f.plugin}:${f.id}` === word);

const outcomesOf = (
  fired: readonly SkillFire[],
  id: string,
): readonly CallOutcome[] =>
  fired.filter((f) => answersTo(f, id)).map((f) => callOutcome(f));

/**
 * Whether skill `id` fired in `fired`: at least one activation with that id
 * that succeeded. A failed or refused activation is an attempt, not a fire; one
 * whose outcome is unknown leaves the answer unknown unless another succeeded.
 * The one definition of "fired", read by `check.skill`, the trigger rate and
 * the built-in scorers, so they never disagree.
 */
export function didFire(fired: readonly SkillFire[], id: string): Fired {
  const outcomes = outcomesOf(fired, id);
  if (outcomes.some((o) => o.state === "succeeded")) return { kind: "fired" };
  const unknown = outcomes.find((o) => o.state === "unknown");
  return unknown === undefined
    ? { kind: "not-fired" }
    : { kind: "unknown", why: unknown.why };
}

/** {@link didFire}'s answer as a trigger predicate gives it. */
export const firedAnswer = (fired: Fired): boolean | "unknown" =>
  fired.kind === "unknown" ? "unknown" : fired.kind === "fired";

/** Every skill that fired, or why the set cannot be told. */
export type FiredSet =
  | { readonly kind: "known"; readonly ids: readonly string[] }
  | { readonly kind: "unknown"; readonly why: string };

/** The ids {@link didFire} says fired, in order, unless it cannot tell about one. */
export function firedSet(fired: readonly SkillFire[]): FiredSet {
  const ids = [...new Set(fired.map((f) => f.id))];
  const answers = ids.map((id) => ({ id, fired: didFire(fired, id) }));
  const unknown = answers.map((a) => a.fired).find((f) => f.kind === "unknown");
  return unknown === undefined
    ? {
        kind: "known",
        ids: answers.flatMap((a) => (a.fired.kind === "fired" ? [a.id] : [])),
      }
    : unknown;
}

/** The skill that fired first (`null` when none did), or why it cannot be told. */
export type FirstFired =
  | { readonly kind: "known"; readonly id: string | null }
  | { readonly kind: "unknown"; readonly why: string };

const firstOf = (
  fire: SkillFire | undefined,
  outcome: CallOutcome | undefined,
): FirstFired =>
  outcome?.state === "unknown"
    ? { kind: "unknown", why: outcome.why }
    : { kind: "known", id: fire?.id ?? null };

/** The first activation that neither failed nor was refused: a fire, or a gap. */
export function firstFired(skills: SkillFacts): FirstFired {
  if (!skills.observable) return { kind: "unknown", why: skills.why };
  const first = skills.fired.find(
    (f) => !["failed", "denied"].includes(callOutcome(f).state),
  );
  return firstOf(first, first && callOutcome(first));
}

/** {@link didFire} over a run's skill facts: unknown when it could not see any. */
export const skillFired = (skills: SkillFacts, id: string): Fired =>
  skills.observable
    ? didFire(skills.fired, id)
    : { kind: "unknown", why: skills.why };
