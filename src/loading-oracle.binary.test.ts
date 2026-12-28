/**
 * testbud's rules about which skills, agents and commands an agent loads, held
 * to the real agent.
 *
 * WHY IT EXISTS. A loading rule here (a folder in a layout, how deep skills are
 * looked for) is a claim about a program somebody else writes. Documentation
 * can be silent or behind, and the program can change with no change of ours,
 * so the only thing that confirms the claim is the agent itself. This test puts
 * a file in every folder any tool reads, starts the real agent there, and
 * compares what it says it loaded with what testbud says it loads.
 *
 * WHEN IT FAILS, THE RULE IS WRONG OR STALE, so fix the rule and not the
 * expectation. Nothing is written down here to edit: the expected side is
 * testbud's own reading. The one hand-written part is each harness's `limits`,
 * the differences kept on purpose, and a limit is a decision with its reason,
 * never the way to turn a new difference green.
 *
 * Both directions count. A file the agent loads and testbud does not is a skill
 * nobody checks; a file testbud reads and the agent does not is a grade for
 * something that never runs.
 *
 * WHAT IT DOES NOT COVER:
 * - a folder that no layout and no row of `./unsupported-tools.ts` mentions: no
 *   file is put there, so an agent that starts reading one goes unseen;
 * - what a harness's answer leaves out: each probe says so (`does-not-say`);
 * - folders outside the repository (a home, a managed one), and links.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import picomatch from "picomatch";
import {
  difference,
  entries,
  intersection,
  isDefined,
  mapValues,
  pickBy,
  pipe,
  unique,
} from "remeda";
import { afterAll, beforeAll, expect, test } from "vitest";

/* eslint-disable local/no-harness-names -- a harness is asked in its own words, by the probe in its own folder; `suite` below fails to compile until a new harness has one */
import { claudeLoads } from "./adapters/claude-code/loaded-session.test-support.js";
import { codexLoads } from "./adapters/codex/loaded-session.test-support.js";
/* eslint-enable local/no-harness-names */
import type { TestableAdapter } from "./core/harness-test-spec.js";
import type { SurfaceKind } from "./core/layout.js";
import type { FileFolder, FolderScope } from "./core/layout-files.js";
import { foldersOf } from "./core/layout-lists.js";
import type { ReadSurfaces } from "./core/read-surface.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { diskView } from "./host/disk-view.io.js";
import { REGISTERED_LAYOUTS } from "./layout-registry.js";
import { loadPlugin } from "./plugin-loader.js";
import { loadedFiles, readSurfaces } from "./read-surfaces.js";
import { makeClassifier } from "./scan-core.js";
import { testWithBinary } from "./testing/binaries.test-support.js";
import { suite } from "./testing/harnesses.test-support.js";
import type {
  AgentSession,
  KnownLimit,
  LoadingProbe,
  SessionName,
} from "./testing/loaded-session.test-support.js";
import {
  loadingMatrix,
  NESTED,
  writeMatrix,
} from "./testing/loading-matrix.test-support.js";
import { UNSUPPORTED_TOOLS } from "./unsupported-tools.js";

const KINDS = ["skill", "agent", "command"] as const;

// The agent reports real paths, and a Mac's temp folder is a link.
const tmp = realpathSync(makeTmpDir("loading-oracle"));
const REPO = join(tmp, "repo");
/** The same files with no plugin manifest at the root: a repository that is no plugin. */
const LOOSE = join(tmp, "loose");
const EMPTY = join(tmp, "empty");
const MATRIX = loadingMatrix(REGISTERED_LAYOUTS, UNSUPPORTED_TOOLS);
const ROOT_MANIFESTS = REGISTERED_LAYOUTS.flatMap((l) =>
  l.manifests.map((m) => m.path),
);
const PATH_OF: ReadonlyMap<string, string> = new Map(
  MATRIX.flatMap(({ id, path }) => (id === null ? [] : [[id, path] as const])),
);

beforeAll(() => {
  writeMatrix(REPO, MATRIX);
  // An agent walks up from its folder to the repository's root, and Codex asks
  // git itself where that is: an empty `.git` folder is not one.
  execFileSync("git", ["init", "--quiet", REPO]);
  writeMatrix(
    LOOSE,
    MATRIX.filter(({ path }) => !ROOT_MANIFESTS.includes(path)),
  );
  execFileSync("git", ["init", "--quiet", LOOSE]);
  mkdirSync(EMPTY);
});
afterAll(() => {
  cleanupTmpDir(tmp);
});

/** One start of the agent, and the folders testbud reads to say the same. */
interface Start {
  readonly session: Omit<AgentSession, "home">;
  /**
   * testbud reads one folder at a time and the agent walks up, so the nested
   * session is the reading of its folder and of the root above it.
   */
  readonly reads: readonly string[];
  /** Whether the agent has the folder as its project or as an installed plugin. */
  readonly as: FolderScope;
  /** Defaults to {@link REPO}. */
  readonly repo?: string;
}

const STARTS: Readonly<Record<SessionName, Start>> = {
  root: { session: { cwd: REPO }, reads: [""], as: "project" },
  nested: {
    session: { cwd: join(REPO, NESTED) },
    reads: ["", NESTED],
    as: "project",
  },
  loose: { session: { cwd: LOOSE }, reads: [""], as: "project", repo: LOOSE },
  installed: {
    session: { cwd: EMPTY, plugin: REPO },
    reads: [""],
    as: "plugin",
  },
};

const STARTED: Readonly<Record<SessionName, string>> = {
  root: "started at the repository's root",
  nested: "started in a folder of the repository",
  loose: "started in a repository that is no plugin",
  installed: "with the repository installed as a plugin",
};

/** What testbud reads in `folder`, as its scan does. */
function readingOf(
  { layout, dialect }: TestableAdapter,
  folder: string,
  repo = REPO,
): ReadSurfaces {
  const view = diskView(join(repo, folder));
  return readSurfaces(
    loadedFiles(loadPlugin(view, layout), makeClassifier(layout), view.root),
    { view, layout, dialect, roots: [] },
  );
}

/** The files of one kind testbud says the agent has in this start. */
function readBy(
  adapter: TestableAdapter,
  kind: SurfaceKind,
  { reads, as, repo }: Start,
): readonly string[] {
  const isIn = (folders: readonly FileFolder[]) => (path: string) =>
    folders.some(({ dir }) => path.startsWith(`${dir}/`));
  const isInKind = isIn(foldersOf(adapter.layout, kind, "project"));
  const isInAny = isIn(
    KINDS.flatMap((k) => foldersOf(adapter.layout, k, "project")),
  );
  // A plugin's files may be in a folder only its manifest names, so they are
  // the ones no project folder holds.
  // With no plugin at the root there is one start, so all testbud reads is in it.
  const isInScope = (path: string): boolean =>
    repo === LOOSE || (as === "project" ? isInKind(path) : !isInAny(path));
  return reads.flatMap((folder) => {
    const read = readingOf(adapter, folder, repo)[kind];
    return read
      .map((s) => s.entry.path)
      .filter(isInScope)
      .map((path) => join(folder, path));
  });
}

/** The files testbud says the agent never loads, below the folders of this start. */
const reportedIn = (
  adapter: TestableAdapter,
  { reads, repo }: Start,
): readonly string[] =>
  reads.flatMap((folder) =>
    readingOf(adapter, folder, repo).notLoaded.map(({ entry }) =>
      join(folder, entry.path),
    ),
  );

const inOrder = (paths: readonly string[]): readonly string[] =>
  [...unique(paths)].sort((a, b) => a.localeCompare(b));

/** testbud's reading, with the differences kept on purpose. */
function expectedOf(
  read: readonly string[],
  limits: readonly KnownLimit[],
): readonly string[] {
  const matching = (is: KnownLimit["is"]) =>
    picomatch(
      limits.filter((l) => l.is === is).map((l) => l.files),
      { dot: true },
    );
  const missed = matching("loaded, not read");
  const extra = matching("read, not loaded");
  return inOrder([
    ...read.filter((path) => !extra(path)),
    ...[...PATH_OF.values()].filter((path) => missed(path)),
  ]);
}

/** The kinds the agent's answer names, with the matrix files each holds. */
function loadedIn(
  answer: ReturnType<LoadingProbe["ask"]>,
): Partial<Record<SurfaceKind, readonly string[]>> {
  return pipe(
    answer,
    mapValues((loaded) =>
      loaded.kind === "lists"
        ? // A name no file here has is the agent's own, built in.
          inOrder(loaded.names.flatMap((name) => PATH_OF.get(name) ?? []))
        : undefined,
    ),
    pickBy(isDefined),
  );
}

const loadsAsRead =
  (probe: LoadingProbe) =>
  (adapter: TestableAdapter): void => {
    const it = testWithBinary(adapter.runtime.agentBinary);
    const has = (scope: FolderScope): boolean =>
      KINDS.some((kind) => foldersOf(adapter.layout, kind, scope).length > 0);
    // A harness with no plugin folder has no installed plugin to start with.
    for (const [name, start] of entries(STARTS).filter(([, s]) => has(s.as)))
      it(STARTED[name], () => {
        const home = join(tmp, "home", adapter.name, name);
        const loaded = loadedIn(probe.ask({ ...start.session, home }));
        // THE CONTROL: an agent that answered nothing would agree with anything.
        expect(Object.values(loaded).flat()).not.toEqual([]);
        const limitsOn = (kind: SurfaceKind) =>
          probe.limits.filter((l) => l.in === name && l.surface === kind);
        expect(loaded).toEqual(
          mapValues(loaded, (_, kind) =>
            expectedOf(readBy(adapter, kind, start), limitsOn(kind)),
          ),
        );
        // Guards (P0): a skill somebody uses, reported as one that never loads.
        expect(
          intersection(
            Object.values(loaded).flat(),
            reportedIn(adapter, start),
          ),
        ).toEqual([]);
      });
  };

/** The skills in the harness's own folders that testbud neither reads nor reports. */
function passedOver(adapter: TestableAdapter): readonly string[] {
  const { skill, notLoaded } = readingOf(adapter, "");
  const own = foldersOf(adapter.layout, "skill").map((f) => `${f.dir}/`);
  const files = MATRIX.map((f) => f.path).filter(
    (path) =>
      path.endsWith("/SKILL.md") && own.some((dir) => path.startsWith(dir)),
  );
  // THE CONTROL: with no skill to look for, none would be missing.
  expect(files).not.toEqual([]);
  return difference(
    files,
    [...skill, ...notLoaded].map((s) => s.entry.path),
  );
}

/**
 * The other half of an honest answer, and it needs no agent: a skill the agent
 * never offers is named, not passed over in silence. `except` is what testbud
 * leaves unsaid on purpose.
 */
const saysWhatItLeaves =
  (except: string) =>
  (adapter: TestableAdapter): void => {
    test(`each skill in the folders of ${adapter.name} is read or reported`, () => {
      const isExcepted = picomatch(except, { dot: true });
      expect(passedOver(adapter).filter((p) => !isExcepted(p))).toEqual([]);
    });
  };

/* eslint-disable local/no-harness-names -- the probes imported above */
suite("the agent loads what testbud reads, and nothing else", {
  "claude-code": loadsAsRead(claudeLoads),
  codex: loadsAsRead(codexLoads),
});
suite("testbud passes no skill over in silence", {
  // A plugin put in the skills folder: a skill among its agents or commands.
  "claude-code": saysWhatItLeaves(
    ".claude/skills/drop-in/{agents,commands}/**",
  ),
  // The two rules of its own depth: a hidden folder, and one folder too deep.
  codex: saysWhatItLeaves("**/skills/{.hidden,d1/d2/d3/d4/d5/d6}/**"),
});
/* eslint-enable local/no-harness-names */
