/**
 * The inline-input rule (`api-inline.ts`): which object types in a report are
 * written by a user in a place the add-only gate cannot see grow, and the
 * list of the ones left. Judged over report text, as the gate reads
 * `api-surface/*.api.md`.
 */
import { describe, expect, it } from "vitest";

import { breakingChanges } from "./api-breaking.ts";
import { inlineInputs, inlineProblems } from "./api-inline.ts";

const report = (...decls: readonly string[]): string =>
  `## API Report File for "x"\n\n\`\`\`ts\n\n${decls.map((d) => `// @public\n${d}`).join("\n\n")}\n\n\`\`\`\n`;

/** An input `In` with these members, taken by an exported function. */
const input = (members: string): string =>
  report(
    `export interface In { ${members} }`,
    "export function run(i: In): void;",
  );

describe("what counts as an inline input object", () => {
  it("one in a member of an interface a user writes, wherever in the member's type", () => {
    for (const type of [
      "{ readonly env?: string }",
      "string | { readonly files: string }",
      "readonly { readonly path: string }[]",
      "() => { readonly path: string }",
    ])
      expect(inlineInputs(input(`readonly m?: ${type};`)), type).toEqual([
        "In.m",
      ]);
  });

  it("each such place is one the gate refuses growth in, and a named interface is not", () => {
    const grown = (before: string, after: string) =>
      breakingChanges(new Map([["x", before]]), new Map([["x", after]]));
    const inline = (extra: string) =>
      input(`readonly m?: { readonly a: string;${extra} };`);
    const named = (extra: string) =>
      report(
        `export interface M { readonly a: string;${extra} }`,
        "export interface In { readonly m?: M; }",
        "export function run(i: In): void;",
      );
    const field = " readonly b?: string;";
    // Guards: the reason for the rule — if the gate learns to accept this, the rule is not needed.
    expect(grown(inline(""), inline(field))).not.toEqual([]);
    // Guards: the cure the rule names works.
    expect(grown(named(""), named(field))).toEqual([]);
    expect(inlineInputs(named(""))).toEqual([]);
  });

  it("one nested in a union arm of an alias, but not the arm itself, which the gate lets grow", () => {
    const alias = report(
      'export type Env = { readonly kind: "a"; readonly home?: { readonly files: string } } | { readonly kind: "~future"; readonly "~unconstructible": never };',
      "export function run(e: Env): void;",
    );
    expect(inlineInputs(alias)).toEqual(["Env.home"]);
  });

  it("a type no export is seen to take is read as an input", () => {
    // Guards: EvalDef — its door takes it through a type the report does not declare.
    expect(
      inlineInputs(
        report("export interface Def { readonly lock?: { readonly a: 1 } }"),
      ),
    ).toEqual(["Def.lock"]);
  });

  it("silent on outputs, options bags, dictionaries and members that promise nothing", () => {
    for (const quiet of [
      report(
        "export interface Out { readonly m: { readonly a: string } }",
        "export function run(): Out;",
      ),
      input("readonly on: (e: { readonly a: string }) => void;"),
      report("export function run(o?: { readonly a?: string }): void;"),
      input("readonly files: { readonly [path: string]: string };"),
      input("readonly experimental_m?: { readonly a: string };"),
    ])
      expect(inlineInputs(quiet), quiet).toEqual([]);
  });
});

describe("the list is exact and only shrinks", () => {
  const inline = new Map([
    ["x", input("readonly m?: { readonly a: string };")],
  ]);
  const clean = new Map([["x", input("readonly m?: string;")]]);
  const listed = { x: { "In.m": "why" } };

  it("an unlisted object is a problem, a listed one the base holds is not", () => {
    expect(inlineProblems(inline, {}, {})).toHaveLength(1);
    expect(inlineProblems(inline, listed, listed)).toEqual([]);
  });

  it("an entry the base does not hold is refused, unless the base has no list yet", () => {
    // Guards: a pull request cannot excuse a new inline object by listing it.
    expect(inlineProblems(inline, listed, {})).toHaveLength(1);
    expect(inlineProblems(inline, listed, undefined)).toEqual([]);
  });

  it("an entry nothing asks for must go", () => {
    expect(inlineProblems(clean, listed, listed)).toHaveLength(1);
    expect(inlineProblems(clean, {}, listed)).toEqual([]);
  });
});
