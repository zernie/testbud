/**
 * Built-in SCORERS, written only with the kit (`scorer`), so a user's scorer
 * has exactly what a built-in has. Each reads one fact of a finished run and
 * says "cannot tell" through its context when the run carries no evidence for
 * it, never a default value.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";
import { firedOk } from "../harness-driver.js";
import { scorer, type Scorer } from "./def.js";
import type { Run } from "./run.js";
import { reportedOr } from "../reported.js";
import type { CannotTell } from "./cannot-tell.js";

/**
 * Which skill fired first, as the harness names it, or `null` when none did;
 * "cannot tell" on an adapter that does not observe skill firing (never "none
 * fired").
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
    (run, ctx) =>
      run.skills.observable
        ? (run.skills.fired[0]?.id ?? null)
        : ctx.cannotTell(run.skills.why),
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
 * at least one activation came back without an error, `false` when none did or
 * every one errored (an errored call is not a fire), "cannot tell" with the
 * harness's reason on an adapter that does not observe skill firing.
 *
 * Reach for it in an eval's `score` instead of reading `run.skills` by hand;
 * an id no planned run loads is refused before any run starts. It runs on a
 * harness whose firing is inferred (Codex), where `run.skills.inferred` says so. The name may
 * change in any release.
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
    (run, ctx) =>
      run.skills.observable
        ? firedOk(run.skills.fired, id)
        : ctx.cannotTell(run.skills.why),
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
