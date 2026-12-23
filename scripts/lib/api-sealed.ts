/**
 * The add-only gate's rule for SEALED outputs: an object testbud builds and
 * hands to the user may gain a required member in a minor release only if no
 * user can build one, and every interface the API only ever hands out is
 * sealed, so the next release can add to it.
 *
 * SEALED means an interface with a required `"~unconstructible": never`
 * member: no value of it can be written down, so a new required member
 * breaks no object literal (`api-breaking.ts` judges an added required member
 * of a sealed base additive; removing the member is still a removal).
 *
 * WHICH INTERFACES MUST BE SEALED is derived, never listed. Each type a
 * report mentions gets DIRECTIONS from where the report's runtime exports
 * (functions, consts, classes, namespaces) reach it:
 *   - GIVEN: testbud writes it, the user reads it (an export's return, a
 *     callback's parameter, a member of a GIVEN object);
 *   - BUILT: the user writes it as an INPUT of the API (a parameter of an
 *     exported function, the result of a callback the user passes in);
 *   - CALLED: the user passes it to a function value or method testbud
 *     handed out (a scorer `scorer()` returned, `stat.with(other)`): what
 *     the user passes there is mostly what testbud gave them.
 * A function flips the direction of its parameters (an exported function's
 * to BUILT, a handed-out function's to CALLED, a user-written callback's to
 * GIVEN) and keeps it for its result; everything under CALLED stays CALLED. Every other position (a property, an
 * array element, a union arm, a type argument of a type the report does not
 * declare) keeps it. A type parameter carries the directions it is used in
 * to its default, its constraint and the arguments given for it. A sealed
 * interface reached BUILT is walked inward as CALLED: the user obtained it
 * whole, so its members are not theirs to write.
 *
 * A stable interface reached GIVEN and never BUILT must be sealed. A sealed
 * interface reached BUILT needs a MINTER: a function the API hands out (an
 * export, a returned function, a method) whose result names it, directly,
 * in an array or in a Promise, so a user obtains one without a literal.
 *
 * THE LIST. `api-surface/unsealed.json` names the outputs left unsealed, each
 * with its reason (a type a user writes as their own function's result, which
 * no API input names; or one older than this rule). It is exact: an unlisted
 * output and a stale entry both fail.
 *
 * WHAT IT CANNOT SEE: a type a report names but does not declare (an
 * `ae-forgotten-export`, or one another entry owns) has no body there, so the
 * walk stops at it; the report that exports it judges it. Each report is
 * walked on its own, over its own copies of the types it exports. A
 * `typeof x` or `keyof X` position carries no value and is not walked. A
 * value the user passes back through a handed-out function (CALLED) is
 * assumed to be one testbud gave them, so it demands no minter.
 */
import ts from "typescript";

import {
  aliases,
  codeBlocks,
  declaredName,
  isStable,
  isUnconstructible,
  tagsOf,
} from "./api-breaking.ts";

/** Which way a value crosses the API (module header). */
type Direction = "built" | "given" | "called";

/**
 * Where a function's parameters land: an exported function's on BUILT, a
 * handed-out function's on CALLED, a user-written callback's on GIVEN.
 * CALLED is a sink: what a value passed back holds is no one's new input.
 */
const paramsOf = (d: Direction, exported: boolean): Direction => {
  switch (d) {
    case "given":
      return exported ? "built" : "called";
    case "built":
      return "given";
    case "called":
      return "called";
  }
};

/** One declaration of a report: its exported name and statements. */
interface Declared {
  readonly name: string;
  readonly stable: boolean;
  readonly nodes: readonly ts.Statement[];
}

/** One report, indexed by local name (what its bodies reference). */
interface Report {
  readonly byLocal: ReadonlyMap<string, Declared>;
  readonly roots: readonly ts.Statement[];
}

const isRuntime = (s: ts.Statement): boolean =>
  ts.isFunctionDeclaration(s) ||
  ts.isVariableStatement(s) ||
  ts.isClassDeclaration(s) ||
  ts.isModuleDeclaration(s);

/** A report's `ts` fences, parsed and indexed by local name. */
function readReport(markdown: string): Report {
  const byLocal = new Map<string, Declared>();
  const roots: ts.Statement[] = [];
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
      const stable = isStable(name, tagsOf(stmt, source));
      const prev = byLocal.get(local);
      byLocal.set(local, {
        name,
        stable: stable && (prev?.stable ?? true),
        nodes: [...(prev?.nodes ?? []), stmt],
      });
      if (stable && isRuntime(stmt)) roots.push(stmt);
    }
  }
  return { byLocal, roots };
}

/** Type parameters in scope: name → the directions a use reached. */
type Scope = ReadonlyMap<string, Set<Direction>>;

const typeParamsOf = (n: ts.Node): readonly ts.TypeParameterDeclaration[] =>
  ts.isInterfaceDeclaration(n) ||
  ts.isTypeAliasDeclaration(n) ||
  ts.isClassDeclaration(n) ||
  ts.isFunctionLike(n)
    ? (n.typeParameters ?? [])
    : [];

const freshScope = (
  outer: Scope,
  tps: readonly ts.TypeParameterDeclaration[],
): Map<string, Set<Direction>> =>
  new Map([
    ...outer,
    ...tps.map((p) => [p.name.text, new Set<Direction>()] as const),
  ]);

/** What a walk found: each declaration's directions, and what can be minted. */
interface Walked {
  readonly reach: ReadonlyMap<string, ReadonlySet<Direction>>;
  /** Local names a handed-out function returns. */
  readonly minted: ReadonlySet<string>;
  /** The inline object types a user writes (reached BUILT). */
  readonly written: ReadonlySet<ts.TypeLiteralNode>;
  /** The union types reached, by direction. */
  readonly unions: Readonly<Record<Direction, ReadonlySet<ts.UnionTypeNode>>>;
}

/**
 * The directions each declaration of `report` is reached in, by exported name.
 * `assumeWritten`: a stable type no export is seen to give or take (`EvalDef`,
 * whose door names it through a type the report does not declare; a port an
 * adapter implements) is then walked as one the user writes.
 */
function walk(report: Report, assumeWritten = false): Walked {
  const reach = new Map<string, Set<Direction>>();
  const mints = new Set<string>();
  const written = new Set<ts.TypeLiteralNode>();
  const unions = {
    built: new Set<ts.UnionTypeNode>(),
    given: new Set<ts.UnionTypeNode>(),
    called: new Set<ts.UnionTypeNode>(),
  };
  /** Per declaration and direction: the directions its type parameters were used in. */
  const done = new Map<string, Scope>();

  const defaults = (
    tps: readonly ts.TypeParameterDeclaration[],
    used: Scope,
  ): void => {
    for (const tp of tps)
      for (const dir of used.get(tp.name.text) ?? []) {
        if (tp.default) type(tp.default, dir, used);
        if (tp.constraint) type(tp.constraint, dir, used);
      }
  };

  const decl = (d: Declared, dir: Direction): Scope => {
    const key = `${d.name}\0${dir}`;
    const prev = done.get(key);
    if (prev) return prev;
    const scope = freshScope(new Map(), d.nodes.flatMap(typeParamsOf));
    done.set(key, scope);
    reach.set(d.name, new Set([...(reach.get(d.name) ?? []), dir]));
    const inward = dir === "built" && sealedInterface(d) ? "called" : dir;
    for (const n of d.nodes) statement(n, inward, scope, false);
    defaults(d.nodes.flatMap(typeParamsOf), scope);
    return scope;
  };

  /** A function: its parameters flip the direction, its result keeps it. */
  const signature = (
    f: ts.SignatureDeclarationBase,
    dir: Direction,
    outer: Scope,
    exported: boolean,
  ): void => {
    const scope = freshScope(outer, f.typeParameters ?? []);
    for (const p of f.parameters)
      if (p.type) type(p.type, paramsOf(dir, exported), scope);
    if (dir === "given") for (const m of mintedBy(f.type)) mints.add(m);
    if (f.type) type(f.type, dir, scope);
    defaults(f.typeParameters ?? [], scope);
  };

  const member = (m: ts.Node, dir: Direction, scope: Scope): void => {
    if (ts.isPropertySignature(m) || ts.isPropertyDeclaration(m)) {
      if (m.type) type(m.type, dir, scope);
    } else if (ts.isIndexSignatureDeclaration(m)) {
      type(m.type, dir, scope);
    } else if (ts.isFunctionLike(m)) {
      signature(m, dir, scope, false);
    }
  };

  const reference = (
    name: ts.Node,
    args: readonly ts.TypeNode[],
    dir: Direction,
    scope: Scope,
  ): void => {
    const id = ts.isIdentifier(name) ? name.text : undefined;
    const param = id === undefined ? undefined : scope.get(id);
    if (param) {
      param.add(dir);
      return;
    }
    const d = id === undefined ? undefined : report.byLocal.get(id);
    if (!d) {
      for (const a of args) type(a, dir, scope);
      return;
    }
    const used = decl(d, dir);
    const tps = d.nodes.flatMap(typeParamsOf);
    args.forEach((a, i) => {
      const p = tps[i];
      for (const pd of (p && used.get(p.name.text)) ?? [dir])
        type(a, pd, scope);
    });
  };

  const statement = (
    n: ts.Statement,
    dir: Direction,
    scope: Scope,
    exported: boolean,
  ): void => {
    if (ts.isInterfaceDeclaration(n) || ts.isClassDeclaration(n)) {
      for (const h of n.heritageClauses ?? [])
        for (const t of h.types)
          reference(t.expression, t.typeArguments ?? [], dir, scope);
      for (const m of n.members) member(m, dir, scope);
    } else if (ts.isTypeAliasDeclaration(n)) {
      type(n.type, dir, scope);
    } else if (ts.isFunctionDeclaration(n)) {
      signature(n, dir, scope, exported);
    } else if (ts.isVariableStatement(n)) {
      for (const v of n.declarationList.declarations)
        if (v.type && exported && ts.isFunctionTypeNode(v.type))
          signature(v.type, dir, scope, true);
        else if (v.type) type(v.type, dir, scope);
    } else if (
      ts.isModuleDeclaration(n) &&
      n.body &&
      ts.isModuleBlock(n.body)
    ) {
      for (const s of n.body.statements) statement(s, dir, scope, exported);
    }
  };

  const valueless = (t: ts.TypeNode): boolean =>
    ts.isTypeQueryNode(t) ||
    (ts.isTypeOperatorNode(t) && t.operator === ts.SyntaxKind.KeyOfKeyword);

  const type = (t: ts.TypeNode, dir: Direction, scope: Scope): void => {
    if (valueless(t)) return;
    if (ts.isTypeReferenceNode(t)) {
      reference(t.typeName, t.typeArguments ?? [], dir, scope);
    } else if (ts.isFunctionTypeNode(t) || ts.isConstructorTypeNode(t)) {
      signature(t, dir, scope, false);
    } else if (ts.isTypeLiteralNode(t)) {
      if (dir === "built") written.add(t);
      for (const m of t.members) member(m, dir, scope);
    } else {
      if (ts.isUnionTypeNode(t)) unions[dir].add(t);
      ts.forEachChild(t, (c) => {
        if (ts.isTypeNode(c)) type(c, dir, scope);
      });
    }
  };

  for (const root of report.roots) statement(root, "given", new Map(), true);
  if (assumeWritten)
    for (const d of report.byLocal.values()) {
      const dirs = reach.get(d.name);
      const known = dirs?.has("given") === true || dirs?.has("built") === true;
      if (d.stable && !known && !d.nodes.some(isRuntime)) decl(d, "built");
    }
  return { reach, minted: mints, written, unions };
}

/**
 * The inline object types of one report a user writes: reached BUILT, by the
 * module header's directions, a type of unknown direction read as written
 * (`api-inline.ts` judges where each one stands).
 */
export const writtenLiterals = (
  markdown: string,
): ReadonlySet<ts.TypeLiteralNode> => walk(readReport(markdown), true).written;

/**
 * The unions of one report a user only reads: handed out by testbud, and never
 * part of what a user writes (`api-closed.ts` judges which of them can grow).
 */
export function readUnions(markdown: string): ReadonlySet<ts.UnionTypeNode> {
  const { given, built } = walk(readReport(markdown)).unions;
  return new Set([...given].filter((u) => !built.has(u)));
}

/** Every union one report's exports reach, in any direction. */
export function everyUnion(markdown: string): ReadonlySet<ts.UnionTypeNode> {
  const { given, built, called } = walk(readReport(markdown)).unions;
  return new Set([...given, ...built, ...called]);
}

/** Is `d` an interface carrying the sealing member? */
const sealedInterface = (d: Declared): boolean =>
  d.nodes.some(
    (n) => ts.isInterfaceDeclaration(n) && n.members.some(isUnconstructible),
  );

const isInterface = (d: Declared): boolean =>
  d.nodes.length > 0 && d.nodes.every(ts.isInterfaceDeclaration);

/** The local names a result type mints: itself, an array of it, a Promise of either. */
function mintedBy(t: ts.TypeNode | undefined): readonly string[] {
  if (!t) return [];
  if (ts.isArrayTypeNode(t)) return mintedBy(t.elementType);
  if (ts.isTypeOperatorNode(t)) return mintedBy(t.type);
  if (ts.isParenthesizedTypeNode(t)) return mintedBy(t.type);
  if (!ts.isTypeReferenceNode(t) || !ts.isIdentifier(t.typeName)) return [];
  const [arg] = t.typeArguments ?? [];
  const wraps = ["Promise", "ReadonlyArray", "Array"].includes(t.typeName.text);
  return wraps ? mintedBy(arg) : [t.typeName.text];
}

/** What one report's interfaces need, by the module header's rule. */
export interface SealVerdict {
  /** Stable interfaces only handed out, and not sealed. */
  readonly unsealed: readonly string[];
  /** Sealed interfaces a user must build, with no minter in any report. */
  readonly unminted: readonly string[];
}

/**
 * Every report's verdict, keyed by file: what must be sealed and is not, and
 * what is sealed and must be built with no minter to build it with.
 */
export function sealVerdicts(
  reports: ReadonlyMap<string, string>,
): ReadonlyMap<string, SealVerdict> {
  const walked = [...reports].map(([file, md]) => {
    const report = readReport(md);
    return { file, report, ...walk(report) };
  });
  const minters = new Set(
    walked.flatMap(({ report, minted }) =>
      [...minted].map((l) => report.byLocal.get(l)?.name ?? l),
    ),
  );
  return new Map(
    walked.map(({ file, report, reach }) => {
      const decls = [...report.byLocal.values()].filter(
        (d) => d.stable && isInterface(d),
      );
      const dirs = (d: Declared) => reach.get(d.name) ?? new Set<Direction>();
      const verdict: SealVerdict = {
        unsealed: decls
          .filter((d) => dirs(d).has("given") && !dirs(d).has("built"))
          .filter((d) => !sealedInterface(d))
          .map((d) => d.name),
        unminted: decls
          .filter((d) => dirs(d).has("built") && sealedInterface(d))
          .filter((d) => !minters.has(d.name))
          .map((d) => d.name),
      };
      return [file, verdict] as const;
    }),
  );
}

/**
 * `api-surface/unsealed.json`: the outputs left unsealed, by report file, each
 * with its reason.
 */
export type UnsealedList = Readonly<
  Record<string, Readonly<Record<string, string>>>
>;

/**
 * One line per problem, the form the CLI prints: an output that must be
 * sealed and is neither sealed nor listed, a listed name the derivation no
 * longer asks for (the list stays exact), and a sealed input with no minter.
 */
export function sealProblems(
  reports: ReadonlyMap<string, string>,
  listed: UnsealedList,
): string[] {
  const verdicts = sealVerdicts(reports);
  const stale = Object.entries(listed).flatMap(([file, names]) =>
    Object.keys(names)
      .filter((n) => !(verdicts.get(file)?.unsealed ?? []).includes(n))
      .map(
        (n) =>
          `${file}: ${n} is listed in api-surface/unsealed.json, but nothing asks for it to be sealed now: remove it from the list`,
      ),
  );
  return [
    ...[...verdicts].flatMap(([file, v]) => [
      ...v.unsealed
        .filter((n) => listed[file]?.[n] === undefined)
        .map(
          (n) =>
            `${file}: ${n} is only handed out by testbud, so it must be sealed: add readonly "~unconstructible": never (build it with seal() from src/core/future.ts), or a member added later breaks the gate; a user-built type goes in api-surface/unsealed.json with its reason`,
        ),
      ...v.unminted.map(
        (n) =>
          `${file}: ${n} is sealed but a user must build one (a parameter or a callback's result): export a function that returns it, or no caller can`,
      ),
    ]),
    ...stale,
  ];
}
