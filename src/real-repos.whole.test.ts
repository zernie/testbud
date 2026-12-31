/**
 * Every charge `audit` makes on the whole repositories of
 * `test/real-repos/repos.json` has a checked answer. `npm run test:real-repos`
 * alone runs this (`vitest.real-repos.config.ts`): it downloads.
 *
 * Several copies of this file run side by side, each with its part of the
 * list, because an audit in this process takes its streams for itself.
 */
import { sortBy } from "remeda";
import { describe, expect, inject, it } from "vitest";

import {
  disagreements,
  readAnswers,
} from "./testing/real-repos-answers.test-support.js";
import { auditWhole } from "./testing/real-repos-audit.test-support.js";
import {
  tooFew,
  type Download,
} from "./testing/real-repos-download.test-support.js";
import {
  readProblems,
  readRealRepos,
  realRepo,
  type RealRepo,
} from "./testing/real-repos-list.test-support.js";

const list = readRealRepos();
const { answers } = readAnswers();
const downloads = inject("realRepos");
const { part, parts } = inject("realReposPart");

type Here = Extract<Download, { kind: "here" }>;

const folders = ({ plugins = [] }: RealRepo): number => plugins.length;
/** The collections first, so that no part gets two of the long ones. */
const inOrder = sortBy(downloads, (d) => -folders(realRepo(list, d.repo)));

async function check({ repo, dir }: Here): Promise<void> {
  const audits = await auditWhole(realRepo(list, repo), dir);
  const places = audits.map((a) => a.read);
  // Guards: a repository the audit stopped reading, which is charged for nothing.
  expect(places.flatMap((now) => readProblems(list, now))).toEqual([]);
  const charges = audits.flatMap((a) => a.charges);
  expect(disagreements(answers, { places, charges })).toEqual([]);
}

describe("a real repository is charged for what the answers say", () => {
  for (const d of inOrder.filter((_, i) => i % parts === part))
    it(d.repo, async ({ skip }) => {
      if (d.kind === "not-run") return skip(`NOT RUN: ${d.why}`);
      await check(d);
    });
});

// Once is enough for the run.
if (part === 0)
  it("has enough of the repositories to say anything", () => {
    expect(tooFew(downloads)).toEqual([]);
  });
