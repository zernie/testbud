/**
 * Which skills, agents and commands each of two sessions has, held to the real
 * program: one in a repository, and one with that repository installed as a
 * plugin. When this fails, the reading is wrong or stale: fix
 * `./plugin-folders.ts`, not the case.
 *
 * WHAT IT DOES NOT COVER: a plugin put into `.claude/skills/` and the depths a
 * skill loads at (`../../loading-oracle.binary.test.ts`), and a marketplace.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { mapValues } from "remeda";
import { afterAll, describe, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import type { LoadAnswer } from "../../core/load.js";
import { makeUnionClassifier } from "../../scan-core.js";
import { answerFor } from "../../found-surfaces.js";
import { diskView } from "../../host/disk-view.io.js";
import { loadForScan } from "../../plugin-loader.js";
import { loadedFiles } from "../../read-surfaces.js";
import { repoOf } from "../../surface-repo.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { claudeCodeLayout } from "./layout.js";
import { claudeLoads } from "./loaded-session.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

const MANIFEST = ".claude-plugin/plugin.json";

const headed = (name: string): string =>
  `---\nname: ${name}\ndescription: Use when asked for ${name}.\n---\nDo it.\n`;
const manifest = (more: object) => ({
  [MANIFEST]: JSON.stringify({ name: "p", version: "1.0.0", ...more }),
});

/** One of each kind in the project's folders and in a plugin's. */
const BOTH = {
  ".claude/skills/own-skill/SKILL.md": headed("own-skill"),
  ".claude/agents/own-agent.md": headed("own-agent"),
  ".claude/commands/own-command.md": "Do it.\n",
  "skills/root-skill/SKILL.md": headed("root-skill"),
  "agents/root-agent.md": headed("root-agent"),
  "commands/root-command.md": "Do it.\n",
  "extra/listed-skill/SKILL.md": headed("listed-skill"),
};

const REPOSITORIES: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    "no plugin": BOTH,
    "a plugin": { ...BOTH, ...manifest({}) },
    "a plugin whose manifest lists a skill": {
      ...BOTH,
      ...manifest({ skills: ["./extra/listed-skill"] }),
    },
    "a plugin whose manifest lists the project's skills": {
      ...BOTH,
      ...manifest({ skills: ["./.claude/skills"] }),
    },
  };

/** The names the files above go by; any other is the agent's own. */
const NAMES = Object.keys(BOTH).map((path) => nameOf(path));

function nameOf(path: string): string {
  return basename(path) === "SKILL.md"
    ? basename(dirname(path))
    : basename(path, ".md");
}

const inOrder = (names: readonly string[]): readonly string[] =>
  [...names].sort((a, b) => a.localeCompare(b));

const tmp = makeTmpDir("surface-loading");
afterAll(() => {
  cleanupTmpDir(tmp);
});

function laid(name: string, files: Readonly<Record<string, string>>) {
  const at = join(tmp, name.replaceAll(/\W/g, "-"));
  Object.entries(files).forEach(([path, text]) => {
    mkdirSync(dirname(join(at, "repo", path)), { recursive: true });
    writeFileSync(join(at, "repo", path), text);
  });
  mkdirSync(join(at, "empty"));
  return at;
}

/** What the agent has in one session. */
const hasIn = (at: string, as: "project" | "plugin") =>
  mapValues(
    claudeLoads.ask({
      home: join(at, `home-${as}`),
      ...(as === "project"
        ? { cwd: join(at, "repo") }
        : { cwd: join(at, "empty"), plugin: join(at, "repo") }),
    }),
    (loaded) =>
      loaded.kind === "lists"
        ? inOrder(
            loaded.names
              .map((name) => name.split(":").at(-1) ?? name)
              .filter((name) => NAMES.includes(name)),
          )
        : loaded.kind,
  );

const FIELDS = {
  skill: "skills",
  agent: "agents",
  command: "commands",
} as const;

/** The adapter's answer about the repository, kind by kind. */
function answersFor(at: string) {
  const layout = claudeCodeLayout;
  const view = diskView(join(at, "repo"));
  const { loaded } = loadForScan(view, layout);
  const listed = loadedFiles(loaded, makeUnionClassifier([layout]), view.root);
  const asked = {
    view,
    layout,
    roots: [],
    dialect: {},
    repo: repoOf({ view }),
  };
  const answers = mapValues(
    listed,
    (files, kind): LoadAnswer => answerFor(kind, files, asked),
  );
  return {
    readFor: (as: "project" | "plugin") =>
      mapValues(FIELDS, (field, kind) =>
        inOrder((answers[kind][as]?.[field] ?? []).map((e) => nameOf(e.path))),
      ),
    left: Object.values(answers).flatMap((a) =>
      a.notLoaded.map((n) => n.entry.path),
    ),
  };
}

describe("each session has what testbud says it has", () => {
  const it = testWithBinary(claudeCodeRuntime.agentBinary);
  for (const [name, files] of Object.entries(REPOSITORIES))
    it(name, () => {
      const at = laid(name, files);
      const { readFor, left } = answersFor(at);
      // THE CONTROL: a session with nothing would agree with an empty reading.
      expect(readFor("project").skill).toEqual(["own-skill"]);
      expect(hasIn(at, "project")).toEqual(readFor("project"));
      if (MANIFEST in files) {
        // Guards (P0): a skill people installed, reported as one nobody has.
        expect(hasIn(at, "plugin")).toEqual(readFor("plugin"));
        expect(left).toEqual([]);
      } else {
        expect(readFor("plugin")).toEqual({
          skill: [],
          agent: [],
          command: [],
        });
        expect(left).toEqual([
          "skills/root-skill/SKILL.md",
          "agents/root-agent.md",
          "commands/root-command.md",
        ]);
      }
    });
});
