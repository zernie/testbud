/**
 * Which settings of a repository's OWN git config make git start a program, and
 * what to set over each so that it does not (#681). Pure: the machine half,
 * which lists the config and starts git, is `src/host/git.io.ts`.
 *
 * A `.git` that arrives other than by `git clone` (an archive, a shared folder,
 * a CI artifact) carries a config its sender wrote. A key there is replaced
 * with the value it would have without the repository: the user's own (global,
 * system, or given to this process) when they set one, else git's default or
 * a value that starts nothing.
 *
 * The list is every place git's source starts a shell or a configured program
 * (`use_shell`, `split_cmdline`, the ssh, proxy, gpg and remote-helper calls),
 * read in git 2.43 and in git's development branch of 2026-12, for the
 * subcommands `src/host/git.io.ts` allows. A new subcommand there needs a new
 * reading here: `mergetool`, `sendemail` and the like name programs too.
 *
 * A hook that reads a git fact loads this on a tool call, so it imports nothing.
 */

/** One value of `git config --list --show-scope -z`. */
export interface ConfigEntry {
  readonly scope: string;
  /** As git prints it: section and variable in lower case, the subsection as written. */
  readonly key: string;
  readonly value: string;
}

export interface Setting {
  readonly key: string;
  readonly value: string;
}

/** What to add to a git call so that the repository's own config starts nothing. */
export interface Shield {
  /** Config to append after any the caller already passes. */
  readonly config: readonly Setting[];
  /** Variables to set; one the caller already has is kept. */
  readonly env: Readonly<Record<string, string>>;
  /** The repository's own keys that were set aside, for a message. */
  readonly keys: readonly string[];
}

/** The scopes whose author is the user. Any other (`local`, `worktree`) is the repository. */
const USERS_OWN = new Set(["system", "global", "command"]);

const isOwn = (e: ConfigEntry): boolean => !USERS_OWN.has(e.scope);

/** One `<key>\n<value>` field; a key with no value (`[core] fsmonitor`) means true. */
function settingOf(field: string): Setting {
  const nl = field.indexOf("\n");
  return nl === -1
    ? { key: field, value: "true" }
    : { key: field.slice(0, nl), value: field.slice(nl + 1) };
}

/** `git config --list -z` without scopes, each entry given `scope`. */
export function parseConfig(
  out: string,
  scope: string,
): readonly ConfigEntry[] {
  return out
    .split("\0")
    .filter((f) => f !== "")
    .map((f) => ({ scope, ...settingOf(f) }));
}

/** `git config --list --show-scope -z`: `<scope>\0<key>\n<value>\0` per entry. */
export function parseScopedConfig(out: string): readonly ConfigEntry[] {
  const fields = out.split("\0");
  return fields.flatMap((field, i) =>
    i % 2 === 1 ? [{ scope: fields[i - 1] ?? "", ...settingOf(field) }] : [],
  );
}

/** A key without its subsection: `filter.lfs.clean` is `filter.clean`. */
function familyOf(key: string): string {
  const variable = key.slice(key.lastIndexOf(".") + 1);
  return `${key.slice(0, key.indexOf("."))}.${variable}`;
}

/** The subsection: `lfs` in `filter.lfs.clean`, `""` in `core.pager`. */
const subsectionOf = (key: string): string =>
  key.slice(key.indexOf(".") + 1, Math.max(key.lastIndexOf("."), 0));

/**
 * The keys git reads last-one-wins, and what to set when the user has no value
 * of their own: git's default where there is one to name, else a value that
 * starts nothing or, for output a caller would read, fails out loud.
 */
const LAST_WINS: ReadonlyMap<string, string> = new Map<string, string>(
  Object.entries({
    "core.alternaterefscommand": "true",
    "core.askpass": "",
    "core.editor": ":",
    "core.fsmonitor": "false",
    "core.hookspath": "/dev/null",
    "core.pager": "cat",
    "core.sshcommand": "ssh",
    "diff.command": "false",
    "diff.external": "false",
    "diff.textconv": "cat",
    "gpg.defaultkeycommand": "",
    "gpg.program": "gpg",
    "interactive.difffilter": "cat",
    "merge.driver": "false",
    "remote.vcs": "",
    "sequence.editor": ":",
    "tar.command": "false",
  }),
);

const GPG_PROGRAMS: ReadonlyMap<string, string> = new Map<string, string>(
  Object.entries({
    "gpg.ssh.program": "ssh-keygen",
    "gpg.x509.program": "gpgsm",
  }),
);

/** Sections where every key names a program: `pager.<command>`, `alias.<name>[.command]`. */
const WHOLE_SECTIONS: ReadonlyMap<string, string> = new Map<string, string>(
  Object.entries({
    alias: "",
    pager: "cat",
  }),
);

/** What `git lfs install --local` writes (and its older forms): an honest local filter. */
const LFS_FILTER = new Set([
  "git-lfs clean -- %f",
  "git-lfs clean %f",
  "git-lfs smudge -- %f",
  "git-lfs smudge --skip -- %f",
  "git-lfs smudge %f",
  "git-lfs smudge --skip %f",
  "git-lfs filter-process",
  "git-lfs filter-process --skip",
]);

/** A boolean `core.fsmonitor` picks git's built-in monitor, or none. */
const BOOLEAN = /^(?:true|false|yes|no|on|off|0|1|)$/i;

/** A value that names no program, or only git's own. */
function namesNothing({ key, value }: ConfigEntry): boolean {
  switch (familyOf(key)) {
    case "core.fsmonitor":
      return BOOLEAN.test(value);
    case "remote.uploadpack":
      return value === "git-upload-pack";
    case "remote.receivepack":
      return value === "git-receive-pack";
    default:
      return false;
  }
}

/** The value git takes for `key`: the last one it reads. */
export const lastValue = (
  entries: readonly ConfigEntry[],
  key: string,
): string | undefined => entries.filter((e) => e.key === key).at(-1)?.value;

type SetAside = (
  key: string,
  user: readonly ConfigEntry[],
) => readonly Setting[];

const lastWins =
  (fallback: string): SetAside =>
  (key, user) => [{ key, value: lastValue(user, key) ?? fallback }];

/**
 * One program of a filter driver. One with nothing in its place does nothing,
 * which git reports as an error for a required filter, so the driver stops
 * being required.
 */
const filterProgram: SetAside = (key, user) => {
  const value = lastValue(user, key);
  const required = `filter.${subsectionOf(key)}.required`;
  return value === undefined
    ? [
        { key, value: "" },
        { key: required, value: "false" },
      ]
    : [{ key, value }];
};

const FILTER_PROGRAMS = new Set([
  "filter.clean",
  "filter.smudge",
  "filter.process",
]);

/** One filter driver with nothing in it. */
const filterOff = (name: string): readonly Setting[] => [
  { key: `filter.${name}.clean`, value: "" },
  { key: `filter.${name}.smudge`, value: "" },
  { key: `filter.${name}.process`, value: "" },
  { key: `filter.${name}.required`, value: "false" },
];

/** `git-lfs …`, `git lfs …`, or a path to it. */
const RUNS_LFS = /\blfs\b/;

/**
 * git-lfs off, whoever set it and under whatever name: lfs itself reads the
 * program from the repository.
 */
const lfsOff: SetAside = (_key, user) => {
  const named = user
    .filter((e) => FILTER_PROGRAMS.has(familyOf(e.key)))
    .filter((e) => RUNS_LFS.test(e.value))
    .map((e) => subsectionOf(e.key));
  return [...new Set(["lfs", ...named])].flatMap(filterOff);
};

/**
 * Git takes the FIRST `uploadpack` it reads and warns about the rest, so none
 * set later replaces the repository's. An empty `vcs` makes every transfer
 * with that remote fail before it starts anything.
 */
const remoteOff: SetAside = (key) => [
  { key: `remote.${subsectionOf(key)}.vcs`, value: "" },
];

/** An empty helper clears the list; the user's own are added back in order. */
const credentials: SetAside = (_key, user) => [
  { key: "credential.helper", value: "" },
  ...user.filter((e) => familyOf(e.key) === "credential.helper"),
];

/** A hook git reads from config (git 2.54). */
const configHook: SetAside = (key, user) =>
  lastValue(user, key) === undefined
    ? [
        { key, value: "true" },
        { key: `hook.${subsectionOf(key)}.enabled`, value: "false" },
      ]
    : lastWins("true")(key, user);

/** Every value of this key runs, and none can be cleared: skip the gc that runs them. */
const noAutoGc: SetAside = () => [
  { key: "maintenance.auto", value: "false" },
  { key: "gc.auto", value: "0" },
];

/** Read first-one-wins like `uploadpack`; its variable replaces it (see `ENV`). */
const byVariable: SetAside = () => [];

const FAMILIES: ReadonlyMap<string, SetAside> = new Map<string, SetAside>(
  Object.entries({
    "core.gitproxy": byVariable,
    "credential.helper": credentials,
    "filter.clean": filterProgram,
    "filter.process": filterProgram,
    "filter.smudge": filterProgram,
    "gc.recentobjectshook": noAutoGc,
    "hook.command": configHook,
    "remote.receivepack": remoteOff,
    "remote.uploadpack": remoteOff,
  }),
);

/** The variables that take a key's place, or that keep git from asking at the terminal what a helper answered. */
const ENV: ReadonlyMap<string, Readonly<Record<string, string>>> = new Map<
  string,
  Readonly<Record<string, string>>
>([
  ["core.askpass", { GIT_TERMINAL_PROMPT: "0" }],
  ["core.gitproxy", { GIT_PROXY_COMMAND: "" }],
  ["credential.helper", { GIT_TERMINAL_PROMPT: "0" }],
]);

/** git-lfs runs these from the same config: extensions, transfer agents. */
const LFS_PROGRAM =
  /^lfs\.(?:extension\..*\.(?:clean|smudge)|customtransfer\..*|(?:.*\.)?standalonetransferagent)$/s;

/** How `key` is set aside, or undefined when it names no program. */
function setAside(key: string): SetAside | undefined {
  const family = familyOf(key);
  const fallback =
    WHOLE_SECTIONS.get(key.slice(0, key.indexOf("."))) ??
    GPG_PROGRAMS.get(key) ??
    LAST_WINS.get(family);
  if (fallback !== undefined) return lastWins(fallback);
  if (LFS_PROGRAM.test(key)) return lfsOff;
  const other = NAMED_LIKE_ONE.test(key) ? lastWins("false") : undefined;
  return FAMILIES.get(family) ?? other;
}

/** What a command testbud does not use would run: a trailer, a merge or a browser tool. */
const NAMED_LIKE_ONE = /\.(?:cmd|command|program|process)$/;

/** The keys `git lfs install` writes. The same command under another filter is not that. */
const LFS_KEYS = new Set([
  "filter.lfs.clean",
  "filter.lfs.smudge",
  "filter.lfs.process",
]);

const isHonest = (e: ConfigEntry): boolean =>
  namesNothing(e) || (LFS_KEYS.has(e.key) && LFS_FILTER.has(e.value));

/**
 * What every call carries whatever the repository says: its `.git/hooks` do
 * not run unless the user's own config names a hooks folder, and an `ext::`
 * address, which is a command line, is refused.
 */
const always = (user: readonly ConfigEntry[]): readonly Setting[] => [
  {
    key: "core.hooksPath",
    value: lastValue(user, "core.hookspath") ?? "/dev/null",
  },
  { key: "protocol.ext.allow", value: "never" },
];

/** What to add to a call in a repository whose whole config is `entries`. */
export function shieldFrom(entries: readonly ConfigEntry[]): Shield {
  const user = entries.filter((e) => !isOwn(e));
  const programs = entries
    .filter((e) => isOwn(e) && !isHonest(e))
    .flatMap(({ key }) => {
      const off = setAside(key);
      return off === undefined ? [] : [{ key, off }];
    });
  // git-lfs's own programs last: they switch off even the user's lfs filter.
  const lfsLast = [
    ...programs.filter((p) => p.off !== lfsOff),
    ...programs.filter((p) => p.off === lfsOff),
  ];
  return {
    config: [
      ...always(user),
      ...lfsLast.flatMap(({ key, off }) => off(key, user)),
    ],
    env: Object.fromEntries(
      programs.flatMap(({ key }) =>
        Object.entries(ENV.get(familyOf(key)) ?? {}),
      ),
    ),
    keys: [...new Set(programs.map((p) => p.key))],
  };
}

/**
 * True when `key` with `value` makes git start a program or shell. When
 * `value` is omitted (`--config-env`), the value is unknown, so any
 * program-naming key counts.
 */
export function namesProgram(key: string, value?: string): boolean {
  const lower = key.toLowerCase();
  if (setAside(lower) === undefined) return false;
  if (value === undefined) return true;
  if (value === "") return false;
  return !namesNothing({ scope: "command", key: lower, value });
}

const TRANSPORT =
  /^(?:core\.(?:sshcommand|gitproxy|askpass)|credential\.|remote\.|alias\.remote-)/;

/** Whether a key set aside may be why a fetch failed. */
export const isForTransport = (key: string): boolean => TRANSPORT.test(key);
