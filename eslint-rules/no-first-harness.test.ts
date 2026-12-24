/**
 * `local/no-first-harness`: one harness taken off a selection's list by its
 * place fires, however the list is named; going over the list, a list of
 * anything else, and the one door stay silent. Run without type information (a
 * `.harnesses` property) and with it (the element's type).
 */
import { RuleTester } from "eslint";
import tsparser from "@typescript-eslint/parser";
import { describe, it } from "vitest";

import rule from "./no-first-harness.mjs";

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

const options = [{ elements: ["Selected"], property: "harnesses" }];
const withDoor = [{ ...options[0], door: "singleHarness" }];
const errors = [{ messageId: "first" }];

const TYPES = `interface Selected { readonly name: string }
type NonEmpty<T> = readonly [T, ...T[]];
interface Chosen { readonly harnesses: NonEmpty<Selected> }
`;
const DOOR = `${TYPES}function singleHarness(sel: Chosen) { const [one, ...rest] = sel.harnesses; return rest.length === 0 ? one : undefined; }`;

const valid = [
  {
    name: "going over every harness",
    code: `${TYPES}export const names = (s: Chosen) => s.harnesses.map((h) => h.name);`,
    options,
  },
  {
    name: "looking one up by name",
    code: `${TYPES}export const named = (s: Chosen, n: string) => s.harnesses.find((h) => h.name === n);`,
    options,
  },
  {
    name: "the first of a list of something else",
    code: `${TYPES}export const first = (files: readonly string[]) => files[0] ?? files.at(0);`,
    options,
  },
  { name: "the door, where it is declared", code: DOOR, options: withDoor },
];

const invalid = [
  {
    name: "an index",
    code: `${TYPES}export const f = (s: Chosen) => s.harnesses[0];`,
    options,
    errors,
  },
  {
    name: "at(0)",
    code: `${TYPES}export const f = (s: Chosen) => s.harnesses.at(0);`,
    options,
    errors,
  },
  {
    name: "destructuring",
    code: `${TYPES}export const f = (s: Chosen) => { const [first] = s.harnesses; return first; };`,
    options,
    errors,
  },
  {
    name: "a function named like the door in another file",
    code: DOOR,
    options,
    errors,
  },
  {
    name: "another function in the door's file",
    code: `${TYPES}export const f = (s: Chosen) => s.harnesses[0];`,
    options: withDoor,
    errors,
  },
];

/** Only the checker knows these are lists of harnesses. */
const invalidByType = [
  {
    name: "a list under another name",
    code: `${TYPES}export const f = (agents: readonly Selected[]) => agents[0];`,
    options,
    errors,
  },
  {
    name: "a destructured parameter",
    code: `${TYPES}export const f = ([first]: NonEmpty<Selected>) => first;`,
    options,
    errors,
  },
  {
    name: "a list that may be absent",
    code: `${TYPES}export const f = (agents?: readonly Selected[]) => agents?.at(0);`,
    options,
    errors,
  },
];

syntactic.run("no-first-harness (no type information)", rule as never, {
  valid,
  invalid,
});

/** The typed parser reads a file of the default project. */
const inProject = <T extends object>(cases: readonly T[]) =>
  cases.map((c) => ({ ...c, filename: `${import.meta.dirname}/case.ts` }));

typed.run("no-first-harness (with type information)", rule as never, {
  valid: inProject(valid),
  invalid: inProject([...invalid, ...invalidByType]),
});
