/**
 * The plugins a project's `.claude/settings.json` switches on. `enabledPlugins`
 * maps `<plugin>@<marketplace>` to `true`, or to a list of versions;
 * `extraKnownMarketplaces` says where a marketplace is
 * (code.claude.com/docs/en/settings, "Plugin settings").
 *
 * Read by hand, with no schema library: the layout is on every hook's path.
 */
import type {
  ConfigFile,
  EnabledPlugin,
  EnabledPluginsReader,
  MarketplaceSource,
} from "../../entries/harness/kit.js";

type Json = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const recordAt = (from: Json, key: string): Json => {
  const value = from[key];
  return isRecord(value) ? value : {};
};

/** The settings, or nothing in them when they are absent or broken. */
function settingsIn(text: string | undefined, { codec }: ConfigFile): Json {
  if (text === undefined) return {};
  try {
    return codec.parse(text);
  } catch {
    return {};
  }
}

/** The kinds of source that are a path on this disk; any other is elsewhere. */
const PATH_KINDS: Readonly<Record<string, "folder" | "file">> = {
  directory: "folder",
  file: "file",
};

function sourceOf(known: Json, marketplace: string): MarketplaceSource {
  if (!Object.hasOwn(known, marketplace)) return { kind: "not-said" };
  const { source, path } = recordAt(recordAt(known, marketplace), "source");
  const kind = typeof source === "string" ? PATH_KINDS[source] : undefined;
  return kind === undefined || typeof path !== "string"
    ? { kind: "remote" }
    : { kind, path };
}

/** `ty@shelf` as the plugin and the marketplace; no `@` names no marketplace. */
function partsOf(id: string): Pick<EnabledPlugin, "plugin" | "marketplace"> {
  const at = id.lastIndexOf("@");
  return at < 0
    ? { plugin: id, marketplace: "" }
    : { plugin: id.slice(0, at), marketplace: id.slice(at + 1) };
}

const isOn = (value: unknown): boolean =>
  value === true || Array.isArray(value);

/** The reader over one committed settings file. */
export const enabledPluginsIn =
  (file: ConfigFile): EnabledPluginsReader =>
  (read) => {
    const settings = settingsIn(read(file.path), file);
    const known = recordAt(settings, "extraKnownMarketplaces");
    return Object.entries(recordAt(settings, "enabledPlugins"))
      .filter(([, value]) => isOn(value))
      .map(([id]) => {
        const parts = partsOf(id);
        const source = sourceOf(known, parts.marketplace);
        return { id, ...parts, source, by: file.path };
      });
  };
