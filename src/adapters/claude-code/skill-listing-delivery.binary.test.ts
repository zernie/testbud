/**
 * DRIFT TEST for the always-loaded context on Claude Code: the skill-listing entries
 * `claudeCodeSkillListing` renders, and the body of the selected output style,
 * must appear VERBATIM in the first request the real `claude` binary sends to
 * the scripted mock model (harness tier: no key, no cost; skipped where the
 * CLI is absent).
 *
 * WHY THIS AND NOT ONLY THE GOLDEN STRINGS in `always-loaded.test.ts`. A golden
 * string pins what we BELIEVE the harness renders; only the binary says what it
 * sends. The first run of this test found five such beliefs wrong — the
 * `when_to_use` separator, the angle-bracket escape, the control-character
 * rule, the cut marker, and the `dir (name)` label — each invisible to a
 * golden string written from the docs. When a Claude Code release changes the
 * rendering, this test fails, rather than every consumer's baseline quietly
 * moving.
 *
 * WHICH RELEASE. The renderer models `VALIDATED_CC_VERSION`, the release CI
 * installs, so this test proves it there; the nightly run asks the same of the
 * newest one. Every assertion message names both versions.
 */
import { describe, expect } from "vitest";

import { listedIn } from "../../testing/listed-skills.test-support.js";
import { styleReached } from "../../core/output-style.js";
import { claudeCodeRuntime } from "./runtime.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { claudeCode } from "./harness.js";
import { runHarnessTest } from "../../entries/index.js";
import { onPathClaudeVersion, VALIDATED_CC_VERSION } from "./dialect-drift.js";
import { claudeCodeLayout } from "./layout.js";
import { claudeCodeOutputStyles as styles } from "./output-style.js";
import { BUILT_IN_SIZE, claudeCodeSkillListing } from "./skill-listing.js";

// Guards: testbud#984 — where CI requires claude, a missing or broken claude
// fails these tests by name instead of skipping them.
const maybe = testWithBinary(claudeCodeRuntime.agentBinary);

const STYLE_AT = ".claude/output-styles/terse.md";
const STYLE =
  "---\nname: Terse Talk\n---\nAnswer in one line. Never use <tags>.";

/** One skill per rendering rule the entry encodes. */
const FILES: Record<string, string> = {
  ".claude/skills/alpha/SKILL.md":
    "---\nname: alpha\ndescription: Run <cmd> now & then\nwhen_to_use: When the user says <go>\n---\nbody",
  ".claude/skills/long/SKILL.md": `---\nname: long\ndescription: ${"L".repeat(1600)}\n---\nbody`,
  ".claude/skills/brackets/SKILL.md": `---\nname: brackets\ndescription: "${"<".repeat(1530)}tail"\n---\nbody`,
  ".claude/skills/ctrl/SKILL.md":
    '---\nname: ctrl\ndescription: "a\\u0007b\\u200bc  d"\n---\nbody',
  ".claude/skills/dirx/SKILL.md":
    "---\nname: namex\ndescription: renamed\n---\nbody",
  ".claude/skills/bare/SKILL.md": "---\nname: bare\n---\n",
  ".claude/skills/fromBody/SKILL.md":
    "---\nname: fromBody\n---\n\n  First <line>\nsecond",
  ".claude/skills/brief/SKILL.md": "---\ndescription: never shown\n---\n",
  ".claude/skills/manual/SKILL.md":
    "---\ndescription: hidden\ndisable-model-invocation: true\n---\n",
  [STYLE_AT]: STYLE,
};

const SETTINGS = {
  // Room for every entry whole: past the default limit all of them are cut.
  skillListingBudgetFraction: 0.05,
  outputStyle: "Terse Talk",
  skillOverrides: { brief: "name-only" },
};

/** Every message names the release that answered and the one modelled. */
const running = onPathClaudeVersion();
const version = `claude ${running ?? "?"}; the renderer models ${VALIDATED_CC_VERSION}`;

/** One scripted session over `files`, and the lines of its first request. */
async function firstRequest(
  files: Record<string, string>,
  userSettings: Readonly<Record<string, unknown>>,
) {
  const run = await runHarnessTest(claudeCode({ userSettings }), {
    project: { files },
    sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
    timeoutMs: 120_000,
    prompt: "hi",
    model: [{ text: "done" }],
  });
  const first =
    run.modelRequests.find((q) => q.sideChannel !== true) ??
    run.modelRequests[0];
  const sent = [
    first?.system ?? "",
    ...(first?.messages ?? []).map((m) => m.text),
  ].join("\n");
  return { run, sent, lines: sent.split("\n") };
}

describe("Claude Code skill listing and output style, as the binary sends them", () => {
  maybe(
    "every rendered entry and the style body reach the model verbatim",
    async () => {
      const { run: r, sent, lines: all } = await firstRequest(FILES, SETTINGS);
      try {
        const lines = new Set(all);
        const rendered = listedIn(claudeCodeLayout, FILES).map(
          (skill) =>
            [
              skill.dirName,
              claudeCodeSkillListing.entry(skill, SETTINGS),
            ] as const,
        );
        // Every rule above produced an entry, and the hidden one none.
        expect(
          rendered.filter(([, e]) => e === null).map(([d]) => d),
          version,
        ).toEqual(["manual"]);
        for (const [, entry] of rendered) {
          if (entry !== null)
            expect(lines.has(entry), `${entry} (${version})`).toBe(true);
        }
        expect(
          [...lines].some((l) => l.startsWith("- manual")),
          version,
        ).toBe(false);
        // The part counts the style's body; that exact text is what arrives.
        const style = styles.read(STYLE_AT, STYLE);
        expect(styleReached(styles, style, r.modelRequests), version).toBe(
          true,
        );
        expect(sent, version).toContain(style.body);
      } finally {
        r.cleanup();
      }
    },
    180_000,
  );
});

/** The listing's entries: the run of `- ` lines after its heading. */
function entries(lines: readonly string[]): readonly string[] {
  const from = lines.findIndex((l) => /skills are available/i.test(l)) + 1;
  const start = lines.findIndex((l, i) => i >= from && l.startsWith("- "));
  const end = lines.findIndex((l, i) => i > start && !l.startsWith("- "));
  return from === 0 || start < 0 ? [] : lines.slice(start, end);
}

/** The entries' size as the budget counts them, a newline each. */
const sizeOf = (list: readonly string[]): number =>
  list.reduce((sum, l) => sum + l.length + 1, 0);

const LONG = 1500;
const WRITTEN = Array.from({ length: 6 }, (_, i) => `mine${String(i)}`);
const LONG_SKILLS = Object.fromEntries(
  WRITTEN.map((name) => [
    `.claude/skills/${name}/SKILL.md`,
    `---\nname: ${name}\ndescription: ${"L".repeat(LONG)}\n---\nbody`,
  ]),
);

describe("the room Claude Code's own skills leave", () => {
  maybe(
    "skills past the limit less the built-in ones are all cut to fit",
    async () => {
      const { run, lines } = await firstRequest(LONG_SKILLS, {});
      try {
        const listed = entries(lines);
        const isMine = (l: string) =>
          WRITTEN.some((w) => l.startsWith(`- ${w}`));
        const mine = listed.filter(isMine);
        const builtIn = sizeOf(listed.filter((l) => !isMine(l)));
        const limit = claudeCodeSkillListing.budget?.limit({}).limit ?? 0;
        // Guards: testbud#1680, a listing read as fitting the whole limit when
        // the harness's own skills had already taken most of it.
        expect(builtIn, version).toBeGreaterThan(0);
        expect(sizeOf(listed), version).toBeLessThanOrEqual(limit);
        expect(mine, version).toHaveLength(WRITTEN.length);
        // Guards: "drops descriptions" said of a harness that cuts each one.
        for (const entry of mine) {
          expect(entry, version).toContain(": L");
          expect(entry.length, version).toBeLessThan(LONG);
        }
        // The number itself moves with a release, so only the pinned one is
        // held to it: a nightly run on a newer one stays about behaviour.
        if (running === VALIDATED_CC_VERSION)
          expect(builtIn, version).toBe(BUILT_IN_SIZE);
      } finally {
        run.cleanup();
      }
    },
    180_000,
  );
});
