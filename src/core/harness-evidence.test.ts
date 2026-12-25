/**
 * What a repository's own files say about its harness (#1025): the table of
 * repositories the plan and its two refutations named, each judged against the
 * registered adapters through an in-memory filesystem. Paths are read off each
 * adapter's layout, so the table holds no harness name; the CLAUDE.md and
 * AGENTS.md readers stand for "the two registered harnesses".
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { dirname } from "node:path";

import { ADAPTERS, adapterForInstructionFile } from "../adapter-registry.js";
import type { HarnessAdapter } from "./adapter.js";
import {
  harnessEvidence,
  ownsPath,
  type EvidenceReader,
  type HarnessEvidence,
} from "./harness-evidence.js";
import {
  committedSettings,
  projectFolder,
} from "../testing/layout-files.test-support.js";
import type { PluginLayout } from "./layout.js";

/** The registered harness that reads `file` as its instruction file. */
function harnessOf(file: string): HarnessAdapter {
  const adapter = adapterForInstructionFile(file);
  assert.ok(adapter, `a registered harness reads ${file}`);
  return adapter;
}

const mdReader = harnessOf("CLAUDE.md");
const agentsReader = harnessOf("AGENTS.md");

/** A layout path the test needs; fails when the layout does not declare it. */
function declared(path: string | undefined, what: string): string {
  assert.ok(path, `the layout declares ${what}`);
  return path;
}

const md = {
  manifest: declared(mdReader.layout.manifests.at(0)?.path, "a manifest"),
  settings: declared(committedSettings(mdReader.layout).path, "settings"),
  marketplace: declared(mdReader.layout.marketplaces?.[0], "a marketplace"),
};
/** A file in the CLAUDE.md reader's own dot-directory. */
const inMdDir = (rel: string): string => `${dirname(md.settings)}/${rel}`;
const agents = {
  settings: committedSettings(agentsReader.layout).path,
  skill: `${projectFolder(agentsReader.layout, "skill")}/foo/SKILL.md`,
};

/** An in-memory repository holding exactly `files` (a directory exists when a file is under it). */
function repo(...files: string[]): EvidenceReader {
  const under = (dir: string) => (f: string) => f.startsWith(`${dir}/`);
  return {
    exists: (rel) => files.includes(rel) || files.some(under(rel)),
    listFiles: (dir) =>
      [...files.filter(under(dir))].sort((a, b) => a.localeCompare(b)),
  };
}

const evidence = (...files: string[]): HarnessEvidence =>
  harnessEvidence<HarnessAdapter>(ADAPTERS, repo(...files));

test("no path has two owners: every registered harness owns something, and nothing another owns", () => {
  for (const { layout } of ADAPTERS) {
    const paths = [...layout.owns.files, ...layout.owns.dirs];
    assert.ok(paths.length > 0, `${layout.name} owns something`);
    for (const path of paths)
      // Guards: two harnesses each calling one file theirs, so either could take the repository.
      assert.deepEqual(
        ADAPTERS.filter((a) => ownsPath(a.layout, path)).map((a) => a.name),
        [layout.name],
        path,
      );
  }
});

test("a harness registered later that also reads CLAUDE.md changes no answer", () => {
  const late: HarnessAdapter = {
    ...mdReader,
    name: "late",
    claims: () => true,
    layout: {
      ...mdReader.layout,
      name: "late",
      owns: { files: [], dirs: [".late"] },
    },
  };
  for (const files of [["CLAUDE.md"], [md.settings], [agents.settings]]) {
    const longer = harnessEvidence([...ADAPTERS, late], repo(...files));
    // Guards: a new registration making a repository that worked "cannot tell".
    assert.equal(winner(longer), winner(evidence(...files)), files.join());
  }
});

/** The one harness the evidence names; fails unless it is exactly one with own files. */
function winner(ev: HarnessEvidence): HarnessAdapter | undefined {
  assert.equal(ev.kind, "own");
  const found = ev.kind === "own" ? ev.found : [];
  assert.equal(found.length, 1);
  return found.at(0)?.adapter;
}

test("a plugin manifest, a settings file, a marketplace listing are each own evidence", () => {
  for (const file of [md.manifest, md.settings, md.marketplace])
    assert.equal(winner(evidence(file)), mdReader, file);
  assert.equal(winner(evidence(agents.settings)), agentsReader);
});

test("a file under a harness's dot-directory is own evidence — a skill with no settings counts (v1 R#3)", () => {
  const ev = evidence(inMdDir("skills/x/SKILL.md"));
  assert.equal(winner(ev), mdReader);
  assert.equal(winner(evidence(agents.settings, "AGENTS.md")), agentsReader);
});

test("an empty dot-directory is not evidence (v2 P2)", () => {
  const reader: EvidenceReader = {
    exists: (rel) => rel === dirname(md.settings),
    listFiles: () => [],
  };
  assert.deepEqual(harnessEvidence<HarnessAdapter>(ADAPTERS, reader), {
    kind: "none",
  });
});

test("an AGENTS.md-only repo is shared-only: a cross-tool file never decides", () => {
  const ev = evidence("AGENTS.md");
  // Guards: the shared instruction file alone never names a harness (#1025).
  assert.equal(ev.kind, "shared-only");
  assert.ok(ev.kind === "shared-only" && ev.candidates.includes(agentsReader));
  assert.deepEqual(ev.kind === "shared-only" && ev.paths, ["AGENTS.md"]);
});

test("a file nobody owns decides nothing, however many read it", () => {
  const ev = evidence(".mcp.json");
  assert.equal(ev.kind, "shared-only");
  assert.ok(ev.kind === "shared-only" && ev.candidates.length > 1);
});

test("CLAUDE.md + AGENTS.md, and a marketplace + AGENTS.md, are the CLAUDE.md harness alone", () => {
  for (const files of [
    ["CLAUDE.md", "AGENTS.md"],
    [md.marketplace, "AGENTS.md"],
  ]) {
    const ev = evidence(...files);
    assert.equal(winner(ev), mdReader, files.join(" + "));
  }
});

test("generic plugin-root dirs are never evidence: AGENTS.md + commands/ + hooks/ stays shared-only (v2 R#1)", () => {
  const ev = evidence("AGENTS.md", "commands/deploy.md", "hooks/hooks.json");
  // Guards: a directory any harness's repo may have does not make it the CLAUDE.md harness's repo.
  assert.equal(ev.kind, "shared-only");
});

test("own files of several harnesses name all of them in registry order, each with its strength", () => {
  for (const other of ["CLAUDE.md", inMdDir("settings.local.json")]) {
    const ev = evidence(agents.settings, other);
    const found = ev.kind === "own" ? ev.found : [];
    // Guards: a harness with a stronger file drops, or goes before, one registered earlier (#1438).
    assert.deepEqual(
      found.map((f) => [f.adapter, f.path, f.strength]),
      [
        [mdReader, other, 1],
        [agentsReader, agents.settings, 3],
      ],
    );
  }
});

test("skills in the folder many tools read, with .mcp.json and AGENTS.md, name no harness", () => {
  for (const files of [
    [agents.skill],
    [agents.skill, ".mcp.json", "AGENTS.md"],
  ]) {
    const ev = evidence(...files);
    // Guards: a repository of a tool testbud does not know graded as the one that shares its skill folder.
    assert.equal(ev.kind, "shared-only", files.join(" + "));
  }
  assert.equal(winner(evidence("CLAUDE.md", agents.skill)), mdReader);
});

test("an empty repository has no evidence", () => {
  assert.deepEqual(evidence(), { kind: "none" });
});

test("without a directory reader only the files a layout names count", () => {
  const files = [inMdDir("skills/x/SKILL.md")];
  const ev = harnessEvidence<HarnessAdapter>(ADAPTERS, {
    exists: (rel) => files.includes(rel),
  });
  assert.deepEqual(ev, { kind: "none" });
});

test("every file of a layout's lists is evidence, and an empty layout has none", () => {
  const { codec } = committedSettings(agentsReader.layout);
  const layout: PluginLayout = {
    ...agentsReader.layout,
    owns: { files: ["a.json", "b.json", "m.json", "l.json"], dirs: [] },
    settings: {
      repo: [
        { path: "a.json", codec },
        { path: "b.json", codec },
      ],
    },
    manifests: [{ path: "m.json", codec }],
    marketplaces: ["l.json"],
  };
  const of = (l: PluginLayout, file: string) =>
    harnessEvidence<HarnessAdapter>([{ ...agentsReader, layout: l }], {
      exists: (rel) => rel === file,
    }).kind;
  for (const file of ["a.json", "b.json", "m.json", "l.json"])
    // Guards: a repository that only has the second file of a list "cannot tell".
    assert.equal(of(layout, file), "own", file);
  const none: PluginLayout = {
    ...layout,
    owns: { files: [], dirs: [] },
    settings: undefined,
    manifests: [],
    marketplaces: undefined,
  };
  assert.notEqual(of(none, "a.json"), "own");
});
