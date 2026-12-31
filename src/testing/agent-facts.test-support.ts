/**
 * Where each fact testbud states about an agent comes from.
 *
 *     ASK     start the real program and ask it one question (a probe)
 *     RECORD  the answer is a committed file, `src/adapters/<agent>/observed/`
 *     STATE   the fact stays hand-written in the adapter
 *     HOLD    a pure test holds the fact to the recorded answer
 *
 * Every night the newest agents are asked again, and an answer that is not the
 * recorded one is a red night. `npx vitest run src/agent-facts.real-agent.test.ts -u`
 * records the new answer; HOLD is then red until the adapter says the same.
 *
 * Covered: the dialect, the layout and the hook protocol of every registered
 * adapter. An outside adapter cannot use this yet: TODO(#1715).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { unique, values } from "remeda";
import type { OptionalKeys } from "ts-essentials";

import type { HarnessDialect } from "../core/dialect.js";
import { mcpToolNames } from "./mcp-tool-names.test-support.js";
import { skillLoad } from "./skill-load-probe.test-support.js";

/** One question put to the real program. */
export interface Probe {
  /**
   * Where the dialect and a recorded answer differ, one line each. A file that
   * is not an answer to this question throws.
   */
  readonly differences: (
    dialect: HarnessDialect,
    recorded: unknown,
  ) => readonly string[];
}

/** Every probe there is, by the name its answer file has. */
export const PROBES = {
  "mcp-tool-names": mcpToolNames,
  "skill-load": skillLoad,
} as const satisfies Readonly<Record<string, Probe>>;

export type ProbeId = keyof typeof PROBES;

type IsoDate = `${number}-${number}-${number}`;

/** Where a fact comes from. */
export type Evidence =
  /** The program was asked; asked again every night. */
  | { readonly kind: "observed"; readonly probe: ProbeId }
  /** A page of the vendor's that a person read. Nothing reads it again. */
  | {
      readonly kind: "vendor-doc";
      readonly url: `https://${string}`;
      readonly read: IsoDate;
    }
  /** testbud's own call: no program can confirm or refute it. */
  | { readonly kind: "judgement"; readonly why: string };

/** What an object states: every field it fills, but its name. */
type FactOf<Stated> = Exclude<
  {
    [K in keyof Stated]-?: undefined extends Stated[K] ? never : K;
  }[keyof Stated],
  "name"
>;

/** Where the facts one object states come from. */
export interface Sources {
  /**
   * Facts older than this list. One may well be right, and have a test: nobody
   * has linked the two yet (#1714). `scripts/check-old-facts-shrink.ts` refuses
   * a new name.
   */
  readonly grandfathered: readonly string[];
  readonly evidence: Readonly<Record<string, Evidence>>;
}

/**
 * The sources of what `stated` says, one for each fact: `tsc` refuses a fact
 * with none, and one that has evidence and is grandfathered too. `stated` is the
 * object as it is written. In one typed by its port a fact may be absent, so its
 * missing source would go unseen.
 */
export const sourcesOf =
  <Stated extends object>(
    _stated: OptionalKeys<Stated> extends never ? Stated : never,
  ) =>
  <const Old extends FactOf<Stated> & string>(sources: {
    readonly grandfathered: readonly Old[];
    readonly evidence: {
      readonly [K in Exclude<FactOf<Stated>, Old>]: Evidence;
    } & { readonly [K in Old]?: never };
  }): Sources =>
    sources;

/** One agent's facts: what `src/adapters/<agent>/facts.test-support.ts` states. */
export interface AgentFacts {
  readonly dialect: Sources;
  readonly layout: Sources;
  readonly hookProtocol: Sources;
  /**
   * Asks the real program, in the folder it is given. A run that broke throws:
   * it is never an answer of "nothing".
   */
  readonly ask: Readonly<
    Record<ProbeId, (at: string) => Promise<readonly object[]>>
  >;
}

/** The file with an agent's recorded answer to a probe. */
export const recordedFile = (agent: string, probe: ProbeId): string =>
  join(
    import.meta.dirname,
    "..",
    "adapters",
    agent,
    "observed",
    `${probe}.json`,
  );

/** The probes a list of sources rests on, each once. */
const probesOf = ({ evidence }: Sources): readonly ProbeId[] =>
  unique(
    values(evidence).flatMap((row) =>
      row.kind === "observed" ? [row.probe] : [],
    ),
  );

/** Where a dialect and its agent's recorded answers differ, one line each. */
export const differencesOf = (
  dialect: HarnessDialect,
  { dialect: sources }: AgentFacts,
): readonly string[] =>
  probesOf(sources).flatMap((probe) =>
    PROBES[probe].differences(
      dialect,
      JSON.parse(readFileSync(recordedFile(dialect.name, probe), "utf8")),
    ),
  );
