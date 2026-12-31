import { ENTRIES, type Entry } from "./entries.ts";
import status from "./status.json";

/**
 * The fixes of `entries.ts` with their status: the one source of the landing page's block and of
 * the `/fixed/` page.
 */

/** `date` is the day a fix was merged or closed, and for an open one the day it was sent. */
interface PullStatus {
  readonly state: "merged" | "open" | "closed";
  readonly date: string;
}

/** The shape of `status.json`: `pulls` by `owner/name#number`, `stars` by `owner/name`. */
export interface Status {
  readonly readAt: string;
  readonly pulls: Readonly<Record<string, PullStatus | undefined>>;
  readonly stars: Readonly<Record<string, number | undefined>>;
}

export interface Fix extends Entry, PullStatus {
  /** GitHub stars of the project on the day the status was read. */
  readonly stars: number;
}

/**
 * The groups of the page, each by stars, then newest first. The first three hold zernie's own pull
 * requests; `reported` holds the projects' own fixes, whatever their state.
 */
export interface Groups {
  readonly merged: readonly Fix[];
  readonly open: readonly Fix[];
  readonly closed: readonly Fix[];
  readonly reported: readonly Fix[];
}

/** Joins what is written here with what GitHub says; a fix without a status fails the build. */
export function byState(entries: readonly Entry[], read: Status): Groups {
  const fixes = entries.map((e): Fix => {
    const key = `${e.repo}#${String(e.pull)}`;
    const pull = read.pulls[key];
    const stars = read.stars[e.repo];
    if (pull === undefined || stars === undefined)
      throw new Error(
        `status.json has no ${key}: run npm run refresh:fixes --workspace @testbud/site`,
      );
    return { ...e, ...pull, stars };
  });
  const byStars = (keep: (f: Fix) => boolean): readonly Fix[] =>
    fixes
      .filter(keep)
      .sort((a, b) => b.stars - a.stars || b.date.localeCompare(a.date));
  const sent = (state: Fix["state"]): readonly Fix[] =>
    byStars((f) => f.reported === undefined && f.state === state);
  return {
    merged: sent("merged"),
    open: sent("open"),
    closed: sent("closed"),
    reported: byStars((f) => f.reported !== undefined),
  };
}

export const FIXES = byState(ENTRIES, status as Status);
export const STATUS_READ_AT = status.readAt;

/** `131700` as `131.7k`, `383` as `383`: as GitHub prints them. */
export const shortStars = (n: number): string =>
  n < 1000 ? String(n) : `${String(Math.round(n / 100) / 10)}k`;

export const issueUrl = (f: Fix, issue: number): string =>
  `https://github.com/${f.repo}/issues/${String(issue)}`;

export const pullUrl = (f: Fix): string =>
  `https://github.com/${f.repo}/pull/${String(f.pull)}`;

/** `2026-09-10` as `Sep 10, 2026`, the same in every time zone. */
export const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
