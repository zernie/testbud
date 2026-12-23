/**
 * The closed-union rule (`api-closed.ts`): a union of string literals, or of
 * tagged objects, added to what testbud hands out must be open from the start. Judged over report
 * text, the way the gate reads `api-surface/*.api.md`.
 */
import { describe, expect, it } from "vitest";

import { breakingChanges } from "./api-breaking.ts";
import { closedProblems, closedUnions } from "./api-closed.ts";

const report = (...decls: readonly string[]): string =>
  `## API Report File for "x"\n\n\`\`\`ts\n\n${decls.map((d) => `// @public\n${d}`).join("\n\n")}\n\n\`\`\`\n`;

const FUTURE = '("~future" & { readonly "~unconstructible": never })';

/** An output `Out` with these members, returned by an exported function. */
const output = (members: string, ...more: readonly string[]): string =>
  report(
    `export interface Out { readonly "~unconstructible": never; ${members} }`,
    "export function run(): Out;",
    ...more,
  );

const reports = (md: string) => new Map([["x.api.md", md]]);

describe("what counts as a closed list of words", () => {
  it("one in an output's member, wherever in its type, and one that is an alias's body", () => {
    for (const type of ['"a" | "b"', '("a" | "b")[]', '"a" | "b" | null'])
      expect(closedUnions(output(`readonly m?: ${type};`)), type).toEqual([
        "Out.m",
      ]);
    expect(
      closedUnions(output("readonly v: V;", 'export type V = "a" | "b";')),
    ).toEqual(["V"]);
  });

  it("not an open one, a single word, a list a user writes, or one in a beta type", () => {
    const silent = [
      output("readonly v: V;", `export type V = "a" | "b" | ${FUTURE};`),
      output('readonly m?: "a" | null;'),
      output("readonly n: number;", 'export function f(m: "a" | "b"): void;'),
      output(
        "readonly v: V;",
        'export type V = "a" | "b";',
        "export function f(v: V): void;",
      ),
      output("readonly n: number;").replaceAll("@public", "@beta"),
    ];
    // Guards: silent on correct — an input may gain a word without the open form.
    for (const md of silent) expect(closedUnions(md), md).toEqual([]);
  });

  it("its place is one the gate refuses a word in, and the open form is not", () => {
    const grown = (before: string, after: string) =>
      breakingChanges(reports(before), reports(after), {
        base: { "x.api.md": ["V"] },
        head: { "x.api.md": ["V"] },
      });
    const closed = (extra: string) => output(`readonly m: "a" | "b"${extra};`);
    const open = (extra: string) =>
      output(
        "readonly v: V;",
        `export type V = "a" | "b"${extra} | ${FUTURE};`,
      );
    // Guards: the reason for the rule, and that the cure it names works.
    expect(grown(closed(""), closed(' | "c"'))).not.toEqual([]);
    expect(grown(open(""), open(' | "c"'))).toEqual([]);
  });
});

describe("what counts as a closed union of tagged objects", () => {
  const ARM =
    '{ readonly kind: "~future"; readonly "~unconstructible": never }';
  const two =
    '{ readonly kind: "a" } | { readonly kind: "b"; readonly n: number }';

  it("one in a member, one that is an alias's body, and one beside a shared part", () => {
    // Guards: a kind added to any of these later breaks a reader's switch.
    expect(closedUnions(output(`readonly m: ${two};`))).toEqual(["Out.m"]);
    for (const body of [
      two,
      `{ readonly n: number } & (${two})`,
      '({ readonly kind: "a" } & Base) | Other',
    ])
      expect(
        closedUnions(output("readonly v: V;", `export type V = ${body};`)),
        body,
      ).toEqual(["V"]);
  });

  it("not an open one, one told apart by a boolean, a tagged object or nothing, or one a user writes", () => {
    const silent = [
      output("readonly v: V;", `export type V = ${two} | ${ARM};`),
      output("readonly m: { readonly ok: true } | { readonly ok: false };"),
      output('readonly m: { readonly kind: "a" } | undefined;'),
      output("readonly n: number;", `export function f(m: ${two}): void;`),
    ];
    // Guards: silent on correct.
    for (const md of silent) expect(closedUnions(md), md).toEqual([]);
  });

  it("the gate refuses a kind added to a closed one, and lets the open form gain it", () => {
    const more = ' | { readonly kind: "c" }';
    const grown = (arm: string) => {
      const of = (extra: string) =>
        reports(
          output("readonly v: V;", `export type V = ${two}${extra}${arm};`),
        );
      const open = arm === "" ? [] : ["V"];
      return breakingChanges(of(""), of(more), {
        base: { "x.api.md": open },
        head: { "x.api.md": open },
      });
    };
    // Guards: the reason for the rule, and that the cure it names works.
    expect(grown("")).not.toEqual([]);
    expect(grown(` | ${ARM}`)).toEqual([]);
  });
});

describe("the list of closed ones is exact", () => {
  const closed = output('readonly n: number; readonly m: "a" | "b";');

  it("an unlisted one is a problem, named by its place; a listed one is not", () => {
    const [problem, ...rest] = closedProblems(reports(closed), {});
    // Guards: a closed list of words added to an output is refused.
    expect(rest).toEqual([]);
    expect(problem).toContain("Out.m");
    // Guards: the way out for a list that is complete.
    const listed = { "x.api.md": { "Out.m": "all there are" } };
    expect(closedProblems(reports(closed), listed)).toEqual([]);
  });

  it("an entry that names no closed list is a problem", () => {
    // Guards: an entry cannot outlive its list and excuse a later one.
    const plain = reports(output("readonly n: number;"));
    expect(
      closedProblems(plain, { "x.api.md": { "Out.m": "why" } }),
    ).toHaveLength(1);
  });
});
