/**
 * The eval's ONE parse: trials a whole number >= 1, `missing` a share that
 * accepts at least one lost run, each piece a function, a reason that is not
 * blank, and no key the definition does not know.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  isKitDef,
  KitEnvSchema,
  looksSecret,
  parseDef,
  type EvalDef,
} from "./def.js";

const valid = (): Record<string, unknown> => ({
  cases: () => [{}],
  trials: 3,
  task: () => ({ prompt: "hi" }),
  score: () => 1,
  report: () => ({}),
});

/** The refusal's words for `patch`, or "" when it parses. */
const refusal = (patch: Record<string, unknown>): string => {
  try {
    parseDef({ ...valid(), ...patch });
    return "";
  } catch (e) {
    return e instanceof TypeError ? e.message : `not a TypeError: ${String(e)}`;
  }
};

const refused = (patch: Record<string, unknown>): boolean => {
  try {
    parseDef({ ...valid(), ...patch });
    return false;
  } catch (e) {
    return e instanceof TypeError;
  }
};

describe("parseDef", () => {
  it("accepts the six-concept form", () => {
    // Guards: a well-formed definition parses.
    expect(() => {
      parseDef({ ...valid(), missing: 0.34, unconfinedSh: { reason: "ci" } });
    }).not.toThrow();
  });

  it("refuses trials that are not a whole number >= 1", () => {
    // Guards: zero trials plan zero runs, and an empty plan never measures.
    expect(
      [0, 1.5, Number.NaN, "3", undefined].map((t) => refused({ trials: t })),
    ).toEqual([true, true, true, true, true]);
  });

  it("refuses a missing share that is not a share", () => {
    // Guards: a NaN or out-of-range share would switch the ledger off.
    expect(
      [Number.NaN, -0.1, 1, "0.1"].map((m) => refused({ missing: m })),
    ).toEqual([true, true, true, true]);
  });

  it("refuses an inert missing share", () => {
    // Guards: at trials 3 a share of 0.2 accepts no lost run, so it reads as a tolerance and is none.
    expect(refused({ missing: 0.2 })).toBe(true);
  });

  it("refuses a piece that is not a function and an unknown key", () => {
    // Guards: a misspelt key is an error, never a silent default.
    expect([refused({ score: 1 }), refused({ asert: () => [] })]).toEqual([
      true,
      true,
    ]);
  });

  it("refuses a blank reason for running sh on the host", () => {
    // Guards: the unconfined opt-out is named, with a reason.
    expect(refused({ unconfinedSh: { reason: "  " } })).toBe(true);
  });

  it("reads the definition's fields, not a runner's symbol brand", () => {
    // Guards: the engine parses again at its boundary, after defineEval branded the value.
    expect(() => {
      parseDef({ ...valid(), [Symbol.for("a.brand")]: true });
    }).not.toThrow();
  });

  it("refuses something that is not an object", () => {
    // Guards: the parse names what it got instead of reading fields off it.
    expect(() => {
      parseDef("eval");
    }).toThrow(TypeError);
  });
});

describe("parseDef: env", () => {
  it("the written-out env is the type its schema decodes", () => {
    // Guards: the public env type, less the arm no one can build, and the schema that parses it cannot drift.
    expectTypeOf<
      Exclude<
        NonNullable<EvalDef<unknown, unknown, unknown>["env"]>,
        { readonly kind: "~future" }
      >
    >().toEqualTypeOf<typeof KitEnvSchema.Type>();
  });

  it.each([
    ["a number", 42],
    ["a misspelt kind", { kind: "dokcer" }],
    ["docker", { kind: "docker" }],
    ["local with no inherit", { kind: "local" }],
    ["inherit all with no reason", { kind: "local", inherit: "all" }],
    ["a blank reason", { kind: "local", inherit: "all", reason: " " }],
    [
      "a seed on the real HOME",
      {
        kind: "local",
        inherit: "all",
        reason: "r",
        home: { kind: "files", files: {} },
      },
    ],
    ["a deprecated spelling", { kind: "ephemeral" }],
  ])("refuses env as %s, naming the field and its spellings", (_what, env) => {
    // Guards (P1): a bad env is refused when the eval is defined, never at its first run.
    expect(refusal({ env })).toMatch(
      /^definition: env must be .*inherit: "none"/,
    );
  });

  it.each([
    { kind: "local", inherit: "none" },
    {
      kind: "local",
      inherit: "none",
      home: { kind: "files", files: { ".x": "1" } },
    },
    { kind: "local", inherit: "all", reason: "measures my own config" },
  ])("accepts env %j", (env) => {
    // Guards: each local spelling parses.
    expect(refusal({ env })).toBe("");
  });
});

describe("parseDef: sandbox", () => {
  it.each([
    "nope",
    false,
    { off: "vm" },
    { dangerouslyUnsandboxed: "" },
    { external: "vm", extra: 1 },
  ])("refuses sandbox %j, naming its spellings", (sandbox) => {
    // Guards (P1): a bad sandbox is refused when the eval is defined, in every door's words.
    expect(refusal({ sandbox })).toMatch(/^definition: sandbox must be "auto"/);
  });

  it.each([
    "auto",
    "strict",
    { external: "a VM" },
    { dangerouslyUnsandboxed: "a fake runner" },
  ])("accepts sandbox %j", (sandbox) => {
    // Guards: each spelling every runner takes parses here too.
    expect(refusal({ sandbox })).toBe("");
  });
});

describe("parseDef: experimental_services", () => {
  it("accepts the session experimental_startServices returns, reading only its endpoints", () => {
    const session = {
      handles: { db: { host: "127.0.0.1", port: 5432 } },
      endpoints: ["127.0.0.1:5432"],
      teardown: () => Promise.resolve(),
    };
    // Guards: the documented spelling, `experimental_services: svc`, parses.
    expect(refusal({ experimental_services: session })).toBe("");
    expect(refusal({ experimental_services: { endpoints: [] } })).toBe("");
  });

  it.each([
    "127.0.0.1:5432",
    ["127.0.0.1:5432"],
    {},
    { endpoints: "127.0.0.1:5432" },
    { endpoints: [5432] },
    { endpoints: [" "] },
  ])("refuses experimental_services %j, naming its spellings", (services) => {
    // Guards (P1): a malformed declaration is refused, never read as no services.
    expect(refusal({ experimental_services: services })).toMatch(
      /^definition: experimental_services must be the session/,
    );
  });
});

describe("parseDef: lock.env", () => {
  it.each([
    "STRIPE_API_KEY",
    "GH_TOKEN",
    "DB_PASSWORD",
    "client-secret",
    "NPM_AUTH_TOKEN",
  ])("refuses %s, which reads as a secret", (name) => {
    // Guards (P2): the lock stores a hash of the value, so a secret's name is refused with the fix.
    expect(refusal({ lock: { env: [name] } })).toContain(
      `lock.env names ${JSON.stringify(name)}, which reads as a secret`,
    );
  });

  it("accepts a name that only contains a secret word inside another", () => {
    // Guards: words are split on _ and -, so MONKEY_MODE is not a KEY.
    expect(
      refusal({ lock: { env: ["KIT_KNOB", "MONKEY_MODE", "TOKENIZER"] } }),
    ).toBe("");
  });

  it("reads a name's words in any case", () => {
    // Guards: a lower-case secret name is a secret name.
    expect([looksSecret("api_key"), looksSecret("PWD")]).toEqual([true, false]);
  });
});

describe("isKitDef", () => {
  it("tells the six-concept form from the old one", () => {
    // Guards: a definition with cases/task/score/report takes the new engine.
    expect([
      isKitDef(valid()),
      isKitDef({ prompt: "p", expect: () => true }),
      isKitDef(null),
    ]).toEqual([true, false, false]);
  });
});
