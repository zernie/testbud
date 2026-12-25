/**
 * The skills a run loads, found on this machine's disk for each harness
 * (`./eval-kit-skills.ts`) and read through the inputs an eval's `cases` and
 * `task` get, beside what the run's own agent is started with: the plan checks a scorer's skill against this list, so a skill
 * missing here is refused though the run has it, and one listed for nothing
 * is a check that can never match.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { expect, it, onTestFinished } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { SkillsSetup } from "./core/eval-kit/samples.js";
import { foldersOf, projectHome } from "./core/layout-lists.js";
import { pluginFormats, writtenFormat } from "./plugin-format.js";
import { servedLedger } from "./core/served-model.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { kitRun } from "./eval-kit-adapter.js";
import { portOf, seen, silent } from "./eval-kit-live.test-support.js";
import { committedRepo } from "./eval-kit-workspace.test-support.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

const skillText = (name: string): string =>
  `---\nname: ${name}\ndescription: Does ${name}.\n---\nbody\n`;

/** `dir` holding one `SKILL.md` folder per name. */
function skillsIn(dir: string, ...names: readonly string[]): string {
  names.forEach((name) => {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "SKILL.md"), skillText(name));
  });
  return dir;
}

/** A plugin dir named `name` that carries `skills`. */
function pluginNamed(name: string, ...skills: readonly string[]): string {
  const dir = makeTmpDir("kit-skills");
  const manifest = join(dir, writtenFormat(pluginFormats()).manifest.path);
  mkdirSync(join(manifest, ".."), { recursive: true });
  writeFileSync(manifest, JSON.stringify({ name }));
  skillsIn(join(dir, "skills"), ...skills);
  return dir;
}

/** A repository whose one commit holds a skill in each folder of `skills`, and ignores every folder named `wip`. */
function repoWith(...skills: readonly string[]): string {
  const { dir, drop } = committedRepo({
    ".gitignore": "wip/\n",
    ...Object.fromEntries(
      skills.map((at) => [`${at}/SKILL.md`, skillText(basename(at))]),
    ),
  });
  onTestFinished(drop);
  return dir;
}

/** The names of the skill folders in `dir`. */
const foldersIn = (dir: string): readonly string[] =>
  existsSync(dir) ? readdirSync(dir) : [];

/**
 * What the agent of a run with `setup` is started with on `adapter`'s
 * harness: the skills in its plugin dirs and its project, and those dirs.
 */
async function startedWith(adapter: HarnessAdapter, setup: SkillsSetup) {
  const home = projectHome(adapter.layout, "skill") ?? "none";
  const got: { readonly skills: string[]; readonly dirs: string[] } = {
    skills: [],
    dirs: [],
  };
  const port = await portOf(adapter, ({ cwd, pluginDirs = [] }) => {
    const folders = pluginDirs.map((dir) => join(dir, "skills"));
    got.dirs.push(...pluginDirs);
    got.skills.push(...[join(cwd, home), ...folders].flatMap(foldersIn));
    return silent();
  });
  await seen(port, { prompt: "p", ...setup }, () => undefined);
  return got;
}

/** The ids of the skills `setup` loads on `adapter`'s harness. */
async function idsOn(
  adapter: HarnessAdapter,
  setup: SkillsSetup,
  machine = evalKitMachine,
): Promise<readonly string[]> {
  const def = {
    cases: () => [{}],
    trials: 1,
    task: () => ({ prompt: "p" }),
    score: () => 1,
    report: () => ({}),
  };
  const { io } = await kitRun(adapter, def, {
    host: undefined,
    proc: testProc(),
    machine,
    served: servedLedger(),
  });
  return io.skills(setup).map((s) => s.id);
}

const plugin = (dir: string) => ({ kind: "plugin", dir }) as const;
const loose = (dir: string) => ({ kind: "skills", dir }) as const;

sharedSuite("the skills a setup loads", (adapter) => {
  /** The folder this harness finds a project's own skills in. */
  const home = projectHome(adapter.layout, "skill") ?? "none";

  it("are its extensions' and its project's own, each by its author's name", async () => {
    const work = repoWith(join(home, "own"));
    const setup = {
      extensions: [
        plugin(pluginNamed("kit", "tdd")),
        loose(skillsIn(makeTmpDir("kit-loose"), "wave")),
      ],
      project: { dir: work },
    };
    // Guards (P1): a check of the project's own skill is not refused as one no run loads.
    expect(await idsOn(adapter, setup)).toEqual(["own", "tdd", "wave"]);
  });

  it("are read from a made-up project's files and from an overlay", async () => {
    const files = { [`${home}/own/SKILL.md`]: skillText("own") };
    expect(await idsOn(adapter, { project: { files } })).toEqual(["own"]);
    const dir = repoWith();
    expect(await idsOn(adapter, { project: { dir, overlay: files } })).toEqual([
      "own",
    ]);
  });

  it("are none where the setup installs none", async () => {
    // Guards: the author's own machine lends a run no skill.
    expect(await idsOn(adapter, {})).toEqual([]);
  });
});

sharedSuite("the skills of a setup that cannot be loaded", (adapter) => {
  it.each<[string, (dir: string) => SkillsSetup, RegExp]>([
    [
      "a dir that is not there",
      (dir) => ({ extensions: [plugin(join(dir, "nope"))] }),
      /does not exist/,
    ],
    [
      "a loose dir with no skill folder",
      (dir) => ({ extensions: [loose(dir)] }),
      /holds no skill folder/,
    ],
    [
      "an ignored path that was not built",
      (dir) => ({
        extensions: [
          { ...plugin(dir), dir: repoWith(), includeIgnored: ["dist"] },
        ],
      }),
      /"dist" is not in the work tree; build/,
    ],
  ])("refuse %s", async (_what, setup, why) => {
    // Guards (P0): a setup that installs nothing is never measured as a skill that did not fire.
    await expect(
      idsOn(adapter, setup(makeTmpDir("kit-empty"))),
    ).rejects.toThrow(why);
  });

  it("are told apart by plugin where two share a name, or refused where the harness cannot", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const setup = {
      extensions: ["a", "b"].map((name) => plugin(pluginNamed(name, "tdd"))),
    };
    const distinct =
      live.skillId?.("tdd", { name: "a" }) !==
      live.skillId?.("tdd", { name: "b" });
    // Guards (P0): two skills one harness calls alike are never scored as one.
    if (distinct)
      expect(await idsOn(adapter, setup)).toEqual(["a:tdd", "b:tdd"]);
    else
      await expect(idsOn(adapter, setup)).rejects.toThrow(/"tdd" comes from/);
  });
});

/** A repository whose commit holds the skill `then` in the folder `home`, and whose checkout holds `now` instead. */
function movedRepo(home: string): string {
  const dir = repoWith(`${home}/then`);
  rmSync(join(dir, home, "then"), { recursive: true });
  skillsIn(join(dir, home), "now");
  return dir;
}

/** Whether `adapter`'s harness starts its agent in a workspace copy. */
async function runsWorkspaces(adapter: HarnessAdapter): Promise<boolean> {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const { runDefaults } = await adapter.liveDriver();
  return runDefaults?.experimental_workspace?.kind === "in-cwd";
}

sharedSuite(
  "the skills listed for a setup are those its run loads",
  (adapter) => {
    const home = projectHome(adapter.layout, "skill") ?? "none";

    it.each([
      ["a plugin", "plugin", "skills/"],
      ["a folder of loose skills", "skills", ""],
    ] as const)(
      "an ignored one in %s only when it is named",
      async (_what, kind, at) => {
        const dir = repoWith(`${at}kept`);
        skillsIn(join(dir, at), "wip");
        const bare = { extensions: [{ kind, dir }] };
        const named = {
          extensions: [{ kind, dir, includeIgnored: [`${at}wip`] }],
        };
        const run = await startedWith(adapter, bare);
        // Guards (P0): an eval loads an ignored skill exactly when a harness test with its setup does.
        expect(run.skills).toEqual(["kept"]);
        expect(await idsOn(adapter, bare)).toEqual(["kept"]);
        expect((await startedWith(adapter, named)).skills).toEqual([
          "kept",
          "wip",
        ]);
        expect(await idsOn(adapter, named)).toEqual(["kept", "wip"]);
        // Guards (P0): the agent is handed a copy, never the author's dir.
        expect(run.dirs).toHaveLength(1);
        expect(run.dirs).not.toContain(dir);
      },
    );

    it.each([
      ["whole", false],
      ["stubbed", true],
    ])(
      "the ones a project named as a plugin keeps where its harness reads them, %s",
      async (_how, stubSkillBodies) => {
        const extensions = [plugin(repoWith(`${home}/own`))];
        const setup = { extensions, stubSkillBodies };
        // Guards (P1): a skill the run installs is not refused as one no run loads.
        expect(await idsOn(adapter, setup)).toEqual(["own"]);
        expect((await startedWith(adapter, setup)).skills).toEqual(["own"]);
      },
    );

    it("an ignored one of the project only when it is named", async () => {
      const dir = repoWith(`${home}/kept`);
      skillsIn(join(dir, home), "wip");
      const named = { dir, includeIgnored: [`${home}/wip`] };
      // Guards (P0): a check of a skill the copy lacks is refused, not measured as never firing.
      expect(await idsOn(adapter, { project: { dir } })).toEqual(["kept"]);
      expect(await idsOn(adapter, { project: named })).toEqual(["kept", "wip"]);
    });
  },
);

sharedSuite("the skills of a project named as a plugin", (adapter) => {
  const homes = foldersOf(adapter.layout, "skill", "project").map((f) => f.dir);
  it.each([
    ...homes.map((dir) => [dir, [dir]] as const),
    ["all of them", homes] as const,
  ])(
    "the ones a project named as a plugin keeps in %s",
    async (_where, dirs) => {
      const names = dirs.map((_, n) => `own-${n}`);
      const own = dirs.map((dir, n) => `${dir}/own-${n}`);
      const setup = { extensions: [plugin(repoWith(...own))] };
      // Guards (P0): a trigger rate measured without the skills of the harness's second folder.
      expect(await idsOn(adapter, setup)).toEqual(names);
      expect((await startedWith(adapter, setup)).skills).toEqual(names);
    },
  );
});

sharedSuite("the skills listed for a setup at a commit", (adapter) => {
  const home = projectHome(adapter.layout, "skill") ?? "none";

  it("are those of the project's commit, not of the checkout", async () => {
    const setup = { project: { dir: movedRepo(home), ref: "HEAD" } };
    // Guards (P0): a skill only the commit holds is not refused, and one only the checkout holds is not advertised.
    expect(await idsOn(adapter, setup)).toEqual(["then"]);
    expect((await startedWith(adapter, setup)).skills).toEqual(["then"]);
  });

  it("are those of the workspace's commit, or the run's own refusal", async () => {
    const setup = {
      experimental_workspace: { dir: movedRepo(home), ref: "HEAD" },
    };
    if (await runsWorkspaces(adapter)) {
      // Guards (P0): as for a project's commit.
      expect(await idsOn(adapter, setup)).toEqual(["then"]);
      expect((await startedWith(adapter, setup)).skills).toEqual(["then"]);
      return;
    }
    // Guards: a harness that runs no workspace lists no skill for one.
    await expect(idsOn(adapter, setup)).rejects.toThrow(/workspace copy/);
    await expect(startedWith(adapter, setup)).rejects.toThrow(/workspace copy/);
  });
});

sharedSuite("the copies a setup's skills are read from", (adapter) => {
  it("are gone afterwards, also when it is refused", async () => {
    const trees: string[] = [];
    const machine = {
      ...evalKitMachine,
      tree: () => {
        const dir = evalKitMachine.tree();
        trees.push(dir);
        return dir;
      },
    };
    const good = plugin(pluginNamed("kit", "tdd"));
    const bad = loose(makeTmpDir("kit-empty"));
    await idsOn(adapter, { extensions: [good] }, machine);
    await expect(
      idsOn(adapter, { extensions: [good, bad] }, machine),
    ).rejects.toThrow(/holds no skill folder/);
    const port = await portOf(adapter, silent, { machine });
    await expect(
      seen(port, { prompt: "p", extensions: [good, bad] }, () => undefined),
    ).rejects.toThrow(/holds no skill folder/);
    // Guards: neither a list nor a refused run leaves a copy of the author's plugin behind.
    expect(trees).toHaveLength(3);
    expect(trees.filter((dir) => existsSync(dir))).toEqual([]);
  });
});
