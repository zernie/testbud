/**
 * The checks `audit` runs only after a yes, asked of every harness that reads
 * the repository: do its skills fire, and what does its instruction file refer
 * to. Which harness is asked, in what order and what is said about one that
 * cannot answer is decided here; starting a model is handed in.
 */
import { filter, isDefined, sortBy, uniqueBy } from "remeda";

import { formatAdoptability, type AdoptabilityResult } from "./adoptability.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import { inOrder } from "./core/in-order.js";
import type { HarnessLiveDriver, ModelAccess } from "./core/live-driver.js";
import type { ScanReport } from "./scan.js";

/** One harness's executing tier: whose model a check would run, on whose bill. */
export interface AuditDriver {
  readonly adapter: HarnessAdapter;
  readonly access: ModelAccess;
}

/** The audit's draft step: its result, or why it was not measured. */
export type AdoptabilityStep =
  | { readonly kind: "drafted"; readonly result: AdoptabilityResult }
  | { readonly kind: "not-measured"; readonly why: string };

/** ` (name)` after a line about one of several harnesses; nothing for one. */
export const whoseLine = (
  drivers: readonly unknown[],
  { adapter }: AuditDriver,
): string => (drivers.length > 1 ? ` (${adapter.name})` : "");

/** `report` as `name` sees it: only the skills and agents it loads. */
export const heldBy = (report: ScanReport, name: string): ScanReport => ({
  ...report,
  skills: report.skills.filter((s) => s.harnesses.includes(name)),
  agents: report.agents.filter((a) => a.harnesses.includes(name)),
});

/** What both checks are told: who can be asked, and where a line is printed. */
interface Asked {
  readonly drivers: NonEmpty<AuditDriver>;
  readonly say: (line: string) => void;
}

/** What {@link measureFiring} is told. */
export interface FiringAsked extends Asked {
  readonly report: ScanReport;
  /** Run the trigger tier over one harness's own report; true when it measured. */
  readonly run: (own: ScanReport, adapter: HarnessAdapter) => Promise<boolean>;
}

const firesByItself = (report: ScanReport): boolean =>
  report.skills.some((s) => s.hasDescription && !s.userInvoked);

const firingOf = async (o: FiringAsked, d: AuditDriver): Promise<boolean> => {
  const own = heldBy(o.report, d.adapter.name);
  if (!firesByItself(own)) return false;
  const whose = whoseLine(o.drivers, d);
  if (d.access.kind === "none") {
    o.say(
      `\nℹ skill firing not measured${whose}: no model access (${d.access.fix}).`,
    );
    return false;
  }
  if (whose !== "") o.say(`\nSkill firing${whose}:`);
  return o.run(own, d.adapter);
};

/**
 * "Do your skills actually FIRE?", asked of every harness that loads some and
 * can reach a model, each over its own skills; one that cannot says why. True
 * when any measured a skill.
 */
export const measureFiring = async (o: FiringAsked): Promise<boolean> =>
  (await inOrder(o.drivers, (d) => firingOf(o, d))).includes(true);

/** What {@link draftReferences} is told. */
export interface DraftAsked extends Asked {
  /** The real path of a harness's instruction file; undefined when it has none. */
  readonly fileOf: (adapter: HarnessAdapter) => string | undefined;
  /** The "no model access" line was already printed by another check. */
  readonly noted: boolean;
  readonly draft: (
    live: HarnessLiveDriver,
    path: string,
  ) => Promise<AdoptabilityStep>;
}

/** Two drafts of two instruction files, as one preview. */
const joinDrafts = (
  a: AdoptabilityResult | undefined,
  b: AdoptabilityResult,
): AdoptabilityResult =>
  a === undefined
    ? b
    : {
        total: a.total + b.total,
        broken: a.broken + b.broken,
        brokenRefs: [...a.brokenRefs, ...b.brokenRefs],
      };

interface FileToDraft {
  readonly driver: AuditDriver;
  readonly path: string;
}

const canDraft = ({ adapter, access }: AuditDriver): boolean =>
  access.kind !== "none" && adapter.harnessTesting;

/**
 * Each real instruction file once (a mirror that is a symlink is one file),
 * with a harness that can draft it wherever any of its harnesses can.
 */
const filesToDraft = (o: DraftAsked): readonly FileToDraft[] => {
  const files = o.drivers.flatMap((driver) => {
    const path = o.fileOf(driver.adapter);
    return path === undefined ? [] : [{ driver, path }];
  });
  return uniqueBy(
    sortBy(files, [({ driver }) => canDraft(driver), "desc"]),
    ({ path }) => path,
  );
};

const stepOf = async (
  o: DraftAsked,
  { driver: { adapter, access }, path }: FileToDraft,
): Promise<AdoptabilityStep | undefined> => {
  if (access.kind === "none")
    return o.noted
      ? undefined
      : { kind: "not-measured", why: `no model access (${access.fix})` };
  return adapter.harnessTesting
    ? o.draft(await adapter.liveDriver(), path)
    : undefined;
};

const draftOf = async (
  o: DraftAsked,
  file: FileToDraft,
): Promise<AdoptabilityResult | undefined> => {
  const step = await stepOf(o, file);
  if (step === undefined) return undefined;
  const { driver } = file;
  if (step.kind === "not-measured") {
    const whose = whoseLine(o.drivers, driver);
    o.say(`\nℹ adoptability not measured${whose}: ${step.why}.`);
    return undefined;
  }
  o.say(
    `\n${formatAdoptability(step.result, driver.adapter.layout.instructionFile)}`,
  );
  return step.result;
};

/**
 * Draft and verify each harness's instruction file, once per real file.
 * Undefined when nothing was drafted.
 */
export const draftReferences = async (
  o: DraftAsked,
): Promise<AdoptabilityResult | undefined> => {
  const drafts = await inOrder(filesToDraft(o), (f) => draftOf(o, f));
  return filter(drafts, isDefined).reduce<AdoptabilityResult | undefined>(
    joinDrafts,
    undefined,
  );
};
