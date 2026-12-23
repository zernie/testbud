/**
 * Tests for the built-in scorers (./scorers.ts): a run with no
 * evidence for the fact is "cannot tell", never a default value.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import type { SkillFire } from "../harness-driver.js";
import { reported, unreported } from "../reported.js";
import { isCannotTell } from "./cannot-tell.js";
import { context } from "./recorded.test-support.js";
import type { Run } from "./run.js";
import { cost, experimental_skillFired, whichSkill } from "./scorers.js";

const ctx = context<unknown>({});
const skill = (id: string): SkillFire => ({
  id,
  outcome: { state: "succeeded" },
  resultText: "",
});
const errored = (id: string): SkillFire => ({
  id,
  outcome: { state: "failed" },
  resultText: "boom",
});
const observed = (...f: SkillFire[]): Pick<Run, "skills"> => ({
  skills: { observable: true, fired: f },
});

test("whichSkill: the first skill that fired, null when none, cannot-tell when unobservable", () => {
  const s = whichSkill();
  assert.equal(
    s({ skills: { observable: true, fired: [skill("a"), skill("b")] } }, ctx),
    "a",
  );
  assert.equal(s({ skills: { observable: true, fired: [] } }, ctx), null);
  const u = s(
    { skills: { observable: false, harness: "h", why: "no hook events" } },
    ctx,
  );
  // Guards: an adapter that cannot observe firing never reads as "none fired".
  assert.ok(isCannotTell(u));
  assert.deepEqual(s.meta?.requires, ["skillFiring"]);
});

test("cost: the reported USD, cannot-tell when the harness reported none (never 0)", () => {
  const c = cost();
  const usage = (costUsd: Run["usage"]["costUsd"]): Pick<Run, "usage"> => ({
    usage: {
      costUsd,
      durationMs: 5,
      tokens: unreported("h", "x"),
      cacheTokens: unreported("h", "x"),
    },
  });
  assert.equal(c(usage(reported(0.3)), ctx), 0.3);
  // Guards: B4c, a harness that reports no USD.
  const r = c(usage(unreported("h", "the harness reports no USD")), ctx);
  assert.ok(isCannotTell(r));
  assert.equal(isCannotTell(r) ? r.why : r, "the harness reports no USD");
});

test("experimental_skillFired: true when the skill fired without an error, false when it did not fire", () => {
  const f = experimental_skillFired("p:a");
  // Guards: a fire of the named skill reads as fired, wherever it falls in the run.
  assert.equal(f(observed(skill("p:b"), skill("p:a")), ctx), true);
  // Guards: another skill firing is not this one firing.
  assert.equal(f(observed(skill("p:b")), ctx), false);
  // Guards: an observed run with no fire is "did not fire", not "cannot tell".
  assert.equal(f(observed(), ctx), false);
});

test("experimental_skillFired: an errored Skill call is not a fire", () => {
  const f = experimental_skillFired("p:a");
  // Guards: the hand-written predicate's common bug, counting an errored call as a fire.
  assert.equal(f(observed(errored("p:a")), ctx), false);
  // Guards: a retry that resolved after an error still fired.
  assert.equal(f(observed(errored("p:a"), skill("p:a")), ctx), true);
});

test("experimental_skillFired: cannot-tell with the harness's reason when firing is unobservable", () => {
  const r = experimental_skillFired("p:a")(
    { skills: { observable: false, harness: "h", why: "no hook events" } },
    ctx,
  );
  // Guards: an adapter that cannot observe firing never reads as "did not fire".
  assert.ok(isCannotTell(r));
  assert.equal(isCannotTell(r) ? r.why : r, "no hook events");
});

test("experimental_skillFired: needs only an inferred firing, and records the skill as check.skill does", () => {
  const f = experimental_skillFired("p:a");
  // Guards: whether a skill fired runs where firing is only inferred; an adapter with none is refused.
  assert.deepEqual(f.meta?.requires, ["skillFiringInferred"]);
  // Guards: the plan's "names no skill the runs load" refusal reads this key.
  assert.deepEqual(f.meta?.key, { kind: "skill", id: "p:a" });
  // Guards: a blank id is refused when the scorer is built, before any run.
  assert.throws(() => experimental_skillFired(" "), /blank/);
});
