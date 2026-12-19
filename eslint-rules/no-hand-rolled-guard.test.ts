/**
 * Tests for the ESLint check that refuses a hand-written guard for a domain
 * type over an unchecked value (`local/no-hand-rolled-guard`): a predicate on
 * an `unknown`, `any` or `object` parameter that narrows to a named shape or
 * an object literal with fields fires, and so does `Reflect.get`; a structural
 * target (keywords, literal unions, `Record`, arrays of such, a class, a type
 * parameter) stays silent, as does a predicate on a typed parameter. Each case
 * runs twice: without type information (a same-file alias is followed) and
 * with it (a name is resolved by the checker, the way `src/` is linted).
 */
import { RuleTester } from "eslint";
import tsparser from "@typescript-eslint/parser";
import { describe, it } from "vitest";

import rule from "./no-hand-rolled-guard.mjs";

RuleTester.describe = describe as never;
RuleTester.it = it as never;
RuleTester.itOnly = it.only as never;

const base = {
  parser: tsparser as never,
  ecmaVersion: 2022,
  sourceType: "module",
} as const;

const syntactic = new RuleTester({ languageOptions: base });

const typed = new RuleTester({
  languageOptions: {
    ...base,
    parserOptions: {
      projectService: { allowDefaultProject: ["*.ts"] },
      tsconfigRootDir: import.meta.dirname,
    },
  },
});

const guard = [{ messageId: "guard" }];
const reflect = [{ messageId: "reflect" }];

const valid = [
  {
    name: "a structural target: Record of keywords",
    code: "const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;",
  },
  {
    name: "a keyword target",
    code: "function isText(x: unknown): x is string { return typeof x === 'string'; }",
  },
  {
    name: "a readonly array of unknown",
    code: "const isList = (x: unknown): x is readonly unknown[] => Array.isArray(x);",
  },
  {
    name: "a union of literals, inline",
    code: "const isMode = (x: unknown): x is 'a' | 'b' => x === 'a' || x === 'b';",
  },
  {
    name: "a union of literals through a same-file alias",
    code: "type Mode = 'a' | 'b'; const isMode = (x: unknown): x is Mode => x === 'a' || x === 'b';",
  },
  {
    name: "a class, checked by instanceof",
    code: "class Boom extends Error {} const isBoom = (x: unknown): x is Boom => x instanceof Boom;",
  },
  {
    name: "a built-in class",
    code: "const isError = (x: unknown): x is Error => x instanceof Error;",
  },
  {
    name: "a type parameter of the guard itself",
    code: "function isSame<T>(x: unknown, y: T): x is T { return x === y; }",
  },
  {
    name: "an index-signature-only object literal",
    code: "const isMap = (x: unknown): x is { readonly [k: string]: number } => typeof x === 'object';",
  },
  {
    name: "a typed parameter is not an unchecked value",
    code: "interface Fire { a: 1 } type Ev = Fire | { b: 2 }; const isFire = (x: Ev): x is Fire => 'a' in x;",
  },
  {
    name: "declared miss: a reader that returns the type without a predicate",
    code: "interface Fire { a: number } function fireOf(raw: unknown): Fire { return { a: typeof raw === 'number' ? raw : 0 }; }",
  },
  {
    name: "declared miss: a predicate on an untyped parameter",
    code: "interface Fire { a: number } const xs: unknown[] = []; xs.filter((x): x is Fire => x !== null);",
  },
  {
    name: "a property read that is not Reflect.get",
    code: "const o = { get: () => 1 }; o.get();",
  },
];

const invalid = [
  {
    name: "a named interface over unknown",
    code: "interface ToolCall { name: string } function isToolCall(x: unknown): x is ToolCall { return typeof x === 'object'; }",
    errors: guard,
  },
  {
    name: "an arrow over any",
    code: "interface ToolCall { name: string } const isToolCall = (x: any): x is ToolCall => typeof x === 'object';",
    errors: guard,
  },
  {
    name: "an object parameter",
    code: "interface ToolCall { name: string } const isToolCall = (x: object): x is ToolCall => 'name' in x;",
    errors: guard,
  },
  {
    name: "an inline object literal with a named field",
    code: "const isFacts = (x: unknown): x is { declared: unknown[] } => typeof x === 'object';",
    errors: guard,
  },
  {
    name: "a union of object shapes through a same-file alias",
    code: "type Fact = { state: 'reported'; value: number } | { state: 'unreported' }; const isFact = (x: unknown): x is Fact => typeof x === 'object';",
    errors: guard,
  },
  {
    name: "a structural wrapper around a domain type",
    code: "interface ToolCall { name: string } const isCalls = (x: unknown): x is readonly ToolCall[] => Array.isArray(x);",
    errors: guard,
  },
  {
    name: "an assertion function",
    code: "interface ToolCall { name: string } function assertCall(x: unknown): asserts x is ToolCall { if (typeof x !== 'object') throw new TypeError('x'); }",
    errors: guard,
  },
  {
    name: "a name nothing resolves counts as a domain shape",
    code: "import type { ToolCall } from './elsewhere'; const isCall = (x: unknown): x is ToolCall => typeof x === 'object';",
    errors: guard,
  },
  {
    name: "Reflect.get reads a field by hand",
    code: "const read = (x: object): unknown => Reflect.get(x, 'state');",
    errors: reflect,
  },
];

/** A literal union only the checker can see: `typeof MODES[number]`. */
const INDEXED_MODE =
  "const MODES = ['a', 'b'] as const; type Mode = (typeof MODES)[number]; const isMode = (x: unknown): x is Mode => x === 'a';";

syntactic.run("no-hand-rolled-guard (no type information)", rule as never, {
  valid,
  invalid: [
    ...invalid,
    {
      name: "without types, a name it cannot resolve counts as a domain shape",
      code: INDEXED_MODE,
      errors: guard,
    },
  ],
});

typed.run("no-hand-rolled-guard (with type information)", rule as never, {
  valid: [
    ...valid,
    {
      name: "the checker resolves an alias to a literal union",
      code: "type A = 'a'; type B = 'b'; type Mode = A | B; const isMode = (x: unknown): x is Mode => x === 'a';",
    },
    {
      name: "only the checker resolves a literal union read off a const array",
      code: INDEXED_MODE,
    },
    {
      name: "the checker resolves an alias to a Record",
      code: "type Json = Record<string, unknown>; const isJson = (x: unknown): x is Json => typeof x === 'object';",
    },
  ],
  invalid: [
    ...invalid,
    {
      name: "the checker resolves an alias to a domain shape",
      code: "interface Fire { a: number } type Fires = Fire; const isFire = (x: unknown): x is Fires => typeof x === 'object';",
      errors: guard,
    },
  ],
});
