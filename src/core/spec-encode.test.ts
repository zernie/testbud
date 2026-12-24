/**
 * The lock's spec encoder (`./spec-encode.ts`): every value a spec declares
 * reaches the hash in a form that cannot collide with another value, and a
 * value it cannot encode is refused with its path instead of being hashed as
 * something else (`JSON.stringify` writes a RegExp or a Map as `{}`).
 */
import { describe, expect, test } from "vitest";
import * as Result from "effect/Result";

import {
  encodeSpecValue,
  specHashOf,
  specRefusalText,
  vocab as v,
  type SpecField,
  type SpecIO,
  type SpecRefusal,
} from "./spec-encode.js";
import { KEY_DIR, refusalAt, SPEC_ROOT } from "./spec-field.js";

const NO_DIRS: SpecIO = {
  dirHash: (p) => {
    throw new Error(`no directory expected, got ${p}`);
  },
  copyHash: () => {
    throw new Error("no copied directory expected");
  },
  workspaceHash: () => {
    throw new Error("no workspace expected");
  },
};

const DATA = v.struct({ settings: v.optional(v.data()) });

/** Throws `why`; for a `Result.match` branch that must not be taken. */
const fail = (why: string): never => {
  throw new Error(why);
};

/** The refusal, or a failure when the value encoded. */
const refusal = (field: SpecField, value: unknown, io = NO_DIRS): SpecRefusal =>
  Result.match(encodeSpecValue(field, value, io), {
    onSuccess: (j) => fail(`expected a refusal, got ${JSON.stringify(j)}`),
    onFailure: (r) => r,
  });

/** The path a refusal names. */
const refusedAt = (field: SpecField, value: unknown, io = NO_DIRS): string =>
  refusal(field, value, io).path;

/** The hash, or a failure naming the refusal. */
const hash = (field: SpecField, value: unknown, io = NO_DIRS): string =>
  Result.match(specHashOf(field, value, io), {
    onSuccess: (h): string => h,
    onFailure: (r) => fail(specRefusalText(r)),
  });

/** The encoded value, or a failure naming the refusal. */
const encoded = (field: SpecField, value: unknown, io = NO_DIRS): unknown =>
  Result.match(encodeSpecValue(field, value, io), {
    onSuccess: (j): unknown => j,
    onFailure: (r) => fail(specRefusalText(r)),
  });

/** A check-shaped value, as `src/check.ts` builds one. */
const skillCheck = (id: string) => ({
  kind: "skill",
  eval: () => ({ verdict: "pass" }),
  toJSON: () => ({ kind: "skill", id }),
});

describe("refuses what it cannot encode, naming the path", () => {
  test.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])("%s", (_label, n) => {
    // Guards: JSON writes NaN and ±Infinity as null, so 0/0 and 1/0 would hash alike.
    expect(refusedAt(DATA, { settings: { limit: n } })).toBe(
      "spec.settings.limit",
    );
  });

  test("a cycle", () => {
    const loop: Record<string, unknown> = { a: 1 };
    loop.self = loop;
    // Guards: a cyclic value must be refused, never walked forever or cut silently.
    expect(refusedAt(DATA, { settings: loop })).toBe("spec.settings.self");
  });

  test("a function where data is declared", () => {
    expect(refusedAt(DATA, { settings: { onRun: () => 1 } })).toBe(
      "spec.settings.onRun",
    );
  });

  test.each([
    ["Map", new Map([["a", 1]])],
    ["Set", new Set([1])],
    ["Date", new Date(0)],
    [
      "Point",
      new (class Point {
        x = 1;
      })(),
    ],
  ])("a %s instance", (name, value) => {
    // Guards: a class instance JSON writes as `{}` (or as a moving clock) is refused by its class name.
    const r = refusal(DATA, { settings: { x: value } });
    expect(r.path).toBe("spec.settings.x");
    expect(r.why).toContain(name);
  });

  test.each([
    ["a bigint", 1n],
    ["a symbol", Symbol("s")],
  ])("%s", (_label, value) => {
    expect(refusedAt(DATA, { settings: { x: value } })).toBe("spec.settings.x");
  });
});

describe("refuses a value the declaration does not allow, naming the path", () => {
  test("a list with a hole or an undefined item", () => {
    const holed = [1, , 3]; // eslint-disable-line no-sparse-arrays
    expect(refusedAt(DATA, { settings: { xs: holed } })).toBe(
      "spec.settings.xs[1]",
    );
    expect(refusedAt(DATA, { settings: { xs: [1, undefined] } })).toBe(
      "spec.settings.xs[1]",
    );
  });

  test("a key the declaration does not name", () => {
    // Guards: a value nobody declared could move the result unseen, so it is refused, not dropped.
    expect(refusedAt(v.struct({ a: v.text() }), { a: "x", b: 1 })).toBe(
      "spec.b",
    );
  });

  test("a wrong scalar, and a required field left out", () => {
    expect(refusedAt(v.struct({ a: v.text() }), { a: 1 })).toBe("spec.a");
    expect(refusedAt(v.struct({ a: v.text() }), {})).toBe("spec.a");
    expect(refusedAt(v.struct({ n: v.number() }), { n: Number.NaN })).toBe(
      "spec.n",
    );
  });

  test("a key that is not an identifier is quoted in the path", () => {
    const f = v.struct({ fixture: v.record(v.text()) });
    expect(refusedAt(f, { fixture: { "a b.txt": 1 } })).toBe(
      'spec.fixture["a b.txt"]',
    );
  });
});

describe("refuses a check or a directory it cannot read, naming the path", () => {
  test("a check whose toJSON throws", () => {
    const f = v.struct({ fired: v.check() });
    const broken = {
      eval: () => ({}),
      toJSON: () => {
        throw new Error("boom");
      },
    };
    expect(refusedAt(f, { fired: broken })).toBe("spec.fired");
  });

  test("a function where a check is declared", () => {
    expect(refusedAt(v.struct({ c: v.check() }), { c: () => true })).toBe(
      "spec.c",
    );
  });

  test("a directory that cannot be hashed", () => {
    const io: SpecIO = {
      ...NO_DIRS,
      dirHash: () => {
        throw new Error("ENOENT: no such directory");
      },
    };
    expect(refusedAt(v.struct({ d: v.dir() }), { d: "nope" }, io)).toBe(
      "spec.d",
    );
  });
});

describe("encodes each value so two different values never hash alike", () => {
  test("a RegExp by source and flags, never as {}", () => {
    const f = v.struct({ m: v.data() });
    expect(encoded(f, { m: /^a/i })).toEqual({ m: { $regexp: ["^a", "i"] } });
    // Guards: two RegExps differing only in flags are two specs.
    expect(hash(f, { m: /^a/i })).not.toBe(hash(f, { m: /^a/ }));
    expect(hash(f, { m: /^a/ })).not.toBe(hash(f, { m: {} }));
  });

  test("a check by its toJSON, so its arguments are in the hash", () => {
    const f = v.struct({ fired: v.check() });
    expect(encoded(f, { fired: skillCheck("x:a") })).toEqual({
      fired: { kind: "skill", id: "x:a" },
    });
    // Guards: `fired: check.skill("x:a")` → `check.skill("x:b")` moves the hash (#1238 class).
    expect(hash(f, { fired: skillCheck("x:a") })).not.toBe(
      hash(f, { fired: skillCheck("x:b") }),
    );
  });

  test("a predicate is code: a function and a check are two specs", () => {
    const f = v.struct({ fired: v.predicate() });
    expect(hash(f, { fired: () => true })).toBe(
      hash(f, { fired: () => false }),
    );
    expect(hash(f, { fired: () => true })).not.toBe(
      hash(f, { fired: skillCheck("x:a") }),
    );
  });

  test("a directory by the hash its port gives", () => {
    const f = v.struct({ plugin: v.dir() });
    const io = (h: string): SpecIO => ({ ...NO_DIRS, dirHash: () => h });
    expect(encoded(f, { plugin: "./p" }, io("abc"))).toEqual({
      plugin: { $dir: "abc" },
    });
    // Guards: the directory's content, not its path, is the input.
    expect(hash(f, { plugin: "./p" }, io("abc"))).toBe(
      hash(f, { plugin: "/elsewhere/p" }, io("abc")),
    );
    expect(hash(f, { plugin: "./p" }, io("abc"))).not.toBe(
      hash(f, { plugin: "./p" }, io("abd")),
    );
  });
});

describe("a key of the caller's own never reads as a tag the encoder writes", () => {
  test("a plain object spelled like a tag the encoder writes is not that tag", () => {
    const f = v.struct({ m: v.data() });
    const io: SpecIO = { ...NO_DIRS, dirHash: () => "abc" };
    // Guards: a caller's `{ $regexp: [...] }` is data, never the RegExp it spells.
    expect(hash(f, { m: { $regexp: ["^a", "i"] } })).not.toBe(
      hash(f, { m: /^a/i }),
    );
    // Guards: nor a directory or a function, each of which the encoder writes as one `$` key.
    expect(
      hash(v.struct({ m: v.data() }), { m: { $dir: "abc" } }, io),
    ).not.toBe(hash(v.struct({ m: v.dir() }), { m: "./p" }, io));
    expect(hash(f, { m: { $code: "function" } })).not.toBe(
      hash(v.struct({ m: v.code() }), { m: () => 1 }),
    );
    // Guards: the escape is one-to-one, so `$x` and `$$x` stay two values.
    expect(hash(f, { m: { $x: 1 } })).not.toBe(hash(f, { m: { $$x: 1 } }));
  });
});

describe("a piece's key", () => {
  const key = v.struct({ k: v.keyData() });
  const marked = (path: string) => ({ k: { opts: [{ [KEY_DIR]: path }] } });

  test("reads a marked directory by its content, as a dir field reads one", () => {
    const io = (h: string): SpecIO => ({ ...NO_DIRS, dirHash: () => h });
    // Guards (P1): one plugin in two checkouts keys one lock.
    expect(hash(key, marked("/home/alice/p"), io("same"))).toBe(
      hash(key, marked("/home/runner/p"), io("same")),
    );
    // Guards: other content is another lock.
    expect(hash(key, marked("/p"), io("one"))).not.toBe(
      hash(key, marked("/p"), io("two")),
    );
    // Guards: the encoding is the dir field's, so the two agree on one directory.
    expect(encoded(key, { k: { [KEY_DIR]: "/p" } }, io("h"))).toEqual(
      encoded(v.struct({ k: v.dir() }), { k: "/p" }, io("h")),
    );
  });

  test("is plain data where nothing is marked, and refuses a marker with no path", () => {
    // Guards: a key with no marker hashes as data does, so no recorded lock moves.
    expect(hash(key, { k: { a: [1, "x"] } })).toBe(
      hash(v.struct({ k: v.data() }), { k: { a: [1, "x"] } }),
    );
    // Guards: a marker beside another field is data, never a directory.
    expect(() => hash(key, { k: { [KEY_DIR]: "/p", b: 1 } })).not.toThrow();
    // Guards: a marker that names no path is refused at its path.
    expect(refusedAt(key, { k: { [KEY_DIR]: 5 } })).toBe(
      `spec.k["${KEY_DIR}"]`,
    );
  });
});

describe("encodes a declared value by what it is, not by its form", () => {
  test("an adapter by its name", () => {
    const f = v.struct({ adapter: v.optional(v.harness()) });
    expect(encoded(f, { adapter: { name: "x", run: () => 1 } })).toEqual({
      adapter: "x",
    });
  });

  test("lists keep their order; object keys do not matter", () => {
    const f = v.struct({ prompts: v.list(v.text()), s: v.data() });
    expect(hash(f, { prompts: ["a", "b"], s: {} })).not.toBe(
      hash(f, { prompts: ["b", "a"], s: {} }),
    );
    expect(hash(f, { s: { x: 1, y: 2 }, prompts: [] })).toBe(
      hash(f, { prompts: [], s: { y: 2, x: 1 } }),
    );
  });

  test("an absent optional leaves no key, an omitted field never counts", () => {
    const before = v.struct({ a: v.text() });
    const after = v.struct({ a: v.text(), b: v.optional(v.text()) });
    // Guards: declaring a new optional field moves no hash of a spec that does not set it.
    expect(hash(before, { a: "x" })).toBe(hash(after, { a: "x" }));
    const knobbed = v.struct({ a: v.text(), trials: v.omit("knob") });
    expect(hash(knobbed, { a: "x", trials: 1 })).toBe(
      hash(knobbed, { a: "x", trials: 20 }),
    );
  });

  test("a null-prototype object is plain data", () => {
    const bag: unknown = Object.setPrototypeOf({ k: 1 }, null);
    expect(encoded(DATA, { settings: bag })).toEqual({ settings: { k: 1 } });
  });
});

describe("determinism", () => {
  test("a value that reads differently twice is refused, naming its path", () => {
    let n = 0;
    const spec = {
      get settings() {
        n += 1;
        return { stamp: n };
      },
    };
    // Guards: a getter, a clock or a random value could never match its lock.
    expect(refusedAt(DATA, spec)).toBe("spec.settings.stamp");
  });

  test("the same spec hashes the same, and the hash is short hex", () => {
    const f = v.struct({ a: v.text(), xs: v.list(v.data()) });
    const spec = { a: "x", xs: [1, "two", null, { y: true }] };
    expect(hash(f, spec)).toBe(hash(f, structuredClone(spec)));
    expect(hash(f, spec)).toHaveLength(16);
  });
});

describe("refusalAt", () => {
  test("names a refusal from another root, keeping the rest of its path", () => {
    const r = refusal(v.list(v.data()), [{ x: Number.NaN }]);
    // Guards: the encoder's root is SPEC_ROOT, so refusalAt cuts exactly it.
    expect(r.path.startsWith(SPEC_ROOT)).toBe(true);
    expect(refusalAt(r, "cases").path).toBe("cases[0].x");
  });
});
