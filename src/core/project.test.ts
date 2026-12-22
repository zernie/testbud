/**
 * The project's one schema: `{ dir }` or `{ files }`, parsed once at the
 * boundary. The tsc half pins that the TYPE refuses what the schema refuses
 * (each misuse sits under `@ts-expect-error`, so a misuse that starts
 * compiling fails `tsc --noEmit`); the run-time half pins the refusals a JS
 * caller gets, and the planner half that each shape plans.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import type { z } from "zod";

import { planHarnessWorld } from "./harness-world.js";
import {
  projectSchema,
  projectShapes,
  projectSource,
  relPath,
  type DirProject,
  type FilesProject,
  type Project,
} from "./project.js";

// ---------------------------------------------------------------- tsc half
export const okDir: Project = {
  dir: ".",
  includeIgnored: ["dist"] as const,
  overlay: { "a.txt": "x" },
  ref: "HEAD",
};
export const okFiles: Project = { files: { "a.txt": "x" } };
// @ts-expect-error — both keys: a project is one or the other
export const bothKeys: Project = { dir: ".", files: {} };
// @ts-expect-error — neither key
export const neitherKey: Project = {};
// @ts-expect-error — a work-tree option on a made-up project
export const filesWithOverlay: Project = { files: {}, overlay: {} };

// Guards: every value the public type admits is an input the shapes read —
// the other direction (what the shapes read and give ⊆ the type) is the
// annotation on `projectSchema` itself, so neither side can change alone.
type Input = z.input<typeof projectShapes>;
type Accepts = Project extends Input ? true : false;
export const accepts: Accepts = true;

/** The same key set: for unions of key literals, mutual assignability is identity. */
type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// Guards: an optional key added to one side only (which assignability lets
// through) is a tsc error: each arm names the same keys as its schema, the
// other arm's keys aside (they are `never` in the type, refused by `strict()`).
type DirKeys = Exclude<keyof DirProject, "files">;
type FilesKeys = Exclude<keyof FilesProject, DirKeys>;
export const dirKeys: Equals<DirKeys, keyof Extract<Input, { dir: string }>> =
  true;
export const filesKeys: Equals<
  FilesKeys,
  keyof Extract<Input, { files: unknown }>
> = true;

// ---------------------------------------------------------- run-time half
const messageOf = (raw: unknown): string => {
  const r = projectSchema.safeParse(raw);
  assert.ok(!r.success, JSON.stringify(raw));
  const [first] = r.error.issues.map((i) => [...i.path, i.message].join(" "));
  return first ?? "";
};

test("both dir and files is refused, naming the two shapes", () => {
  // Guards: a JS caller cannot hand in a project that is a copy AND a fixture,
  // so which one runs is never guessed.
  assert.match(messageOf({ dir: ".", files: {} }), /not both/);
});

test("neither dir nor files is refused, naming the two shapes", () => {
  // Guards: an empty or misspelt project is refused, not read as an empty
  // fixture.
  assert.match(messageOf({}), /\{ dir \}.*\{ files \}/);
  assert.match(messageOf({ directory: "." }), /\{ dir \}.*\{ files \}/);
  assert.match(messageOf("."), /\{ dir \}.*\{ files \}/);
});

test("a path that climbs out or is absolute is refused in every field", () => {
  // Guards: a files key, an overlay key or an includeIgnored entry can never
  // name a path outside the copy, refused at the boundary with the field.
  const cases: readonly (readonly [unknown, RegExp])[] = [
    [{ files: { "../x": "" } }, /files.*inside the project copy/],
    [{ files: { "/etc/x": "" } }, /files.*inside the project copy/],
    [{ dir: ".", overlay: { "../x": "" } }, /overlay.*inside the project copy/],
    [{ dir: ".", includeIgnored: ["/x"] }, /includeIgnored.*inside/],
  ];
  for (const [raw, want] of cases) assert.match(messageOf(raw), want);
});

test("an unknown key is refused on either shape", () => {
  // Guards: a typo'd option (`includeIgnore`) is refused, never dropped.
  assert.match(
    messageOf({ dir: ".", includeIgnore: ["dist"] }),
    /includeIgnore/,
  );
  assert.match(messageOf({ files: {}, ref: "HEAD" }), /ref/);
});

const planOf = (raw: unknown) =>
  planHarnessWorld(
    { project: projectSchema.parse(raw), extensions: [], runDir: "/runs/r" },
    "/work",
  );

test("a { dir } project parses and plans as a work-tree copy", () => {
  // Guards: the plain data a caller writes is what the planner plans: the
  // dir resolved against the base, the overlay kept.
  const r = planOf({ dir: "sub", overlay: { "a.txt": "x" } });
  const project = r.kind === "plan" ? r.plan.project : undefined;
  assert.deepEqual(project, {
    kind: "repo",
    dir: "/work/sub",
    includeIgnored: [],
    overlay: [["a.txt", "x"]],
  });
});

test("a { files } project parses and plans as a fixture", () => {
  // Guards: a made-up project reaches the planner with its files, nothing
  // copied from disk.
  const r = planOf({ files: { "b.txt": "y" } });
  const project = r.kind === "plan" ? r.plan.project : undefined;
  assert.deepEqual(project, { kind: "fixture", files: [["b.txt", "y"]] });
});

test("relPath takes only a path that stays inside, spelled the same everywhere", () => {
  // Guards: an empty path, a backslash and a NUL byte never name a file in the
  // copy; a trailing separator does not make a second name for one folder.
  for (const raw of ["", "a\\b", "a\0b", ".", "a/.."])
    assert.equal(relPath(raw), undefined, JSON.stringify(raw));
  assert.equal(relPath("a/b/"), "a/b");
});

test("a refused project names the field and the entry at fault", () => {
  // Guards: the author reads which value to change, not "invalid input".
  assert.match(messageOf({ dir: 1 }), /^dir: .*git work tree/);
  assert.match(
    messageOf({ dir: ".", includeIgnored: ["ok", 3] }),
    /^includeIgnored\[1\]: /,
  );
  assert.match(messageOf({ files: { "../x": "" } }), /^files\["\.\.\/x"\]: /);
  assert.match(messageOf({ dir: ".", overlay: { "a.txt": 1 } }), /overlay\["a/);
  assert.match(messageOf({ dir: ".", overlay: { a: 1 } }), /^overlay\.a: /);
  assert.match(messageOf({ files: 3 }), /^files: maps each path/);
  assert.match(messageOf({ dir: ".", x: 1 }), /^Unrecognized key: "x"/);
});

test("a ref reaches the planner", () => {
  // Guards: a run asked for a commit never gets the working tree instead.
  const source = projectSource({ dir: ".", ref: "v1" });
  assert.equal(source.kind === "repo" ? source.ref : undefined, "v1");
});
