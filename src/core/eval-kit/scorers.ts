/**
 * Built-in SCORERS, written only with the kit (`scorer`), so a user's scorer
 * has exactly what a built-in has. Each reads one fact of a finished run and
 * says "cannot tell" through its context when the run carries no evidence for
 * it, never a default value.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";
import { firstFired, skillFired } from "../skill-fired.js";
import { scorer, type Scorer } from "./def.js";
import type { Run } from "./run.js";
import { reportedOr } from "../reported.js";
import type { CannotTell } from "./cannot-tell.js";

/**
 * Which skill fired first, as the harness names it, or `null` when none did (a
 * failed or refused activation is not a fire); "cannot tell" on an adapter that
 * does not observe skill firing, or when the harness did not say what became of
 * the activation (never "none fired").
 *
 * @public
 */
export const whichSkill = <C = unknown>(): Scorer<
  string | null,
  C,
  Pick<Run, "skills">
> =>
  scorer<string | null, C, Pick<Run, "skills">>(
    { id: "testbud:whichSkill", requires: ["skillFiring"] },
    (run, ctx) => {
      const first = firstFired(run.skills);
      return first.kind === "known" ? first.id : ctx.cannotTell(first.why);
    },
  );

/**
 * The key `experimental_skillFired` records: the shape `check.skill` writes,
 * so the plan's "names no skill the runs load" refusal reads both.
 */
const FiredKey = Schema.toStandardSchemaV1(
  Schema.Struct({
    kind: Schema.Literal("skill"),
    id: Schema.String.check(
      Schema.makeFilter((id) =>
        id.trim().length > 0 ? undefined : "the skill id must not be blank",
      ),
    ),
  }),
);

/**
 * Whether skill `id` fired on the run, as the harness names it
 * (`<plugin>:<skill>` on Claude Code, the directory name on Codex): `true` when
 * at least one activation succeeded, `false` when none did or every one failed
 * or was refused (neither is a fire), "cannot tell" with the harness's reason
 * on an adapter that does not observe skill firing or when it did not say what
 * became of the activation.
 *
 * Reach for it in an eval's `score` instead of reading `run.skills` by hand;
 * an id no planned run loads is refused before any run starts. It runs on a
 * harness whose firing is inferred (Codex), where `run.skills.inferred` says so.
 * A skill the prompt starts itself with `/name` is `false` on Claude Code: no
 * choice was made, and no call is reported. The name may change in any release.
 *
 * @param id - the skill, as it fires
 *
 * @experimental
 *
 * @beta
 */
export const experimental_skillFired = <C = unknown>(
  id: string,
): Scorer<boolean, C, Pick<Run, "skills">> =>
  scorer<boolean, C, Pick<Run, "skills">>(
    {
      id: "testbud:skillFired",
      key: { kind: "skill", id },
      schema: FiredKey,
      requires: ["skillFiringInferred"],
    },
    (run, ctx) => {
      const fired = skillFired(run.skills, id);
      return fired.kind === "unknown"
        ? ctx.cannotTell(fired.why)
        : fired.kind === "fired";
    },
  );

/**
 * The run's cost in USD; "cannot tell" when the harness reported none (a
 * harness that reports no USD, a run the timeout killed), never 0.
 *
 * @public
 */
export const cost = <C = unknown>(): Scorer<number, C, Pick<Run, "usage">> =>
  scorer<number, C, Pick<Run, "usage">>({ id: "testbud:cost" }, (run, ctx) =>
    reportedOr<number | CannotTell>(run.usage.costUsd, (r) =>
      ctx.cannotTell(r.why),
    ),
  );
