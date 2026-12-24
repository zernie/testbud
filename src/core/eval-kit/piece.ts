/**
 * A piece's options are parsed ONCE, when the piece is BUILT.
 *
 * `scorer(meta, fn)`, `aggregator(meta, fn)` and `stat(meta, fn)` run
 * `meta.schema` (any Standard Schema v1 validator: Effect's
 * `Schema.toStandardSchemaV1`, Valibot, ArkType) over `meta.key` at the call.
 * A bad key throws there, before any run; so does a key the validator's output
 * lacks (an option it does not know, stripped), an async validator, a key with
 * no schema and a schema with no key. The piece keeps a frozen deep COPY of the
 * parsed key, so the caller's object can change and the piece's options cannot.
 *
 * A built-in piece takes this same path: it gets no check a third-party piece
 * cannot have. Pure, apart from the freeze.
 */
import type { EvalCapability } from "../live-driver.js";
import { KEY_DIR } from "../spec-field.js";

/**
 * A Standard Schema v1 issue, the part a builder reads.
 *
 * @public
 */
export interface KeyIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
}

/**
 * What a Standard Schema v1 validator answers.
 *
 * @public
 */
export type KeyResult =
  | { readonly value: unknown; readonly issues?: undefined }
  | { readonly issues: readonly KeyIssue[] };

/**
 * Standard Schema v1 (standardschema.dev), the part a piece's builder calls.
 *
 * @public
 */
export interface KeySchema {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    /** Check a piece's key; a sync result is required when the piece is built. */
    readonly validate: (value: unknown) => KeyResult | Promise<KeyResult>;
  };
}

/**
 * Lock-key data: what a piece's `key` may hold.
 *
 * @public
 */
export type KeyData =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly KeyData[]
  | { readonly [k: string]: KeyData };

/**
 * A directory in a piece's key, made by {@link experimental_keyDir}.
 *
 * @beta
 */
// Spelled out for the public type; the constructor's `[KEY_DIR]` fails tsc if the two drift.
export type KeyDir = { readonly "~dir": string };

/**
 * A directory as a piece's key holds it: the eval lock hashes it by its
 * CONTENT, as it hashes a request's `plugin`, so one plugin in two checkouts
 * keys one lock. A path written into a key as a plain string is text: it
 * moves the lock on every machine whose checkout sits elsewhere.
 *
 * @param path - the directory, as the piece's own code reads it
 *
 * @experimental The marker's spelling (`{ "~dir": path }`) has met the
 * built-in batteries only; it may change.
 *
 * @beta
 */
export const experimental_keyDir = (path: string): KeyDir =>
  Object.freeze({ [KEY_DIR]: path });

/**
 * What every piece carries: a label and the capabilities it needs.
 *
 * @public
 */
export interface PieceLabel {
  /** `testbud:<x>` for built-ins, `<pkg>:<x>` for third parties; the report label. */
  readonly id?: string;
  /**
   * Capabilities every harness of the eval must offer, or the eval is refused
   * before any run: `"skillFiring"` (which skill fired, read off a selection
   * event), `"skillFiringInferred"` (whether it fired, possibly deduced), or
   * a `<vendor>:<name>` ({@link EvalCapability}).
   */
  readonly requires?: readonly EvalCapability[];
}

/**
 * A piece with no options, or its options with the parse that checks them.
 *
 * @public
 */
export type PieceMeta = PieceLabel &
  (
    | { readonly key?: undefined; readonly schema?: undefined }
    | { readonly key: KeyData; readonly schema: KeySchema }
  );

const shown = (x: unknown): string =>
  typeof x === "string" ? JSON.stringify(x) : String(x);

const isObjectLike = (x: unknown): x is object =>
  (typeof x === "object" || typeof x === "function") && x !== null;

/** A Standard Schema v1 validator: an Effect schema is a function with the property. */
export const isKeySchema = (x: unknown): x is KeySchema => {
  const std: unknown = isObjectLike(x) ? Reflect.get(x, "~standard") : null;
  return (
    isObjectLike(std) && typeof Reflect.get(std, "validate") === "function"
  );
};

/** Whether `x` is a plain record: a Map or a class instance is not. */
export const isPlain = (x: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
};

const isScalar = (x: unknown): boolean =>
  x === null ||
  x === undefined ||
  typeof x === "string" ||
  typeof x === "number" ||
  typeof x === "boolean";

const isList = (x: unknown): x is readonly unknown[] => Array.isArray(x);

const childrenOf = (x: object): readonly unknown[] | undefined => {
  if (isList(x)) return x;
  return isPlain(x) ? Object.values(x) : undefined;
};

/**
 * `x` with each RegExp, at any depth, written as the lock encoder writes one
 * (`{ $regexp: [source, flags] }`, `../spec-encode.ts`), so a key that holds a
 * pattern is data and hashes as the same pattern in a request does. Pure.
 */
export function regExpsAsData(x: unknown, depth = 0): unknown {
  if (x instanceof RegExp) return { $regexp: [x.source, x.flags] };
  if (typeof x !== "object" || x === null || depth > 16) return x;
  if (Array.isArray(x)) return x.map((v) => regExpsAsData(v, depth + 1));
  if (!isPlain(x)) return x;
  return Object.fromEntries(
    Object.entries(x).map(([k, v]) => [k, regExpsAsData(v, depth + 1)]),
  );
}

/** Whether `x` is lock-key data: scalars, lists and plain records of them. */
export function isKeyData(x: unknown, depth = 0): x is KeyData {
  if (isScalar(x)) return true;
  if (typeof x !== "object" || x === null || depth > 16) return false;
  const items = childrenOf(x);
  return items !== undefined && items.every((v) => isKeyData(v, depth + 1));
}

/**
 * A frozen deep COPY of plain data, made every time (an already-frozen object
 * too: `Object.freeze` is shallow). A RegExp is copied and frozen, so the
 * caller's `lastIndex` is never shared. A function or a class instance is not
 * lock data and is returned as it is.
 */
export const frozenCopy = (x: unknown): unknown => {
  if (Array.isArray(x)) return Object.freeze(x.map(frozenCopy));
  if (x instanceof RegExp) return Object.freeze(new RegExp(x.source, x.flags));
  if (typeof x !== "object" || x === null || !isPlain(x)) return x;
  return Object.freeze(
    Object.fromEntries(Object.entries(x).map(([k, v]) => [k, frozenCopy(v)])),
  );
};

const step = (path: string, k: string): string =>
  `${path}[${JSON.stringify(k)}]`;

/**
 * The first key of `input` the validator's `output` lacks, at any depth. Own
 * keys only (`Object.hasOwn`): `in` finds `constructor` on the prototype.
 */
export const droppedKey = (
  input: unknown,
  output: unknown,
  path: string,
): string | undefined => {
  if (!isObjectLike(input) || !isObjectLike(output)) return undefined;
  return Object.entries(input)
    .map(([k, v]) =>
      Object.hasOwn(output, k)
        ? droppedKey(v, Reflect.get(output, k), step(path, k))
        : step(path, k),
    )
    .find((d) => d !== undefined);
};

const issuePath = (p: KeyIssue["path"]): string =>
  p === undefined || p.length === 0
    ? ""
    : ` at [${p.map((k) => JSON.stringify(typeof k === "object" ? k.key : k)).join("][")}]`;

const issueText = (x: KeyIssue): string => x.message + issuePath(x.path);

const isPromiseLike = (r: unknown): boolean =>
  isObjectLike(r) && typeof Reflect.get(r, "then") === "function";

/** Throw on an async answer or an issue; else the validated value. */
const validated = (id: string, r: KeyResult | Promise<KeyResult>): unknown => {
  if (isPromiseLike(r) || r instanceof Promise)
    throw new TypeError(
      `${id}: meta.schema validated asynchronously; a piece is parsed when it is built, so its schema must answer at once`,
    );
  if (r.issues !== undefined && r.issues.length > 0)
    throw new TypeError(`${id}: ${r.issues.map(issueText).join("; ")}`);
  return Reflect.get(r, "value");
};

/** Parse one piece's key with its own schema; the result is a frozen deep copy. */
const parseKey = (id: string, key: unknown, schema: unknown): unknown => {
  if (!isKeySchema(schema))
    throw new TypeError(
      `${id}: meta.schema must be a Standard Schema v1 validator (Effect: Schema.toStandardSchemaV1(schema)), got ${shown(schema)}`,
    );
  const value = validated(id, schema["~standard"].validate(key));
  const dropped = droppedKey(key, value, "options");
  if (dropped !== undefined)
    throw new TypeError(
      `${id}: ${dropped} is not an option of this piece (its schema does not know it): a typo, or a validator that renames keys, which a piece's schema must not do?`,
    );
  return frozenCopy(value);
};

/** Why a key and a schema do not come as a pair, or undefined. */
function unpaired(id: string, meta: PieceMeta): string | undefined {
  const hasKey = meta.key !== undefined && meta.key !== null;
  if (hasKey === (meta.schema !== undefined)) return undefined;
  return hasKey
    ? `${id}: meta.key is set and meta.schema is not: nothing would parse these options. Give the piece a schema (a Standard Schema v1 validator)`
    : `${id}: meta.schema is set and meta.key is not: there is nothing to parse (a typo for key?)`;
}

/**
 * A piece's meta after its parse: `key` is the schema's output, frozen.
 *
 * @public
 */
export type ParsedMeta = PieceLabel & {
  readonly key?: unknown;
  readonly schema?: KeySchema;
};

/** The piece's meta as the engine keeps it: frozen, its options parsed. */
export const parsedMeta = (meta: PieceMeta): ParsedMeta => {
  const id = typeof meta.id === "string" ? meta.id : "a piece";
  const bad = unpaired(id, meta);
  if (bad !== undefined) throw new TypeError(bad);
  const requires =
    meta.requires === undefined ? {} : { requires: [...meta.requires] };
  const key =
    meta.key === undefined || meta.key === null
      ? {}
      : { key: parseKey(id, meta.key, meta.schema) };
  return Object.freeze({ ...meta, ...requires, ...key });
};

/**
 * A function carrying its parsed `meta`.
 *
 * @public
 */
export type WithMeta<F> = F & { readonly meta: ParsedMeta };

/**
 * A NEW function around `fn`, carrying the parsed meta: the caller's function
 * is never written to, so two pieces from one function keep their own meta.
 */
export const withMeta = <A extends readonly unknown[], R>(
  meta: PieceMeta,
  fn: (...a: A) => R,
): WithMeta<(...a: A) => R> =>
  Object.assign((...a: A) => fn(...a), { meta: parsedMeta(meta) });
