/**
 * The setups an audit did not grade, as the terminal names them: a line for
 * each plugin the repository lists or switches on, one line for the folders
 * that only have agent files of their own, and how to audit one of them.
 */
import { partition, unique } from "remeda";

import { shellWord } from "./harness-selection.js";
import { join } from "./posix-path.js";
import type { OtherSetup, SetupOrigin } from "./setup.js";

/** The setups a report is not on, and where they are. */
export interface Beside {
  /** The repository, as it was typed: each setup's `dir` is relative to it. */
  readonly root: string;
  readonly setups: readonly OtherSetup[];
}

/** How many are named; the rest are a count, and the JSON has every one. */
const SHOWN = 3;

/** The command that audits `dir` alone. */
export const auditCommand = (dir: string): string =>
  `npx testbud audit ${shellWord(dir)}`;

/** Why a plugin is here; nothing for a folder that only has its own files. */
function originText(origin: SetupOrigin): readonly string[] {
  switch (origin.kind) {
    case "listed":
      return [`listed in ${origin.by}`];
    case "enabled":
      return [`switched on in ${origin.by}`];
    case "nested":
      return [];
  }
}

const reasons = ({ origins }: OtherSetup): string =>
  unique([...origins].flatMap(originText)).join(", ");

const isPlugin = (setup: OtherSetup): boolean => reasons(setup) !== "";

/** `a`, `a and b`, `a, b and c`. */
const inWords = (names: readonly string[]): string =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.slice(-1).join("")}`;

/** A line per plugin, up to {@link SHOWN}, and what holds for a switched-on one. */
function pluginLines(plugins: readonly OtherSetup[]): readonly string[] {
  const more = plugins.length - SHOWN;
  const isEnabled = plugins.some((p) =>
    p.origins.some((o) => o.kind === "enabled"),
  );
  return [
    ...plugins.slice(0, SHOWN).map((p) => `${p.dir} (${reasons(p)})`),
    ...(more > 0 ? [`${String(more)} more`] : []),
    ...(isEnabled
      ? ["a plugin switched on there loads once you trust the folder"]
      : []),
  ];
}

/** The folders with agent files of their own, on one line. */
function nestedLine(nested: readonly OtherSetup[]): readonly string[] {
  if (nested.length === 0) return [];
  const more = nested.length - SHOWN;
  const names = [
    ...nested.slice(0, SHOWN).map((n) => n.dir),
    ...(more > 0 ? [`${String(more)} more`] : []),
  ];
  const has = nested.length === 1 ? "has" : "have";
  return [
    `${inWords(names)} ${has} agent files of ${nested.length === 1 ? "its" : "their"} own`,
  ];
}

/** How to audit one: the command itself when there is only one to name. */
function commandLine({ setups, root }: Beside): string {
  const first = setups.at(0);
  return first === undefined || setups.length > 1
    ? "audit one: npx testbud audit <folder>"
    : `audit it: ${auditCommand(join(root, first.dir))}`;
}

/** The block under a report, or nothing when it is on every setup. */
export function setupLines(beside: Beside): readonly string[] {
  if (beside.setups.length === 0) return [];
  const [plugins, nested] = partition(beside.setups, isPlugin);
  return [
    "Also in this repository, not graded here:",
    ...[
      ...pluginLines(plugins),
      ...nestedLine(nested),
      commandLine(beside),
    ].map((line) => `  ${line}`),
  ];
}
