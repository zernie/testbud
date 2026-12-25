/**
 * A harness that keeps several skills, agents and commands in one JSON file,
 * through every check that reads a surface: the scan, coverage, the merge of two
 * harnesses, the audit report and the conformance kit.
 */
import { Option, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { runAdapterConformance } from "./adapter-conformance.js";
import { buildAuditReport } from "./audit-report.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { applyRules } from "./core/apply-rules.js";
import type { PluginLayout } from "./core/layout.js";
import { mapView } from "./core/map-view.js";
import { defaultSeverities } from "./core/rule.js";
import type {
  FoundSurface,
  SurfaceRecords,
  SurfaceSource,
  SurfaceSources,
} from "./core/surface-source.js";
import { surfaceSha } from "./coverage-artifact.js";
import { coveragePerFile } from "./coverage-per-file.js";
import { excludeSet } from "./exclude.js";
import { ruleResolver } from "./overrides.js";
import { RULES, RULE_GROUPS } from "./rules/index.js";
import { realFilesOf } from "./same-file.js";
import { formatScanReport } from "./scan.js";
import { scanHarnesses } from "./scan-harnesses.js";
import { findUntestedSurfaces } from "./test-coverage.js";
import { scanOne } from "./testing/scan-one.test-support.js";
import { readerOf } from "./third-harness.test-support.js";

const FILE = ".odd/agent.json";

const RowSchema = Schema.Struct({
  about: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  draft: Schema.optional(Schema.Boolean),
  byHand: Schema.optional(Schema.Boolean),
  tools: Schema.optional(Schema.Array(Schema.String)),
  model: Schema.optional(Schema.String),
});
const Rows = Schema.optional(Schema.Record(Schema.String, RowSchema));
const TeamSchema = Schema.Struct({
  skills: Rows,
  agents: Rows,
  commands: Rows,
});
const TeamFile = Schema.fromJsonString(TeamSchema);
type Row = typeof RowSchema.Type;
type Team = typeof TeamSchema.Type;

/** One section of the file; a file that is not one has no entries. */
const rowsOf = (
  text: string,
  section: keyof Team,
): Readonly<Record<string, Row>> =>
  Option.getOrUndefined(Schema.decodeUnknownOption(TeamFile)(text))?.[
    section
  ] ?? {};

const recordOf = (id: string, row: Row | undefined) => ({
  name: id,
  description: row?.about,
  body: row?.text ?? "",
  userInvoked: row?.byHand,
  tools: row?.tools,
  model: row?.model,
});

/** One section as a source; a draft is found and not loaded. */
const inJson = <K extends keyof SurfaceRecords>(
  section: keyof Team,
): SurfaceSource<SurfaceRecords[K]> => ({
  discover: ({ repo, listed }) => [
    ...listed,
    ...Object.entries(rowsOf(repo.read(FILE) ?? "", section)).map(
      ([id, row]): FoundSurface => {
        const entry = { path: FILE, id };
        return row.draft === true
          ? { kind: "not-loaded", entry, why: "it is a draft" }
          : { kind: "loaded", entry };
      },
    ),
  ],
  parse: ({ entry: { id }, text, asMarkdown }) =>
    id === undefined ? asMarkdown() : recordOf(id, rowsOf(text, section)[id]),
});

const SOURCES: SurfaceSources = {
  skill: inJson<"skill">("skills"),
  agent: inJson<"agent">("agents"),
  command: inJson<"command">("commands"),
};

const base = readerOf("AGENTS.md");
const layout: PluginLayout = {
  ...base.layout,
  name: "odd",
  surfaces: {},
  owns: { files: [], dirs: [".odd"] },
  experimental_sources: SOURCES,
};
const odd: HarnessAdapter = {
  ...base,
  name: "odd",
  layout,
  dialect: {
    ...base.dialect,
    name: "odd",
    skillListing: {
      entry: ({ frontmatter }) =>
        frontmatter?.["disable-model-invocation"] === true
          ? null
          : `${String(frontmatter?.["name"])}: ${String(frontmatter?.["description"])}`,
      capturedFrom: "a test",
    },
  },
};
/** The odd harness with some of its sources replaced. */
const withSources = (sources: SurfaceSources): PluginLayout => ({
  ...layout,
  experimental_sources: { ...SOURCES, ...sources },
});

const REVIEW = "Reviews a pull request for correctness bugs.";
const TEAM: Team = {
  skills: {
    deploy: {
      about: "Deploys the service to the staging cluster.",
      text: "Run [the script](scripts/gone.sh).",
    },
    review: { about: REVIEW, text: "Read the diff." },
    bare: { text: "No description was written here at all." },
    byhand: { about: "Only a person starts this one.", byHand: true },
    later: { draft: true },
  },
  agents: {
    scout: {
      about: "Looks around.",
      text: "See [it](docs/gone.md).",
      tools: ["Read"],
    },
    nameless: { text: "Look.", model: "sonet" },
    idle: { draft: true },
  },
  commands: {
    ship: { text: "Ship it." },
    land: { text: "See [it](docs/no.md)." },
  },
};
const repo = {
  "AGENTS.md": "# Hi\n",
  [FILE]: JSON.stringify(TEAM),
  ".odd/deploy.harness.mjs": "// a test\n",
};
const view = mapView(repo, "/r");
const filtered = (report: ReturnType<typeof scanOne>) =>
  applyRules(
    RULES,
    RULE_GROUPS,
    ruleResolver(defaultSeverities(RULES)),
    report,
  );

describe("several surfaces in one JSON file", () => {
  const report = scanOne(view, odd);

  // Guards: entries of one file keyed by path alone, so only one survives.
  it("each is its own unit, and commands are counted", () => {
    expect(report.skills.map((s) => [s.name, s.path, s.id])).toEqual(
      ["bare", "byhand", "deploy", "review"].map((id) => [id, FILE, id]),
    );
    expect(report.agents.map((a) => [a.name, a.id, a.tools])).toEqual([
      ["nameless", "nameless", null],
      ["scout", "scout", ["Read"]],
    ]);
    expect(report.commands).toBe(2);
  });

  it("the ones left out are named with the reason", () => {
    expect(
      report.notLoadedSurfaces?.map((n) => [n.surface, n.entry.id, n.why]),
    ).toEqual([
      ["skill", "later", "it is a draft"],
      ["agent", "idle", "it is a draft"],
    ]);
    expect(formatScanReport(filtered(report))).toContain(
      `skill ${FILE}#later: it is a draft`,
    );
  });

  it("the header checks judge each entry and name it", () => {
    expect(report.skillMetaIssues.map((i) => i.message)).toEqual([
      expect.stringContaining(`${FILE}#bare`),
    ]);
    expect(report.frontmatterIssues.map((i) => i.message)).toEqual([
      expect.stringContaining(`${FILE}#nameless`),
    ]);
    expect(report.frontmatterValueIssues.map((i) => i.suggestion)).toEqual([
      "sonnet",
    ]);
  });

  // Guards: a line of the JSON file invented from a line of an entry's text,
  // and dead references read from the first entry of a file only.
  it("a finding in a body names the file and no line", () => {
    const issues = report.skills.flatMap((s) => s.resourceIssues);
    const dead = report.deadReferences();
    expect(issues.map((i) => i.ref)).toEqual(["scripts/gone.sh"]);
    expect(dead.map((d) => [d.from, d.token])).toEqual([
      [FILE, "docs/gone.md"],
      [FILE, "docs/no.md"],
    ]);
    for (const finding of [...issues, ...dead])
      expect(finding).not.toHaveProperty("line");
  });
});

describe("an entry whose text looks like markdown", () => {
  // The one whose skills can be limited, so that a missing limit is a finding.
  const { dialect } = readerOf("CLAUDE.md");
  const scanText = (text: string, record: Partial<SurfaceRecords["skill"]>) => {
    const files = { [FILE]: JSON.stringify({ skills: { odd: { text } } }) };
    const parse = () => ({ name: "odd", body: text, ...record });
    const own = withSources({ skill: { ...SOURCES.skill, parse } });
    return scanOne(mapView(files, "/r"), { ...odd, dialect, layout: own })
      .skills[0];
  };

  // Guards: a comment in decoded instructions taken for one before a markdown header.
  it("a leading comment does not undo the limits its record states", () => {
    const text = "<!-- note -->\nRead the diff.";
    expect(scanText(text, {})?.trifecta).not.toBeNull();
    expect(scanText(text, { userInvoked: true })?.trifecta).toBeNull();
  });

  it("a first line `name:` is not a missing fence", () => {
    const header = { kind: "absent" } as const;
    expect(scanText("name: x\ndescription: y\n", { header })?.fenceIssue).toBe(
      null,
    );
  });
});

// Guards: one run of the file credited to every entry in it.
it("a recorded run of the file covers no entry by itself", () => {
  const run = {
    kind: "skill",
    path: FILE,
    name: "review",
    tier: "harness",
    how: "fired",
    by: "x.harness.mjs",
    at: "2026-08-11T10:00:00.000Z",
    sha: surfaceSha(repo[FILE]),
  };
  const ran = mapView(
    {
      ...repo,
      "x.harness.mjs": "// ran\n",
      ".testbud/coverage.json": JSON.stringify({ v: 1, runs: [run] }),
    },
    "/r",
  );
  const { covered } = findUntestedSurfaces(ran, { basePath: "/r", layout });
  expect(covered.map((s) => s.name)).toEqual(["deploy"]);
});

describe("the files of a JSON harness", () => {
  const report = scanOne(view, odd);

  it("coverage sees each, and a test named after one covers only it", () => {
    const scan = findUntestedSurfaces(view, { basePath: "/r", layout });
    for (const r of [
      scan,
      coveragePerFile(realFilesOf(view, [layout]), scan),
    ]) {
      expect(r.covered.map((s) => [s.kind, s.name])).toEqual([
        ["skill", "deploy"],
      ]);
      expect(new Set(r.untested.map((s) => `${s.kind} ${s.name}`))).toEqual(
        new Set([
          "agent nameless",
          "agent scout",
          "skill bare",
          "skill byhand",
          "skill review",
        ]),
      );
    }
    expect(report.untested).toBe(5);
  });

  it("the file is checked, and in no unread folder", () => {
    expect(report.checkedFiles.map((f) => f.path)).toContain(FILE);
    expect(report.unclaimedSurfaces).toEqual([]);
  });

  // Guards: an exclude the scan honours and an adapter's own reading does not.
  it("an excluded file has no entries, in the scan and in coverage", () => {
    const excludes = excludeSet("/r", [".odd"]);
    const without = scanOne(view, odd, { excludes });
    expect([without.skills, without.agents]).toEqual([[], []]);
    const { total } = findUntestedSurfaces(view, {
      basePath: "/r",
      layout,
      excludes,
    });
    expect(total).toBe(0);
  });
});

describe("the audit report", () => {
  const audit = (adapter: HarnessAdapter) =>
    buildAuditReport(filtered(scanOne(view, adapter)), {
      testbudVersion: "0.0.0",
    });

  it("weighs each listed entry under its id, and lists what is not loaded", () => {
    const { contextCost, notLoaded } = audit(odd);
    const listing = contextCost?.[0].alwaysLoaded.parts.find(
      (p) => p.part === "skill-listing",
    );
    // A skill only a person starts is not listed: the record says so.
    expect(listing).toMatchObject({
      files: [
        { path: FILE, id: "deploy" },
        { path: FILE, id: "review", size: `review: ${REVIEW}`.length },
        { path: FILE, id: "bare" },
      ],
    });
    expect(notLoaded).toEqual([
      {
        surface: "skill",
        path: FILE,
        id: "later",
        why: "it is a draft",
        harnesses: ["odd"],
      },
      expect.objectContaining({ surface: "agent", id: "idle" }),
    ]);
  });

  it("holds neither when there is nothing to say", () => {
    const plain = { ...odd, layout: { ...layout, experimental_sources: {} } };
    expect(audit(plain)).not.toHaveProperty("notLoaded");
  });
});

const boom = (): never => {
  throw new Error("boom");
};
const scanWith = (sources: SurfaceSources, files = {}) =>
  scanOne(mapView({ ...repo, ...files }, "/r"), {
    ...odd,
    layout: {
      ...withSources(sources),
      surfaces: { skill: [{ dir: ".odd/skills", scope: "project" }] },
    },
  });

describe("a source that fails", () => {
  const listed = { ".odd/skills/a/SKILL.md": "---\nname: a\n---\nBody.\n" };

  it("keeps the listed entries when discover throws, and the report says so", () => {
    const r = scanWith({ skill: { discover: boom } }, listed);
    expect(r.skills.map((s) => s.name)).toEqual(["a"]);
    expect(r.warnings.map((w) => w.message)).toContainEqual(
      expect.stringMatching(/odd adapter failed to find its own skills.*boom/),
    );
    expect(r.agents).toHaveLength(2);
  });

  it("leaves out the one entry parse throws on", () => {
    const { discover } = inJson<"skill">("skills");
    const parse: SurfaceSource<SurfaceRecords["skill"]>["parse"] = (input) =>
      input.entry.id === "review"
        ? boom()
        : (SOURCES.skill?.parse?.(input) ?? input.asMarkdown());
    const r = scanWith({ skill: { discover, parse } });
    expect(r.skills.map((s) => s.name)).toEqual(["bare", "byhand", "deploy"]);
    expect(r.notLoadedSurfaces?.find((n) => n.entry.id === "review")?.why).toBe(
      "the adapter failed to read it (boom)",
    );
  });

  it("reads an entry named twice once, and says which was left out", () => {
    const entry = { path: FILE, id: "review" };
    const r = scanWith({
      skill: {
        ...SOURCES.skill,
        discover: () => [
          { kind: "loaded", entry },
          { kind: "loaded", entry },
          { kind: "loaded", entry: { path: ".odd/none.json" } },
          { kind: "loaded", entry: { path: "../out.json" } },
        ],
      },
    });
    expect(r.skills.map((s) => s.name)).toEqual(["review"]);
    expect(
      r.notLoadedSurfaces
        ?.filter((n) => n.surface === "skill")
        .map((n) => [n.entry.path, n.why]),
    ).toEqual([
      [FILE, "same path and id as another entry"],
      [".odd/none.json", "the file cannot be read"],
      ["../out.json", "the file cannot be read"],
    ]);
  });
});

describe("a source that repeats itself", () => {
  it("counts one object returned twice once", () => {
    const same: FoundSurface = {
      kind: "loaded",
      entry: { path: FILE, id: "review" },
    };
    const r = scanWith({
      skill: { ...SOURCES.skill, discover: () => [same, same] },
    });
    expect(r.skills.map((x) => x.name)).toEqual(["review"]);
  });
});

describe("two harnesses over one JSON file", () => {
  const loading = (id: string, kind: "skill" | "command"): PluginLayout => ({
    ...withSources({
      [kind]: {
        ...SOURCES[kind],
        discover: () => [{ kind: "loaded", entry: { path: FILE, id } }],
      },
    }),
    name: "o2",
  });
  const merged = (id: string, kind: "skill" | "command" = "skill") =>
    scanHarnesses(view, [
      { layout, dialect: odd.dialect, roots: [] },
      { layout: loading(id, kind), dialect: base.dialect, roots: [] },
    ]);

  // Guards: entries of one file merged by path alone, so two become one.
  it("each entry names the harnesses that load it", () => {
    const held = merged("review").skills.map((k) => [k.name, k.harnesses]);
    expect(Object.fromEntries(held)).toEqual({
      bare: ["odd"],
      byhand: ["odd"],
      deploy: ["odd"],
      review: ["o2", "odd"],
    });
    expect(held).toHaveLength(4);
    expect(merged("ship", "command").commands).toBe(2);
    expect(merged("third", "command").commands).toBe(3);
  });

  it("an entry one leaves out and the other loads is not reported", () => {
    const leftOut = (id: string) =>
      merged(id).notLoadedSurfaces?.map((n) => n.entry.id);
    expect(leftOut("review")).toEqual(["idle", "later"]);
    expect(leftOut("later")).toEqual(["idle"]);
  });
});

describe("conformance", () => {
  const about = (sources: SurfaceSources): readonly string[] =>
    runAdapterConformance({
      ...odd,
      layout: withSources(sources),
    }).failures.filter((f) => /surface|source/.test(f));
  const unguarded = (text: string | null): readonly string[] =>
    Object.keys(Schema.decodeUnknownSync(TeamFile)(text).skills ?? {});

  it("accepts a layout whose surfaces come from a source alone", () => {
    expect(about({})).toEqual([]);
  });

  it("names a discover that throws, on an empty repository too", () => {
    const discover: SurfaceSource<SurfaceRecords["skill"]>["discover"] = ({
      repo: { read },
    }) =>
      unguarded(read(FILE)).map((id) => ({
        kind: "loaded",
        entry: { path: FILE, id },
      }));
    const said = about({ skill: { discover } });
    expect(said).toContainEqual(
      expect.stringContaining("skill.discover threw on an empty repository"),
    );
    expect(said).toContainEqual(
      expect.stringMatching(/threw on files holding/),
    );
  });

  it("names a parse that throws", () => {
    const parse: SurfaceSource<SurfaceRecords["skill"]>["parse"] = ({
      text,
    }) => ({ body: unguarded(text).join() });
    expect(about({ skill: { parse } })).toContainEqual(
      expect.stringContaining("skill.parse threw on files holding"),
    );
  });

  it("does not parse a file that discover left out, as the scan does not", () => {
    const entry = { path: FILE };
    const source: SurfaceSource<SurfaceRecords["skill"]> = {
      discover: () => [{ kind: "not-loaded", entry, why: "not a team file" }],
      parse: ({ text }) => ({ body: unguarded(text).join() }),
    };
    expect(about({ skill: source })).toEqual([]);
  });
});
