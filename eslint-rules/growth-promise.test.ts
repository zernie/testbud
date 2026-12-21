/**
 * Tests for `local/growth-promise`: a doc comment that promises new kinds in
 * a minor release sits on an alias the add-only gate was told may grow, and
 * one that promises new fields sits on a sealed interface.
 * Every case has both halves: it fires on a planted promise and stays silent
 * on the legitimate declaration next to it.
 */
import { RuleTester } from "eslint";
import tsparser from "@typescript-eslint/parser";
import { describe, it } from "vitest";

import rule from "./growth-promise.mjs";

RuleTester.describe = describe as never;
RuleTester.it = it as never;
RuleTester.itOnly = it.only as never;

const tester = new RuleTester({
  languageOptions: { parser: tsparser as never, ecmaVersion: 2022 },
});

const PROMISE = "/**\n * New kinds may be added in a minor release.\n */\n";
const OPTIONS = [{ open: ["Listed"] }];
const FIELDS = "/**\n * Fields may be added in a minor release.\n */\n";

// Guards: a growth promise is kept by the gate's list, or it is not made.
tester.run("growth-promise", rule as never, {
  valid: [
    {
      name: "a listed alias may promise new kinds",
      code: `${PROMISE}export type Listed = { kind: "a" } | { kind: "b" };`,
      options: OPTIONS,
    },
    {
      name: "an unlisted alias that promises nothing",
      code: `/** Two kinds. */\nexport type Other = "a" | "b";`,
      options: OPTIONS,
    },
    {
      name: "a sealed interface may promise new fields",
      code: `${FIELDS}export interface Out {\n  readonly "~unconstructible": never;\n  readonly n: number;\n}`,
      options: OPTIONS,
    },
    {
      name: "an unsealed interface that promises nothing",
      code: `/** An input. */\nexport interface In {\n  readonly n: number;\n}`,
      options: OPTIONS,
    },
    {
      name: "a comment that is not a doc comment",
      code: `/* New kinds may be added in a minor release. */\nexport type Other = "a";`,
      options: OPTIONS,
    },
  ],
  invalid: [
    {
      name: "an unsealed interface that promises new fields",
      code: `${FIELDS}export interface Out {\n  readonly n: number;\n}`,
      options: OPTIONS,
      errors: [{ messageId: "fieldsUnsealed", data: { name: "Out" } }],
    },
    {
      name: "an optional sealing member does not seal",
      code: `${FIELDS}export interface Out {\n  readonly "~unconstructible"?: never;\n}`,
      options: OPTIONS,
      errors: [{ messageId: "fieldsUnsealed" }],
    },
    {
      name: "a promise a line break splits",
      code: `/**\n * Fields may be added in\n * a minor release.\n */\nexport interface Out {\n  readonly n: number;\n}`,
      options: OPTIONS,
      errors: [{ messageId: "fieldsUnsealed" }],
    },
    {
      name: "a type alias that promises new fields",
      code: `/**\n * The arms are fixed; fields may be added to either in a minor release.\n */\nexport type Other = { kind: "a" } | { kind: "b" };`,
      options: OPTIONS,
      errors: [{ messageId: "fieldsNotInterface", data: { name: "Other" } }],
    },
    {
      name: "an unlisted alias that promises new kinds",
      code: `${PROMISE}export type Other = "a" | "b";`,
      options: OPTIONS,
      errors: [{ messageId: "unlisted", data: { name: "Other" } }],
    },
    {
      name: "an unexported unlisted alias",
      code: `${PROMISE}type Other = "a" | "b";`,
      options: OPTIONS,
      errors: [{ messageId: "unlisted" }],
    },
    {
      name: "a promise on a property's inline union",
      code: `interface D {\n  ${PROMISE}readonly costUsd?: { kind: "a" } | { kind: "b" };\n}`,
      options: OPTIONS,
      errors: [{ messageId: "unnamed", data: { name: "costUsd" } }],
    },
    {
      name: "a promise on a quoted property",
      code: `interface D {\n  ${PROMISE}readonly "x-y"?: "a" | "b";\n}`,
      options: OPTIONS,
      errors: [{ messageId: "unnamed", data: { name: "x-y" } }],
    },
    {
      name: "a promise on a function's result",
      code: `${PROMISE}export function capabilities(): string[] { return []; }`,
      options: OPTIONS,
      errors: [{ messageId: "unnamed", data: { name: "capabilities" } }],
    },
    {
      name: "a promise on a method",
      code: `interface D {\n  ${PROMISE}kinds(): "a" | "b";\n}`,
      options: OPTIONS,
      errors: [{ messageId: "unnamed", data: { name: "kinds" } }],
    },
  ],
});
