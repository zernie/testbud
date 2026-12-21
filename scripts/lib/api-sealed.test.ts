/**
 * The sealed-output rule (`api-sealed.ts`): which interfaces the API only
 * hands out and so must be sealed, which sealed ones a user must build and so
 * need a minter, and the exact list of outputs left unsealed. Judged over
 * report text, the way the gate reads `api-surface/*.api.md`.
 */
import { describe, expect, it } from "vitest";
import { sealProblems, sealVerdicts } from "./api-sealed.ts";

const report = (code: string): string =>
  `## API Report File for "x"\n\n\`\`\`ts\n\n${code}\n\n\`\`\`\n`;

const SEAL = 'readonly "~unconstructible": never;';

/** One report: an output `Out` a function returns, an input `In` it takes. */
const api = (out: string, extra = ""): ReadonlyMap<string, string> =>
  new Map([
    [
      "x.api.md",
      report(
        [
          `// @public\nexport interface Out { ${out} readonly n: number; }`,
          "// @public\nexport interface In { readonly n: number; }",
          "// @public\nexport function run(i: In): Out;",
          extra,
        ].join("\n\n"),
      ),
    ],
  ]);

const verdict = (reports: ReadonlyMap<string, string>) =>
  sealVerdicts(reports).get("x.api.md");

describe("what must be sealed", () => {
  it("an interface only returned must be sealed; one only passed in need not", () => {
    // Guards: an output a later release adds a member to is caught unsealed; an input is never asked to be.
    expect(verdict(api(""))).toEqual({ unsealed: ["Out"], unminted: [] });
  });

  it("a sealed output passes", () => {
    // Guards: silent on correct, the control for the case above.
    expect(verdict(api(SEAL))).toEqual({ unsealed: [], unminted: [] });
  });

  it("a member of a handed-out object, and a callback's parameter, are outputs too", () => {
    const reports = new Map([
      [
        "x.api.md",
        report(
          [
            "// @public\nexport interface Ctx { readonly n: number; }",
            "// @public\nexport interface Box { readonly ctx: Ctx; }",
            "// @public\nexport function box(): Box;",
            "// @public\nexport function on(f: (c: Ctx) => void): void;",
          ].join("\n\n"),
        ),
      ],
    ]);
    // Guards: direction flips through a user's callback and holds through a property.
    expect([...(verdict(reports)?.unsealed ?? [])].sort()).toEqual([
      "Box",
      "Ctx",
    ]);
  });

  it("a value passed back to a handed-out function demands nothing", () => {
    const reports = api(
      SEAL,
      "// @public\nexport interface Handle { readonly with: (o: Out) => Out; }\n\n// @public\nexport function handle(): Handle;",
    );
    // Guards: CALLED is a sink, so a sealed Out passed back to `with` asks for no minter.
    expect(verdict(reports)).toEqual({ unsealed: ["Handle"], unminted: [] });
  });
});

describe("a sealed input needs a minter", () => {
  it("a sealed interface a user must pass in, with nothing that returns it, fails", () => {
    const reports = api(
      SEAL,
      `// @public\nexport interface Key { ${SEAL} readonly k: string; }\n\n// @public\nexport function use(k: Key): void;`,
    );
    // Guards: sealing an input no one can build would make the function uncallable.
    expect(verdict(reports)?.unminted).toEqual(["Key"]);
  });

  it("an exported function that returns it is a minter", () => {
    const reports = api(
      SEAL,
      `// @public\nexport interface Key { ${SEAL} readonly k: string; }\n\n// @public\nexport function use(k: Key): void;\n\n// @public\nexport function key(k: string): Promise<readonly Key[]>;`,
    );
    // Guards: a minter is found through an array and a Promise.
    expect(verdict(reports)?.unminted).toEqual([]);
  });
});

describe("the unsealed list is exact", () => {
  it("a listed output passes; an unlisted one, or a stale entry, is a problem", () => {
    // Guards: the list lets a named output stay unsealed, with a reason.
    expect(sealProblems(api(""), { "x.api.md": { Out: "why" } })).toEqual([]);
    const missing = sealProblems(api(""), {});
    // Guards: a new unsealed output not on the list fails the gate.
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain("Out");
    const stale = sealProblems(api(SEAL), { "x.api.md": { Out: "why" } });
    // Guards: an entry the derivation no longer asks for must go, so the list cannot hide a later one.
    expect(stale).toHaveLength(1);
    expect(stale[0]).toContain("remove it");
  });

  it("an unminted sealed input is a problem whatever the list says", () => {
    const reports = api(
      SEAL,
      `// @public\nexport interface Key { ${SEAL} readonly k: string; }\n\n// @public\nexport function use(k: Key): void;`,
    );
    // Guards: the list names unsealed outputs only; it cannot excuse an uncallable input.
    expect(sealProblems(reports, {})).toHaveLength(1);
  });
});
