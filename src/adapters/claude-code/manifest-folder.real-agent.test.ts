/**
 * What loads out of the manifest folder, held to the real `claude` (2.1.187 and
 * 2.1.358). By itself nothing in `.claude-plugin/` does, `plugin.json` aside; a
 * marketplace that names the folder as a plugin, and a manifest or a marketplace
 * entry that names a file or a folder in it, each make it load. So a folder in
 * there loses something only when no session loads what it holds.
 */
import { join } from "node:path";

import { mapValues } from "remeda";
import { afterAll, describe, expect } from "vitest";

import { strandedFolders } from "../../core/stranded-folders.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { claudeCodeLayout } from "./layout.js";
import {
  AGENT,
  COMMAND,
  DIR,
  HOOKS,
  inside,
  listing,
  loadedIn,
  manifest,
  registers,
  SCRIPT,
  SKILL,
  writes,
  type Laid,
} from "./manifest-folder.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

const tmp = makeTmpDir("claude-manifest-folder");
afterAll(() => {
  cleanupTmpDir(tmp);
});

interface Shape extends Laid {
  /** The files of the manifest folder a session has. */
  readonly loads: readonly string[];
  /** The folder is itself a plugin's root. */
  readonly isPlugin?: true;
  /** The folders in it that lose something. */
  readonly stranded: readonly string[];
}

const ALL = ["skills", "agents", "commands", "hooks"];
const EVERYTHING = [AGENT, COMMAND, HOOKS, SKILL];

const SHAPES: Readonly<Record<string, Shape>> = {
  "nothing names it": {
    files: (log) => ({ ...inside(log), ...manifest() }),
    loads: [],
    stranded: ALL,
  },
  "a marketplace names the repository's root": {
    files: (log) => ({
      ...inside(log),
      ...manifest(),
      ...listing({ source: "./" }),
    }),
    installed: true,
    loads: [],
    stranded: ALL,
  },
  "a marketplace names the folder as a plugin": {
    files: (log) => ({
      ...inside(log),
      ...manifest(),
      ...listing({ source: "./.claude-plugin" }),
    }),
    installed: true,
    isPlugin: true,
    loads: EVERYTHING,
    stranded: [],
  },
  "the manifest names all of it": {
    files: (log) => ({
      ...inside(log),
      ...manifest({
        skills: "./.claude-plugin/skills/",
        commands: "./.claude-plugin/commands/",
        agents: [`./${AGENT}`],
        hooks: `./${HOOKS}`,
      }),
    }),
    loads: EVERYTHING,
    stranded: [],
  },
  "the manifest names one skill": {
    files: (log) => ({
      ...inside(log),
      ...manifest({ skills: ["./.claude-plugin/skills/dig"] }),
    }),
    loads: [SKILL],
    stranded: ["agents", "commands", "hooks"],
  },
  // Agents and hooks are named by file alone.
  "the manifest names its hooks folder": {
    files: (log) => ({
      ...inside(log),
      ...manifest({ hooks: "./.claude-plugin/hooks/" }),
    }),
    loads: [],
    stranded: ALL,
  },
  "the manifest names a path without ./": {
    files: (log) => ({
      ...inside(log),
      ...manifest({ commands: ".claude-plugin/commands" }),
    }),
    loads: [],
    stranded: ALL,
  },
  "a marketplace entry names the files": {
    files: (log) => ({
      ...inside(log),
      ...manifest(),
      ...listing({
        source: "./",
        skills: ["./.claude-plugin/skills/dig"],
        commands: ["./.claude-plugin/commands/"],
        agents: [`./${AGENT}`],
      }),
    }),
    installed: true,
    loads: [AGENT, COMMAND, SKILL],
    stranded: ["hooks"],
  },
  "a marketplace entry lists the whole folder as skills": {
    files: (log) => ({
      ...inside(log),
      ...manifest(),
      ...listing({ source: "./", skills: ["./.claude-plugin"] }),
    }),
    installed: true,
    loads: [],
    stranded: ALL,
  },
  "a marketplace entry lists the skills folder": {
    files: (log) => ({
      ...inside(log),
      ...manifest(),
      ...listing({ source: "./", skills: ["./.claude-plugin/skills"] }),
    }),
    installed: true,
    loads: [SKILL],
    stranded: ["agents", "commands", "hooks"],
  },
  // The agent's file and the skill's are commands then.
  "a marketplace entry lists the whole folder as commands": {
    files: (log) => ({
      ...inside(log),
      ...manifest(),
      ...listing({ source: "./", commands: ["./.claude-plugin"] }),
    }),
    installed: true,
    loads: [AGENT, COMMAND, SKILL],
    stranded: ["hooks"],
  },
  "a root hook runs a script in it": {
    files: (log) => ({
      ...manifest(),
      "hooks/hooks.json": registers(`sh "\${CLAUDE_PLUGIN_ROOT}/${SCRIPT}"`),
      [SCRIPT]: writes(log, SCRIPT),
    }),
    loads: [SCRIPT],
    stranded: [],
  },
  "it holds notes": {
    files: () => ({ ...manifest(), [`${DIR}/commands/README.txt`]: "Notes\n" }),
    loads: [],
    stranded: [],
  },
};

describe("the manifest folder", () => {
  const it = testOnAgent(claudeCodeRuntime);
  mapValues(SHAPES, (shape, name) => {
    it(
      name,
      async () => {
        const loaded = await loadedIn(
          join(tmp, name.replaceAll(/\W+/g, "-")),
          shape,
        );
        expect(loaded).toEqual(shape.loads);
        // Guards: a folder charged as unloaded while a session has what is in it.
        expect(
          strandedFolders(claudeCodeLayout, {
            dir: DIR,
            files: Object.keys(shape.files("")),
            loaded,
            pluginRoots: shape.isPlugin === true ? [DIR] : [],
          }),
        ).toEqual(shape.stranded);
      },
      60_000,
    );
  });
});
