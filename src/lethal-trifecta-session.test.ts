/**
 * #392: a unit costs points for what its own file adds, never for what the
 * session hands every unit.
 *
 * One fixture holds every shape, per registered harness: units that only inherit
 * (an unfenced skill; one whose `allowed-tools:` supplies no leg; a subagent with
 * no `tools:` line), units whose fence or contract does not work (a fence that
 * closes no leg, an empty one, frontmatter that does not parse), and units that
 * add a leg themselves (a pre-approved `Bash`, a pre-approved MCP tool, an
 * explicit all-three `tools:`). Pinned through the real engines and the CLI:
 *   - the finding's `cause` is the same in the disk and the browser engine;
 *   - `lint` reports each `fence`/`unit` finding at its own file and nothing,
 *     not even a grouped line, for the inheriting units;
 *   - `audit` lists every unit and charges only a skill whose own file lets the
 *     three legs run with nobody asked;
 *   - a harness with no skill fence and no subagents reports none of it;
 *   - writing a `tools:` list or a `disallowed-tools:` line never costs a point,
 *     and neither does dropping a pre-approval;
 *   - no edit names a tool the unit holds, and every group of the report's JSON
 *     carries text for its edit (testbud#1686);
 *   - an edit that is given, once applied, ends its finding.
 */
import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import { projectHome } from "./core/layout-lists.js";
import { formatScanReport, TRIFECTA_SECTION, type ScanReport } from "./scan.js";
import { TRIFECTA_DETECTORS } from "./scan-core.js";
import { scanFiles } from "./scan-files.js";
import { sharedBySession } from "./core/trifecta-fix.js";
import { legToolsIn } from "./testing/trifecta-fixes.test-support.js";
import { auditScore, reportDeductions } from "./testing/graded.test-support.js";
import { makeTmpDir, cleanupTmpDir, REPO_ROOT } from "./core/test-utils.js";
import { ADAPTERS } from "./adapter-registry.js";
import { type ScanInput } from "./core/rule.js";
import { diskView } from "./host/disk-view.io.js";
import { scanOne } from "./testing/scan-one.test-support.js";
import { declaring } from "./testing/harness-list.test-support.js";
import { RULE_SET } from "./rules/index.js";
import { byDefaults } from "./overrides.js";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");

/** The rule fed by the trifecta detector: its id heads the section `lint` prints. */
const TRIFECTA_RULE = RULE_SET.rules
  .filter((r) => r.detector === "lethalTrifectaIssues")
  .map((r) => r.id)
  .join();

const NO_LEGS = { private: [], untrusted: [], exfil: [] };

const shown = <S extends ScanInput>(scan: S) => byDefaults(RULE_SET, scan);

const unitMd = (name: string, extra = ""): string =>
  `---\nname: ${name}\ndescription: A unit used by the session fixture here\n${extra}---\nbody\n`;

/** The units whose own file lets the three legs run with nobody asked. */
const unaskedIn = (r: ScanReport): readonly string[] =>
  r.trifectaFindings.filter((t) => t.finding.unasked).map((t) => t.name);

/** The skills below that must be among them. */
const UNASKED = ["shell", "shellempty", "shellhalf"];

/** Skill name → frontmatter lines, and the cause each must carry. */
const SKILLS: Record<string, readonly [string, string]> = {
  plain: ["", "session"],
  edits: ["allowed-tools: Edit, Write, Bash(echo ready:*)\n", "session"],
  // read-only tools run without a prompt, so pre-approving them adds nothing
  readers: ["allowed-tools: Read, Grep, Glob\n", "session"],
  shell: ["allowed-tools: Read, Bash\n", "unit"],
  query: ["allowed-tools: mcp__acme__run_query\n", "unit"],
  half: ["disallowed-tools: Read\n", "fence"],
  empty: ["disallowed-tools: []\n", "fence"],
  // An unclosed QUOTE: a block every harness drops (#1108). An unclosed `[`
  // is not broken to Claude Code, which reads it as plain text.
  badyaml: ['allowed-tools: "unclosed\n', "fence"],
  // a fence that closes no leg leaves a pre-approval where it was
  shellempty: ["allowed-tools: Read, Bash\ndisallowed-tools: []\n", "unit"],
  shellhalf: ["allowed-tools: Read, Bash\ndisallowed-tools: Read\n", "unit"],
  // …unless the fence denies the pre-approved tool itself
  readdenied: ["allowed-tools: Read\ndisallowed-tools: Read\n", "fence"],
};
const AGENTS: Record<string, readonly [string, string]> = {
  broad: ["", "session"],
  triager: ["tools: Read, WebFetch, Bash\n", "unit"],
  broken: ['tools: "Read\n', "fence"],
  careful: ["tools: Read, Grep\n", "none"],
};

/** The harness's agents folder, beside its skills folder; null without subagents. */
function agentsHome(a: HarnessAdapter): string | null {
  return a.subagents ? projectHome(a.layout, "agent") : null;
}

function fixtureFiles(
  a: HarnessAdapter,
  skills = SKILLS,
): Record<string, string> {
  const sk = projectHome(a.layout, "skill") ?? "skills";
  const ag = agentsHome(a);
  return {
    ...Object.fromEntries(
      Object.entries(skills).map(([n, [fm]]) => [
        `${sk}/${n}/SKILL.md`,
        unitMd(n, fm),
      ]),
    ),
    ...(ag === null
      ? {}
      : Object.fromEntries(
          Object.entries(AGENTS).map(([n, [fm]]) => [
            `${ag}/${n}.md`,
            unitMd(n, fm),
          ]),
        )),
  };
}

function put(files: Record<string, string>): string {
  const dir = makeTmpDir("trifecta-session");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

function readTree(root: string, d = root): Record<string, string> {
  return Object.fromEntries(
    readdirSync(d).flatMap((e) => {
      const abs = join(d, e);
      return statSync(abs).isDirectory()
        ? Object.entries(readTree(root, abs))
        : [[relative(root, abs), readFileSync(abs, "utf-8")]];
    }),
  );
}

const causes = (r: ScanReport): Record<string, string> =>
  Object.fromEntries(r.trifectaFindings.map((t) => [t.name, t.finding.cause]));

function expectedCauses(a: HarnessAdapter): Record<string, string> {
  const rows = [
    ...Object.entries(SKILLS),
    ...(agentsHome(a) === null ? [] : Object.entries(AGENTS)),
  ];
  return Object.fromEntries(
    rows.flatMap(([n, [, c]]) => (c === "none" ? [] : [[n, c]])),
  );
}

/** Whether this harness reads a skill-level `disallowed-tools:` at all. */
const fenced = (a: HarnessAdapter): boolean =>
  a.dialect.skillFrontmatterKeys.includes("disallowed-tools");

for (const a of ADAPTERS.filter(fenced)) {
  const scan = (dir: string): ScanReport => scanOne(diskView(dir), a);

  test(`both engines give every finding the same cause (#392, ${a.name})`, () => {
    const dir = put(fixtureFiles(a));
    const browser = scanFiles(readTree(dir), a.layout, a.dialect);
    assert.deepEqual(causes(scan(dir)), expectedCauses(a));
    assert.deepEqual(causes(browser), expectedCauses(a));
    cleanupTmpDir(dir);
  });

  test(`audit names every unit once, one line per distinct finding (#392, ${a.name})`, () => {
    const dir = put(fixtureFiles(a));
    const r = scan(dir);
    const text = formatScanReport(shown(r));
    const start = text.indexOf(TRIFECTA_SECTION);
    // The section runs to the next unindented heading: groups inside it are
    // separated by blank lines.
    const after = text.slice(start).split("\n").slice(1);
    const end = after.findIndex((l) => l !== "" && !l.startsWith(" "));
    const section = end === -1 ? after : after.slice(0, end);
    // Units in the same state share one group (three lines: mark + problem,
    // → edit if any, the units), so there are exactly as many groups as distinct
    // findings, never one per unit.
    const marks = section.filter((l) => /^ {2}[⚠✗] /.test(l));
    const distinct = new Set(
      r.trifectaFindings.map((t) => `${t.finding.problem}\n${t.finding.edit}`),
    );
    assert.equal(marks.length, distinct.size, text);
    const nameLines = section.filter(
      (l) => l.startsWith("    ") && !l.startsWith("    → "),
    );
    for (const n of Object.keys(expectedCauses(a))) {
      const named = nameLines.filter((l) => l.trim().split(" · ").includes(n));
      assert.equal(named.length, 1, `${n}: ${text}`);
    }
    cleanupTmpDir(dir);
  });

  test(`names the skills that let the legs run unasked, and charges nobody (${a.name})`, () => {
    const dir = put(fixtureFiles(a));
    const r = scan(dir);
    assert.deepEqual(new Set(unaskedIn(r)), new Set(UNASKED));
    // Guards: points for a finding nobody has proven (testbud#1696, #392).
    assert.deepEqual(reportDeductions(r), []);
    cleanupTmpDir(dir);
  });

  test(`no edit names a tool, and every group of the JSON has one to print (${a.name})`, () => {
    const dir = put(fixtureFiles(a));
    const r = scan(dir);
    for (const { name, finding } of r.trifectaFindings)
      // Guards: testbud#1686, a skill told to deny the shell its own steps run.
      assert.deepEqual(
        legToolsIn(finding.edit ?? "", finding.legs),
        [],
        `${name}: ${finding.message}`,
      );
    const groups = auditScore(r).categories.flatMap((c) => [
      ...(c.groups ?? []),
      ...(c.advisoryGroups ?? []),
    ]);
    assert.ok(groups.length > 1);
    for (const { problem, edit } of groups) {
      // Guards: a null or empty `edit` in the report's JSON (schema v8 says text).
      assert.match(edit, /^\S/, problem);
      const page = edit.split("/blob/main/").at(1);
      // Guards: a finding with no edit that points at a page that is not there.
      if (page !== undefined) assert.ok(existsSync(join(REPO_ROOT, page)));
    }
    cleanupTmpDir(dir);
  });

  test(`a repaired header ends its own finding, and only that one (${a.name})`, () => {
    /** What each header declares once its quote is closed, and what is left to say. */
    const left = {
      'disallowed-tools: "WebFetch, WebSearch, Bash': null,
      'disallowed-tools: "Read': "extend-fence",
      'allowed-tools: "Bash': "drop-pre-approval",
    } as const;
    for (const [broken, after] of Object.entries(left)) {
      const found = (line: string) => {
        const dir = put(fixtureFiles(a, { one: [`${line}\n`, ""] }));
        const one = scan(dir).trifectaFindings.find((t) => t.name === "one");
        cleanupTmpDir(dir);
        return one?.finding.fix.kind ?? null;
      };
      assert.equal(found(broken), "fix-yaml", broken);
      // Guards: an edit that leaves its own finding standing.
      assert.equal(found(`${broken}"`), after, broken);
    }
  });

  test(`taking tools away never makes a skill run unasked (${a.name})`, () => {
    const unasked = (fm: string): number => {
      const dir = put(fixtureFiles(a, { one: [fm, ""] }));
      const n = unaskedIn(scan(dir)).length;
      cleanupTmpDir(dir);
      return n;
    };
    const denials = ["[]", "Read", "WebFetch", "Bash", "WebFetch, WebSearch"];
    for (const approved of ["", "Bash", "WebFetch", "Read, WebFetch, Bash"]) {
      const allow = approved === "" ? "" : `allowed-tools: ${approved}\n`;
      const before = unasked(allow);
      // Guards: dropping a pre-approval read as worse than keeping it.
      assert.ok(unasked("") <= before, approved);
      for (const denied of denials)
        // Guards: a half-done fence read as worse than no fence.
        assert.ok(
          unasked(`${allow}disallowed-tools: ${denied}\n`) <= before,
          `${approved} − ${denied}`,
        );
    }
  });
}

for (const a of ADAPTERS.filter((x) => !fenced(x) && !x.subagents)) {
  test(`a harness with no skill fence and no subagents reports none of it (${a.name})`, () => {
    const dir = put(fixtureFiles(a));
    const r = scanOne(diskView(dir), a);
    assert.ok(r.skills.length >= 6, "precondition: the skills are read");
    assert.deepEqual(r.trifectaFindings, []);
    assert.ok(!formatScanReport(shown(r)).includes(TRIFECTA_SECTION));
    cleanupTmpDir(dir);
  });
}

for (const a of ADAPTERS)
  test(`the detector itself offers no edit that names a tool (${a.name})`, () => {
    // A harness whose units the scan does not read still has the detector, and
    // its own word for the shell; "Read" and an MCP name are in every case.
    const shell = a.dialect.builtinAgentTools.filter((t) =>
      ["Bash", "shell"].includes(t),
    );
    const lists = [["*"], ["Read", "WebFetch", ...shell]];
    const found = lists.map((tools) =>
      TRIFECTA_DETECTORS.unit(tools, a.dialect, {}),
    );
    assert.ok(found.some((f) => f !== null));
    for (const f of found)
      // Guards: testbud#1686 on a harness whose shell has another name.
      assert.deepEqual(legToolsIn(f?.edit ?? "", f?.legs ?? NO_LEGS), []);
  });

/** {@link fixtureFiles} and the harness list `lint` needs. */
const listed = (a: HarnessAdapter): Record<string, string> => ({
  ...fixtureFiles(a),
  ".testbudrc.json": declaring([a]),
});

/** `lint` names every unit that holds the trifecta on harness `a`. */
const lintNamesUnits = (a: HarnessAdapter): void => {
  test("lint still names every unit that holds the trifecta: nothing is silenced (#392)", () => {
    // A unit that only inherits the session is as exposed as before, so lint
    // still names it — inside the one repository-wide finding (#539), which
    // spells out up to five names; this fixture has four.
    const dir = put(listed(a));
    const out = spawnSync("node", [CLI, "lint"], {
      cwd: dir,
      encoding: "utf-8",
    }).stdout;
    const start = out.indexOf(`${TRIFECTA_RULE}:`);
    assert.ok(start >= 0, out);
    const section = out.slice(start).split(/\n\s*\n(?=\S)/)[0] ?? "";
    for (const [name, cause] of Object.entries(expectedCauses(a)))
      if (cause !== "none")
        assert.match(
          section,
          new RegExp(`\\b${name}\\b`),
          `${name}\n${section}`,
        );
    cleanupTmpDir(dir);
  });
};

/** `lint` annotates the inheriting units once on harness `a`. */
const lintAnnotates = (a: HarnessAdapter): void => {
  test("lint annotates the inheriting units once for the repo, every other finding at its file (#539)", () => {
    const dir = put(listed(a));
    const r = scanOne(diskView(dir), a);
    const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_ACTIONS: "true" };
    delete env.GITHUB_STEP_SUMMARY;
    const out = spawnSync("node", [CLI, "lint"], {
      cwd: dir,
      encoding: "utf-8",
      env,
    }).stdout;
    const notes = out.split("\n").filter((l) => /^::(?:warning|error)/.test(l));
    type Finding = ScanReport["trifectaFindings"][number];
    // Two units can share a message, so a finding is its message AT its file
    // (the scan reports some paths relative to the root, some absolute).
    const at = (t: Finding): number =>
      notes.filter(
        (l) =>
          l.includes(`file=${relative(dir, resolve(dir, t.path))}`) &&
          l.includes(t.finding.message),
      ).length;
    const inherits = (t: Finding): boolean => t.finding.cause === "session";
    for (const t of r.trifectaFindings.filter((t) => !inherits(t)))
      assert.equal(at(t), 1, `${t.name}\n${out}`);
    for (const t of r.trifectaFindings.filter(inherits))
      assert.equal(at(t), 0, `${t.name}\n${out}`);
    const inheriting = r.trifectaFindings.filter(inherits);
    assert.ok(inheriting.length > 0, "the fixture has units that only inherit");
    const share = sharedBySession(inheriting.length);
    const shared = notes.filter((l) => l.includes(share.problem));
    assert.equal(shared.length, 1, out);
    assert.doesNotMatch(shared[0] ?? "", /file=/);
    cleanupTmpDir(dir);
  });
};

// The trifecta exists only where a skill can fence its tools, as above: a
// harness without the fence reports none of it, so lint has nothing to name.
for (const a of ADAPTERS.filter(fenced))
  describe(`lint over a session that holds the trifecta (${a.name})`, () => {
    lintNamesUnits(a);
    lintAnnotates(a);
  });
