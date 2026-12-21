/**
 * "Does this change to `api-surface/*.api.md` break a STABLE export?" — the pure
 * half of the add-only gate (`scripts/check-api-breaking.ts` is the I/O half).
 *
 * After launch the public API only grows: a pull request that removes or changes
 * a stable declaration must say so with a breaking Conventional-Commit title
 * (`feat!:`), which is what cuts the major. Stable means a `@public` release tag,
 * no `@deprecated`, and a name without the `experimental_` prefix; `@beta` and
 * `@alpha` declarations carry no promise and are never findings.
 *
 * WHY A PARSER, AND PER DECLARATION. A declaration spans several report lines,
 * so a line diff cannot tell an added optional field from a removed one. The
 * report's markdown goes through markdown-it (the `ts` fences) and each fence
 * through the TypeScript parser; every top-level statement is one declaration,
 * keyed by its exported name (an `export { Local_2 as Name }` alias included).
 *
 * WHAT COUNTS AS BREAKING (semver-ts.org, where it is cheap to decide):
 *   - a stable export removed or renamed (a move to another entry is a removal:
 *     the import path a user wrote stops resolving);
 *   - an interface or object-type member removed, made required, made optional,
 *     or changed, or a required member added;
 *   - a class member removed or changed, or a required instance member added
 *     (TypeScript compares classes by structure, so an object literal or an
 *     `implements` clause written against the class stops compiling);
 *   - a function, method or constructor whose parameter list changed other than
 *     by appending optional parameters, or whose return type changed;
 *   - an overload removed or changed, or the overloads reordered (a call
 *     resolves to the first overload that fits, so the order is part of the
 *     signature);
 *   - a stable declaration or member DEMOTED to `@beta`, `@alpha` or
 *     `@internal`: withdrawing the promise is the break, since a later pull
 *     request may then change or remove it with no finding.
 * Anything else that changes a stable declaration's text is reported as breaking
 * too: a union widened or narrowed, a generic constraint moved. The direction of
 * a type's use (input or output) is not in the report, so the gate cannot tell a
 * safe widening from an unsafe one; the honest escape is the `!` title.
 *
 * OPEN UNIONS (`scripts/lib/api-open.ts`): a type alias listed in the BASE
 * commit's `api-surface/open.json` promised new arms, so adding an arm with a
 * new tag is additive; losing or changing an arm, or adding one that is not a
 * new tag, is a finding. A name the head lists and the base does not is an
 * "opened" finding (readers lose exhaustiveness), so opening is a `!` title.
 *
 * LOCK INPUTS (`api-surface/lock-inputs.json`): what testbud itself hashes
 * into every eval lock (run defaults, battery models, golden hashes). A value
 * removed or changed there moves every committed lock that holds it, so it is
 * a finding like a removed export; a value added (a new piece's hash, a new
 * harness's defaults) moves no existing lock and is not.
 *
 * NOT FINDINGS: an added declaration, an added optional member, an appended
 * optional parameter, an optional member added to an inline object type (a
 * parameter's options bag, a type alias's body, or one arm of a union whose
 * arms are otherwise unchanged), an optional or static member or a constructor
 * added to a class, a new overload, a member or declaration that was `@beta`,
 * `@alpha`, `@deprecated` or `experimental_` at the base, a doc-comment or
 * warning-comment change, and deprecating a stable declaration in place.
 */
import MarkdownIt from "markdown-it";
import ts from "typescript";
import { sentinelOf, unionGrown, type OpenRegistry } from "./api-open.ts";

/** Why one stable declaration breaks its users. */
export type Reason =
  | { readonly kind: "removed" }
  | { readonly kind: "member-removed"; readonly member: string }
  | { readonly kind: "member-required"; readonly member: string }
  | { readonly kind: "member-optional"; readonly member: string }
  | { readonly kind: "member-added-required"; readonly member: string }
  | { readonly kind: "member-changed"; readonly member: string }
  | {
      readonly kind: "member-demoted";
      readonly member: string;
      readonly tag: string;
    }
  | { readonly kind: "overloads-reordered"; readonly member?: string }
  | { readonly kind: "demoted"; readonly tag: string }
  | { readonly kind: "signature-changed" }
  | { readonly kind: "opened" }
  | { readonly kind: "lock-input-moved"; readonly path: string }
  | { readonly kind: "changed" };

/** One breaking change: which report, which declaration, why. */
export interface Finding {
  readonly file: string;
  readonly name: string;
  readonly reason: Reason;
}

/** One top-level declaration of a report, possibly several statements (overloads, merges). */
interface Decl {
  readonly name: string;
  readonly stable: boolean;
  /** The release tags of every statement of it. */
  readonly tags: ReadonlySet<string>;
  readonly nodes: readonly ts.Statement[];
  readonly source: ts.SourceFile;
}

const printer = ts.createPrinter({ removeComments: true });

/** The `ts` code fences of an API Extractor report, read by a markdown parser. */
export function codeBlocks(markdown: string): string[] {
  return new MarkdownIt()
    .parse(markdown, {})
    .filter((t) => t.type === "fence" && t.info.trim() === "ts")
    .map((t) => t.content);
}

/**
 * The `@tag` words of a node's leading `//` comments. API Extractor writes the
 * release tags as one generated comment line (`// @public @deprecated`); the
 * TypeScript scanner finds the comment, and the words are that emitter's tokens.
 */
export function tagsOf(node: ts.Node, source: ts.SourceFile): Set<string> {
  const text = source.getFullText();
  const ranges = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [];
  const words = ranges.flatMap((r) =>
    text
      .slice(r.pos + 2, r.end)
      .trim()
      .split(/\s+/),
  );
  return new Set(words.filter((w) => w.startsWith("@")));
}

/** The tags that withdraw a stability promise; `@deprecated` announces a removal instead. */
const DEMOTING = ["@beta", "@alpha", "@internal"] as const;

/** The first tag that withdraws the promise, if any. */
const demotion = (tags: ReadonlySet<string>): string | undefined =>
  DEMOTING.find((t) => tags.has(t));

/** Not `@beta`/`@alpha`/`@deprecated`, and no `experimental_` name. */
export function isStable(name: string, tags: ReadonlySet<string>): boolean {
  if (name.startsWith("experimental_")) return false;
  return !["@beta", "@alpha", "@deprecated", "@internal"].some((t) =>
    tags.has(t),
  );
}

/** The name a statement declares, if it declares exactly one. */
export function declaredName(stmt: ts.Statement): string | undefined {
  if (ts.isVariableStatement(stmt)) {
    const [first] = stmt.declarationList.declarations;
    return first && ts.isIdentifier(first.name) ? first.name.text : undefined;
  }
  const named = stmt as ts.Statement & { name?: ts.Node };
  return named.name &&
    (ts.isIdentifier(named.name) || ts.isStringLiteral(named.name))
    ? named.name.text
    : undefined;
}

/** `export { Local_2 as Name }` — local name to exported name. */
export function aliases(source: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const stmt of source.statements) {
    if (!ts.isExportDeclaration(stmt) || stmt.moduleSpecifier) continue;
    const clause = stmt.exportClause;
    if (!clause || !ts.isNamedExports(clause)) continue;
    for (const s of clause.elements)
      out.set((s.propertyName ?? s.name).text, s.name.text);
  }
  return out;
}

/** Every declaration of one report, keyed by its exported name. */
export function parseReport(markdown: string): Map<string, Decl> {
  const out = new Map<string, Decl>();
  for (const code of codeBlocks(markdown)) {
    const source = ts.createSourceFile(
      "report.d.ts",
      code,
      ts.ScriptTarget.Latest,
      true,
    );
    const alias = aliases(source);
    for (const stmt of source.statements) {
      const local = declaredName(stmt);
      if (local === undefined) continue;
      const name = alias.get(local) ?? local;
      const prev = out.get(name);
      // A merged or overloaded name is stable only if every statement of it is.
      const tags = tagsOf(stmt, source);
      const stable = isStable(name, tags) && (prev?.stable ?? true);
      out.set(name, {
        name,
        stable,
        tags: new Set([...(prev?.tags ?? []), ...tags]),
        source,
        nodes: [...(prev?.nodes ?? []), stmt],
      });
    }
  }
  return out;
}

const print = (n: ts.Node, s: ts.SourceFile): string =>
  printer.printNode(ts.EmitHint.Unspecified, n, s);

export type Member = ts.TypeElement | ts.ClassElement;

/** A member's key: its name, or the kind of an unnamed signature. */
function memberKey(m: Member, s: ts.SourceFile): string {
  if (m.name) return m.name.getText(s);
  if (ts.isCallSignatureDeclaration(m)) return "()";
  if (ts.isConstructSignatureDeclaration(m) || ts.isConstructorDeclaration(m))
    return "constructor";
  if (ts.isIndexSignatureDeclaration(m)) return "[index]";
  return print(m, s);
}

function groupMembers(
  members: readonly Member[],
  s: ts.SourceFile,
): Map<string, Member[]> {
  const out = new Map<string, Member[]>();
  for (const m of members) {
    const k = memberKey(m, s);
    out.set(k, [...(out.get(k) ?? []), m]);
  }
  return out;
}

type SignatureLike = ts.SignatureDeclarationBase;

const isOptionalParam = (p: ts.ParameterDeclaration): boolean =>
  Boolean(p.questionToken ?? p.initializer ?? p.dotDotDotToken);

/**
 * Is the head type the base type, or the base grown only by optional members?
 * Two shapes grow: an inline object type (`{ a: string }` gaining `b?: number`),
 * judged member by member like an interface, and a union whose arms each pass
 * pairwise (one arm gaining an optional field). An optional member added to an
 * object type breaks no reader (it may be absent) and no writer (it need not
 * be written), so it is additive in either direction of use.
 */
function typesCompatible(
  b: ts.TypeNode | undefined,
  bs: ts.SourceFile,
  h: ts.TypeNode | undefined,
  hs: ts.SourceFile,
): boolean {
  if (!b || !h) return b === h;
  if (print(b, bs) === print(h, hs)) return true;
  if (ts.isTypeLiteralNode(b) && ts.isTypeLiteralNode(h))
    return memberReasons(b.members, bs, h.members, hs, false).length === 0;
  return ts.isUnionTypeNode(b) && ts.isUnionTypeNode(h)
    ? armsCompatible(b.types, bs, h.types, hs)
    : false;
}

/** A union's arms, pairwise in order: none added, none removed. */
const armsCompatible = (
  b: ts.NodeArray<ts.TypeNode>,
  bs: ts.SourceFile,
  h: ts.NodeArray<ts.TypeNode>,
  hs: ts.SourceFile,
): boolean =>
  b.length === h.length && b.every((t, i) => typesCompatible(t, bs, h[i], hs));

/** One parameter: the same apart from its type, whose type may grow (above). */
function paramCompatible(
  b: ts.ParameterDeclaration,
  bs: ts.SourceFile,
  h: ts.ParameterDeclaration | undefined,
  hs: ts.SourceFile,
): boolean {
  if (!h) return false;
  const untyped = (p: ts.ParameterDeclaration, s: ts.SourceFile) =>
    print(
      ts.factory.updateParameterDeclaration(
        p,
        p.modifiers,
        p.dotDotDotToken,
        p.name,
        p.questionToken,
        undefined,
        p.initializer,
      ),
      s,
    );
  return (
    untyped(b, bs) === untyped(h, hs) && typesCompatible(b.type, bs, h.type, hs)
  );
}

/**
 * Same type parameters and return type, base parameters a prefix (each the same,
 * or its type grown by optional members), the rest optional.
 */
function signatureCompatible(
  b: SignatureLike,
  bs: ts.SourceFile,
  h: SignatureLike,
  hs: ts.SourceFile,
): boolean {
  const list = (xs: ts.NodeArray<ts.Node> | undefined, s: ts.SourceFile) =>
    (xs ?? []).map((x) => print(x, s)).join(",");
  const opt = (x: ts.Node | undefined, s: ts.SourceFile) =>
    x ? print(x, s) : "";
  if (list(b.typeParameters, bs) !== list(h.typeParameters, hs)) return false;
  if (opt(b.type, bs) !== opt(h.type, hs)) return false;
  if (h.parameters.length < b.parameters.length) return false;
  const prefixSame = b.parameters.every((p, i) =>
    paramCompatible(p, bs, h.parameters[i], hs),
  );
  return (
    prefixSame && h.parameters.slice(b.parameters.length).every(isOptionalParam)
  );
}

const isDeclaredSignature = (n: ts.Node): n is ts.Node & SignatureLike =>
  ts.isFunctionDeclaration(n) ||
  ts.isMethodSignature(n) ||
  ts.isMethodDeclaration(n) ||
  ts.isConstructorDeclaration(n) ||
  ts.isConstructSignatureDeclaration(n) ||
  ts.isCallSignatureDeclaration(n);

/**
 * The signature a node declares: its own, or the function type of a lone
 * `const` (`export const f: (a: A, b?: B) => R`, how API Extractor prints an
 * exported arrow function), which a caller calls exactly like a function.
 */
function signatureOf(n: ts.Node): SignatureLike | undefined {
  if (isDeclaredSignature(n)) return n;
  if (!ts.isVariableStatement(n)) return undefined;
  const list = n.declarationList;
  const [only, ...rest] = list.declarations;
  const constant = (list.flags & ts.NodeFlags.Const) !== 0;
  return constant &&
    rest.length === 0 &&
    only?.type &&
    ts.isFunctionTypeNode(only.type)
    ? only.type
    : undefined;
}

const isSignature = (n: ts.Node): boolean => signatureOf(n) !== undefined;

/**
 * One base node against one head node of the same name: the same text, a
 * signature grown additively, or a type alias whose body grew by optional
 * members (`typesCompatible`).
 */
function nodeCompatible(
  b: ts.Node,
  bs: ts.SourceFile,
  h: ts.Node,
  hs: ts.SourceFile,
): boolean {
  if (print(b, bs) === print(h, hs)) return true;
  const bSig = signatureOf(b);
  const hSig = signatureOf(h);
  if (bSig && hSig) return signatureCompatible(bSig, bs, hSig, hs);
  return (
    ts.isTypeAliasDeclaration(b) &&
    ts.isTypeAliasDeclaration(h) &&
    aliasCompatible(b, bs, h, hs)
  );
}

/** Same name and type parameters; the body the same or grown (above). */
function aliasCompatible(
  b: ts.TypeAliasDeclaration,
  bs: ts.SourceFile,
  h: ts.TypeAliasDeclaration,
  hs: ts.SourceFile,
): boolean {
  const params = (n: ts.TypeAliasDeclaration, s: ts.SourceFile) =>
    (n.typeParameters ?? []).map((t) => print(t, s)).join(",");
  return (
    b.name.text === h.name.text &&
    params(b, bs) === params(h, hs) &&
    typesCompatible(b.type, bs, h.type, hs)
  );
}

/**
 * Base nodes against head nodes of one name (overloads included): every base
 * node must survive in the head, unchanged or grown additively, and in the
 * same order, since a call resolves to the first overload that fits. A head
 * node no base node maps to is a new overload, which breaks no existing call.
 * Each base node takes the earliest head node after the previous one's, which
 * finds an in-order match whenever one exists.
 */
function nodesCompatible(
  base: readonly ts.Node[],
  bs: ts.SourceFile,
  head: readonly ts.Node[],
  hs: ts.SourceFile,
): boolean {
  let at = 0;
  for (const b of base) {
    const i = head.findIndex((h, j) => j >= at && nodeCompatible(b, bs, h, hs));
    if (i < 0) return false;
    at = i + 1;
  }
  return true;
}

/** Every base node survives, in some order: with `nodesCompatible` false, a reorder. */
const nodesSurvive = (
  base: readonly ts.Node[],
  bs: ts.SourceFile,
  head: readonly ts.Node[],
  hs: ts.SourceFile,
): boolean => base.every((b) => head.some((h) => nodeCompatible(b, bs, h, hs)));

const memberStable = (m: Member, s: ts.SourceFile): boolean =>
  isStable(memberKey(m, s), tagsOf(m, s));

const isOptionalMember = (m: Member): boolean =>
  Boolean((m as { questionToken?: ts.Node }).questionToken);

/** A property with its `?` dropped, to tell "became required" from "changed". */
function withoutQuestion(m: Member, s: ts.SourceFile): string {
  if (ts.isPropertySignature(m))
    return print(
      ts.factory.updatePropertySignature(
        m,
        m.modifiers,
        m.name,
        undefined,
        m.type,
      ),
      s,
    );
  return print(m, s);
}

function memberReason(
  key: string,
  b: readonly Member[],
  bs: ts.SourceFile,
  h: readonly Member[] | undefined,
  hs: ts.SourceFile,
): Reason | undefined {
  if (!b.every((m) => memberStable(m, bs))) return undefined;
  if (!h) return { kind: "member-removed", member: key };
  const tag = demotion(new Set(h.flatMap((m) => [...tagsOf(m, hs)])));
  if (tag) return { kind: "member-demoted", member: key, tag };
  if (nodesCompatible(b, bs, h, hs)) return undefined;
  if (nodesSurvive(b, bs, h, hs))
    return { kind: "overloads-reordered", member: key };
  const [bm] = b;
  const [hm] = h;
  if (b.length === 1 && h.length === 1 && bm && hm) {
    if (withoutQuestion(bm, bs) === withoutQuestion(hm, hs)) {
      return isOptionalMember(bm)
        ? { kind: "member-required", member: key }
        : { kind: "member-optional", member: key };
    }
  }
  return { kind: "member-changed", member: key };
}

/**
 * The member that seals an object type: a required `"~unconstructible"` typed
 * `never`. No value can hold it, so no caller can build the object.
 */
export function isUnconstructible(m: Member): boolean {
  return (
    ts.isPropertySignature(m) &&
    m.questionToken === undefined &&
    ts.isStringLiteral(m.name) &&
    m.name.text === "~unconstructible" &&
    m.type?.kind === ts.SyntaxKind.NeverKeyword
  );
}

/** Member-level reasons for two member lists of the same kind of container. */
function memberReasons(
  base: readonly Member[],
  bs: ts.SourceFile,
  head: readonly Member[],
  hs: ts.SourceFile,
  isClass: boolean,
): Reason[] {
  const b = groupMembers(base, bs);
  const h = groupMembers(head, hs);
  const changed = [...b].flatMap(([key, ms]) => {
    const r = memberReason(key, ms, bs, h.get(key), hs);
    return r ? [r] : [];
  });
  // A new required member breaks every caller that builds the object: an
  // object literal typed as an interface, and, as TypeScript compares classes
  // by structure, one typed as a class or a class that `implements` it. A
  // class's constructor and static members are not on its instances' type.
  // A SEALED base has no such caller: no value of it can be written down, so
  // only testbud builds one (`api-sealed.ts`).
  if (base.some(isUnconstructible)) return changed;
  const added = [...h]
    .filter(([key, ms]) => !b.has(key) && !ms.every(isOptionalMember))
    .filter(([, ms]) => !isClass || ms.some(isInstanceMember))
    .map(([key]): Reason => ({ kind: "member-added-required", member: key }));
  return [...changed, ...added];
}

/** A class member on its instances' type: not the constructor, not static. */
const isInstanceMember = (m: Member): boolean =>
  !ts.isConstructorDeclaration(m) &&
  !(
    ts.canHaveModifiers(m) &&
    (ts.getModifiers(m) ?? []).some(
      (k) => k.kind === ts.SyntaxKind.StaticKeyword,
    )
  );

/** The members of a declaration whose shape is a member list, if it is one. */
function membersOf(n: ts.Statement):
  | {
      readonly members: readonly Member[];
      readonly header: ts.Node[];
      readonly isClass: boolean;
    }
  | undefined {
  if (ts.isInterfaceDeclaration(n))
    return {
      members: n.members,
      header: [...(n.typeParameters ?? []), ...(n.heritageClauses ?? [])],
      isClass: false,
    };
  if (ts.isClassDeclaration(n))
    return {
      members: n.members,
      header: [
        ...(n.modifiers ?? []),
        ...(n.typeParameters ?? []),
        ...(n.heritageClauses ?? []),
      ],
      isClass: true,
    };
  if (ts.isTypeAliasDeclaration(n) && ts.isTypeLiteralNode(n.type))
    return {
      members: n.type.members,
      header: [...(n.typeParameters ?? [])],
      isClass: false,
    };
  return undefined;
}

/** Why a stable declaration that still exists breaks its users, or nothing. */
function changeReasons(base: Decl, head: Decl): Reason[] {
  const [b] = base.nodes;
  const [h] = head.nodes;
  const lone = base.nodes.length === 1 && head.nodes.length === 1 && b && h;
  const bm = lone ? membersOf(b) : undefined;
  const hm = lone ? membersOf(h) : undefined;
  if (bm && hm && b && h && b.kind === h.kind) {
    const headerOf = (x: typeof bm, s: ts.SourceFile) =>
      x.header.map((n) => print(n, s)).join(" ");
    const header: Reason[] =
      headerOf(bm, base.source) === headerOf(hm, head.source)
        ? []
        : [{ kind: "changed" }];
    return [
      ...header,
      ...memberReasons(
        bm.members,
        base.source,
        hm.members,
        head.source,
        bm.isClass,
      ),
    ];
  }
  if (nodesCompatible(base.nodes, base.source, head.nodes, head.source))
    return [];
  if (nodesSurvive(base.nodes, base.source, head.nodes, head.source))
    return [{ kind: "overloads-reordered" }];
  const fn = base.nodes.every(isSignature) && head.nodes.every(isSignature);
  return [fn ? { kind: "signature-changed" } : { kind: "changed" }];
}

/** The open-union registry on each side, by report file (`api-surface/open.json`). */
export interface OpenLists {
  readonly base: OpenRegistry;
  readonly head: OpenRegistry;
}

const listed = (r: OpenRegistry, file: string, name: string): boolean =>
  (r[file] ?? []).includes(name);

/** Did a listed alias only grow its union by new tags (`api-open.ts`)? */
function grew(base: Decl, head: Decl): boolean {
  const [b, ...bx] = base.nodes;
  const [h, ...hx] = head.nodes;
  if (!b || !h || bx.length > 0 || hx.length > 0) return false;
  if (!ts.isTypeAliasDeclaration(b) || !ts.isTypeAliasDeclaration(h))
    return false;
  const params = (n: ts.TypeAliasDeclaration, s: ts.SourceFile) =>
    (n.typeParameters ?? []).map((t) => print(t, s)).join(",");
  return (
    params(b, base.source) === params(h, head.source) &&
    unionGrown(b.type, base.source, h.type, head.source, typesCompatible)
  );
}

/** Why a stable declaration that still exists breaks its users. */
function reasonsFor(
  d: Decl,
  now: Decl,
  file: string,
  open: OpenLists,
): Reason[] {
  const tag = demotion(now.tags);
  const demoted: Reason[] = tag ? [{ kind: "demoted", tag }] : [];
  const opened: Reason[] =
    listed(open.head, file, d.name) && !listed(open.base, file, d.name)
      ? [{ kind: "opened" }]
      : [];
  const changes =
    listed(open.base, file, d.name) && grew(d, now)
      ? []
      : changeReasons(d, now);
  return [...demoted, ...opened, ...changes];
}

/**
 * Every breaking change between two sets of reports, keyed by file name. A file
 * missing on the head side removes every declaration it held.
 */
export function breakingChanges(
  base: ReadonlyMap<string, string>,
  head: ReadonlyMap<string, string>,
  open: OpenLists = { base: {}, head: {} },
): Finding[] {
  return [...base].flatMap(([file, baseText]) => {
    const before = parseReport(baseText);
    const headText = head.get(file);
    const after =
      headText === undefined ? new Map<string, Decl>() : parseReport(headText);
    return [...before.values()]
      .filter((d) => d.stable)
      .flatMap((d) => {
        const now = after.get(d.name);
        const reasons: Reason[] = now
          ? reasonsFor(d, now, file, open)
          : [{ kind: "removed" }];
        return reasons.map((reason) => ({ file, name: d.name, reason }));
      });
  });
}

/** One line per finding, the form the CLI prints. */
export function formatFinding(f: Finding): string {
  const at = `${f.file}: ${f.name}`;
  switch (f.reason.kind) {
    case "removed":
      return `${at} — stable export removed`;
    case "member-removed":
      return `${at} — member \`${f.reason.member}\` removed`;
    case "member-required":
      return `${at} — member \`${f.reason.member}\` became required`;
    case "member-optional":
      return `${at} — member \`${f.reason.member}\` became optional`;
    case "member-added-required":
      return `${at} — required member \`${f.reason.member}\` added`;
    case "member-changed":
      return `${at} — member \`${f.reason.member}\` changed`;
    case "member-demoted":
      return `${at} — member \`${f.reason.member}\` demoted to ${f.reason.tag}`;
    case "overloads-reordered":
      return f.reason.member === undefined
        ? `${at} — overloads reordered (a call resolves to the first that fits)`
        : `${at} — overloads of member \`${f.reason.member}\` reordered (a call resolves to the first that fits)`;
    case "demoted":
      return `${at} — stable export demoted to ${f.reason.tag}`;
    case "signature-changed":
      return `${at} — parameters or return type changed (only appending optional parameters is additive)`;
    case "opened":
      return `${at} — added to api-surface/open.json (its readers lose exhaustiveness: a breaking change, so the title needs "!")`;
    case "lock-input-moved":
      return `${at} — \`${f.reason.path}\` removed or changed: every committed eval lock that hashed it goes stale (a breaking change, so the title needs "!")`;
    case "changed":
      return `${at} — declaration changed`;
  }
}

/**
 * Why the head's `api-surface/open.json` cannot be judged: each listed name
 * must be a stable type alias in that report, or the list would promise
 * growth the gate never checks, and must carry the `~future` sentinel arm
 * (`api-open.ts`), or a reader's exhaustive `switch` would compile today and
 * break on the release that adds an arm. Empty when every entry is both.
 */
export function openRegistryProblems(
  head: ReadonlyMap<string, string>,
  open: OpenRegistry,
): string[] {
  return Object.entries(open).flatMap(([file, names]) => {
    const text = head.get(file);
    const decls = text === undefined ? undefined : parseReport(text);
    return names.flatMap((name) => {
      const d = decls?.get(name);
      const [n, ...rest] = d?.nodes ?? [];
      if (!d?.stable || !n || rest.length > 0 || !ts.isTypeAliasDeclaration(n))
        return [
          `api-surface/open.json lists ${name} in ${file}, which is no stable type alias there`,
        ];
      return sentinelOf(n.type, d.source) === undefined
        ? [
            `api-surface/open.json lists ${name} in ${file}, which has no \`~future\` arm: add { readonly kind: "~future"; readonly "~unconstructible": never } (or "~future" & { readonly "~unconstructible": never } to a union of strings), so a switch without a default fails to compile now rather than on the release that adds a kind`,
          ]
        : [];
    });
  });
}

/** The file the lock inputs live in, as a finding names it. */
export const LOCK_INPUTS = "lock-inputs.json";

const isRecord = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * The section of the lock inputs whose `null` is a battery a harness refuses
 * before any run: no lock holds it, so it gaining a hash moves none. Anywhere
 * else `null` is a pinned value (a battery with no default model).
 */
const BATTERIES = "batteries";

/** Whether `base` → `head` at `at` only adds a battery a harness could not run. */
const batteryGained = (base: unknown, head: unknown, at: string): boolean =>
  base === null &&
  head !== null &&
  head !== undefined &&
  at.startsWith(`${BATTERIES}.`);

/** Each path under `base` whose value `head` removed or changed; a key only `head` has is not one. */
function movedPaths(base: unknown, head: unknown, at: string): string[] {
  if (isRecord(base) && isRecord(head))
    return Object.entries(base).flatMap(([k, b]) =>
      k in head
        ? movedPaths(b, head[k], at === "" ? k : `${at}.${k}`)
        : [at === "" ? k : `${at}.${k}`],
    );
  if (batteryGained(base, head, at)) return [];
  return JSON.stringify(base) === JSON.stringify(head) ? [] : [at];
}

/**
 * The lock inputs a pull request moved: each value of the base's
 * `api-surface/lock-inputs.json` (its `$comment` aside) that the head removed
 * or changed, bar a battery a harness gains (`null` to a hash), which no lock
 * held. No base file pins nothing yet; no head file removes every value.
 */
export function lockInputChanges(base: unknown, head: unknown): Finding[] {
  if (base === undefined) return [];
  const drop = (x: unknown): unknown =>
    isRecord(x)
      ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== "$comment"))
      : x;
  return movedPaths(drop(base), drop(head) ?? {}, "").map((path) => ({
    file: LOCK_INPUTS,
    name: path.split(".")[0] ?? path,
    reason: { kind: "lock-input-moved", path },
  }));
}
