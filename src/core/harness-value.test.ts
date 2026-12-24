/**
 * The harness value, on adapters testbud does not ship: what a third party's
 * own function takes, refuses and hands the runners. The built-in functions'
 * own words are in `src/adapters/<harness>/harness.test.ts`.
 */
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

import {
  harnessOf,
  harnessParts,
  type Harness,
  type HarnessRun,
  type SharedHarnessOptions,
} from "./harness-value.js";
import type { TestableAdapter } from "./harness-test-spec.js";
import { frozenCopy } from "./eval-kit/piece.js";
import { sharedSuite } from "../testing/harnesses.test-support.js";

/** The options of an invented CLI: two shared words, two modes of its own, one option nobody else has. */
interface AcmeOptions extends Pick<
  SharedHarnessOptions<"Grep" | "Shell", "ask" | "go">,
  "tools" | "permissionMode" | "settings"
> {
  readonly tone?: "short" | "long";
}

/** An adapter testbud does not ship: the name is all a harness value reads of it. */
const adapterNamed = (name: string): TestableAdapter =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a whole adapter would only hide what is read
  ({ name }) as TestableAdapter;

const acmeAdapter = adapterNamed("acme");

const readTone = (value: unknown): "short" | "long" => {
  if (value === "short" || value === "long") return value;
  throw new Error('must be "short" or "long"');
};

const refuse = (
  { tone }: AcmeOptions,
  { level, model }: HarnessRun,
): string | undefined => {
  if (tone === "long" && model === "acme-0") return "acme-0 has no long tone";
  return tone !== undefined && level === "test"
    ? "tone changes nothing in a scripted run"
    : undefined;
};

const acme = harnessOf<AcmeOptions>(acmeAdapter, {
  options: {
    tools: {
      name: /^[A-Z][a-z]+$/,
      why: "write Grep or Shell",
      reportedAs: {},
    },
    permissionMode: {
      kind: "passed",
      default: "ask",
      reportedAs: { ask: "ask", go: "go" },
      settingsKey: ["rights", "mode"],
    },
    settings: true,
    tone: readTone,
  },
  refuse,
});

/** `acme` as a JavaScript caller sees it: any value in any place. */
const loose = (options: unknown): Harness =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a JavaScript caller has no types
  acme(options as AcmeOptions);

const WRONG: readonly (readonly [string, unknown, string])[] = [
  [
    "an option it does not have",
    { allowedTools: [] },
    'acme has no option "allowedTools"; it takes tools, permissionMode, settings, tone',
  ],
  [
    "a name from Object.prototype",
    { constructor: 1 },
    'acme has no option "constructor"',
  ],
  [
    "its own option's wrong value",
    { tone: "loud" },
    'acme: tone must be "short" or "long"',
  ],
  [
    "a tool name spelled another way",
    { tools: ["Grep", "shell"] },
    'acme: tools lists "shell", which is not the name of a built-in tool: write Grep or Shell',
  ],
  [
    "tools that are no list",
    { tools: "Grep" },
    "acme: tools must be a list of built-in tool names",
  ],
  [
    "a mode it does not have",
    { permissionMode: "plan" },
    'acme: permissionMode "plan" is not a permission mode',
  ],
  [
    "a mode that is no word",
    { permissionMode: 1 },
    "acme: permissionMode 1 is not a permission mode",
  ],
  [
    "two modes, one of them in its settings",
    { permissionMode: "ask", settings: { rights: { mode: "go" } } },
    "name two modes",
  ],
  [
    "an unknown mode in its settings",
    { settings: { rights: { mode: "x" } } },
    'settings.rights.mode "x" is not a permission mode',
  ],
  [
    "settings that are a list",
    { settings: [] },
    "acme: settings must be a record",
  ],
  [
    "settings that are a Map",
    { settings: new Map() },
    "acme: settings must be a record",
  ],
  ["options that are no object", "ask", "acme: its options must be one object"],
  ["options that are null", null, "acme: its options must be one object"],
];

describe("a third-party adapter's own function", () => {
  it("makes a harness that holds the adapter and the options as they were given", () => {
    const made = acme({ tone: "short", tools: ["Grep"], settings: { a: 1 } });
    expect(made.name).toBe("acme");
    expect(harnessParts(made).adapter).toBe(acmeAdapter);
    expect(harnessParts(made).options).toEqual({
      tone: "short",
      tools: ["Grep"],
      settings: { a: 1 },
    });
    expect(harnessParts(acme()).options).toEqual({});
  });

  it("keeps a frozen copy, so a later write to the caller's record changes no run", () => {
    const settings = { hooks: { on: true } };
    const made = acme({ settings });
    settings.hooks.on = false;
    const kept = harnessParts(made).options;
    expect(kept).toEqual({ settings: { hooks: { on: true } } });
    expect(Object.isFrozen(kept) && Object.isFrozen(kept.settings)).toBe(true);
  });

  it("reads an option written as undefined as one not written", () => {
    // Guards: an A/B arm's `{ settings: undefined }` erased the task's own.
    const parts = harnessParts(acme({ settings: undefined, tone: "short" }));
    expect(Object.keys(parts.options)).toEqual(["tone"]);
    // Guards: an unknown option is not an error either while it holds nothing.
    expect(() => loose({ nope: undefined })).not.toThrow();
  });

  it("reads own fields only", () => {
    // Guards: an option inherited from a prototype is not the caller's word.
    const inherited: unknown = Object.create({ tone: "loud" });
    expect(() => loose(inherited)).toThrow("one object");
  });
});

describe("the options of a third-party harness", () => {
  it.each(WRONG)("refuses %s, in one line", (_what, options, words) => {
    expect(() => loose(options)).toThrow(words);
    expect(() => loose(options)).toThrow(/^[^\n]*$/);
  });

  it("takes one mode said twice", () => {
    // Guards: silent on correct, beside the two-modes refusal above.
    expect(() =>
      acme({ permissionMode: "go", settings: { rights: { mode: "go" } } }),
    ).not.toThrow();
  });
});

describe("a rule of the adapter's own over all its options", () => {
  it("is asked again once the run is known", () => {
    const { refusal } = harnessParts(acme({ tone: "long" }));
    expect(refusal({ level: "eval", model: "acme-1" })).toBeUndefined();
    expect(refusal({ level: "eval", model: "acme-0" })).toBe(
      "acme: acme-0 has no long tone",
    );
    expect(refusal({ level: "test" })).toContain("scripted run");
  });

  it("throws its reason when the value is made", () => {
    const never = harnessOf<AcmeOptions>(acmeAdapter, {
      options: {
        tools: { name: /./, why: "any", reportedAs: {} },
        permissionMode: {
          kind: "passed",
          default: "ask",
          reportedAs: { ask: "ask", go: "go" },
          settingsKey: ["m"],
        },
        settings: true,
        tone: readTone,
      },
      refuse: ({ tone }) => (tone === "long" ? "not today" : undefined),
    });
    expect(() => never({ tone: "long" })).toThrow("acme: not today");
    expect(() => never({ tone: "short" })).not.toThrow();
  });
});

describe("a harness with no option of its own", () => {
  const plain = harnessOf(adapterNamed("plain"));

  it("is made with no argument, and refuses any option by name", () => {
    expect(plain().name).toBe("plain");
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a JavaScript caller has no types
    const untyped = plain as (options: unknown) => Harness;
    expect(() => untyped({ settings: {} })).toThrow(
      'plain has no option "settings"; it takes none',
    );
    expect(() => untyped({})).not.toThrow();
  });
});

describe("a definition an adapter wrote wrong", () => {
  it.each([
    ["an own option with no reader", { tone: true }],
    ["a shared word with a reader of its own", { settings: readTone }],
    ["tools with no names", { tools: true }],
    ["permissionMode with no modes", { permissionMode: true }],
    ["permissionMode with an empty record", { permissionMode: {} }],
  ])("is refused where the function is made: %s", (_what, options) => {
    // Guards: found at the adapter's import, not at a user's first call.
    expect(() =>
      harnessOf(acmeAdapter, {
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- an adapter in JavaScript has no types
        options: options as never,
      }),
    ).toThrow(`harnessOf: option "${Object.keys(options)[0]}"`);
  });
});

describe("which values are a harness", () => {
  const made = acme({ tone: "short" });

  it("takes what an adapter's function made, and nothing written by hand", () => {
    expect(harnessParts(made).adapter).toBe(acmeAdapter);
    const others: readonly unknown[] = [
      undefined,
      null,
      "acme",
      { name: "acme" },
      acmeAdapter,
      { adapter: acmeAdapter, options: {} },
      acme,
      JSON.parse(JSON.stringify(made)),
    ];
    for (const other of others) {
      expect(() => harnessParts(other, "arm b: harness")).toThrow(
        /^arm b: harness must be made by an adapter's own function/,
      );
    }
  });

  it("refuses one whose name was rewritten", () => {
    // Guards: a run would start one agent and report another's name.
    expect(() => harnessParts({ ...made, name: "other" })).toThrow(
      "not written by hand",
    );
  });

  it("is never copied by the code that copies a battery's data", () => {
    // Guards: a copy lost its options, or read as another object.
    expect(frozenCopy({ arms: [made] })).toEqual({ arms: [made] });
    const copy = frozenCopy(made);
    expect(copy).toBe(made);
  });

  it("tells two configurations apart in an equality assertion", () => {
    // Guards: a test of a task's harness passed whatever its options were.
    expect(acme({ tone: "short" })).toEqual(made);
    expect(acme({ tone: "long" })).not.toEqual(made);
    expect(acme()).not.toEqual(made);
  });

  it("knows a value that a second copy of testbud made", async () => {
    vi.resetModules();
    const second = await import("./harness-value.js");
    // Guards: this really is another copy, so the mark is what is shared.
    expect(second.harnessOf).not.toBe(harnessOf);
    const theirs = second.harnessOf(adapterNamed("acme"))();
    expect(harnessParts(theirs).adapter.name).toBe("acme");
    expect(second.harnessParts(made).options).toEqual({ tone: "short" });
  });
});

describe("the built package", () => {
  it("knows a value a CommonJS file made", () => {
    // Guards: a `.eval.cjs` file's harness read as one written by hand.
    const load = createRequire(import.meta.url);
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- `require` is untyped
    const kit = load("testbud/harness/kit") as { harnessOf: typeof harnessOf };
    expect(kit.harnessOf).not.toBe(harnessOf);
    expect(harnessParts(kit.harnessOf(acmeAdapter)()).adapter).toBe(
      acmeAdapter,
    );
  });
});

sharedSuite("harnessOf takes each registered adapter", (adapter) => {
  it("and names the value after it", () => {
    if (!adapter.harnessTesting)
      throw new Error(`${adapter.name} has no test tier: mark it notYet`);
    const testable: TestableAdapter = adapter;
    expect(harnessOf(testable)().name).toBe(adapter.name);
  });
});
