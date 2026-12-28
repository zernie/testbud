/**
 * What `buildHarnessWorld` (`./harness-world-run.ts`) refuses before the agent
 * starts, on each adapter, over the real disk. The harness binary is never
 * run: its `--version` answer is handed in.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { HarnessTestDriver } from "./core/harness-driver.js";
import {
  hookGateRef,
  hookRuntimeRef,
  runProgramCommand,
} from "./core/hook-command.js";
import { wireHookCommand } from "./core/hook-program.js";
import type { PluginLayout } from "./core/layout.js";
import { makeTmpDir } from "./core/tmp-root.js";
import type { Setup } from "./core/run-setup.js";
import type { WorldHost } from "./core/world-host.js";
import {
  notInstalledWhy,
  WorkspaceRefusalError,
  type WorkspaceRefusal,
} from "./core/world-refusal.js";

import { buildHarnessWorld, type WorldAdditions } from "./harness-world-run.js";
import { worldHost } from "./host/world-host.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { committedSettings } from "./testing/layout-files.test-support.js";

interface Attempt {
  readonly spec?: Setup;
  readonly add?: Partial<WorldAdditions>;
  /** What the binary prints; `null`: there is no binary. */
  readonly version?: string | null;
  readonly driver?: Partial<HarnessTestDriver>;
}

/** Build one world on `adapter`; how it was refused, and what was left behind. */
async function refused(
  adapter: HarnessAdapter,
  attempt: Attempt,
): Promise<{ refusal: WorkspaceRefusal; message: string; left: string[] }> {
  if (!adapter.harnessTesting) throw new Error("no harness-test driver");
  const driver = {
    ...(await adapter.harnessTestDriver()),
    ...attempt.driver,
  };
  const made: string[] = [];
  const host: WorldHost = {
    ...worldHost,
    agentVersion: () =>
      attempt.version === null
        ? { kind: "not-installed" }
        : { kind: "printed", text: attempt.version ?? "999.0.0" },
    runDir: () => {
      const dir = worldHost.runDir();
      made.push(dir);
      return dir;
    },
  };
  const spec: Setup = {
    project: { files: {} },
    ...attempt.spec,
  };
  try {
    buildHarnessWorld({ adapter, driver, host }, spec, {
      files: {},
      options: {},
      ...attempt.add,
    });
  } catch (e) {
    if (!(e instanceof WorkspaceRefusalError)) throw e;
    const left = made.filter((dir) => existsSync(dir));
    return { refusal: e.refusal, message: e.message, left };
  }
  throw new Error("the world was built");
}

/** A compiled hook line whose runtime is not in the copy, as an ignored `node_modules` leaves it. */
function hookWithoutRuntime(layout: PluginLayout): Record<string, string> {
  const program = ".testbud/hooks/guard.hook.mjs";
  const tokens = layout.projectRootTokens;
  const wired = wireHookCommand(
    runProgramCommand(hookRuntimeRef(tokens), hookGateRef(program, tokens)),
    "react",
    layout.hookFailureWiring,
  );
  const handler = {
    type: "command",
    command: wired.command,
    ...(wired.kind === "handler-field" ? { onFailure: wired.onFailure } : {}),
  };
  return {
    [program]: "export default {};\n",
    [`${program}.json`]: JSON.stringify({ stamp: "s", role: "react" }),
    [committedSettings(layout).path]: committedSettings(layout).codec.render({
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [handler] }] },
    }),
  };
}

const versionCases = (adapter: HarnessAdapter): void => {
  it("refuses a binary below the minimum, naming both versions", async () => {
    const r = await refused(adapter, { version: "0.0.1" });
    // Guards: an old binary is never run and reported as "no hook fired".
    expect(r.refusal.kind).toBe("harness-too-old");
    expect(r.message).toContain("0.0.1");
    expect(r.message).toContain("runHarnessTest");
  });

  it("says a harness that is not installed is not installed", async () => {
    const r = await refused(adapter, { version: null });
    // Guards: only a missing binary reads as missing; the runner skips on it.
    expect(r.refusal.kind).toBe("harness-not-installed");
    expect(notInstalledWhy(new WorkspaceRefusalError(r.refusal))).toContain(
      adapter.name,
    );
  });

  it.each(["nightly build", ""])(
    "a binary that is there and prints %o is refused, never taken for missing",
    async (version) => {
      const r = await refused(adapter, { version });
      // Guards: a broken install fails the test; it must never skip it.
      expect(r.refusal.kind).toBe("harness-version-unparsable");
      expect(
        notInstalledWhy(new WorkspaceRefusalError(r.refusal)),
      ).toBeUndefined();
    },
  );

  it("refuses a version it cannot read, quoting it", async () => {
    const r = await refused(adapter, { version: "nightly build" });
    // Guards: a run on an unknown binary is not a test result.
    expect(r.refusal.kind).toBe("harness-version-unparsable");
    expect(r.message).toContain("nightly build");
  });
};

const pathCases = (adapter: HarnessAdapter): void => {
  it.each([
    ["a project file", { spec: { project: { files: { "../up": "" } } } }],
    ["an added file", { add: { files: { "../up": "" } } }],
  ])("refuses %s that leaves the copy", async (_what, attempt) => {
    const r = await refused(adapter, attempt);
    // Guards (P0): nothing is written outside the run directory.
    expect(r.refusal).toMatchObject({
      kind: "path-outside-copy",
      path: "../up",
    });
    // Guards: a refused build leaves no run directory behind.
    expect(r.left).toEqual([]);
  });

  it("refuses a project folder git does not track, naming it", async () => {
    const dir = makeTmpDir("not-git");
    const r = await refused(adapter, { spec: { project: { dir } } });
    // Guards: a folder that cannot be copied faithfully is refused by name.
    expect(r.refusal.kind).toBe("not-a-git-work-tree");
    expect(r.message).toContain(dir);
    expect(r.left).toEqual([]);
  });

  it("refuses an extension whose ignored paths cannot be read", async () => {
    const dir = makeTmpDir("plain-extension");
    const extensions = [
      { kind: "acme:any", dir, includeIgnored: ["build"] } as const,
    ];
    const r = await refused(adapter, { spec: { extensions } });
    // Guards: an extension is never delivered short of what was asked for.
    expect(r.refusal).toMatchObject({ kind: "include-ignored-invalid" });
    expect(r.message).toContain('"build"');
    expect(r.left).toEqual([]);
  });
};

const preflightCases = (adapter: HarnessAdapter): void => {
  it("refuses a hook line whose file the copy lacks, naming it", async () => {
    const files = hookWithoutRuntime(adapter.layout);
    const r = await refused(adapter, { spec: { project: { files } } });
    // Guards (P0): a hook that cannot start is never read as one that allowed.
    expect(r.refusal.kind).toBe("hook-file-missing");
    expect(r.message).toContain(join("node_modules", "testbud"));
    expect(r.left).toEqual([]);
  });

  it("refuses an enabled extension nothing delivers, naming it", async () => {
    const r = await refused(adapter, {
      driver: { declaredExtensions: () => ["lint@market"] },
    });
    // Guards: a run never silently loads less than the project enables.
    expect(r.refusal.kind).toBe("declared-extension-not-delivered");
    expect(r.message).toContain("lint@market");
  });

  it("passes on the adapter's own refusal with its cure", async () => {
    const r = await refused(adapter, {
      driver: {
        prepareWorld: () => ({
          kind: "adapter-refused",
          harness: adapter.name,
          why: "settings.x is set by testbud",
          cure: "drop x",
        }),
      },
    });
    // Guards: what the harness cannot honour is refused, never dropped.
    expect(r.refusal.kind).toBe("adapter-refused");
    expect(r.message).toContain("drop x");
    expect(r.left).toEqual([]);
  });

  it("passes on the refusal of an extension the adapter could not install", async () => {
    const r = await refused(adapter, {
      driver: {
        installExtensions: () => ({
          kind: "adapter-refused",
          harness: adapter.name,
          why: "two skills are named review",
          cure: "rename one",
        }),
      },
    });
    // Guards (P0): a clash stops the run, never one skill in the other's place.
    expect(r.refusal.kind).toBe("adapter-refused");
    expect(r.message).toContain("two skills are named review");
    expect(r.left).toEqual([]);
  });
};

/** A folder of loose skills with these names. */
function looseSkills(...names: readonly string[]): string {
  const dir = makeTmpDir("loose-skills");
  for (const name of names) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\n---\n`);
  }
  return dir;
}
const skillsFrom = (dir: string) => ({ kind: "skills", dir }) as const;

const skillsCases = (adapter: HarnessAdapter): void => {
  it("refuses a skills extension with no skill in it, naming the folder", async () => {
    const dir = looseSkills();
    const extensions = [skillsFrom(dir)];
    const r = await refused(adapter, { spec: { extensions } });
    // Guards: a run never reads as "the skill did not fire" when none loaded.
    expect(r.refusal.kind).toBe("no-skills-in-extension");
    expect(r.message).toContain(dir);
    expect(r.left).toEqual([]);
  });

  it("refuses one skill's own folder given as the folder of skills", async () => {
    const dir = join(looseSkills("tdd"), "tdd");
    const r = await refused(adapter, {
      spec: { extensions: [skillsFrom(dir)] },
    });
    expect(r.refusal.kind).toBe("no-skills-in-extension");
  });

  it("reads past a plain file beside the skills", async () => {
    const [a, b] = [looseSkills("tdd"), looseSkills("tdd")];
    writeFileSync(join(a, "README.md"), "about these skills");
    const extensions = [skillsFrom(a), skillsFrom(b)];
    const r = await refused(adapter, { spec: { extensions } });
    // Guards: a README in a skills folder never stops the run by itself.
    expect(r.refusal.kind).toBe("skill-in-two-extensions");
  });

  it("refuses one skill name in two skills extensions, naming both", async () => {
    const [a, b] = [looseSkills("tdd", "one"), looseSkills("tdd")];
    const extensions = [skillsFrom(a), skillsFrom(b)];
    const r = await refused(adapter, { spec: { extensions } });
    // Guards: which of the two ran is never left to the harness's load order.
    expect(r.refusal.kind).toBe("skill-in-two-extensions");
    for (const part of ["tdd", a, b]) expect(r.message).toContain(part);
    expect(r.left).toEqual([]);
  });
};

const passThroughCases = (adapter: HarnessAdapter): void => {
  it("an error that is no refusal is thrown as it is", async () => {
    const boom = new Error("disk on fire");
    const attempt = refused(adapter, {
      driver: {
        declaredExtensions: () => {
          throw boom;
        },
      },
    });
    // Guards: a crash is never dressed up as a workspace refusal.
    await expect(attempt).rejects.toBe(boom);
  });

  it("an extension inside the project loads from the project's own copy", async () => {
    const dir = makeTmpDir("repo");
    spawnSync("git", ["init", "-q", dir]);
    if (!adapter.harnessTesting) throw new Error("no harness-test driver");
    const driver = await adapter.harnessTestDriver();
    const world = buildHarnessWorld(
      {
        adapter,
        driver,
        host: {
          ...worldHost,
          agentVersion: () => ({ kind: "printed", text: "999.0.0" }),
        },
      },
      {
        project: { dir, overlay: { "skills/greet/SKILL.md": "x" } },
        extensions: [{ kind: "plugin", dir }],
      },
      { files: {}, options: {} },
    );
    // Guards: one snapshot and one digest, never a second copy of the repo.
    expect(world.extensions).toEqual([
      { kind: "plugin", dir: world.projectDir, digest: world.digest },
    ]);
    worldHost.remove(world.runDir);
  });
};

sharedSuite("a world refused before the agent starts", (adapter) => {
  passThroughCases(adapter);
  versionCases(adapter);
  pathCases(adapter);
  preflightCases(adapter);
  skillsCases(adapter);
});
