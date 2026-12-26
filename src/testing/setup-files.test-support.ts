/**
 * The files of a repository with several setups, for the tests that build one:
 * the project's own, a plugin, a marketplace that lists it, settings that
 * switch it on. Paths come from the harnesses' layouts.
 */
import { readerOf } from "../third-harness.test-support.js";
import {
  committedSettings,
  projectFolder,
} from "./layout-files.test-support.js";

export type Files = Readonly<Record<string, string>>;

/** The harness with plugin marketplaces, and one without. */
export const owning = readerOf("CLAUDE.md");
export const sharing = readerOf("AGENTS.md");
export const MARKET = owning.layout.marketplaces?.[0] ?? "";
export const SETTINGS = committedSettings(owning.layout).path;
export const OWN = projectFolder(owning.layout, "skill");
export const SHARED = projectFolder(sharing.layout, "skill");

export const skills = (home: string, names: readonly string[]): Files =>
  Object.fromEntries(
    names.map((name) => [
      `${home}/${name}/SKILL.md`,
      `---\nname: ${name}\ndescription: Use when the user asks for the ${name} step of a release.\n---\n\n# ${name}\n\nDo it.\n`,
    ]),
  );
export const rules = (path: string): Files => ({
  [path]: "# Rules\n\nBe brief.\n",
});
export const market = (at: string, plugins: Files): Files => ({
  [at]: JSON.stringify({
    name: "shelf",
    owner: { name: "someone" },
    plugins: Object.entries(plugins).map(([name, source]) => ({
      name,
      source,
    })),
  }),
});
export const plugin = (at: string, name: string): Files => ({
  [`${at}/${owning.layout.manifests[0]?.path ?? ""}`]: JSON.stringify({
    name,
    version: "1.0.0",
    description: "d",
  }),
  ...skills(`${at}/skills`, [`${name}-one`]),
});
/** Settings that switch plugin `id` on from a marketplace in `folder`. */
export const enabling = (id: string, folder: string): Files => ({
  [SETTINGS]: JSON.stringify({
    enabledPlugins: { [id]: true },
    extraKnownMarketplaces: {
      shelf: { source: { source: "directory", path: folder } },
    },
  }),
});
