/**
 * What `testbud audit` says of one folder of a real repository, for each
 * released agent on its own: what it read, and what it charges for.
 *
 * The audit only reads: it runs nothing from the repository.
 */
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as Schema from "effect/Schema";
import {
  entries,
  flatMap,
  fromEntries,
  groupBy,
  map,
  pickBy,
  pipe,
  values,
} from "remeda";

import { ADAPTERS } from "../adapter-registry.js";
import { cleanupTmpDir, makeTmpDir } from "../core/test-utils.js";
import { runCliInProcess } from "../host/cli-in-process.io.js";
import { testbud } from "../host/git-call.io.js";
import { git } from "../host/git.io.js";
import type { Charge } from "./real-repos-answers.test-support.js";
import {
  DOGFOOD,
  folderOf,
  NOTHING,
  type Inventory,
  type Place,
  PLUGINS_ELSEWHERE,
  storedPlaces,
  type Read,
  type RealRepo,
  type Stored,
  type WhatWasRead,
  wholePlaces,
} from "./real-repos-list.test-support.js";

const Finding = Schema.Struct({
  path: Schema.String,
  subject: Schema.String,
  /** Absent: it costs nothing. */
  price: Schema.optionalKey(Schema.String),
});
const Part = Schema.Struct({
  part: Schema.String,
  files: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});
/** A list of plugins that all live in other repositories. */
const ListingShape = Schema.Struct({
  meta: Schema.Struct({ kind: Schema.Literal("marketplace") }),
});
const GradedShape = Schema.Struct({
  meta: Schema.Struct({ kind: Schema.Literal("audit") }),
  inventory: Schema.Struct({
    skills: Schema.Number,
    agents: Schema.Number,
    commands: Schema.Number,
    hooks: Schema.Number,
    mcp: Schema.Boolean,
  }),
  contextCost: Schema.Array(
    Schema.Struct({
      alwaysLoaded: Schema.Struct({ parts: Schema.Array(Part) }),
    }),
  ),
  findings: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        rule: Schema.String,
        findings: Schema.Array(Finding),
      }),
    ),
  ),
});
type Graded = typeof GradedShape.Type;

const ReportShape = Schema.Union([GradedShape, ListingShape]);
type Report = typeof ReportShape.Type;

const isListing = (report: Report): report is typeof ListingShape.Type =>
  report.meta.kind === "marketplace";

const parseReport = Schema.decodeUnknownSync(
  Schema.fromJsonString(ReportShape),
);

const instructionFiles = ({ contextCost }: Graded): number =>
  flatMap(contextCost, (c) => c.alwaysLoaded.parts)
    .filter(({ part }) => part === "instructions")
    .flatMap(({ files = [] }) => files).length;

function inventoryOf(report: Graded): Inventory {
  const { mcp, skills, agents, commands, hooks } = report.inventory;
  const instructions = instructionFiles(report);
  const counts = pickBy(
    { instructions, skills, agents, commands, hooks },
    (n) => n > 0,
  );
  return mcp ? { ...counts, mcp } : counts;
}

function readIn(report: Report): WhatWasRead {
  const read = isListing(report) ? PLUGINS_ELSEWHERE : inventoryOf(report);
  return Object.keys(read).length === 0 ? NOTHING : read;
}

/** One charge as one agent's audit makes it, before the agents are put together. */
type Alone = Pick<Charge, "rule" | "path" | "subject">;

const chargesIn = (report: Report): readonly Alone[] =>
  flatMap(
    isListing(report) ? [] : (report.findings ?? []),
    ({ rule, findings }) =>
      findings
        .filter(({ price }) => price !== undefined)
        .map(({ path, subject }) => ({ rule, path, subject })),
  );

/** The charges of every agent, alike ones put together. */
function together(
  place: Place,
  byAgent: Readonly<Record<string, readonly Alone[]>>,
): readonly Charge[] {
  const counted = flatMap(entries(byAgent), ([agent, charges]) =>
    pipe(
      groupBy(charges, (c) => JSON.stringify(c)),
      values(),
      map((alike) => ({ ...alike[0], agent, count: alike.length })),
    ),
  );
  return pipe(
    groupBy(counted, ({ agent: _, ...charge }) => JSON.stringify(charge)),
    values(),
    map((alike) => {
      const [{ rule, path, subject, count }] = alike;
      const agents = alike.map((c) => c.agent);
      return { ...place, rule, path, subject, agents, count };
    }),
  );
}

async function auditAs(agent: string, dir: string): Promise<Report> {
  const run = await runCliInProcess(
    ["audit", dir, "--single", `--harness=${agent}`, "--json"],
    {},
  );
  // "Nothing to audit" is a refusal with a report; any other prints none.
  if (run.stdout === "") throw new Error(`audit ${dir}: ${run.stderr}`);
  return parseReport(run.stdout);
}

export interface PlaceAudit {
  readonly read: Read;
  readonly charges: readonly Charge[];
}

/** Audits `place`, whose repository or slice lies at `root`. */
async function auditPlace(root: string, place: Place): Promise<PlaceAudit> {
  const dir = folderOf(root, place);
  const reports: Record<string, Report> = {};
  // One after another: a run in this process swaps its streams.
  for (const { name } of ADAPTERS) reports[name] = await auditAs(name, dir);
  const by = <T>(what: (r: Report) => T) =>
    fromEntries(entries(reports).map(([agent, r]) => [agent, what(r)]));
  return {
    read: { ...place, read: by(readIn) },
    charges: together(place, by(chargesIn)),
  };
}

/** One after another, for the same reason. */
async function auditEach(
  root: string,
  places: readonly Place[],
): Promise<readonly PlaceAudit[]> {
  const audits: PlaceAudit[] = [];
  for (const place of places) audits.push(await auditPlace(root, place));
  return audits;
}

/** Audits the whole repository, which lies at `dir`. */
export const auditWhole = (repo: RealRepo, dir: string) =>
  auditEach(dir, wholePlaces(repo));

/** Lays the stored slice at `at`, as a repository: a rule may ask git what it ignores. */
function layDown({ slice, readRoot }: Stored, at: string): void {
  cpSync(join(DOGFOOD, slice), at, { recursive: true, verbatimSymlinks: true });
  git(testbud(at), ["init", "--quiet", "--template="]);
  if (readRoot === undefined) return;
  const harnesses = { [readRoot]: { roots: ["."] } };
  writeFileSync(join(at, ".testbudrc.json"), JSON.stringify({ harnesses }));
}

/** Audits one stored slice of `repo`, on a copy. */
export async function auditStored(
  repo: RealRepo,
  stored: Stored,
): Promise<readonly PlaceAudit[]> {
  const at = makeTmpDir("real-repos");
  try {
    layDown(stored, at);
    return await auditEach(at, storedPlaces({ ...repo, stored: [stored] }));
  } finally {
    cleanupTmpDir(at);
  }
}
