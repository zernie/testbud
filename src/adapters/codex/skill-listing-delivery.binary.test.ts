/**
 * DRIFT TEST for the always-loaded context on Codex: the skill-listing entries
 * `codexSkillListing` renders must appear in the first request real `codex`
 * sends to the scripted Responses mock, and the skills it refuses must not
 * (harness tier: no key, no cost; skipped where `codex` is absent, installed
 * in CI). The Claude Code twin is
 * `src/adapters/claude-code/skill-listing-delivery.binary.test.ts`.
 *
 * The LOCATOR is the one part compared loosely: Codex prints either the
 * absolute path or an alias (`r1/<path under the skills folder>`), whichever
 * renders cheaper on that machine, and the entry deliberately writes the
 * repo-relative path instead (see `skill-listing.ts`). Everything before
 * `(file: ` must match exactly, and the path must end in the skill's path under
 * the folder.
 *
 * Run twice: as Codex ships, which lists a skill by name alone since 0.176.0,
 * and with the committed feature that brings descriptions back.
 */
import { describe, expect } from "vitest";

import { projectHome } from "../../core/layout-lists.js";
import { runHarnessTest } from "../../entries/index.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { listedIn } from "../../testing/listed-skills.test-support.js";
import { codex } from "./harness.js";
import { codexLayout } from "./layout.js";
import { codexRuntime } from "./runtime.js";
import { codexSkillListing } from "./skill-listing.js";

// Guards: testbud#984 — where CI requires codex, a missing or broken codex
// fails these tests by name instead of skipping them.
const maybe = testWithBinary(codexRuntime.agentBinary);

const skill = (fm: string): string => `---\n${fm}\n---\nbody`;

/** Listed: each rendering rule. Not listed: each refusal. */
const FILES: Record<string, string> = {
  ".agents/skills/plain/SKILL.md": skill(
    "name: plain\ndescription: Run <cmd> now",
  ),
  ".agents/skills/multi/SKILL.md": skill(
    "name: multi\ndescription: |\n  line one\n  line   two",
  ),
  ".agents/skills/emoji/SKILL.md": skill(
    `name: emoji\ndescription: ${"😀".repeat(1100)}`,
  ),
  ".agents/skills/group/nested/SKILL.md": skill(
    "name: nested\ndescription: Nested one",
  ),
  ".agents/skills/a/b/c/d/e/f/SKILL.md": skill(
    "name: deepsix\ndescription: six down",
  ),
  ".agents/skills/nofm/SKILL.md": "just a body",
  ".agents/skills/nodesc/SKILL.md": skill("name: nodesc"),
  ".agents/skills/longname/SKILL.md": skill(
    `name: ${"n".repeat(65)}\ndescription: too long`,
  ),
  ".agents/skills/.hidden/h/SKILL.md": skill("name: hid\ndescription: hidden"),
  ".agents/skills/a/b/c/d/e/f/g/SKILL.md": skill(
    "name: deepseven\ndescription: seven down",
  ),
};
const REFUSED = ["nofm", "nodesc", "n".repeat(65), "hid", "deepseven"];

/** What the committed `.codex/config.toml` says, as text and as parsed. */
const AS_SHIPPED = { toml: "", settings: {} };
const WITH_DESCRIPTIONS = {
  toml: "[features]\nomit_skill_descriptions = false\n",
  settings: { features: { omit_skill_descriptions: false } },
};

/** The lines of the first request real codex sends for these files. */
async function firstRequest(
  files: Record<string, string>,
): Promise<readonly string[]> {
  const run = await runHarnessTest(codex(), {
    project: { files },
    prompt: "hi",
    model: [{ text: "done" }],
    timeoutMs: 80_000,
    sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
  });
  try {
    return (run.modelRequests[0]?.messages ?? []).flatMap((m) =>
      m.text.split("\n"),
    );
  } finally {
    run.cleanup();
  }
}

/** The entries testbud renders, each split round the per-machine locator. */
const rendered = (settings: Readonly<Record<string, unknown>>) =>
  listedIn(codexLayout, FILES).flatMap((s) => {
    const entry = codexSkillListing.entry(s, settings);
    const home = projectHome(codexLayout, "skill") ?? "";
    return entry === null
      ? []
      : [
          {
            head: entry.slice(0, entry.lastIndexOf("(file: ") + 7),
            tail: `${s.path.slice(home.length + 1)})`,
          },
        ];
  });

describe("Codex skill listing, as the binary sends it", () => {
  for (const [how, { toml, settings }] of [
    ["by name alone, as it ships", AS_SHIPPED],
    ["with descriptions, when the project asks", WITH_DESCRIPTIONS],
  ] as const)
    maybe(
      `${how}: every rendered entry and no refused skill`,
      async () => {
        const lines = await firstRequest({
          ...FILES,
          ".codex/config.toml": toml,
        });
        const entries = rendered(settings);
        expect(entries).toHaveLength(5);
        // Guards: testbud#1680, descriptions counted that Codex no longer sends.
        for (const { head, tail } of entries)
          expect(
            lines.some((l) => l.startsWith(head) && l.endsWith(tail)),
            head,
          ).toBe(true);
        for (const name of REFUSED)
          expect(
            lines.some((l) => l.startsWith(`- ${name}:`)),
            name,
          ).toBe(false);
      },
      90_000,
    );
});
