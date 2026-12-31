/** The facts with no source yet, by agent and by the object that states them. */
import { difference, entries } from "remeda";
import * as Schema from "effect/Schema";

export const OldFacts = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Array(Schema.String)),
);
type OldFacts = typeof OldFacts.Type;

/** `agent port.fact`; a name that lost `experimental_` is the same fact. */
const named = (facts: OldFacts): readonly string[] =>
  entries(facts).flatMap(([agent, ports]) =>
    entries(ports).flatMap(([port, names]) =>
      names.map((n) => `${agent} ${port}.${n.replace(/^experimental_/, "")}`),
    ),
  );

/** The facts on the list `now` that were not on it `before`. */
export const addedFacts = (
  before: OldFacts,
  now: OldFacts,
): readonly string[] => difference(named(now), named(before));
