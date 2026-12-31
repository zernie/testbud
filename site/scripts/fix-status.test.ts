import { describe, expect, it } from "vitest";
import type { Entry } from "../src/fixed/entries.ts";
import { byState } from "../src/fixed/fixes.ts";
import { readAll } from "./fix-status.ts";

const entry = (pull: number): Entry => ({
  repo: "acme/app",
  pull,
  what: "What.",
  checked: "Checked.",
});

const answer = (over: object): object => ({
  state: "open",
  created_at: "2026-12-01T10:00:00Z",
  merged_at: null,
  closed_at: null,
  base: { repo: { stargazers_count: 1200 } },
  ...over,
});

/** GitHub, answering each pull number with a body, or with a bare status code. */
const github = (answers: Record<number, object | number>): typeof fetch =>
  ((url: string) => {
    const got = answers[Number(url.split("/").at(-1))] ?? 404;
    return Promise.resolve(
      typeof got === "number"
        ? new Response("{}", { status: got })
        : Response.json(got),
    );
  }) as typeof fetch;

const read = (answers: Record<number, object | number>) =>
  readAll(
    Object.keys(answers).map((n) => entry(Number(n))),
    {
      fetch: github(answers),
      token: undefined,
      today: "2026-12-27",
    },
  );

const MERGED = answer({
  state: "closed",
  merged_at: "2026-12-05T10:00:00Z",
  closed_at: "2026-12-05T10:00:00Z",
});

describe("readAll", () => {
  // Guards: a rejected pull request shown as merged. GitHub calls both of them "closed".
  it("tells merged from closed without a merge", async () => {
    const got = await read({
      1: MERGED,
      2: answer({ state: "closed", closed_at: "2026-12-06T10:00:00Z" }),
      3: answer({}),
    });
    expect(got).toEqual({
      kind: "read",
      status: {
        readAt: "2026-12-27",
        pulls: {
          "acme/app#1": { state: "merged", date: "2026-12-05" },
          "acme/app#2": { state: "closed", date: "2026-12-06" },
          "acme/app#3": { state: "open", date: "2026-12-01" },
        },
        stars: { "acme/app": 1200 },
      },
    });
  });

  // Guards: a half-read status written under today's date.
  it("fails as a whole and names each fix it could not read", async () => {
    const got = await read({ 1: MERGED, 2: 403, 3: { state: "open" } });
    expect(got.kind).toBe("failed");
    expect(got.kind === "failed" && got.failures).toHaveLength(2);
    expect(JSON.stringify(got)).toContain("acme/app#2");
    expect(JSON.stringify(got)).toContain("acme/app#3");
  });
});

describe("byState", () => {
  // Guards: an open or closed fix shown on the landing page, which lists `merged` only.
  it("puts each fix in the group GitHub gives it", async () => {
    const got = await read({
      1: MERGED,
      2: answer({}),
      3: answer({ state: "closed", closed_at: "2026-12-06T10:00:00Z" }),
    });
    if (got.kind === "failed") throw new Error(got.failures.join());
    const groups = byState([entry(1), entry(2), entry(3)], got.status);
    expect(groups.merged.map((f) => f.pull)).toEqual([1]);
    expect(groups.open.map((f) => f.pull)).toEqual([2]);
    expect(groups.closed.map((f) => f.pull)).toEqual([3]);
  });

  // Guards: a project's own fix shown among zernie's pull requests, here and on the landing page.
  it("keeps a reported fix out of the groups of sent ones", async () => {
    const got = await read({ 1: MERGED, 2: MERGED });
    if (got.kind === "failed") throw new Error(got.failures.join());
    const groups = byState(
      [entry(1), { ...entry(2), reported: { issue: 9 } }],
      got.status,
    );
    expect(groups.merged.map((f) => f.pull)).toEqual([1]);
    expect(groups.reported.map((f) => f.pull)).toEqual([2]);
  });

  // Guards: a new entry deployed with no status, so with nothing to show for it.
  it("refuses a fix that has no status", () => {
    const none = { readAt: "2026-12-27", pulls: {}, stars: {} };
    expect(() => byState([entry(1)], none)).toThrow("acme/app#1");
  });
});
