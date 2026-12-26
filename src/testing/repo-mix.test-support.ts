/**
 * Repositories made at random from a seed, for the tests that must hold for
 * any mix: files of the project's own, plugins a marketplace lists, one the
 * settings switch on, folders with agent files of their own, and folders of
 * skills or agents under names no agent has. The same seed makes the same repository.
 */
import { mergeAll, range } from "remeda";

import {
  enabling,
  MARKET,
  market,
  OWN,
  owning,
  plugin,
  rules,
  SHARED,
  sharing,
  skills,
  type Files,
} from "./setup-files.test-support.js";

/** What a made repository holds, by the folder each part is in. */
export interface RepoMix {
  readonly hasOwn: boolean;
  readonly listed: readonly string[];
  readonly enabled: readonly string[];
  readonly nested: readonly string[];
  readonly invented: readonly string[];
}

/** The next number of a sequence that starts at `seed` (a Lehmer generator). */
const next = (seed: number): number => (seed * 48271) % 2147483647;

/** `n` numbers from `seed`. The low digits of neighbouring seeds move together. */
const draws = (seed: number, n: number): readonly number[] =>
  range(0, n)
    .reduce<readonly number[]>(
      (all) => [...all, next(all.at(-1) ?? next(next(seed + 1)))],
      [],
    )
    .map((x) => Math.floor(x / 1000));

const leaf = (dir: string): string => dir.slice(dir.lastIndexOf("/") + 1);

const LETTERS = "bcdfghjklmnpqrstvwxz";
/**
 * A folder under a name no agent has: consonants only. A dot-folder, since a
 * plain one is ordinary source code to the walk (`isDiscoveryRoot`).
 */
const inventedDir = (n: number): string =>
  `.${draws(n, 5)
    .map((d) => LETTERS.charAt(d % LETTERS.length))
    .join("")}/${n % 2 === 0 ? "skills" : "agents"}`;

/** One agent file in `dir`, of the kind its last part says. */
const inventedFile = (dir: string): Files =>
  leaf(dir) === "skills"
    ? skills(dir, ["odd"])
    : { [`${dir}/odd.md`]: "---\nname: odd\ndescription: d\n---\n\nDo it.\n" };

/** The repository of `seed`. */
export function mixOf(seed: number): RepoMix {
  const [own = 0, listed = 0, on = 0, nested = 0, odd = 0] = draws(seed, 5);
  const plugins = range(0, listed % 3).map((i) => `plugins/p${String(i)}`);
  return {
    hasOwn: own % 2 === 0,
    listed: plugins,
    enabled: [[], ["plugins/p0"], [".shelf"]][on % 3] ?? [],
    nested: range(0, nested % 3).map((i) => `src/n${String(i)}`),
    invented: range(0, odd % 3).map((i) => inventedDir(odd + i)),
  };
}

/** Every file each harness reads as the instructions of the folder `at` leads to. */
const allRules = (at = ""): Files =>
  mergeAll(
    [owning, sharing]
      .flatMap((h) => h.layout.folderInstructionFiles ?? [])
      .map((file) => rules(`${at}${file}`)),
  );

/** The files of the project itself, as each harness keeps them. */
const ownFiles: Files = {
  ...allRules(),
  ...skills(OWN, ["cut"]),
  ...skills(SHARED, ["cut"]),
};

/** A marketplace of `dirs`, or no file when there are none. */
const shelf = (at: string, dirs: readonly string[]): Files =>
  dirs.length === 0
    ? {}
    : market(at, Object.fromEntries(dirs.map((d) => [leaf(d), `./${d}`])));

/** The files of `mix`. The settings name a marketplace apart from the root's. */
export const filesOf = (mix: RepoMix): Files =>
  mergeAll([
    mix.hasOwn ? ownFiles : { "README.md": "# Here\n" },
    shelf(MARKET, mix.listed),
    ...[...mix.listed, ...mix.enabled].map((d) => plugin(d, leaf(d))),
    ...mix.enabled.map((d) => ({
      ...enabling(`${leaf(d)}@shelf`, d),
      ...market(`${d}/${MARKET}`, { [leaf(d)]: "./" }),
    })),
    ...mix.nested.map((d) => allRules(`${d}/`)),
    ...mix.invented.map(inventedFile),
  ]);
