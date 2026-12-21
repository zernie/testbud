/**
 * The spec encoder's read-twice check (`./spec-encode.ts`): a spec is encoded
 * twice, and a value that reads differently the second time (a getter, a
 * clock, a random value) is refused at the first path where the two differ,
 * since no lock could ever match it.
 *
 * Pure.
 */
import * as Result from "effect/Result";
import * as R from "remeda";

import { SPEC_ROOT, type Json, type SpecRefusal } from "./spec-field.js";
import { segment } from "./spec-key.js";

const isList = (j: Json): j is readonly Json[] => Array.isArray(j);

/** The keys of an encoded object or list; none for a scalar. */
const keysOf = (j: Json | undefined): readonly string[] =>
  typeof j === "object" && j !== null ? Object.keys(j) : [];

/** One child of an encoded object or list, by key. */
function childOf(j: Json | undefined, k: string): Json | undefined {
  if (typeof j !== "object" || j === null) return undefined;
  return isList(j) ? j[Number(k)] : j[k];
}

/** Where two encodings of one spec first differ. */
function firstDiff(
  a: Json | undefined,
  b: Json | undefined,
  path: string,
): string {
  const key = R.unique([...keysOf(a), ...keysOf(b)]).find(
    (k) => JSON.stringify(childOf(a, k)) !== JSON.stringify(childOf(b, k)),
  );
  if (key === undefined) return path;
  const seg = isList(a ?? null) ? segment(Number(key)) : segment(key);
  return firstDiff(childOf(a, key), childOf(b, key), path + seg);
}

/** `first`, or a refusal at the first path where `second` differs from it. */
export function same(
  first: Json,
  second: Json,
): Readonly<Result.Result<Json, SpecRefusal>> {
  return JSON.stringify(first) === JSON.stringify(second)
    ? Result.succeed(first)
    : Result.fail({
        path: firstDiff(first, second, SPEC_ROOT),
        why: "reads differently each time (a getter, a clock or a random value), so no lock could match it",
      });
}
