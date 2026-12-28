/**
 * Several harnesses' scans of one repository, as one report.
 *
 * Nothing is added up. The lists are merged entry by entry
 * (`./scan-merge-rules.ts`), and every count is taken from the merged lists,
 * so a skill two harnesses share, by a link or by an identical copy, counts
 * once.
 */
import { map, pick, sortBy } from "remeda";

import type { SkippedFile } from "./checked-files.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { Held } from "./core/held.js";
import type { DocumentedCommands } from "./core/rule.js";
import { once } from "./core/once.js";
import { NOTHING_LOADED } from "./plugin-loader.js";
import { summarizePurity } from "./scan-core.js";
import { countsOf } from "./scan-counts.js";
import type { SurfaceEntry } from "./core/surface-source.js";
import { mergeCounted } from "./scan-merge-counts.js";
import { mergeList, type FromHarness } from "./scan-merge-list.js";
import { type RealFiles } from "./same-file.js";
import { each, listsOf } from "./scan-merge-lists.js";
import {
  DEAD_REFERENCE,
  DOCUMENTED_COMMAND,
  NOT_LOADED_SURFACE,
} from "./scan-merge-rules.js";
import { mergeAgents, mergeSkills } from "./scan-merge-units.js";
import type { HarnessReading, ListField, ScanReport } from "./scan-report.js";
import type { HarnessScan } from "./scan.js";
import { gradedForSafety } from "./score-core.js";
import { unreadByAll } from "./unread-surfaces.js";

/** Each harness's scan, by the harness's name. */
export type Scans = NonEmpty<FromHarness<HarnessScan>>;

/** What one harness read, and what it loads at launch, in its own units. */
const readingOf = ({
  harness,
  item: s,
}: FromHarness<HarnessScan>): HarnessReading => ({
  name: harness,
  read: {
    skills: s.skills.length,
    agents: s.agents.length,
    commands: s.commands,
    outputStyles: s.outputStyles,
    hooks: s.hookInventory.length,
    mcp: s.mcp,
  },
  safetyUnits: s.agents.length + s.skills.filter(gradedForSafety).length,
  ...pick(s, ["instructions", "instructionWeight", "alwaysLoaded", "onDemand"]),
});

/** A file the system would not open: one harness's word is enough. */
const isUnreadable = (f: Readonly<SkippedFile>): boolean =>
  f.reason === "unreadable";

/**
 * The lists that claim NO harness does something, kept only where that is
 * true: a skill another harness loads is not unread or skipped, a file another
 * harness loads as an agent is loaded, and a repository one harness finds empty is not
 * empty. A harness that never looks at a file says nothing about it, so a
 * "not loaded" note needs no second witness, only no harness that loads it.
 */
function trueOfAll(
  files: RealFiles,
  scans: Scans,
  lists: Pick<ScanReport, ListField>,
): Pick<ScanReport, ListField> {
  const byAll = (e: Held<object>): boolean =>
    e.harnesses.length === scans.length;
  const loaded = new Set(
    scans.flatMap(({ item }) => item.agents.map((a) => files.real(a.path))),
  );
  return {
    ...lists,
    unclaimedSurfaces: unreadByAll(
      lists.unclaimedSurfaces.filter(byAll),
      scans.map(({ item }) => item.unclaimedSurfaces),
    ),
    skippedFiles: lists.skippedFiles.filter((f) => isUnreadable(f) || byAll(f)),
    notLoadedAgents: lists.notLoadedAgents.filter(
      (n) => !loaded.has(files.real(n.path)),
    ),
    warnings: lists.warnings.filter(
      (w) => w.message !== NOTHING_LOADED || byAll(w),
    ),
  };
}

/** Whether any harness's scan says so. */
const anyOf = (
  scans: Scans,
  says: (scan: HarnessScan) => boolean | undefined,
): boolean => scans.some(({ item }) => says(item) === true);

/** The skills and subagents, and what is told from all of them together. */
function unitsOf(files: RealFiles, scans: Scans) {
  const agents = mergeAgents(
    files,
    each(scans, (s) => s.agents),
  );
  const skills = mergeSkills(
    files,
    each(scans, (s) => s.skills),
  );
  return { agents, skills, puritySummary: summarizePurity(agents) };
}

/** Which entry of which file, whatever path a harness reaches it by. */
const entryId = (
  files: RealFiles,
  surface: string,
  { path, id }: SurfaceEntry,
): string => JSON.stringify([surface, files.real(path), id]);

/** Every entry one scan loads. */
const loadedIds = (files: RealFiles, scan: HarnessScan): ReadonlySet<string> =>
  new Set([
    ...scan.skills.map((s) => entryId(files, "skill", s)),
    ...scan.agents.map((a) => entryId(files, "agent", a)),
    ...scan.counted.commands.map((c) => entryId(files, "command", c)),
    ...scan.hookInventory.map((h) => entryId(files, "hook", { path: h.file })),
  ]);

/** The entries some harness leaves out, less those another one loads. */
function leftOut(
  files: RealFiles,
  scans: Scans,
): Pick<ScanReport, "notLoadedSurfaces"> {
  const loaded = scans.map(({ harness, item }) => ({
    harness,
    ids: loadedIds(files, item),
  }));
  const notLoadedSurfaces = mergeList(
    files,
    each(scans, (s) => s.notLoadedSurfaces),
    NOT_LOADED_SURFACE,
  ).filter(
    ({ surface, entry, harnesses }) =>
      !loaded.some(
        (by) =>
          !harnesses.includes(by.harness) &&
          by.ids.has(entryId(files, surface, entry)),
      ),
  );
  return notLoadedSurfaces.length > 0 ? { notLoadedSurfaces } : {};
}

/** What a file or a config key is there for, whichever harness reads it. */
const presenceOf = (scans: Scans) => ({
  mcp: anyOf(scans, (s) => s.mcp),
  lsp: anyOf(scans, (s) => s.lsp),
  ownTestSignal: anyOf(scans, (s) => s.ownTestSignal),
});

/**
 * The documented commands of every harness, each once with the harnesses that
 * read it, and what each directory declares: one repository, so the facts any
 * scan read are the same facts, joined.
 */
function mergedCommands(files: RealFiles, scans: Scans): DocumentedCommands {
  return {
    commands: mergeList(
      files,
      each(scans, (s) => s.documentedCommands().commands),
      DOCUMENTED_COMMAND,
    ),
    project: Object.fromEntries(
      scans.flatMap(({ item }) =>
        Object.entries(item.documentedCommands().project),
      ),
    ),
  };
}

/**
 * The scans as one report; one scan gives the same facts it carries. They are
 * read in name order, so the order a repository names its harnesses in decides
 * nothing, the order of a list included.
 */
export function mergeScans(files: RealFiles, given: Scans): ScanReport {
  const scans = sortBy(given, (s) => s.harness);
  const counted = map(scans, ({ harness, item }) => ({
    harness,
    item: item.counted,
  }));
  const deadReferences = () =>
    mergeList(
      files,
      each(scans, (s) => s.deadReferences()),
      DEAD_REFERENCE,
    );
  return {
    dir: scans[0].item.dir,
    harnesses: map(scans, readingOf),
    ...countsOf(mergeCounted(files, counted)),
    ...trueOfAll(files, scans, listsOf(files, scans)),
    ...unitsOf(files, scans),
    ...leftOut(files, scans),
    ...presenceOf(scans),
    deadReferences: once(deadReferences),
    documentedCommands: once(() => mergedCommands(files, scans)),
  };
}
