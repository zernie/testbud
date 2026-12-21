/**
 * The eval lock's spec encoder: a spec's VALUES as one canonical JSON value
 * and its hash, read through a declaration of every field the spec can hold.
 *
 * Why not `JSON.stringify`: it writes a RegExp or a Map as `{}`, NaN and
 * Infinity as `null`, drops a function and a check's arguments, and walks a
 * getter as often as it is asked. Each of those makes two different specs
 * hash alike, so `--check` would replay a stale result as fresh. Here a value
 * is either encoded in a form no other value shares, or refused, naming its
 * path; a value that reads differently twice (a getter, a clock) is refused
 * too, since no lock could ever match it.
 *
 * The declaration ({@link SpecField}) says, per field, what it holds or why
 * it is left out ({@link OmitReason}). `FieldsOf<Spec>` makes the compiler
 * fail when a spec gains a field the declaration does not name.
 */
import * as Result from "effect/Result";
import * as R from "remeda";

import { sha256short, type SHA256Hash } from "./hash.js";
import type { Json, SpecField, SpecIO, SpecRefusal } from "./spec-field.js";
import { escapedKey, segment } from "./spec-key.js";

export {
  specRefusalText,
  vocab,
  type FieldsOf,
  type Json,
  type OmitReason,
  type SpecField,
  type SpecIO,
  type SpecRefusal,
} from "./spec-field.js";

type Encoded = Readonly<Result.Result<Json, SpecRefusal>>;
type Attempt = Readonly<Result.Result<unknown, SpecRefusal>>;

/** Where the walk is: the path so far, the machine, the objects above. */
interface At {
  readonly path: string;
  readonly io: SpecIO;
  readonly above: readonly object[];
}

type Each = (value: unknown, at: At) => Encoded;

/** Salted into the hash, so a change to the encoding moves every hash. */
const SPEC_HASH_DOMAIN = "testbud-spec/1";

const child = (at: At, key: string | number): At => ({
  ...at,
  path: at.path + segment(key),
});

const refuse = (at: At, why: string): Encoded =>
  Result.fail({ path: at.path, why });

/** A value as a refusal names it. */
function shown(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "a list" : `a ${typeof value}`;
}

/** Object keys in code-unit order, never the locale's. */
const sortedKeys = (o: object): readonly string[] =>
  R.sortBy(Object.keys(o), (k) => k);

/** An object JSON holds as it is: its prototype is Object's or none. */
function isPlain(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

/** `run()`, or a refusal naming what it threw. */
function attempt(run: () => unknown, at: At): Attempt {
  try {
    return Result.succeed(run());
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return Result.fail({ path: at.path, why: `threw: ${why}` });
  }
}

/** Each item through `each`; a hole or an undefined item is refused. */
function items(list: readonly unknown[], at: At, each: Each): Encoded {
  return Result.all(
    Array.from({ length: list.length }, (_, i) =>
      Object.hasOwn(list, i) && list[i] !== undefined
        ? each(list[i], child(at, i))
        : refuse(child(at, i), "a hole or an undefined item in a list"),
    ),
  );
}

/** `[key, encoded]` pairs, gathered into one object or the first refusal. */
function gathered(
  pairs: readonly Readonly<
    Result.Result<readonly [string, Json], SpecRefusal>
  >[],
): Encoded {
  return Result.map(Result.all(pairs), (kv) => Object.fromEntries(kv));
}

const keyed = (key: string, r: Encoded) =>
  Result.map(r, (j) => [key, j] as const);

/** Each defined own field through `each`, in code-unit key order. */
function fields(obj: object, at: At, each: Each): Encoded {
  return gathered(
    sortedKeys(obj).flatMap((key) => {
      const value: unknown = Reflect.get(obj, key);
      return value === undefined
        ? []
        : [keyed(escapedKey(key), each(value, child(at, key)))];
    }),
  );
}

const finite = (n: number, at: At): Encoded =>
  Number.isFinite(n)
    ? Result.succeed(n)
    : refuse(
        at,
        `${String(n)} is not a finite number (JSON writes it as null)`,
      );

/** Plain data, any depth. */
function data(value: unknown, at: At): Encoded {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return Result.succeed(value);
  if (typeof value === "number") return finite(value, at);
  if (!isObject(value))
    return refuse(at, `${shown(value)} is not data a lock can hash`);
  return objectData(value, at);
}

function objectData(value: object, at: At): Encoded {
  if (at.above.includes(value))
    return refuse(at, "a cycle: this value contains itself");
  const inner = { ...at, above: [...at.above, value] };
  if (Array.isArray(value)) return items(value, inner, data);
  if (value instanceof RegExp)
    return Result.succeed({ $regexp: [value.source, value.flags] });
  if (!isPlain(value))
    return refuse(
      at,
      `a ${value.constructor.name} instance, which JSON cannot hold faithfully`,
    );
  return fields(value, inner, data);
}

/** A check, by what its `toJSON` says, so its arguments are in the hash. */
function checkOf(value: unknown, at: At): Encoded {
  const toJSON: unknown = isObject(value)
    ? Reflect.get(value, "toJSON")
    : undefined;
  if (typeof toJSON !== "function")
    return refuse(at, `expected a check, got ${shown(value)}`);
  const json = attempt((): unknown => Reflect.apply(toJSON, value, []), at);
  return Result.flatMap(json, (j) => data(j, at));
}

function harnessOf(value: unknown, at: At): Encoded {
  const name: unknown = isObject(value)
    ? Reflect.get(value, "name")
    : undefined;
  return typeof name === "string"
    ? Result.succeed(name)
    : refuse(at, `expected a harness adapter, got ${shown(value)}`);
}

/** What the machine hashed by content, as `{ [key]: hash }`, or why it threw. */
const hashedBy = (at: At, key: string, hash: () => unknown): Encoded =>
  Result.map(attempt(hash, at), (h) => ({ [key]: String(h) }));

function dirOf(value: unknown, at: At): Encoded {
  if (typeof value !== "string")
    return refuse(at, `expected a directory path, got ${shown(value)}`);
  return hashedBy(at, "$dir", () => at.io.dirHash(value));
}

/** `value` as it is when `ok`, else a refusal saying what was expected. */
const when =
  (ok: boolean, value: Json, expected: string): Each =>
  (_, at) =>
    ok ? Result.succeed(value) : refuse(at, `expected ${expected}`);

type Scalar = Exclude<
  SpecField["kind"],
  "list" | "record" | "optional" | "struct" | "omit"
>;

/** How each field kind with no inner declaration is read. */
const SCALARS: Readonly<Record<Scalar, Each>> = {
  text: (v, at) => when(typeof v === "string", String(v), "text")(v, at),
  number: (v, at) =>
    typeof v === "number" ? finite(v, at) : refuse(at, "expected a number"),
  bool: (v, at) => when(typeof v === "boolean", v === true, "a boolean")(v, at),
  data,
  dir: dirOf,
  workspace: (v, at) =>
    hashedBy(at, "$workspace", () => at.io.workspaceHash(v)),
  check: checkOf,
  predicate: (v, at) =>
    typeof v === "function"
      ? Result.succeed({ $code: "predicate" })
      : checkOf(v, at),
  code: (v, at) =>
    when(typeof v === "function", { $code: "function" }, "a function")(v, at),
  harness: harnessOf,
};

/** A declared field of a struct, or nothing when it is absent or left out. */
function member(field: SpecField, value: unknown, at: At): readonly Encoded[] {
  if (field.kind === "omit") return [];
  if (value !== undefined) return [encode(field, value, at)];
  return field.kind === "optional" ? [] : [refuse(at, "is required")];
}

function structOf(
  declared: Readonly<Record<string, SpecField>>,
  value: unknown,
  at: At,
): Encoded {
  if (!isObject(value) || Array.isArray(value))
    return refuse(at, `expected an object, got ${shown(value)}`);
  const stray = Object.keys(value).find((k) => !Object.hasOwn(declared, k));
  if (stray !== undefined)
    return refuse(child(at, stray), "a field this spec does not declare");
  return gathered(
    R.sortBy(Object.entries(declared), ([key]) => key).flatMap(([key, field]) =>
      member(field, Reflect.get(value, key), child(at, key)).map((r) =>
        keyed(key, r),
      ),
    ),
  );
}

function listOf(of: SpecField, value: unknown, at: At): Encoded {
  return Array.isArray(value)
    ? items(value, at, (v, a) => encode(of, v, a))
    : refuse(at, `expected a list, got ${shown(value)}`);
}

function recordOf(of: SpecField, value: unknown, at: At): Encoded {
  return isObject(value) && isPlain(value)
    ? fields(value, at, (v, a) => encode(of, v, a))
    : refuse(at, `expected an object, got ${shown(value)}`);
}

function encode(field: SpecField, value: unknown, at: At): Encoded {
  switch (field.kind) {
    case "list":
      return listOf(field.of, value, at);
    case "record":
      return recordOf(field.of, value, at);
    case "optional":
      return value === undefined
        ? Result.succeed(null)
        : encode(field.of, value, at);
    case "struct":
      return structOf(field.fields, value, at);
    case "omit":
      return Result.succeed(null);
    default:
      return SCALARS[field.kind](value, at);
  }
}

/** Where two encodings of one spec first differ. */
function firstDiff(a: unknown, b: unknown, path: string): string {
  const keys =
    isObject(a) && isObject(b)
      ? R.unique([...Object.keys(a), ...Object.keys(b)])
      : [];
  const at = (o: unknown, k: string): unknown =>
    isObject(o) ? Reflect.get(o, k) : undefined;
  const key = keys.find(
    (k) => JSON.stringify(at(a, k)) !== JSON.stringify(at(b, k)),
  );
  if (key === undefined) return path;
  const seg = Array.isArray(a) ? segment(Number(key)) : segment(key);
  return firstDiff(at(a, key), at(b, key), path + seg);
}

/** `first`, or a refusal at the first path where `second` differs from it. */
function same(first: Json, second: Json): Encoded {
  return JSON.stringify(first) === JSON.stringify(second)
    ? Result.succeed(first)
    : Result.fail({
        path: firstDiff(first, second, "spec"),
        why: "reads differently each time (a getter, a clock or a random value), so no lock could match it",
      });
}

/**
 * A spec's values, encoded under its declaration, or the first value that
 * cannot be. Encoded twice: a value that reads differently the second time
 * is refused at the first path where the two differ.
 */
export function encodeSpecValue(
  field: SpecField,
  value: unknown,
  io: SpecIO,
): Encoded {
  const at: At = { path: "spec", io, above: [] };
  return Result.flatMap(encode(field, value, at), (first) =>
    Result.flatMap(encode(field, value, at), (second) => same(first, second)),
  );
}

/** The lock's `specHash`: the encoded values, hashed with the encoding's version. */
export function specHashOf(
  field: SpecField,
  value: unknown,
  io: SpecIO,
): Readonly<Result.Result<SHA256Hash, SpecRefusal>> {
  return Result.map(encodeSpecValue(field, value, io), (json) =>
    sha256short(`${SPEC_HASH_DOMAIN}\n${JSON.stringify(json)}`),
  );
}
