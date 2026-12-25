import { afterEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  ADAPTERS,
  adapterForInstructionFile,
  everyReader,
  harnessOfUnnamedHookLine,
  normalizeHarnessName,
  normalizeHarnessList,
  resolveHarnessSelection,
  type HarnessSelection,
  type NeedsChoice,
  type SelectedHarness,
} from "./adapter-registry.js";
import { makeTmpDir, cleanupTmpDir } from "./core/test-utils.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { PluginLayout } from "./core/layout.js";
import { settingsTarget } from "./core/layout-lists.js";
import { THREE, readerOf, thirdHarness } from "./third-harness.test-support.js";

const mdReader = readerOf("CLAUDE.md");
const agentsReader = readerOf("AGENTS.md");

/** The path of a file the layout declares; the fixture needs it to exist. */
const pathOf = (file: { readonly path: string } | undefined): string =>
  file?.path ?? assert.fail("the layout declares no such file");

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

/** A repository holding `files`. */
function repo(files: Readonly<Record<string, string>> = {}): string {
  const dir = makeTmpDir("registry");
  dirs.push(dir);
  Object.entries(files).forEach(([rel, text]) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  });
  return dir;
}

/** The harnesses a selection holds; fails the test on `needs-choice`. */
function chosenOf(sel: HarnessSelection): readonly SelectedHarness[] {
  assert.equal(sel.kind, "chosen");
  return sel.kind === "chosen" ? sel.harnesses : [];
}

const adaptersOf = (sel: HarnessSelection): readonly HarnessAdapter[] =>
  chosenOf(sel).map((h) => h.adapter);

/** Narrow a selection to `needs-choice` (asserts the discriminant). */
function needsChoiceOf(sel: HarnessSelection): NeedsChoice {
  assert.equal(sel.kind, "needs-choice");
  if (sel.kind !== "needs-choice") throw new Error("unreachable");
  return sel;
}

/** A `.testbudrc.json#harnesses` record with a key per harness, in this order. */
const declaring = (
  ...harnesses: readonly HarnessAdapter[]
): Readonly<Record<string, object>> =>
  Object.fromEntries(harnesses.map((h) => [h.name, {}]));

describe("harness names", () => {
  test("normalizeHarnessName lowercases, trims, and aliases claude → claude-code", () => {
    assert.equal(normalizeHarnessName("claude"), "claude-code");
    assert.equal(normalizeHarnessName("  Claude "), "claude-code");
    assert.equal(normalizeHarnessName("Codex"), "codex");
    assert.equal(normalizeHarnessName("claude-code"), "claude-code");
  });

  test("normalizeHarnessList normalizes string | string[] | undefined", () => {
    const names = ADAPTERS.map((a) => a.name);
    assert.deepEqual(normalizeHarnessList(undefined), []);
    assert.deepEqual(normalizeHarnessList("codex"), ["codex"]);
    assert.deepEqual(normalizeHarnessList(["claude", "codex"]), names);
    assert.deepEqual(normalizeHarnessList(["", "  "]), []);
    // Idempotent — already-canonical input is unchanged (the parse-once guarantee).
    assert.deepEqual(normalizeHarnessList(names), names);
  });

  test("adapterForInstructionFile maps a target filename to its harness", () => {
    assert.equal(adapterForInstructionFile("CLAUDE.md")?.name, "claude-code");
    assert.equal(adapterForInstructionFile("AGENTS.md")?.name, "codex");
    assert.equal(adapterForInstructionFile("DOCS.md"), undefined);
  });
});

describe("a flag names one harness", () => {
  test("over a config that declares another, with the roots declared under it", () => {
    const sel = resolveHarnessSelection({
      root: repo(),
      flag: agentsReader.name,
      declared: {
        [mdReader.name]: { roots: [".ai"] },
        [agentsReader.name]: { roots: ["shared"] },
      },
    });
    // Guards: the flag silently drops a declared root, or takes another harness's.
    assert.deepEqual(chosenOf(sel), [
      { adapter: agentsReader, roots: ["shared"], basis: { kind: "flag" } },
    ]);
  });

  test("by an alias; an unknown one throws, naming the known ones", () => {
    const root = repo();
    const sel = resolveHarnessSelection({ root, flag: "claude" });
    assert.deepEqual(adaptersOf(sel), [mdReader]);
    assert.throws(
      () => resolveHarnessSelection({ root, flag: "nope" }),
      new RegExp(`Unknown harness.*${ADAPTERS.map((a) => a.name).join(", ")}`),
    );
  });
});

describe("a config declares harnesses", () => {
  test("an alias beside the name it stands for is one harness reading both roots", () => {
    const sel = resolveHarnessSelection({
      root: repo(),
      declared: {
        claude: { roots: ["a"] },
        [mdReader.name]: { roots: ["b"] },
      },
    });
    assert.deepEqual(chosenOf(sel), [
      { adapter: mdReader, roots: ["a", "b"], basis: { kind: "config" } },
    ]);
  });

  test("an unknown key throws", () => {
    assert.throws(
      () => resolveHarnessSelection({ root: repo(), declared: { nope: {} } }),
      /Unknown harness/,
    );
  });

  test("an empty record declares nothing — an empty repo needs a choice among every harness", () => {
    const sel = needsChoiceOf(
      resolveHarnessSelection({ root: repo(), declared: {} }),
    );
    // Guards: an empty repo is never silently read as the first registered harness (#1025).
    assert.equal(sel.reason, "none");
    assert.deepEqual(sel.candidates, ADAPTERS);
    assert.deepEqual(sel.paths, []);
  });

  test("it beats the repo's own files, and so does a flag", () => {
    const root = repo({ [pathOf(settingsTarget(mdReader.layout))]: "{}" });
    const byFlag = resolveHarnessSelection({ root, flag: agentsReader.name });
    const byConfig = resolveHarnessSelection({
      root,
      declared: declaring(agentsReader),
    });
    // Guards: precedence flag > config > evidence (#1025).
    assert.deepEqual(
      chosenOf(byFlag).map((h) => [h.adapter, h.basis.kind]),
      [[agentsReader, "flag"]],
    );
    assert.deepEqual(
      chosenOf(byConfig).map((h) => [h.adapter, h.basis.kind]),
      [[agentsReader, "config"]],
    );
  });
});

/** Every order of `xs`. */
const orders = <T>(xs: readonly T[]): readonly (readonly T[])[] =>
  xs.length === 0
    ? [[]]
    : xs.flatMap((x, i) =>
        orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((o) => [x, ...o]),
      );

describe("several harnesses are all of them, in registry order", () => {
  for (const registered of [[mdReader, agentsReader] as const, THREE])
    for (const order of orders(registered))
      test(`${String(registered.length)} registered, declared as ${order.map((a) => a.name).join(", ")}`, () => {
        const sel = resolveHarnessSelection(
          { root: repo(), declared: declaring(...order) },
          registered,
        );
        // Guards: the config's key order decides which harness a command meets first (#1438).
        assert.deepEqual(adaptersOf(sel), registered);
      });

  test("own files of three harnesses, none declared: a stronger file does not reorder or drop one", () => {
    const root = repo({
      "CLAUDE.md": "# rules\n",
      [pathOf(settingsTarget(agentsReader.layout))]: "",
      [pathOf(thirdHarness.layout.manifests[0])]: "{}",
    });
    const chosen = chosenOf(resolveHarnessSelection({ root }, THREE));
    assert.deepEqual(
      chosen.map((h) => h.adapter),
      THREE,
    );
    // Guards: a harness chosen by its files says which file.
    assert.deepEqual(
      chosen.map((h) => h.basis),
      [
        "CLAUDE.md",
        pathOf(settingsTarget(agentsReader.layout)),
        pathOf(thirdHarness.layout.manifests[0]),
      ].map((path) => ({ kind: "evidence", path })),
    );
  });

  test("a flag still names one of three", () => {
    const sel = resolveHarnessSelection(
      {
        root: repo(),
        flag: thirdHarness.name,
        declared: declaring(...THREE),
      },
      THREE,
    );
    assert.deepEqual(adaptersOf(sel), [thirdHarness]);
  });
});

/** A plugin marketplace root as #1011 found it: a listing and one vendored plugin, no root plugin manifest. */
function marketplace(layout: PluginLayout): Readonly<Record<string, string>> {
  const listing = layout.marketplaces?.[0];
  assert.ok(listing);
  return {
    [listing]: JSON.stringify({
      name: "m",
      plugins: [{ name: "team", source: "./plugins/team" }],
    }),
    [`plugins/team/${pathOf(layout.manifests[0])}`]: JSON.stringify({
      name: "team",
    }),
  };
}

describe("the repo's own files", () => {
  test("an AGENTS.md-only repo needs a choice — a shared file never decides (#1025)", () => {
    const root = repo({ "AGENTS.md": "# x\n" });
    const sel = needsChoiceOf(resolveHarnessSelection({ root }));
    // Guards: hook install never fans out to a harness a shared file merely suggests (#1025 P0).
    assert.equal(sel.reason, "shared-only");
    assert.deepEqual(sel.paths, ["AGENTS.md"]);
    assert.deepEqual(sel.candidates, [agentsReader]);
    const ofThree = needsChoiceOf(resolveHarnessSelection({ root }, THREE));
    assert.deepEqual(ofThree.candidates, [agentsReader, thirdHarness]);
  });

  test("a marketplace root with an AGENTS.md is read by the harness whose marketplace it is (#1011)", () => {
    const root = repo({
      ...marketplace(mdReader.layout),
      "AGENTS.md": "# Agents\n",
    });
    // Guards: one cross-tool instruction file must not outrank a plugin-marketplace listing.
    assert.deepEqual(adaptersOf(resolveHarnessSelection({ root })), [mdReader]);
  });

  test("a harness's own config beside another's marketplace listing: both", () => {
    const root = repo({
      ...marketplace(mdReader.layout),
      [pathOf(settingsTarget(agentsReader.layout))]: "",
    });
    assert.deepEqual(adaptersOf(resolveHarnessSelection({ root })), ADAPTERS);
  });

  test("CLAUDE.md beside a different AGENTS.md, or a mirror of it, is the CLAUDE.md harness alone", () => {
    for (const agents of ["# rules\n", "# different\n"]) {
      const root = repo({ "CLAUDE.md": "# rules\n", "AGENTS.md": agents });
      // Guards: only own files count, so the shared AGENTS.md adds no harness (#1025).
      assert.deepEqual(adaptersOf(resolveHarnessSelection({ root })), [
        mdReader,
      ]);
    }
  });

  // BOTH SYMLINK DIRECTIONS: the link is a bridge an AGENTS-first repository adds,
  // so its direction does not say which harness was meant.
  for (const [link, target] of [
    ["AGENTS.md", "CLAUDE.md"],
    ["CLAUDE.md", "AGENTS.md"],
  ] as const)
    test(`a symlink mirror ${link} -> ${target} is the CLAUDE.md harness alone`, () => {
      const root = repo({ [target]: "# shared rules\n" });
      symlinkSync(join(root, target), join(root, link));
      assert.deepEqual(adaptersOf(resolveHarnessSelection({ root })), [
        mdReader,
      ]);
    });
});

describe("a caller that only reads", () => {
  test("gets the chosen harnesses, or every candidate, and never a refusal", () => {
    const root = repo();
    const readers = (sel: HarnessSelection): readonly HarnessAdapter[] =>
      everyReader(sel).map((h) => h.adapter);
    assert.deepEqual(readers(resolveHarnessSelection({ root }, THREE)), THREE);
    assert.deepEqual(
      readers(resolveHarnessSelection({ root, flag: agentsReader.name })),
      [agentsReader],
    );
  });
});

describe("a hook line that names no harness", () => {
  test("always has one: the strongest file's, and still one in an unmarked repo", () => {
    // Guards: a line installed before testbud wrote the harness name stops working.
    assert.equal(harnessOfUnnamedHookLine(repo()), mdReader);
    assert.equal(
      harnessOfUnnamedHookLine(repo({ "AGENTS.md": "# x\n" })),
      agentsReader,
    );
    assert.equal(
      harnessOfUnnamedHookLine(
        repo({
          "CLAUDE.md": "#\n",
          [pathOf(settingsTarget(agentsReader.layout))]: "",
        }),
      ),
      agentsReader,
    );
  });
});
