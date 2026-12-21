/**
 * The add-only gate's open-union rule (`api-open.ts`), judged through
 * `breakingChanges` the way CI runs it: what a union listed in the base's
 * `api-surface/open.json` may gain in a minor release, and what still breaks
 * a reader who kept a `default` branch.
 */
import { describe, it, expect } from "vitest";
import {
  breakingChanges,
  openRegistryProblems,
  type Finding,
} from "./api-breaking.ts";
import type { OpenRegistry } from "./api-open.ts";

const report = (code: string): string =>
  `## API Report File for "x"\n\n\`\`\`ts\n\n${code}\n\n\`\`\`\n`;

const LISTED: OpenRegistry = { "x.api.md": ["L"] };

const diff = (
  base: string,
  head: string,
  open = { base: LISTED, head: LISTED },
): Finding[] =>
  breakingChanges(
    new Map([["x.api.md", report(base)]]),
    new Map([["x.api.md", report(head)]]),
    open,
  );

const kinds = (fs: readonly Finding[]): string[] =>
  fs.map((f) => `${f.name}:${f.reason.kind}`);

const alias = (body: string): string => `// @public\nexport type L = ${body};`;

const LOSS_ARMS =
  '{ readonly kind: "exited"; readonly code: number } | { readonly kind: "timed-out" }';
const LOSS = alias(LOSS_ARMS);
const grown = (arm: string): string => alias(`${LOSS_ARMS} | ${arm}`);

/** Arms that share `id`, tagged by `kind`. */
const SHARED_ARMS =
  '{ readonly kind: "a"; readonly id: string } | { readonly kind: "b"; readonly id: string }';
const SHARED = alias(SHARED_ARMS);

describe("open unions: what still fails", () => {
  it("fails an arm added to a union the base does not list", () => {
    // Guards: a closed union stays closed, whatever the head's list says.
    const head = grown('{ readonly kind: "signal" }');
    const none = { base: {}, head: {} };
    expect(kinds(diff(LOSS, head, none))).toEqual(["L:changed"]);
  });

  it("fails opening a union and growing it in one change", () => {
    // Guards: the list is read from the base, so a pull request cannot
    // launder a new arm by listing the union in the same change.
    const head = grown('{ readonly kind: "signal" }');
    const opening = { base: {}, head: LISTED };
    expect(kinds(diff(LOSS, head, opening))).toEqual(["L:opened", "L:changed"]);
  });

  it("reports listing a stable union as opened, even with no arm added", () => {
    // Guards: opening withdraws exhaustiveness from every reader: a "!" title.
    expect(kinds(diff(LOSS, LOSS, { base: {}, head: LISTED }))).toEqual([
      "L:opened",
    ]);
  });

  it("fails an arm removed from an open union, and an arm changed", () => {
    // Guards: the list promises new arms, never that old ones go or change.
    const lost = alias('{ readonly kind: "exited"; readonly code: number }');
    const changed = alias(
      '{ readonly kind: "exited"; readonly code: string } | { readonly kind: "timed-out" }',
    );
    expect(kinds(diff(LOSS, lost))).toEqual(["L:changed"]);
    expect(kinds(diff(LOSS, changed))).toEqual(["L:changed"]);
  });

  it("fails an added arm that is not a new tag: a reused tag, no tag, undefined, a string", () => {
    // Guards: each of these turns a reader's `default` branch into an error
    // or a silent misroute.
    for (const arm of [
      '{ readonly kind: "exited"; readonly code: 2 }',
      "{ readonly reason: string }",
      "undefined",
      "string",
    ])
      expect(kinds(diff(LOSS, grown(arm)))).toEqual(["L:changed"]);
  });

  it("fails a new tag of another literal kind: number, null, boolean", () => {
    // Guards: `switch (x.kind)` over strings never expects a number.
    for (const tag of ["1", "null", "true"])
      expect(kinds(diff(LOSS, grown(`{ readonly kind: ${tag} }`)))).toEqual([
        "L:changed",
      ]);
  });

  it("fails a new arm that drops or retypes a property every base arm has", () => {
    // Guards: `x.id` was a string on every arm; a reader still reads it.
    for (const arm of [
      '{ readonly kind: "c" }',
      '{ readonly kind: "c"; readonly id: number }',
      '{ readonly kind: "c"; readonly id?: string }',
    ])
      expect(kinds(diff(SHARED, alias(`${SHARED_ARMS} | ${arm}`)))).toEqual([
        "L:changed",
      ]);
  });

  it("fails a tag whose value a union-typed tag already covers", () => {
    // Guards: `reason: "x" | "y"` uses both literals; a new arm reusing one
    // is no new tag.
    const arms =
      '{ readonly reason: "x" | "y"; readonly n: number } | { readonly reason: "z" }';
    const head = alias(`${arms} | { readonly reason: "y" }`);
    expect(kinds(diff(alias(arms), head))).toEqual(["L:changed"]);
    expect(
      diff(alias(arms), alias(`${arms} | { readonly reason: "w" }`)),
    ).toEqual([]);
  });

  it("fails a literal union gaining a literal of another kind, or a repeat in another quote", () => {
    // Guards: a literal is compared by value, so `'a'` repeats `"a"`.
    const base = alias('"a" | "b"');
    expect(kinds(diff(base, alias('"a" | "b" | 1')))).toEqual(["L:changed"]);
    expect(kinds(diff(base, alias(`"a" | "b" | 'a'`)))).toEqual(["L:changed"]);
  });
});

describe("open unions: what passes", () => {
  it("passes a new-tag arm appended to an open union, or inserted mid-list", () => {
    // Guards: the promise the list makes, in either position.
    expect(
      diff(LOSS, grown('{ readonly kind: "signal"; readonly signal: string }')),
    ).toEqual([]);
    const mid = alias(
      '{ readonly kind: "exited"; readonly code: number } | { readonly kind: "new" } | { readonly kind: "timed-out" }',
    );
    expect(diff(LOSS, mid)).toEqual([]);
  });

  it("passes a new arm judged by the property that tells arms apart, keeping a shared one", () => {
    // Guards: `kind` is the same in every base arm, so `inherit` is the tag;
    // `kind` is then a shared property the new arm must keep compatible.
    const env = (extra: string) =>
      alias(
        `{ readonly kind: "local"; readonly inherit: "none" } | { readonly kind: "local"; readonly inherit: "all" }${extra}`,
      );
    expect(
      diff(
        env(""),
        env(' | { readonly kind: "local"; readonly inherit: "image" }'),
      ),
    ).toEqual([]);
    expect(
      kinds(
        diff(
          env(""),
          env(' | { readonly kind: "docker"; readonly inherit: "image" }'),
        ),
      ),
    ).toEqual(["L:changed"]);
    expect(
      kinds(
        diff(
          env(""),
          env(' | { readonly kind: "local"; readonly inherit: "none" }'),
        ),
      ),
    ).toEqual(["L:changed"]);
  });

  it("passes a new arm that keeps the shared property", () => {
    // Guards: the shared-property rule is not a ban on new arms.
    const head = alias(
      `${SHARED_ARMS} | { readonly kind: "c"; readonly id: string; readonly extra: 1 }`,
    );
    expect(diff(SHARED, head)).toEqual([]);
  });

  it("passes a new literal of the same kind, and a reorder whose arms only grew optionally", () => {
    // Guards: arm matching is a bipartite matching, not greedy: the first base
    // arm must not steal the head arm that only the second one fits.
    expect(diff(alias('"a" | "b"'), alias('"b" | "c" | "a"'))).toEqual([]);
    const base = alias(
      '{ readonly kind: "a" } | { readonly kind: "a"; readonly b?: 2 }',
    );
    const head = alias(
      '{ readonly kind: "a"; readonly b?: 2 } | { readonly kind: "a" }',
    );
    expect(diff(base, head)).toEqual([]);
  });

  it("passes a listed name dropped from the list, and a name listed when it is new", () => {
    // Guards: closing a union gives readers exhaustiveness back, and a type no
    // reader had yet has no exhaustiveness to lose.
    expect(diff(LOSS, LOSS, { base: LISTED, head: {} })).toEqual([]);
    const fresh = breakingChanges(
      new Map([["x.api.md", report("")]]),
      new Map([["x.api.md", report(LOSS)]]),
      { base: {}, head: LISTED },
    );
    expect(fresh).toEqual([]);
  });
});

const FUTURE =
  '{ readonly kind: "~future"; readonly "~unconstructible": never }';
const FUTURE_LITERAL = '("~future" & { readonly "~unconstructible": never })';
/** Two local environments and the sentinel: the shape of an open `env`. */
const ENV_ARMS =
  '{ readonly kind: "local"; readonly inherit: "none" } | { readonly kind: "local"; readonly inherit: "all"; readonly reason: string }';
const ENV = alias(`${ENV_ARMS} | ${FUTURE}`);
const envWith = (arm: string): string =>
  alias(`${ENV_ARMS} | ${arm} | ${FUTURE}`);

describe("open unions under the ~future sentinel", () => {
  it("passes an arm that carries only a fresh value of the sentinel's tag", () => {
    // Guards: a new kind need not carry a property only the old kinds have
    // (a container environment has no `inherit`), since every reader that
    // compiles already has a `default` branch.
    expect(
      diff(ENV, envWith('{ readonly kind: "docker"; readonly image: string }')),
    ).toEqual([]);
    expect(
      diff(ENV, alias(`${FUTURE} | ${ENV_ARMS} | { readonly kind: "vm" }`)),
    ).toEqual([]);
  });

  it("passes the same for a `state` tag and for a union of strings", () => {
    const state = (extra: string) =>
      alias(
        `{ readonly state: "a" } | ${extra}{ readonly state: "~future"; readonly "~unconstructible": never }`,
      );
    expect(
      diff(state(""), state('{ readonly state: "b"; readonly n: number } | ')),
    ).toEqual([]);
    const lits = (extra: string) =>
      alias(`"a" | "b" | ${extra}${FUTURE_LITERAL}`);
    expect(diff(lits(""), lits('"c" | '))).toEqual([]);
  });

  it("fails an added arm whose tag is reused, missing, optional, not a string, or ~future", () => {
    // Guards: under the sentinel the tag is the one fact judged; each of these
    // lets a reader's narrowing on it pick the wrong arm.
    for (const arm of [
      '{ readonly kind: "local"; readonly x: 1 }',
      "{ readonly image: string }",
      '{ readonly kind?: "docker" }',
      "{ readonly kind: 1 }",
      '{ readonly kind: "~future" }',
      "string",
    ])
      expect(kinds(diff(ENV, envWith(arm))), arm).toEqual(["L:changed"]);
    const lits = (extra: string) => alias(`"a" | ${extra}${FUTURE_LITERAL}`);
    expect(kinds(diff(lits(""), lits('"a" | ')))).toEqual(["L:changed"]);
    expect(kinds(diff(lits(""), lits("1 | ")))).toEqual(["L:changed"]);
  });

  it("fails a head that drops the sentinel, and a base arm changed beside it", () => {
    // Guards: the sentinel is what keeps every reader's `default`; losing it,
    // or retyping a kind readers already handle, is a change.
    expect(kinds(diff(ENV, alias(ENV_ARMS)))).toEqual(["L:changed"]);
    const retyped = alias(
      `{ readonly kind: "local"; readonly inherit: "none" } | { readonly kind: "local"; readonly inherit: "all"; readonly reason: number } | ${FUTURE}`,
    );
    expect(kinds(diff(ENV, retyped))).toEqual(["L:changed"]);
  });

  it("fails an arm that only looks like a sentinel", () => {
    // Guards: an arm a reader can build is no sentinel, so the base is judged
    // by the stricter rule and a tag-only arm fails it.
    const fake = (extra: string) =>
      alias(
        `${ENV_ARMS} | ${extra}{ readonly kind: "~future"; readonly "~unconstructible"?: never }`,
      );
    expect(
      kinds(diff(fake(""), fake('{ readonly kind: "docker" } | '))),
    ).toEqual(["L:changed"]);
  });
});

describe("openRegistryProblems", () => {
  const head = new Map([
    [
      "x.api.md",
      report(
        `${ENV}\n\n// @public\nexport type S = "a" | ${FUTURE_LITERAL};\n\n// @public\nexport type N = ${LOSS_ARMS};\n\n// @public\nexport interface I { readonly a: 1 }`,
      ),
    ],
  ]);

  it("is silent when every listed name is a stable type alias with the sentinel", () => {
    expect(openRegistryProblems(head, { "x.api.md": ["L", "S"] })).toEqual([]);
  });

  it("refuses a listed alias with no ~future arm, naming the arm to add", () => {
    // Guards: without the sentinel, a reader's exhaustive switch compiles
    // today and breaks on the release that adds a kind.
    const [problem, ...rest] = openRegistryProblems(head, {
      "x.api.md": ["N"],
    });
    expect(rest).toEqual([]);
    expect(problem).toContain("~future");
  });

  it("refuses a listed name that is missing, an interface, or in no report", () => {
    // Guards: a list entry the gate cannot check would promise unchecked growth.
    expect(openRegistryProblems(head, { "x.api.md": ["Nope"] })).toHaveLength(
      1,
    );
    expect(openRegistryProblems(head, { "x.api.md": ["I"] })).toHaveLength(1);
    expect(openRegistryProblems(head, { "y.api.md": ["L"] })).toHaveLength(1);
  });
});
