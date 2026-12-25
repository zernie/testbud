/**
 * An edit of a settings file the user owns: parse, change, render. The one
 * place a problem with its content becomes a line that names the file, so no
 * caller lets a parser's own error out. Pure: the caller reads and writes.
 */
import { HooksShapeError } from "./hook-entries.js";
import type { ConfigFile } from "./layout-files.js";
import { renderSettings, SettingsEditError } from "./settings-codec.js";

type Settings = Readonly<Record<string, unknown>>;

/** A settings file testbud cannot read or change, and why; nothing was written to it. */
export class SettingsFileError extends Error {}

/** A thrown value's message on one line; a parser draws the place under its first. */
function reasonOf(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.split("\n")[0].replace(/[:.]$/, "");
}

/** The settings in `text`, or a {@link SettingsFileError} naming the file. */
export function parseSettingsText(
  { path, codec }: ConfigFile,
  text: string,
): Settings {
  try {
    return codec.parse(text);
  } catch (e) {
    throw new SettingsFileError(
      `${path} is not valid ${codec.label} (${reasonOf(e)}). Nothing was written to it: fix the file, then re-run.`,
      { cause: e },
    );
  }
}

/** What an edit made of the file: its value before and after, and the new text. */
export interface SettingsEdit {
  readonly before: Settings;
  readonly after: Settings;
  readonly text: string;
}

/** `edit` applied to `value`; a shape it cannot add to names the file. */
function edited(
  path: string,
  value: Settings,
  edit: (settings: Settings) => Settings,
): Settings {
  try {
    return edit(value);
  } catch (e) {
    if (e instanceof HooksShapeError)
      throw new SettingsFileError(`${path}: ${e.message}.`, { cause: e });
    throw e;
  }
}

/** The new text of the file; an editor that gives up names the file. */
function rendered(
  { path, codec }: ConfigFile,
  value: Settings,
  previous: string | undefined,
): string {
  try {
    return renderSettings(codec, value, previous);
  } catch (e) {
    const why =
      e instanceof SettingsEditError
        ? e.message
        : `testbud could not add its lines to what is there (${reasonOf(e)}). Nothing was written.`;
    throw new SettingsFileError(`${path}: ${why}`, { cause: e });
  }
}

/** Edit the settings in `previous` (absent: a new file) with `edit`. */
export function editSettings(
  file: ConfigFile,
  previous: string | undefined,
  edit: (settings: Settings) => Settings,
): SettingsEdit {
  const before =
    previous === undefined ? {} : parseSettingsText(file, previous);
  const after = edited(file.path, before, edit);
  return { before, after, text: rendered(file, after, previous) };
}
