/**
 * The hook entries of a settings file, parsed once into a union, and the edits
 * testbud makes to them. The one home of "what is in this list": a merge asks
 * the union, never an entry's fields, so an entry without a command cannot be
 * read as one with it.
 *
 * Both documented forms are read in every file: a flat `{matcher, command}` and
 * a group `{matcher, hooks: [handler, ...]}`. Anything else is the user's and is
 * carried through as the same value.
 *
 * On the compiled hook's import path, so no library here.
 */
import { isJsonObject } from "./jsonc-edit.js";

type Json = Readonly<Record<string, unknown>>;

/** One handler of a group: a command, or a kind that runs none (`prompt`, `http`). */
type HookHandler =
  | {
      readonly kind: "command";
      readonly command: string;
      readonly raw: unknown;
    }
  | { readonly kind: "no-command"; readonly raw: unknown };

/** One entry of an event's list, with the value it was read from. */
type HookEntry =
  | { readonly kind: "flat"; readonly command: string; readonly raw: Json }
  | {
      readonly kind: "group";
      readonly handlers: readonly HookHandler[];
      readonly raw: Json;
    }
  | { readonly kind: "unrecognised"; readonly raw: unknown };

/** What stands where hooks belong is not something testbud can add a hook to. */
export class HooksShapeError extends Error {
  constructor(at: string, found: unknown, wanted: string) {
    super(
      `"${at}" is ${kindOf(found)}, not ${wanted}, so no hook can be added. Fix or remove it, then re-run`,
    );
  }
}

/** A value's kind, as a message names it. */
function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

const isList = (v: unknown): v is readonly unknown[] => Array.isArray(v);

function parseHandler(raw: unknown): HookHandler {
  return isJsonObject(raw) && typeof raw.command === "string"
    ? { kind: "command", command: raw.command, raw }
    : { kind: "no-command", raw };
}

function parseHookEntry(raw: unknown): HookEntry {
  if (!isJsonObject(raw)) return { kind: "unrecognised", raw };
  if (isList(raw.hooks))
    return { kind: "group", handlers: raw.hooks.map(parseHandler), raw };
  return typeof raw.command === "string"
    ? { kind: "flat", command: raw.command, raw }
    : { kind: "unrecognised", raw };
}

/** The `hooks` table of a settings value: `{}` when it has none. */
export function hookTable(settings: Json): Json {
  const { hooks } = settings;
  if (hooks === undefined || hooks === null) return {};
  if (!isJsonObject(hooks))
    throw new HooksShapeError("hooks", hooks, "a table of events");
  return hooks;
}

/** The entries one event holds: none when the table has no such event. */
export function eventEntries(table: Json, event: string): readonly unknown[] {
  const entries = table[event];
  if (entries === undefined || entries === null) return [];
  if (!isList(entries))
    throw new HooksShapeError(`hooks.${event}`, entries, "a list of hooks");
  return entries;
}

/** Whether testbud wrote a command line. */
export type OwnsCommand = (command: string) => boolean;

/**
 * One entry without the commands testbud owns: `[]` when that was all it held,
 * else one entry, the SAME value when nothing was taken out. The granularity is
 * the command: a group can hold the user's own checks beside testbud's.
 */
export function withoutOwnCommands(
  raw: unknown,
  owns: OwnsCommand,
): readonly unknown[] {
  const entry = parseHookEntry(raw);
  switch (entry.kind) {
    case "flat":
      return owns(entry.command) ? [] : [raw];
    case "group":
      return narrowedGroup(entry, owns);
    case "unrecognised":
      return [raw];
  }
}

function narrowedGroup(
  { handlers, raw }: Extract<HookEntry, { kind: "group" }>,
  owns: OwnsCommand,
): readonly unknown[] {
  const kept = handlers.filter((h) => h.kind !== "command" || !owns(h.command));
  if (kept.length === handlers.length) return [raw];
  return kept.length === 0 ? [] : [{ ...raw, hooks: kept.map((h) => h.raw) }];
}

/** Every command one entry runs, with the matcher it runs under. */
export function entryCommands(
  raw: unknown,
): readonly { readonly matcher: unknown; readonly command: string }[] {
  const entry = parseHookEntry(raw);
  switch (entry.kind) {
    case "flat":
      return [{ matcher: entry.raw.matcher, command: entry.command }];
    case "group":
      return entry.handlers.flatMap((h) =>
        h.kind === "command"
          ? [{ matcher: entry.raw.matcher, command: h.command }]
          : [],
      );
    case "unrecognised":
      return [];
  }
}

/**
 * `fresh` in place of the first entry testbud owned a command of, or at the end
 * when there is none: a recompile then reads as one changed line, not a reshuffle.
 */
function replaceOwned(
  list: readonly unknown[],
  fresh: readonly unknown[],
  owns: OwnsCommand,
): readonly unknown[] {
  const kept = list.map((raw) => withoutOwnCommands(raw, owns));
  const at = kept.findIndex((k, i) => k.length === 0 || k[0] !== list[i]);
  const slot = at === -1 ? list.length : at;
  return [
    ...kept.slice(0, slot + 1).flat(),
    ...fresh,
    ...kept.slice(slot + 1).flat(),
  ];
}

/**
 * The settings with `fresh` as the only entries testbud owns on the events it
 * names. Every other entry, event and key is kept as the same value.
 */
export function mergeHookEntries(
  settings: Json,
  fresh: Readonly<Record<string, readonly unknown[]>>,
  owns: OwnsCommand,
): Json {
  const table = hookTable(settings);
  const rewritten = Object.fromEntries(
    Object.entries(fresh).map(([event, entries]) => [
      event,
      replaceOwned(eventEntries(table, event), entries, owns),
    ]),
  );
  return { ...settings, hooks: { ...table, ...rewritten } };
}
