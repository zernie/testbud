/**
 * A request's `experimental_workspace` on the live run port
 * (`./eval-kit-workspace.ts`): the agent starts in a copy of the commit with
 * the request's files written over it, `run.experimental_changes()` lists
 * what it changed there and costs no git work until a scorer asks, and a
 * workspace that cannot be copied safely (a link out of the tree, a disk too
 * small, a harness that declares nothing) is refused before any run. A fake
 * runner stands in for the agent and edits the files an agent would; no model.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import type { Run, RunRequest } from "./core/eval-kit/run.js";
import {
  WorkspaceSourceError,
  type KitWorkspaceHost,
} from "./core/eval-kit/workspace.js";
import type { RunDefaults } from "./core/live-driver.js";
import { WorkspaceRefusalError } from "./core/workspace.js";
import { noWatch } from "./core/served-model.js";
import { liveRunPort } from "./eval-kit-live.js";
import { committedRepo } from "./eval-kit-workspace.test-support.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { kitWorkspaceHost } from "./host/kit-workspace.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

const drops: (() => void)[] = [];
afterEach(() => {
  drops.splice(0).forEach((drop) => {
    drop();
  });
});

/** A repository of two committed files; removed after the test. */
const repo = (links: Readonly<Record<string, string>> = {}): string => {
  const r = committedRepo({ "a.txt": "one\n", "b.txt": "bee\n" }, links);
  drops.push(r.drop);
  return r.dir;
};

/** The disk host, counting the git work a scorer's read costs and the templates it builds. */
function countingHost(over: Partial<KitWorkspaceHost> = {}) {
  const templates: string[] = [];
  const calls = { seeded: 0, listed: 0, templates };
  const host: KitWorkspaceHost = {
    ...kitWorkspaceHost,
    ...over,
    buildTemplate: (a) => {
      const t = kitWorkspaceHost.buildTemplate(a);
      calls.templates.push(t.root);
      return t;
    },
    seedTrialBase: (t, at) => {
      calls.seeded += 1;
      return kitWorkspaceHost.seedTrialBase(t, at);
    },
    touchedPaths: (base, cwd) => {
      calls.listed += 1;
      return kitWorkspaceHost.touchedPaths(base, cwd);
    },
  };
  return { host, calls };
}

/** What the agent saw when it started: its dir and two files there. */
interface Seen {
  readonly cwd: string;
  readonly b: string;
  readonly laid: string;
}

/** A runner that does the agent's turn: one edit, one new file, one delete. */
const agent =
  (seen: Seen[]) =>
  (a: AgentRunArgs): Promise<RunOut> => {
    const read = (p: string) => readFileSync(join(a.cwd, p), "utf-8");
    seen.push({ cwd: a.cwd, b: read("b.txt"), laid: read("laid.txt") });
    writeFileSync(join(a.cwd, "a.txt"), "agent\n");
    writeFileSync(join(a.cwd, "new.txt"), "agent\n");
    rmSync(join(a.cwd, "b.txt"));
    return Promise.resolve({ code: 0, stdout: "" });
  };

/** `adapter`'s live run port, its runner and its workspace host replaced. */
async function portOn(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
  at: {
    readonly workspace: KitWorkspaceHost;
    readonly declare?: (d: RunDefaults) => RunDefaults;
  },
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const runDefaults =
    at.declare === undefined || live.runDefaults === undefined
      ? live.runDefaults
      : at.declare(live.runDefaults);
  return liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, runDefaults, evalDriver: { ...live.evalDriver, runner } },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: { ...evalKitMachine, workspace: at.workspace },
    declaredHooks: () => [],
    served: noWatch("a workspace test"),
  });
}

const ask = (dir: string): RunRequest => ({
  prompt: "fix the bug",
  project: { files: { "laid.txt": "the request wrote me\n" } },
  experimental_workspace: { dir },
});

const changes = (run: Run) => run.experimental_changes();

/** Whether `adapter`'s driver declares its agent starts in the run's dir. */
async function startsInCwd(adapter: HarnessAdapter): Promise<boolean> {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  return live.runDefaults?.experimental_workspace?.kind === "in-cwd";
}

/**
 * `d` declaring an agent that starts in the run's dir, laying nothing there:
 * the port's own refusals hold on any harness that declares this, so a test
 * of them declares it rather than let a harness that refuses outright hide them.
 */
const IN_CWD = (d: RunDefaults): RunDefaults => ({
  ...d,
  experimental_workspace: { kind: "in-cwd", laidPaths: [] },
});

/** That a run of a workspace on `adapter` is refused by its declaration, its agent never started. */
async function expectRefusedAsDeclared(adapter: HarnessAdapter): Promise<void> {
  const r = await refusedRun(adapter, repo(), { workspace: kitWorkspaceHost });
  // Guards (P1): a harness that does not start in the copy refuses, by its declaration, before any run.
  expect(r.error instanceof Error ? r.error.message : "").toContain(
    "experimental_workspace",
  );
  expect(r.started).toBe(false);
}

sharedSuite(
  "a request's experimental_workspace on the live run port",
  (adapter) => {
    it("starts the agent in a copy of the commit with the request's files over it, and lists what it changed, or refuses as declared", async () => {
      if (!(await startsInCwd(adapter)))
        return expectRefusedAsDeclared(adapter);
      const dir = repo();
      const seen: Seen[] = [];
      const { host, calls } = countingHost();
      const port = await portOn(adapter, agent(seen), { workspace: host });
      const read = await port.run(
        ask(dir),
        async (run) => ({
          cwd: run.cwd,
          facts: await changes(run),
        }),
        uncancelled(),
      );
      // Guards (P0): the agent's dir is the copy: the commit's files and the request's over them.
      expect(seen).toEqual([
        { cwd: read.cwd, b: "bee\n", laid: "the request wrote me\n" },
      ]);
      // Guards (P0): a scorer reads each change the agent made, and not the
      // file the request itself wrote there.
      expect(read.facts).toEqual({
        observable: true,
        items: [
          { path: "a.txt", kind: "modified", ignored: false },
          { path: "b.txt", kind: "deleted", ignored: false },
          { path: "new.txt", kind: "added", ignored: false },
        ],
      });
      // Guards (P0): the agent wrote in the copy, never in the user's repository.
      expect(readFileSync(join(dir, "a.txt"), "utf-8")).toBe("one\n");
      expect(existsSync(join(dir, "b.txt"))).toBe(true);
      // Guards: the template is gone once the run is.
      expect(calls.templates.filter((t) => existsSync(t))).toEqual([]);
    });

    it("does no git work for changes a scorer never reads, and reads them once for one that reads twice, or refuses as declared", async () => {
      if (!(await startsInCwd(adapter)))
        return expectRefusedAsDeclared(adapter);
      const dir = repo();
      const { host, calls } = countingHost();
      const port = await portOn(adapter, agent([]), { workspace: host });
      await port.run(ask(dir), () => Promise.resolve("scored"), uncancelled());
      // Guards (P1): `experimental_changes` is lazy: an unread list costs no diff.
      expect([calls.seeded, calls.listed]).toEqual([0, 0]);
      await port.run(
        ask(dir),
        async (run) => [await changes(run), await changes(run)],
        uncancelled(),
      );
      // Guards: a second read is the first one's answer, not a second diff.
      expect([calls.seeded, calls.listed]).toEqual([1, 1]);
    });
  },
);

sharedSuite("a script a request lays in its workspace", (adapter) => {
  it("does not count a declared new script the agent left alone, or refuses as declared", async () => {
    if (!(await startsInCwd(adapter))) return expectRefusedAsDeclared(adapter);
    const idle = () => Promise.resolve({ code: 0, stdout: "" });
    const port = await portOn(adapter, idle, { workspace: kitWorkspaceHost });
    const request = {
      ...ask(repo()),
      project: { files: { "hooks/guard.sh": "#!/bin/sh\nexit 0\n" } },
    };
    // Guards (P1): the file is laid executable, so the base must hold it so, or it reads as the agent's edit.
    expect(await port.run(request, changes, uncancelled())).toEqual({
      observable: true,
      items: [],
    });
  });
});

/** A copy refused before any run: what it is, and the refusal it gets. */
const UNSAFE_COPIES: readonly {
  readonly what: string;
  readonly links: Readonly<Record<string, string>>;
  readonly over: Partial<KitWorkspaceHost>;
  readonly kind: string;
}[] = [
  {
    what: "a committed link that leaves the tree",
    links: { out: "/" },
    over: {},
    kind: "link-outside-world",
  },
  {
    what: "a disk too small for the copy",
    links: {},
    over: { freeBytes: () => 0 },
    kind: "not-enough-disk",
  },
];

/** What a run of `dir` threw on `adapter`, and whether its agent ever started. */
async function refusedRun(
  adapter: HarnessAdapter,
  dir: string,
  at: Parameters<typeof portOn>[2],
): Promise<{ readonly error: unknown; readonly started: boolean }> {
  const seen: Seen[] = [];
  const port = await portOn(adapter, agent(seen), at);
  const error: unknown = await port
    .run(ask(dir), () => Promise.resolve(), uncancelled())
    .catch((err: unknown) => err);
  return { error, started: seen.length > 0 };
}

/** The refusal kind `e` carries, or `e` itself. */
const kindOf = (e: unknown): unknown =>
  e instanceof WorkspaceRefusalError || e instanceof WorkspaceSourceError
    ? e.refusal.kind
    : e;

sharedSuite(
  "a request's experimental_workspace refused on the live run port",
  (adapter) => {
    it.each(UNSAFE_COPIES)(
      "refuses $what before any run",
      async ({ links, over, kind }) => {
        const r = await refusedRun(adapter, repo(links), {
          workspace: countingHost(over).host,
          declare: IN_CWD,
        });
        // Guards (P0): a copy that could write outside, or fill the disk, never starts the agent.
        expect([kindOf(r.error), r.started]).toEqual([kind, false]);
      },
    );

    it("refuses a source dir with uncommitted work and no ref, before any run", async () => {
      const dir = repo();
      writeFileSync(join(dir, "draft.txt"), "not committed\n");
      const r = await refusedRun(adapter, dir, {
        workspace: kitWorkspaceHost,
        declare: IN_CWD,
      });
      // Guards (P1): the copy would silently leave `draft.txt` out, so the run never starts.
      expect([kindOf(r.error), r.started]).toEqual(["uncommitted", false]);
    });

    it("refuses a workspace on a harness that declares no way to start in it, before any run", async () => {
      const r = await refusedRun(adapter, repo(), {
        workspace: kitWorkspaceHost,
        declare: ({ experimental_workspace: _ws, ...rest }) => rest,
      });
      // Guards (P1): an undeclared harness may start its agent elsewhere, so it is refused.
      expect(r.error instanceof Error ? r.error.message : "").toContain(
        "experimental_workspace",
      );
      expect(r.started).toBe(false);
    });

    it("has no list of changes for a run that names no workspace", async () => {
      const idle = () => Promise.resolve({ code: 0, stdout: "" });
      const port = await portOn(adapter, idle, { workspace: kitWorkspaceHost });
      const facts = await port.run({ prompt: "p" }, changes, uncancelled());
      // Guards: no workspace is no list, never an empty one a scorer reads as "changed nothing".
      expect(facts.observable).toBe(false);
    });
  },
);
