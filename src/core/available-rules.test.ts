import { describe, it, expect } from "vitest";
import { mergeCatalogs, type RuleCatalog } from "./available-rules.js";

const eslint: RuleCatalog = {
  linter: "eslint",
  available: 1,
  enabled: 1,
  rules: [{ id: "no-console", linter: "eslint", plugin: null, enabled: true }],
};
const pylint: RuleCatalog = {
  linter: "pylint",
  available: 2,
  enabled: 1,
  rules: [
    {
      id: "invalid-name",
      linter: "pylint",
      plugin: null,
      code: "C0103",
      enabled: true,
    },
    {
      id: "unused-import",
      linter: "pylint",
      plugin: null,
      code: "W0611",
      enabled: false,
    },
  ],
};

describe("mergeCatalogs (pure)", () => {
  it("returns undefined when nothing is present", () => {
    expect(mergeCatalogs(null, undefined)).toBeUndefined();
  });

  it("passes a lone catalog straight through", () => {
    expect(mergeCatalogs(null, eslint)).toBe(eslint);
  });

  it("concatenates rules across linters and recomputes totals", () => {
    const merged = mergeCatalogs(eslint, pylint);
    expect(merged?.available).toBe(3);
    expect(merged?.enabled).toBe(2);
    expect(merged?.rules.map((r) => r.id)).toEqual([
      "no-console",
      "invalid-name",
      "unused-import",
    ]);
  });

  it("KEEPS both entries on a cross-linter id collision (never drops one)", () => {
    // `no-else-return` is both an ESLint core rule and a Pylint symbol. Dropping
    // one by id was the bug that let a Python doc inherit ESLint's state; each is
    // a real rule in its own linter, so both survive with their own provenance.
    // (Collision routing is resolved at the lookup — see rule-routing.test.ts.)
    const pylintDup: RuleCatalog = {
      linter: "pylint",
      available: 1,
      enabled: 0,
      rules: [
        {
          id: "no-else-return",
          linter: "pylint",
          plugin: null,
          code: "R1705",
          enabled: false,
        },
      ],
    };
    const eslintDup: RuleCatalog = {
      linter: "eslint",
      available: 1,
      enabled: 1,
      rules: [
        { id: "no-else-return", linter: "eslint", plugin: null, enabled: true },
      ],
    };
    const merged = mergeCatalogs(eslintDup, pylintDup);
    expect(merged?.rules).toHaveLength(2);
    expect(merged?.available).toBe(2);
    expect(merged?.enabled).toBe(1); // ESLint's is on, Pylint's is off
    const pyHit = merged?.rules.find((r) => r.linter === "pylint");
    expect(pyHit?.code).toBe("R1705"); // the Pylint code alias survives the merge
    expect(pyHit?.enabled).toBe(false);
  });
});
