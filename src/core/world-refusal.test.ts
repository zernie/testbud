/**
 * One line per refused workspace (`./world-refusal.ts`): each names the value
 * the author has to change.
 */
import { expect, it } from "vitest";

import {
  describeWorkspaceRefusal,
  type WorkspaceRefusal,
} from "./world-refusal.js";

const CASES: readonly (readonly [WorkspaceRefusal, readonly string[]])[] = [
  [
    { kind: "harness-not-driven", declared: ["acme"], driven: "other" },
    ["acme", "other"],
  ],
  [{ kind: "trial-dir-inside-repo", dir: "/repo/tmp" }, ["/repo/tmp"]],
  [{ kind: "link-outside-world", links: ["a", "b"] }, ["a, b"]],
  [
    { kind: "not-enough-disk", neededBytes: 3_000_000, freeBytes: 1 },
    ["3 MB", "1 MB"],
  ],
  [{ kind: "ref-not-a-commit", ref: "v9-nope" }, ["v9-nope"]],
  [{ kind: "not-a-git-work-tree", dir: "/tmp/plain" }, ["/tmp/plain"]],
  [
    { kind: "include-ignored-invalid", path: "dist", why: "tracked" },
    ['"dist"', "tracked"],
  ],
  [
    { kind: "include-ignored-invalid", path: "dist", why: "missing" },
    ['"dist"', "not in the work tree"],
  ],
  [
    { kind: "include-ignored-invalid", path: "dist", why: "no-git" },
    ['"dist"', "not a git work tree"],
  ],
  [
    { kind: "path-outside-copy", field: "overlay", path: "../up" },
    ["overlay", '"../up"'],
  ],
  [
    { kind: "filtered-content-in-commit", paths: ["a.bin", "b.bin"] },
    ["a.bin, b.bin", "drop ref"],
  ],
  [
    { kind: "submodule-not-checked-out", path: "vendor/x" },
    ["vendor/x", "git submodule update"],
  ],
  [
    {
      kind: "extension-not-supported",
      extension: "widget",
      harness: "acme",
      supported: [],
    },
    ['"widget"', "acme", "no extension"],
  ],
  [
    {
      kind: "extension-not-supported",
      extension: "widget",
      harness: "acme",
      supported: ["pack"],
    },
    ["only pack"],
  ],
  [
    {
      kind: "declared-extension-not-delivered",
      extensions: ["lint@market"],
    },
    ["lint@market"],
  ],
  [{ kind: "hook-file-missing", paths: ["dist/g.js"] }, ["dist/g.js"]],
  [
    {
      kind: "harness-too-old",
      harness: "acme",
      version: "1.0.0",
      minimum: "2.0.0",
      cure: "update acme",
    },
    ["acme 1.0.0", "2.0.0", "update acme"],
  ],
  [
    { kind: "harness-not-installed", harness: "acme", binary: "acme-cli" },
    ["acme is not installed", "acme-cli", "PATH"],
  ],
  [
    { kind: "harness-version-unparsable", harness: "acme", raw: "dev build" },
    ["acme", '"dev build"'],
  ],
  [
    {
      kind: "adapter-refused",
      harness: "acme",
      why: "settings.x",
      cure: "drop x",
    },
    ["acme", "settings.x", "drop x"],
  ],
  [
    {
      kind: "spec-invalid",
      issues: [
        { kind: "a", path: "project.dir", message: "is wrong" },
        { kind: "b", path: "", message: "no prompt" },
      ],
    },
    ["project.dir: is wrong", "; no prompt"],
  ],
];

it.each(CASES)("%o names what to change", (refusal, named) => {
  const line = describeWorkspaceRefusal(refusal);
  // Guards: the author is told which value was refused, never the bare kind.
  for (const part of named) expect(line).toContain(part);
});
