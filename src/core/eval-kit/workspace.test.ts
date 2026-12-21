/**
 * The pure half of a run request's workspace (`./workspace.ts`): which commit
 * a workspace reads, decided over a stand-in repository, and what a scorer
 * reads of a touched set. The same reads against real git, a depth-1 clone
 * included, are `src/host/kit-workspace.io.test.ts`.
 */
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { TouchedRow, TouchedSet } from "../workspace.js";
import {
  changesOf,
  workspaceSource,
  type KitWorkspaceHost,
} from "./workspace.js";

/** A repository holding one commit, `abc`, whose tree is `t1`; nothing uncommitted. */
const REPO: Pick<
  KitWorkspaceHost,
  "workTreeTop" | "resolveCommit" | "isShallow" | "dirtyPaths" | "commitTree"
> = {
  workTreeTop: (dir) => (dir === "/plain" ? undefined : "/repo"),
  resolveCommit: (_top, ref) =>
    ref === "HEAD" || ref === "abc" ? "abc" : undefined,
  isShallow: () => true,
  dirtyPaths: () => [],
  commitTree: () => "t1",
};

const row = (path: string, status: TouchedRow["status"]): TouchedRow => ({
  path,
  status,
  entry: { kind: "absent" },
});

const set = (over: Partial<TouchedSet>): TouchedSet => ({
  rows: [],
  unstaged: { kind: "none" },
  ignoredNew: [],
  ...over,
});

describe("workspaceSource", () => {
  it("reads the commit a ref names, with its tree", () => {
    // Guards: silent on correct, before any refusal below.
    expect(workspaceSource(REPO, { dir: "/repo/sub", ref: "abc" }, [])).toEqual(
      Result.succeed({ top: "/repo", sha: "abc", tree: "t1" }),
    );
  });

  it("never resolves a missing ref to another commit", () => {
    const r = workspaceSource(REPO, { dir: "/repo", ref: "old" }, []);
    // Guards (P1): a ref the clone lacks is a refusal that says the clone is shallow.
    expect(Result.isFailure(r) ? r.failure : undefined).toMatchObject({
      kind: "ref-not-found",
      ref: "old",
      shallow: true,
    });
  });

  it("asks for uncommitted work only when no ref names the commit", () => {
    const dirty = { ...REPO, dirtyPaths: () => ["x.ts"] };
    // Guards: with no ref the copy would silently drop `x.ts`, so it is refused.
    expect(Result.isFailure(workspaceSource(dirty, { dir: "/repo" }, []))).toBe(
      true,
    );
    // Guards: a named ref copies that commit whatever the work tree holds.
    expect(
      Result.isSuccess(
        workspaceSource(dirty, { dir: "/repo", ref: "abc" }, []),
      ),
    ).toBe(true);
  });
});

describe("changesOf", () => {
  it("lists each change by kind, none under a hidden path", () => {
    const facts = changesOf(
      set({
        rows: [
          row("a.ts", "M"),
          row("laid/skills/s/SKILL.md", "A"),
          row("link", "T"),
        ],
      }),
      { hidden: ["laid/skills"], harness: "h" },
    );
    // Guards: a harness's own path is not the agent's change; a type change is a modification.
    expect(facts).toEqual({
      observable: true,
      items: [
        { path: "a.ts", kind: "modified", ignored: false },
        { path: "link", kind: "modified", ignored: false },
      ],
    });
  });

  it("has no list when git could not stage every change", () => {
    const facts = changesOf(
      set({
        rows: [row("a.ts", "M")],
        unstaged: { kind: "paths", paths: ["nested"] },
      }),
      { hidden: [], harness: "h" },
    );
    // Guards: a partial list never reads as the whole one (no vacuous "changed nothing else").
    expect(facts.observable).toBe(false);
  });
});
