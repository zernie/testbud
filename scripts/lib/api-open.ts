/**
 * The add-only gate's rule for an OPEN union: a stable type alias listed in
 * `api-surface/open.json` promised its readers new arms, so a minor release
 * may add them. The list is read from the BASE commit, so a pull request
 * cannot open a union and grow it in one step; adding a name to the list is
 * itself an "opened" finding (`scripts/lib/api-breaking.ts`).
 *
 * Between the base and head bodies of a listed alias the rule is:
 *   - every base arm maps to a DISTINCT head arm compatible with it (a
 *     bipartite matching, so arm order never matters);
 *   - every head arm left over is a NEW TAG:
 *     - literal arms (`"a" | "b"`): a literal of a kind the base already
 *       uses, and not one of its values;
 *     - object arms: an object carrying every TAG of the base (a required
 *       property each base arm types as a literal or a union of literals, the
 *       value sets pairwise disjoint), each with literals of the tag's kind
 *       that no arm used before, and every other property all base arms
 *       declare, required where they all require it, compatible with one of
 *       theirs.
 *   A reused tag, an untagged arm, `undefined`, or a shared property retyped
 *   is a finding: a reader who kept a `default` branch still breaks on it.
 *
 * THE SENTINEL. Every listed alias carries one arm no value can hold (see
 * `src/core/future.ts`): `{ kind: "~future"; "~unconstructible": never }` on
 * a union of objects (the tag may be `state` or any other name), or
 * `"~future" & { "~unconstructible": never }` on a union of strings. Because
 * of it, a reader's `switch` without a `default` does not compile today, so
 * every reader that compiles already handles an unknown arm. That is what
 * lets an added arm be judged by one fact only: it carries the sentinel's tag
 * with a string no arm used before. Its other properties are free (a new
 * environment kind need not carry a property that only the old kinds have).
 * The sentinel itself must survive: a head that drops it is a change.
 * `openRegistryProblems` (`api-breaking.ts`) refuses a listed alias without
 * one, so every listed alias is judged by the sentinel rule.
 *
 * Out of scope: an interface, a union nested inside a property or a
 * parameter, mixed literal and object arms. Those stay closed.
 */
import ts from "typescript";

/** Compares one base arm with one head arm (the gate's `typesCompatible`). */
export type ArmCompat = (
  b: ts.TypeNode,
  bs: ts.SourceFile,
  h: ts.TypeNode,
  hs: ts.SourceFile,
) => boolean;

/** `api-surface/open.json`'s list: alias names that may grow, by report file. */
export type OpenRegistry = Readonly<Record<string, readonly string[]>>;

const unparen = (n: ts.TypeNode): ts.TypeNode =>
  ts.isParenthesizedTypeNode(n) ? unparen(n.type) : n;

const armsOf = (n: ts.TypeNode): readonly ts.TypeNode[] => {
  const t = unparen(n);
  return ts.isUnionTypeNode(t) ? t.types.map(unparen) : [t];
};

/**
 * A matching of every base arm to a distinct head arm (Kuhn's augmenting
 * paths), as head index → base index, or undefined when none exists.
 */
function match(
  nb: number,
  nh: number,
  ok: (i: number, j: number) => boolean,
): ReadonlyArray<number | undefined> | undefined {
  const owner: Array<number | undefined> = Array.from({ length: nh });
  const place = (i: number, seen: Set<number>): boolean =>
    owner.some((o, j) => {
      if (seen.has(j) || !ok(i, j)) return false;
      seen.add(j);
      if (o !== undefined && !place(o, seen)) return false;
      owner[j] = i;
      return true;
    });
  for (let i = 0; i < nb; i++) if (!place(i, new Set())) return undefined;
  return owner;
}

/** A literal's kind and value: `'a'` and `"a"` are one key, `"1"` and `1` two. */
interface Lit {
  readonly kind: string;
  readonly key: string;
}

const lit = (kind: string, value: string): Lit => ({
  kind,
  key: `${kind}:${value}`,
});

const KEYWORDS: ReadonlyMap<ts.SyntaxKind, Lit> = new Map([
  [ts.SyntaxKind.TrueKeyword, lit("boolean", "true")],
  [ts.SyntaxKind.FalseKeyword, lit("boolean", "false")],
  [ts.SyntaxKind.NullKeyword, lit("null", "null")],
]);

function literalOf(n: ts.TypeNode): Lit | undefined {
  if (!ts.isLiteralTypeNode(n)) return undefined;
  const l = n.literal;
  if (ts.isStringLiteral(l) || ts.isNoSubstitutionTemplateLiteral(l))
    return lit("string", l.text);
  if (ts.isNumericLiteral(l)) return lit("number", String(Number(l.text)));
  if (ts.isBigIntLiteral(l)) return lit("bigint", l.text);
  const negative =
    ts.isPrefixUnaryExpression(l) &&
    l.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(l.operand);
  if (negative) return lit("number", String(-Number(l.operand.text)));
  return KEYWORDS.get(l.kind);
}

/** A type that is a literal or a union of literals, as its literals. */
function literalsOf(n: ts.TypeNode): readonly Lit[] | undefined {
  const lits = armsOf(n).map(literalOf);
  return lits.every((l) => l !== undefined) ? lits : undefined;
}

interface Prop {
  readonly type: ts.TypeNode;
  readonly optional: boolean;
}

/** An object arm's properties by name, or undefined for any other arm. */
function propsOf(
  n: ts.TypeNode,
  s: ts.SourceFile,
): ReadonlyMap<string, Prop> | undefined {
  if (!ts.isTypeLiteralNode(n)) return undefined;
  const out = new Map<string, Prop>();
  for (const m of n.members)
    if (ts.isPropertySignature(m) && m.type)
      out.set(m.name.getText(s), {
        type: m.type,
        optional: m.questionToken !== undefined,
      });
  return out;
}

/** Literals not seen yet, each of a kind in `kinds`, recorded in `used`. */
function fresh(
  lits: readonly Lit[] | undefined,
  kinds: ReadonlySet<string>,
  used: Set<string>,
): boolean {
  if (!lits) return false;
  return lits.every((l) => {
    if (used.has(l.key) || !kinds.has(l.kind)) return false;
    used.add(l.key);
    return true;
  });
}

function newLiterals(
  base: readonly Lit[],
  added: readonly ts.TypeNode[],
): boolean {
  const kinds = new Set(base.map((l) => l.kind));
  const used = new Set(base.map((l) => l.key));
  return added.every((n) => {
    const l = literalOf(n);
    return fresh(l && [l], kinds, used);
  });
}

interface Base {
  readonly props: ReadonlyArray<ReadonlyMap<string, Prop>>;
  readonly bs: ts.SourceFile;
  readonly compat: ArmCompat;
}

/** The base's tags: required literal properties whose value sets are disjoint. */
function tagsOf(base: Base): ReadonlyMap<string, readonly Lit[]> {
  const [first] = base.props;
  const out = new Map<string, readonly Lit[]>();
  for (const name of first?.keys() ?? []) {
    const sets = base.props.map((m) => {
      const p = m.get(name);
      return p && !p.optional ? literalsOf(p.type) : undefined;
    });
    if (!sets.every((x) => x !== undefined)) continue;
    const all = sets.flat();
    if (new Set(all.map((l) => l.key)).size === all.length) out.set(name, all);
  }
  return out;
}

/** Does an added arm keep a property every base arm declares (not a tag)? */
function keepsShared(
  name: string,
  base: Base,
  arm: ReadonlyMap<string, Prop>,
  hs: ts.SourceFile,
): boolean {
  const theirs = base.props.map((m) => m.get(name));
  if (!theirs.every((p) => p !== undefined)) return true;
  const mine = arm.get(name);
  if (!mine) return false;
  if (mine.optional && theirs.every((p) => !p.optional)) return false;
  return theirs.some((p) => base.compat(p.type, base.bs, mine.type, hs));
}

/** Does an added arm carry every tag with fresh literals of the tag's kind? */
function tagged(
  tags: ReadonlyMap<string, readonly Lit[]>,
  used: ReadonlyMap<string, Set<string>>,
  arm: ReadonlyMap<string, Prop>,
): boolean {
  return [...tags].every(([p, lits]) => {
    const mine = arm.get(p);
    const seen = used.get(p);
    if (!mine || mine.optional || !seen) return false;
    return fresh(literalsOf(mine.type), new Set(lits.map((l) => l.kind)), seen);
  });
}

function newObjects(
  base: Base,
  added: readonly ts.TypeNode[],
  hs: ts.SourceFile,
): boolean {
  const tags = tagsOf(base);
  const used = new Map(
    [...tags].map(([p, lits]) => [p, new Set(lits.map((l) => l.key))]),
  );
  const shared = [...(base.props[0]?.keys() ?? [])].filter((p) => !tags.has(p));
  if (tags.size === 0) return false;
  return added.every((n) => {
    const arm = propsOf(n, hs);
    return (
      arm !== undefined &&
      tagged(tags, used, arm) &&
      shared.every((p) => keepsShared(p, base, arm, hs))
    );
  });
}

/** Is every added head arm a new tag of the base's kind (module header)? */
function newTags(
  base: readonly ts.TypeNode[],
  bs: ts.SourceFile,
  added: readonly ts.TypeNode[],
  hs: ts.SourceFile,
  compat: ArmCompat,
): boolean {
  if (added.length === 0) return true;
  const lits = base.map(literalOf);
  if (lits.every((l) => l !== undefined)) return newLiterals(lits, added);
  const props = base.map((n) => propsOf(n, bs));
  if (!props.every((p) => p !== undefined)) return false;
  return newObjects({ props, bs, compat }, added, hs);
}

const FUTURE = "~future";
const UNCONSTRUCTIBLE = "~unconstructible";

/** Is `n` the type `never`? */
const isNever = (n: ts.TypeNode): boolean =>
  unparen(n).kind === ts.SyntaxKind.NeverKeyword;

/** Is `n` an object type whose required `"~unconstructible"` is `never`? */
function unconstructible(n: ts.TypeNode, s: ts.SourceFile): boolean {
  const p = propsOf(unparen(n), s)?.get(JSON.stringify(UNCONSTRUCTIBLE));
  return p !== undefined && !p.optional && isNever(p.type);
}

/** Is `n` the string literal `"~future"`? */
const isFutureLiteral = (n: ts.TypeNode): boolean =>
  literalOf(unparen(n))?.key === `string:${FUTURE}`;

/**
 * The sentinel arm's tag: the property an object sentinel types as
 * `"~future"`, `""` for the literal sentinel, undefined for any other arm.
 */
function sentinelTag(n: ts.TypeNode, s: ts.SourceFile): string | undefined {
  if (ts.isIntersectionTypeNode(n)) {
    const [a, b, ...rest] = n.types;
    const pair = a && b && rest.length === 0;
    const ok =
      pair &&
      ((isFutureLiteral(a) && unconstructible(b, s)) ||
        (isFutureLiteral(b) && unconstructible(a, s)));
    return ok ? "" : undefined;
  }
  if (!unconstructible(n, s)) return undefined;
  const props = propsOf(n, s);
  const tags = [...(props ?? [])].filter(
    ([, p]) => !p.optional && isFutureLiteral(p.type),
  );
  const [tag, ...more] = tags;
  return tag && more.length === 0 ? tag[0] : undefined;
}

/** The sentinel's tag when exactly one arm of `n` is a sentinel (module header). */
export function sentinelOf(
  n: ts.TypeNode,
  s: ts.SourceFile,
): string | undefined {
  const tags = armsOf(n).flatMap((a) => {
    const t = sentinelTag(a, s);
    return t === undefined ? [] : [t];
  });
  const [tag, ...more] = tags;
  return more.length === 0 ? tag : undefined;
}

/** The string literals each arm uses for `tag` (`""`: the arm itself). */
function tagLiterals(
  arms: readonly ts.TypeNode[],
  tag: string,
  s: ts.SourceFile,
): ReadonlyArray<readonly Lit[] | undefined> {
  return arms.map((a) => {
    if (tag === "") return literalsOf(a);
    const p = propsOf(a, s)?.get(tag);
    return p && !p.optional ? literalsOf(p.type) : undefined;
  });
}

/** Under a sentinel: does every added arm carry its tag with a fresh string? */
function newUnderSentinel(
  tag: string,
  base: readonly ts.TypeNode[],
  bs: ts.SourceFile,
  added: readonly ts.TypeNode[],
  hs: ts.SourceFile,
): boolean {
  const used = new Set(
    tagLiterals(base, tag, bs).flatMap((l) => (l ?? []).map((x) => x.key)),
  );
  used.add(`string:${FUTURE}`);
  return tagLiterals(added, tag, hs).every((l) =>
    fresh(l, new Set(["string"]), used),
  );
}

/** A listed alias's base body against its head body: every arm survives, additions are new tags. */
export function unionGrown(
  b: ts.TypeNode,
  bs: ts.SourceFile,
  h: ts.TypeNode,
  hs: ts.SourceFile,
  compat: ArmCompat,
): boolean {
  const tag = sentinelOf(b, bs);
  if (tag !== undefined) return grownUnderSentinel(tag, b, bs, h, hs, compat);
  return grownByTags(armsOf(b), bs, armsOf(h), hs, compat);
}

/** The sentinel rule: the sentinel stays, base arms survive, additions carry a fresh tag. */
function grownUnderSentinel(
  tag: string,
  b: ts.TypeNode,
  bs: ts.SourceFile,
  h: ts.TypeNode,
  hs: ts.SourceFile,
  compat: ArmCompat,
): boolean {
  if (sentinelOf(h, hs) !== tag) return false;
  const plain = (n: ts.TypeNode, s: ts.SourceFile) =>
    armsOf(n).filter((a) => sentinelTag(a, s) === undefined);
  const ba = plain(b, bs);
  const ha = plain(h, hs);
  const owner = matchArms(ba, bs, ha, hs, compat);
  if (!owner) return false;
  const added = ha.filter((_, j) => owner[j] === undefined);
  return newUnderSentinel(tag, ba, bs, added, hs);
}

const matchArms = (
  ba: readonly ts.TypeNode[],
  bs: ts.SourceFile,
  ha: readonly ts.TypeNode[],
  hs: ts.SourceFile,
  compat: ArmCompat,
): ReadonlyArray<number | undefined> | undefined =>
  match(ba.length, ha.length, (i, j) => {
    const [x, y] = [ba[i], ha[j]];
    return Boolean(x && y && compat(x, bs, y, hs));
  });

/** The rule without a sentinel: base arms survive, additions are new tags. */
function grownByTags(
  ba: readonly ts.TypeNode[],
  bs: ts.SourceFile,
  ha: readonly ts.TypeNode[],
  hs: ts.SourceFile,
  compat: ArmCompat,
): boolean {
  const owner = matchArms(ba, bs, ha, hs, compat);
  if (!owner) return false;
  const added = ha.filter((_, j) => owner[j] === undefined);
  return newTags(ba, bs, added, hs, compat);
}
