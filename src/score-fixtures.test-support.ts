/**
 * Hand-built scan reports for the scoring tests: a clean report, and one
 * builder per price that adds `n` findings of that kind. Test data,
 * kept out of the tests so `audit-score.test.ts`, `audit-verdict.test.ts` and
 * `leaderboard.test.ts` sweep the same cases; nothing in the library imports it.
 *
 * Keyed by `PriceId`, so a new row in the price table without a builder
 * here does not compile, and the sweeps cover it the day it lands.
 *
 * The findings are placeholders: a rule reads the few fields set here, never the
 * rest of the scanner's shape. So the builders return plain records, and
 * `asReport` is the one place they become a `ScanReport`.
 */
import { keys, mapValues, times } from "remeda";
import { countEvidence } from "./coverage-evidence.js";
import type { HarnessReading } from "./scan-report.js";
import type { ScanReport } from "./scan.js";
import type { PriceId } from "./rules/prices.js";

/** Part of one harness's reading of a repository, as plain data. */
export type Fragment = Readonly<
  Partial<
    Record<
      | Exclude<keyof ScanReport, "harnesses">
      | Exclude<keyof HarnessReading, "name" | "read" | "safetyUnits">,
      unknown
    >
  >
>;

/** The one harness a hand-built report is read under. */
export const FIXTURE_HARNESS = "fixture-harness";

const isRecord = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** A value with every object in a list held by {@link FIXTURE_HARNESS}. */
function held(value: unknown): unknown {
  if (isList(value))
    return value.map((e) =>
      isRecord(e) ? { harnesses: [FIXTURE_HARNESS], ...mapValues(e, held) } : e,
    );
  return value;
}

/** The units the harness's Safety charge is a share of, as its scan counts them. */
const safetyUnits = ({ agents, skills }: Fragment): number =>
  (isList(agents) ? agents.length : 0) +
  (isList(skills)
    ? skills.filter((s) => isRecord(s) && s.userInvoked !== true).length
    : 0);

/** The one conversion from placeholder data to the scanner's type. */
function asReport({
  instructions = null,
  instructionWeight = null,
  alwaysLoaded,
  onDemand,
  ...fields
}: Fragment): ScanReport {
  const reading = {
    name: FIXTURE_HARNESS,
    safetyUnits: safetyUnits(fields),
    instructions,
    instructionWeight,
    alwaysLoaded,
    onDemand,
  };
  const report: object = { ...mapValues(fields, held), harnesses: [reading] };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- placeholder scanner output: the scorer reads only the counts and the fields the builders set
  return report as ScanReport;
}

/** The lists a clean report holds empty. */
const EMPTY_LISTS = [
  "agents",
  "hooks",
  "hookInventory",
  "declaredHooks",
  "handWrittenHooks",
  "staleHooks",
  "hookEventIssues",
  "frontmatterIssues",
  "frontmatterValueIssues",
  "skillMetaIssues",
  "mcpIssues",
  "mcpHookIssues",
  "descriptionOverlaps",
  "descriptionBudgetIssues",
  "trifectaFindings",
  "skillFenceIssues",
  "instructionImportIssues",
  "pluginLayoutIssues",
  "unclaimedSurfaces",
  "checkedFiles",
  "skippedFiles",
  "delegationRisks",
  "hookBlockFindings",
  "hookMatcherFindings",
  "malformedFrontmatter",
  "warnings",
  "skillRefIssues",
  "vocabularyNotes",
  "notLoadedAgents",
  "deprecatedKeyFiles",
] as const;

/** A clean, loaded report: one user-invoked skill and one command. */
export const CLEAN_REPORT: Fragment = {
  ...Object.fromEntries(EMPTY_LISTS.map((k) => [k, []])),
  dir: "/x",
  instructions: null,
  skills: [
    {
      name: "clean",
      hasDescription: true,
      leftOut: null,
      fenceIssue: null,
      allowedTools: [],
      userInvoked: true,
    },
  ],
  commands: 1,
  mcp: false,
  untested: 0,
  untestedHarness: 0,
  unevaluated: 0,
  evaluable: 0,
  outputStyles: "not-supported",
  coverageEvidence: countEvidence([]),
  lsp: false,
  ownTestSignal: false,
  puritySummary: { pure: 0, bounded: 0, unrestricted: 0 },
};

/** One agent carrying `n` issues in one of its issue lists. */
export const agentWith =
  (field: "toolIssues" | "mcpToolIssues" | "disallowedToolIssues") =>
  (n: number): Fragment => ({
    agents: [
      {
        name: `agent-${field}`,
        path: `agents/${field}.md`,
        tools: ["Read"],
        toolIssues: [],
        mcpToolIssues: [],
        disallowedToolIssues: [],
        [field]: times(n, (i) => ({
          tool: `T${String(i)}`,
          server: `s${String(i)}`,
          suggestion: "X",
          verdict: "unrecognised",
          message: `${field} T${String(i)}`,
        })),
      },
    ],
  });

/** Who lets the three legs run: the unit's own file all or some of them, or the session. */
type LetBy = "unit" | "part" | "session";

const TRIFECTA_FIX = {
  unit: { kind: "drop-pre-approval", tools: ["Bash"] },
  part: { kind: "drop-pre-approval", tools: ["Bash(gh:*)"] },
  session: { kind: "declare-tools" },
} as const satisfies Readonly<Record<LetBy, object>>;

/** `n` trifecta findings, none of them charged. */
const trifecta =
  (letBy: LetBy) =>
  (n: number): Fragment => ({
    trifectaFindings: times(n, (i) => ({
      path: `skills/${letBy}-${String(i)}`,
      kind: "skill",
      name: `${letBy}-${String(i)}`,
      finding: {
        severity: "advisory",
        cause: letBy === "session" ? "session" : "unit",
        unasked: letBy === "unit",
        problem: `${letBy} problem`,
        edit: `${letBy} edit`,
        message: `${letBy} problem → ${letBy} edit`,
        legs: { private: ["Bash"], untrusted: ["WebFetch"], exfil: ["Bash"] },
        fix: TRIFECTA_FIX[letBy],
      },
    })),
  });

/** `n` skills with one defect each. */
const skills = (
  n: number,
  over: Readonly<Record<string, unknown>>,
): readonly unknown[] =>
  times(n, (i) => ({
    name: `s-${String(i)}`,
    path: `skills/s-${String(i)}`,
    hasDescription: true,
    leftOut: null,
    fenceIssue: null,
    allowedTools: [],
    userInvoked: true,
    ...over,
  }));

/** `n` findings in one list, each in a file of its own. */
const listed =
  (field: keyof ScanReport, more: object = {}) =>
  (n: number): Fragment => ({
    [field]: times(n, (i) => {
      const path = `${field}/${String(i)}.md`;
      return {
        path,
        configFile: path,
        message: `${field} ${String(i)}`,
        missing: ["description"],
        event: `Event${String(i)}`,
        suggestion: null,
        kind: "wrong-field",
        scriptPath: null,
        ...more,
      };
    }),
  });

/** `n` skills that hold the trifecta only where the session lets them. */
export const SESSION_TRIFECTA: (n: number) => Fragment = trifecta("session");

/** `n` skills whose own file lets the trifecta run with nobody asked. */
export const UNASKED_TRIFECTA: (n: number) => Fragment = trifecta("unit");

/** `n` skills whose own file lets some of it run with nobody asked. */
export const PARTLY_APPROVED: (n: number) => Fragment = trifecta("part");

/** `n` pairs of alike skills: a finding of a group that is never graded. */
export const alikePairs = (n: number): Fragment => ({
  descriptionOverlaps: times(n, (i) => ({
    a: `a${String(i)}`,
    b: "b",
    paths: [`skills/a${String(i)}`, "skills/b"],
    message: `a${String(i)} and b read alike`,
  })),
});

/** `n` near-miss names of a sibling skill: shown, never charged. */
export const nearMissSkillNames = (n: number): Fragment => ({
  skillRefIssues: times(n, (i) => ({ message: `a names b${String(i)}` })),
});

/** One builder per price: `n` findings that carry it. */
export const FINDINGS: Readonly<Record<PriceId, (n: number) => Fragment>> = {
  "missing-hook": (n) => ({
    hooks: times(n, (i) => ({
      script: `h${String(i)}.sh`,
      status: "missing",
    })),
  }),
  "hook-event": listed("hookEventIssues"),
  import: (n) => ({
    instructionImportIssues: times(n, (i) => ({
      path: `missing-${String(i)}.md`,
      from: "CLAUDE.md",
      line: i + 1,
      token: `@missing-${String(i)}.md`,
      resolution: { kind: "missing" },
      seenIn: "committed",
    })),
  }),
  "skill-left-out": (n) => ({
    skills: skills(n, {
      leftOut: { lacks: "no-description", harnesses: [FIXTURE_HARNESS] },
    }),
  }),
  "dead-tool": agentWith("toolIssues"),
  "disallowed-typo": agentWith("disallowedToolIssues"),
  "allowed-tools-typo": (n) => ({
    skills: skills(1, {
      allowedTools: times(n, () => ({
        tool: "Raed",
        resolution: { kind: "unknown", nearest: "Read" },
      })),
    }),
  }),
  frontmatter: listed("frontmatterIssues", { load: "left-out" }),
  "frontmatter-value": listed("frontmatterValueIssues", { field: "model" }),
  "mcp-server": listed("mcpIssues", { kind: "server" }),
  "mcp-hook": listed("mcpHookIssues", { kind: "incomplete" }),
  fence: (n) => ({
    skills: skills(n, { fenceIssue: { line: 1, message: "no `---`" } }),
  }),
  "plugin-layout": (n) => ({
    pluginLayoutIssues: times(n, (i) => ({
      dir: `d${String(i)}`,
      path: `d${String(i)}`,
      message: "m",
    })),
  }),
  "hook-block": listed("hookBlockFindings"),
  "dead-matcher": (n) => ({
    hookMatcherFindings: times(n, (i) => ({
      event: "PreToolUse",
      matcher: `m${String(i)}(`,
      kind: "invalid-regex",
      message: `matcher ${String(i)}`,
      at: { path: "hooks.json", line: { kind: "line", line: i + 1 } },
    })),
  }),
};

/** `n` folders of skills no agent testbud knows reads: shown, never charged. */
export const unknownFolders = (n: number): Fragment => ({
  unclaimedSurfaces: times(n, (i) => ({
    kind: "skill",
    dir: `.x${String(i)}/skills`,
    files: [`.x${String(i)}/skills/a/SKILL.md`],
    readBy: [],
    homes: [],
  })),
});

/** A base holding an instruction file at `path` and nothing else a harness loads. */
export const instructionsOnly = (path: string): Fragment => ({
  ...CLEAN_REPORT,
  instructions: { path, file: path },
  skills: [],
  commands: 0,
});

const isList = (x: unknown): x is readonly unknown[] => Array.isArray(x);

/** Two fragments as one; a list both carry is concatenated. */
function merge(acc: Fragment, part: Fragment): Fragment {
  const joined = Object.entries(part).map(
    ([k, v]): readonly [string, unknown] => {
      const prev = Object.entries(acc).find(([key]) => key === k)?.[1];
      return [k, isList(prev) && isList(v) ? [...prev, ...v] : v];
    },
  );
  return { ...acc, ...Object.fromEntries(joined) };
}

/**
 * `base` (a clean report unless given) with these fragments added in order.
 * Pass a base to take something away, e.g. `{ ...CLEAN_REPORT, skills: [] }`.
 */
export function reportWith(
  parts: readonly Fragment[],
  base: Fragment = CLEAN_REPORT,
): ScanReport {
  return asReport(parts.reduce(merge, base));
}

/**
 * The sweep both scoring suites run: every builder alone and with every
 * other, at one finding and at thirteen (past every per-ring clamp), named.
 */
export function scoringSweep(): readonly {
  readonly name: string;
  readonly report: ScanReport;
}[] {
  const ids = keys(FINDINGS);
  const pairs = ids.flatMap((a, i) =>
    ids.slice(i).map((b) => (a === b ? [a] : [a, b])),
  );
  return [1, 13].flatMap((n) =>
    pairs.map((ps) => ({
      name: `${ps.join(" + ")} ×${String(n)}`,
      report: reportWith(ps.map((id) => FINDINGS[id](n))),
    })),
  );
}
