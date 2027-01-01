/**
 * `local/rule-own-file`: a rule defined anywhere but its own module fires, under
 * an alias, a namespace and an inline row of the set; the module itself, the
 * set listing it and core's declaration stay silent.
 */
import { RuleTester } from "eslint";
import tsparser from "@typescript-eslint/parser";
import { describe, it } from "vitest";

import rule from "./rule-own-file.mjs";

RuleTester.describe = describe as never;
RuleTester.it = it as never;
RuleTester.itOnly = it.only as never;

const tester = new RuleTester({
  languageOptions: {
    parser: tsparser as never,
    ecmaVersion: 2022,
    sourceType: "module",
  },
});

const CORE = 'import { defineRule } from "../core/rule.js";\n';
const NS = 'import * as core from "../core/rule.js";\n';
const ONE = 'import { one } from "./one.js";\n';
const AS_SET = "as const satisfies readonly ShippedRule[];";

type Role = "module" | "set" | "elsewhere";
type Case = readonly [
  name: string,
  role: Role,
  code: string,
  ...messageIds: string[],
];

const filename = (role: Role): string =>
  ({
    module: "src/rules/my-rule.ts",
    set: "src/rules/index.ts",
    elsewhere: "src/planted.ts",
  })[role];

const FIRES: readonly Case[] = [
  ["a call", "elsewhere", `${CORE}defineRule({ id: "x" });`, "outside"],
  [
    "an alias",
    "elsewhere",
    'import { defineRule as d } from "../core/rule.js";\nd({ id: "x" });',
    "outside",
  ],
  [
    "a namespace member",
    "elsewhere",
    `${NS}core.defineRule({ id: "x" });`,
    "outside",
  ],
  [
    "a quoted member",
    "elsewhere",
    `${NS}core["defineRule"]({ id: "x" });`,
    "outside",
  ],
  [
    "destructured from a namespace",
    "elsewhere",
    `${NS}const { defineRule: d } = core;\nd({ id: "x" });`,
    "outside",
  ],
  ["passed on", "elsewhere", `${CORE}export const d = defineRule;`, "outside"],
  [
    "re-exported under another name",
    "elsewhere",
    'export { defineRule as d } from "../core/rule.js";',
    "outside",
  ],
  [
    "a second rule in one module",
    "module",
    `${CORE}defineRule({ id: "my-rule" });\ndefineRule({ id: "my-rule" });`,
    "second",
  ],
  ["another file's id", "module", `${CORE}defineRule({ id: "other" });`, "id"],
  ["an id from a const", "module", `${CORE}defineRule({ id: ID });`, "id"],
  ["a spec held elsewhere", "module", `${CORE}defineRule(spec);`, "id"],
  [
    "a spread over the id",
    "module",
    `${CORE}defineRule({ id: "my-rule", ...other });`,
    "id",
  ],
  ["an alias in a module", "module", `${CORE}const d = defineRule;`, "aliased"],
  [
    "an inline row, once",
    "set",
    `${CORE}export const RULES = [defineRule({ id: "x" })] ${AS_SET}`,
    "outside",
  ],
  [
    "an object literal",
    "set",
    `export const RULES = [{ id: "x" }] ${AS_SET}`,
    "listed",
  ],
  [
    "a spread",
    "set",
    `${ONE}export const RULES = [...one] ${AS_SET}`,
    "listed",
  ],
  [
    "a local value",
    "set",
    `const two = { id: "x" };\nexport const RULES = [two] ${AS_SET}`,
    "listed",
  ],
  [
    "a name imported from outside the rule layer",
    "set",
    `import { two } from "../core/two.js";\nexport const RULES = [two] ${AS_SET}`,
    "listed",
  ],
  [
    "another factory's result",
    "set",
    `export const RULES = [make("x")] ${AS_SET}`,
    "listed",
  ],
  [
    "a list built elsewhere",
    "set",
    `${ONE}export const RULES = one.concat(two);`,
    "listed",
  ],
];

const SILENT: readonly Case[] = [
  [
    "the rule's module",
    "module",
    `${CORE}export const r = defineRule({ id: "my-rule", surface: ["skill"] });`,
  ],
  [
    "a spread before the id",
    "module",
    `${CORE}defineRule({ ...shared, id: "my-rule" });`,
  ],
  [
    "the set listing modules",
    "set",
    `${ONE}export const RULES = [one] ${AS_SET}\nexport const S = ["a"];`,
  ],
  [
    "core's declaration",
    "elsewhere",
    "export function defineRule<S>(spec: S): S { return spec; }",
  ],
  [
    "a namesake that shadows the import",
    "elsewhere",
    `${CORE}export const f = (defineRule: () => void) => defineRule();`,
  ],
  ["the type of it", "elsewhere", `${CORE}export type D = typeof defineRule;`],
  [
    "the rest of core's module",
    "elsewhere",
    `${NS}export const n = core.other;`,
  ],
];

const toCase = ([name, role, code]: Case) => ({
  name,
  code,
  filename: filename(role),
  options: [{ role }],
});

tester.run("rule-own-file", rule as never, {
  valid: SILENT.map(toCase),
  invalid: FIRES.map((c) => ({
    ...toCase(c),
    errors: c.slice(3).map((messageId) => ({ messageId })),
  })),
});
