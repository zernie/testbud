/**
 * Hand-built scan reports for the scoring tests: a clean report, and one
 * builder per graded deduction that adds `n` findings of that kind. Test data,
 * kept out of the tests so `audit-score.test.ts`, `audit-verdict.test.ts` and
 * `leaderboard.test.ts` sweep the same cases; nothing in the library imports it.
 *
 * Keyed by `DeductionId`, so a new row in the scoring table without a builder
 * here does not compile, and the sweeps cover it the day it lands.
 *
 * The findings are placeholders: the scorer reads their count and the few
 * fields set here, never the rest of the scanner's shape. So the builders
 * return plain records, and `asReport` is the one place they become a
 * `ScanReport`.
 */
import { keys, mapValues, times } from "remeda";
import { countEvidence } from "./coverage-evidence.js";
import type { HarnessReading } from "./scan-report.js";
import type { ScanReport } from "./scan.js";
import type { DeductionId } from "./score-core.js";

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
const agentWith =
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

/** `n` trifecta findings of one cause. */
const trifecta =
  (cause: "unit" | "session") =>
  (n: number): Fragment => ({
    trifectaFindings: times(n, (i) => ({
      path: `skills/${cause}-${String(i)}`,
      kind: "skill",
      name: `${cause}-${String(i)}`,
      finding: {
        severity: cause === "unit" ? "hard" : "advisory",
        cause,
        problem: `${cause} problem`,
        edit: `${cause} edit`,
        message: `${cause} problem → ${cause} edit`,
        legs: { private: ["Bash"], untrusted: ["WebFetch"], exfil: ["Bash"] },
        fix:
          cause === "unit"
            ? { kind: "remove-shell", shell: "Bash" }
            : { kind: "declare-tools" },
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
    allowedTools: [],
    userInvoked: true,
    ...over,
  }));

/** `n` empty placeholders in one list. */
const blanks =
  (field: keyof ScanReport) =>
  (n: number): Fragment => ({ [field]: times(n, () => ({})) });

/** One builder per graded deduction: `n` findings of that kind. */
export const FINDINGS: Readonly<Record<DeductionId, (n: number) => Fragment>> =
  {
    "trifecta-unit": trifecta("unit"),
    "trifecta-session": trifecta("session"),
    "missing-hook": (n) => ({
      hooks: times(n, (i) => ({
        script: `h${String(i)}.sh`,
        status: "missing",
      })),
    }),
    "hook-event": blanks("hookEventIssues"),
    import: (n) => ({
      instructionImportIssues: times(n, (i) => ({
        path: `missing-${String(i)}.md`,
        seenIn: "committed",
      })),
    }),
    "skill-ref": (n) => ({
      skillRefIssues: times(n, (i) => ({
        message: `a names b${String(i)}`,
      })),
    }),
    "no-description": (n) => ({ skills: skills(n, { hasDescription: false }) }),
    overlap: (n) => ({
      descriptionOverlaps: times(n, (i) => ({ a: `a${String(i)}`, b: "b" })),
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
    frontmatter: blanks("frontmatterIssues"),
    "frontmatter-value": blanks("frontmatterValueIssues"),
    "mcp-server": blanks("mcpIssues"),
    "mcp-hook": blanks("mcpHookIssues"),
    fence: blanks("skillFenceIssues"),
    "plugin-layout": (n) => ({
      pluginLayoutIssues: times(n, (i) => ({
        dir: `d${String(i)}`,
        message: "m",
      })),
    }),
    "hook-block": blanks("hookBlockFindings"),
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
