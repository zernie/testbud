/**
 * An ESLint check on testbud's OWN source code: a hand-written guard that
 * re-describes a domain type over an unchecked value is refused, and so is the
 * hand-parse tool such guards are built from. Registered as
 * `local/no-hand-rolled-guard`.
 *
 * WHY: a public input that must be checked at run time is described ONCE, as
 * an Effect Schema, and read through the decoded value (the
 * one-schema-not-two-guards rule). A hand-written `isToolCall(x: unknown): x is
 * ToolCall` restates the type a second time, by hand, and drifts from it: it
 * checks the fields its author thought of, and a field added later reads
 * through it unchecked. A JavaScript `.eval.mjs` reaches such code with any
 * value at all. Today's guards are grandfathered in eslint-suppressions.json
 * and shrink as each moves to a schema.
 *
 * Plain `.mjs`, not TypeScript: ESLint loads `eslint.config.mjs` and the
 * modules it imports without a TypeScript loader, like every rule here.
 *
 * WHAT FIRES:
 *   (a) a function or arrow whose return type is a type predicate (`x is T`,
 *       `asserts x is T`) on a parameter typed `unknown`, `any` or `object`,
 *       where T is a domain shape: a named type, or an object type literal
 *       with a named field. T is NOT a domain shape, and stays silent, when it
 *       is a keyword type, a literal or a union of literals (a membership
 *       test on `"a" | "b"`), an array, tuple, `Record`, `Readonly`,
 *       `ReadonlyArray`, `Promise` or `PromiseLike` of such, an object literal
 *       with only an index signature, a function type, a type parameter of the
 *       guard itself, or a class (a guard on a class is an `instanceof`, the
 *       class's own check). A named T is
 *       resolved through the type checker when the file is linted with type
 *       information (this repo's `src/` is), else through a same-file alias;
 *       a name neither can resolve counts as a domain shape;
 *   (b) a `Reflect.get(...)` call: reading a field off a value nothing decoded.
 *       A decoded value has typed fields and never needs it.
 *
 * WHAT IT MISSES, by design or by reach (each is a guard the rule cannot see):
 *   - `isRecord(x)` followed by property reads: the predicate is structural,
 *     and the reads that follow are plain member access;
 *   - a reader `xOf(raw: unknown): T` that narrows with `typeof` and `in`
 *     checks and returns T without a predicate or a `Reflect.get`;
 *   - a predicate on an untyped parameter (`.filter((x): x is T => ...)`),
 *     whose parameter type is inferred rather than written;
 *   - a guard in a test file (the config scopes the rule to non-test `src/`).
 *
 * A module on the compiled hook's path must not load Effect, so a guard there
 * is the right tool: it disables its line and says so.
 */

import ts from "typescript";

/** Generic wrappers whose type arguments decide whether the whole is structural. */
const STRUCTURAL_WRAPPERS = new Set([
  "Record",
  "Readonly",
  "ReadonlyArray",
  "Array",
  "Promise",
  "PromiseLike",
  "Partial",
]);

/** Built-in classes a guard narrows to by `instanceof`. */
const BUILT_IN_CLASSES = new Set([
  "Error",
  "TypeError",
  "Date",
  "RegExp",
  "Map",
  "Set",
  "URL",
  "Buffer",
  "Uint8Array",
  "Function",
  "ErrnoException",
]);

/** The written name of a type reference (`A`, or `B` of `NS.B`). */
function refName(node) {
  const name = node.typeName ?? node.expressionName;
  if (name?.type === "Identifier") return name.name;
  if (name?.type === "TSQualifiedName") return name.right.name;
  return undefined;
}

/** Same-file type aliases, by name, and same-file class names. */
function sameFileNames(program) {
  const aliases = new Map();
  const classes = new Set();
  for (const stmt of program.body) {
    const decl =
      stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt;
    if (decl?.type === "TSTypeAliasDeclaration") {
      aliases.set(decl.id.name, decl.typeAnnotation);
    } else if (decl?.type === "ClassDeclaration" && decl.id) {
      classes.add(decl.id.name);
    }
  }
  return { aliases, classes };
}

/** Type flags that are never a domain shape: keywords, literals, type parameters. */
const PLAIN_FLAGS =
  ts.TypeFlags.Any |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.EnumLike |
  ts.TypeFlags.Void |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null |
  ts.TypeFlags.Never |
  ts.TypeFlags.NonPrimitive |
  ts.TypeFlags.TypeParameter;

/** Recursion bound for a self-referencing type. */
const MAX_DEPTH = 4;

/** Whether a checker type is structural (see the header), to a bounded depth. */
function typeStructural(type, checker, depth) {
  if (depth > MAX_DEPTH) return true;
  // A name the checker cannot resolve is its error type, flagged `any`: it
  // counts as a domain shape, as it does without type information.
  if (type.intrinsicName === "error") return false;
  if ((type.flags & PLAIN_FLAGS) !== 0) return true;
  if (type.isUnionOrIntersection())
    return type.types.every((t) => typeStructural(t, checker, depth + 1));
  const symbol = type.getSymbol();
  if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Class) !== 0)
    return true;
  if (checker.isArrayType(type) || checker.isTupleType(type))
    return checker
      .getTypeArguments(type)
      .every((t) => typeStructural(t, checker, depth + 1));
  // An object with no named field: an index signature, `{}`, or a function.
  return checker.getPropertiesOfType(type).length === 0;
}

/** Whether the checker resolves `node` to a structural type; undefined without types. */
function checkerSaysStructural(node, services) {
  const tsNode = services?.esTreeNodeToTSNodeMap?.get(node);
  const program = services?.program;
  if (tsNode === undefined || program === undefined || program === null)
    return undefined;
  const checker = program.getTypeChecker();
  return typeStructural(checker.getTypeFromTypeNode(tsNode), checker, 0);
}

/** Whether a type node is a structural shape rather than a domain type. */
function structural(node, ctx) {
  switch (node.type) {
    case "TSLiteralType":
    case "TSTemplateLiteralType":
    case "TSFunctionType":
      return true;
    case "TSUnionType":
    case "TSIntersectionType":
      return node.types.every((t) => structural(t, ctx));
    case "TSArrayType":
      return structural(node.elementType, ctx);
    case "TSTupleType":
      return node.elementTypes.every((t) => structural(t, ctx));
    case "TSTypeOperator":
      return node.typeAnnotation ? structural(node.typeAnnotation, ctx) : true;
    case "TSTypeLiteral":
      return node.members.every((m) => m.type === "TSIndexSignature");
    case "TSTypeReference":
      return referenceStructural(node, ctx);
    default:
      return node.type.endsWith("Keyword");
  }
}

/** Whether a named type is structural: a wrapper of structural shapes, a class, an alias to one. */
function referenceStructural(node, ctx) {
  const name = refName(node);
  const args = node.typeArguments?.params ?? [];
  if (name !== undefined && STRUCTURAL_WRAPPERS.has(name)) {
    return args.every((t) => structural(t, ctx));
  }
  if (name !== undefined && BUILT_IN_CLASSES.has(name)) return true;
  if (name !== undefined && ctx.classes.has(name)) return true;
  if (name !== undefined && ctx.typeParams.has(name)) return true;
  const checked = checkerSaysStructural(node, ctx.services);
  if (checked !== undefined) return checked;
  const alias = name === undefined ? undefined : ctx.aliases.get(name);
  if (alias === undefined || ctx.seen.has(name)) return false;
  return structural(alias, { ...ctx, seen: new Set([...ctx.seen, name]) });
}

const UNCHECKED_PARAMS = new Set([
  "TSUnknownKeyword",
  "TSAnyKeyword",
  "TSObjectKeyword",
]);

/** The predicate's guarded type, when it guards a parameter typed unknown/any/object. */
function guardedType(fn) {
  const predicate = fn.returnType?.typeAnnotation;
  if (predicate?.type !== "TSTypePredicate") return undefined;
  const target = predicate.typeAnnotation?.typeAnnotation;
  if (target === undefined || predicate.parameterName.type !== "Identifier") {
    return undefined;
  }
  const param = fn.params.find(
    (p) => p.type === "Identifier" && p.name === predicate.parameterName.name,
  );
  const written = param?.typeAnnotation?.typeAnnotation?.type;
  return UNCHECKED_PARAMS.has(written) ? target : undefined;
}

/** Whether a call is `Reflect.get(...)`. */
const isReflectGet = (node) =>
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "Reflect" &&
  node.callee.property.type === "Identifier" &&
  node.callee.property.name === "get";

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid a hand-written guard for a domain type over an unchecked value; decode it with an Effect Schema.",
    },
    schema: [],
    messages: {
      guard:
        "This guard re-describes `{{type}}` by hand over an unchecked value. " +
        "Describe the input once as an Effect Schema and read the decoded value " +
        "(docs/contributing/rules.md#one-schema-not-two-guards).",
      reflect:
        "Reflect.get reads a field off a value nothing decoded. Decode the value " +
        "once with an Effect Schema and read its typed fields " +
        "(docs/contributing/rules.md#one-schema-not-two-guards).",
    },
  },
  create(context) {
    const fns = [];
    const record = (node) => {
      fns.push(node);
    };
    return {
      FunctionDeclaration: record,
      FunctionExpression: record,
      ArrowFunctionExpression: record,
      TSDeclareFunction: record,
      CallExpression(node) {
        if (isReflectGet(node)) {
          context.report({ node, messageId: "reflect" });
        }
      },
      "Program:exit"(program) {
        const base = {
          ...sameFileNames(program),
          services: context.sourceCode.parserServices,
          seen: new Set(),
        };
        for (const fn of fns) {
          const target = guardedType(fn);
          const typeParams = new Set(
            (fn.typeParameters?.params ?? []).map((p) => p.name.name),
          );
          if (
            target !== undefined &&
            !structural(target, { ...base, typeParams })
          ) {
            context.report({
              node: fn.returnType,
              messageId: "guard",
              data: { type: context.sourceCode.getText(target) },
            });
          }
        }
      },
    };
  },
};
