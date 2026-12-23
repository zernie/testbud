/**
 * What one run reported spending, as its row in the eval lock keeps it
 * (`./rows.ts`): the run's own `RunUsage`, and its turns when a scorer saw the
 * run, so a statistic over cost or tokens can be computed again without
 * paying. A fact the harness did not report stays `unreported`, never a zero;
 * the harness's reason is text, so the row leaves it out.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import type { RunUsage } from "../eval-driver.js";
import type { Reported } from "../reported.js";

/** A {@link Reported} fact without its reason. */
const factOf = <S extends Schema.Top>(value: S) =>
  Schema.Union([
    Schema.Struct({ state: Schema.Literal("reported"), value }),
    Schema.Struct({ state: Schema.Literal("unreported") }),
  ]);

export const RowUsageSchema = Schema.Struct({
  costUsd: factOf(Schema.Number),
  /** The engine's own clock when the harness reported none: every run that started has one. */
  durationMs: Schema.Number,
  tokens: factOf(
    Schema.Struct({ input: Schema.Number, output: Schema.Number }),
  ),
  cacheTokens: factOf(
    Schema.Struct({ creation: Schema.Number, read: Schema.Number }),
  ),
  /** Absent on a run lost before a scorer saw it: its loss carries no turns. */
  turns: Schema.optional(factOf(Schema.Number)),
});

/** What one run reported spending, as its row keeps it. */
export type RowUsage = typeof RowUsageSchema.Type;

type Fact<T> =
  | { readonly state: "reported"; readonly value: T }
  | { readonly state: "unreported" };

const withoutWhy = <T>(r: Reported<T>): Fact<T> =>
  r.state === "reported"
    ? { state: r.state, value: r.value }
    : { state: "unreported" };

/** `usage`, and `turns` when they are known, without a harness's words. */
export const rowUsageOf = (
  usage: RunUsage,
  turns: Reported<number> | undefined,
): RowUsage => ({
  costUsd: withoutWhy(usage.costUsd),
  durationMs: usage.durationMs,
  tokens: withoutWhy(usage.tokens),
  cacheTokens: withoutWhy(usage.cacheTokens),
  ...(turns === undefined ? {} : { turns: withoutWhy(turns) }),
});
