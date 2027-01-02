/**
 * The small repositories `tools/compare-lint.ts` runs two builds of `lint` over:
 * `test/compare-lint/<rule>.json`, each written by hand for one rule. Here they
 * are read, and turned into the runs each one is worth.
 *
 * A compiled file in them carries the stamp of the build that wrote it. A later
 * build that stamps another way says so in every such case, on both sides.
 */
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, posix } from "node:path";

import * as Schema from "effect/Schema";
import { unique } from "remeda";

import { ADAPTERS } from "../adapter-registry.js";

const ROOT = join(import.meta.dirname, "..", "..");
const CASES = join(ROOT, "test", "compare-lint");

const SPEC = ".spec.ts";

const Texts = Schema.Record(Schema.String, Schema.String);
const Json = Schema.Record(Schema.String, Schema.Unknown);

const CaseShape = Schema.Struct({
  name: Schema.String,
  harness: Schema.String,
  /** Whether the rule must say something at `"error"`. */
  expect: Schema.Literals(["fires", "silent"]),
  files: Texts,
  /** Links, each with what it points at; that may be nothing. */
  links: Schema.optional(Texts),
  /** The folder `lint` is run from, when that is not the root. */
  cwd: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Array(Schema.String)),
  config: Schema.optional(Json),
  /** The rule's own options. */
  options: Schema.optional(Schema.Unknown),
  /** A glob an `overrides` entry switches the rule off for. */
  folder: Schema.optional(Schema.String),
  /** Files edited one by one, for a rule only the edit hook runs. */
  edited: Schema.optional(Schema.Array(Schema.String)),
});

/** One small repository, and what the rule says about it. */
export type LintCase = typeof CaseShape.Type & { readonly rule: string };

const readCases = Schema.decodeUnknownSync(Schema.Array(CaseShape));

/** Every case, in the order of the files. */
export const lintCases = (): readonly LintCase[] =>
  readdirSync(CASES).flatMap((file) =>
    readCases(JSON.parse(readFileSync(join(CASES, file), "utf8"))).map((c) => ({
      ...c,
      rule: basename(file, ".json"),
    })),
  );

/**
 * Every path a message may name: each file, twice when it is in a linked folder,
 * and the file each spec compiles to, which need not be there.
 */
export function pathsOf({ files, links = {} }: LintCase): readonly string[] {
  const linked = Object.entries(links).flatMap(([link, target]) => {
    const real = `${posix.join(posix.dirname(link), target)}/`;
    return Object.keys(files)
      .filter((file) => file.startsWith(real))
      .map((file) => `${link}/${file.slice(real.length)}`);
  });
  const paths = [...Object.keys(files), ...Object.keys(links), ...linked];
  const compiled = paths
    .filter((path) => path.endsWith(SPEC))
    .map((path) => path.slice(0, -SPEC.length));
  return unique([...paths, ...compiled]);
}

/** How a run sets the rule: as it comes, at `"error"`, or off for one folder. */
export type Setting = "default" | "error" | "off in a folder";

/** What is asked of both builds. */
export type Ask =
  | { readonly by: "lint"; readonly args: readonly string[] }
  /** One file, named in three ways that must all get the same answer. */
  | { readonly by: "lint-named"; readonly file: string }
  /** Each file is edited, and the edit hook speaks. */
  | { readonly by: "edit-hook"; readonly files: readonly string[] };

/** One repository laid down once, and the questions asked in it. */
export interface Trial {
  readonly of: LintCase;
  readonly setting: Setting;
  readonly config: Readonly<Record<string, unknown>>;
  readonly asks: readonly Ask[];
}

/** The rule's entry in the config; `undefined` leaves it as it comes. */
function entryOf({ options }: LintCase, setting: Setting): unknown {
  if (setting === "default") return options && ["warn", options];
  return options ? ["error", options] : "error";
}

const listed = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : [];

function configOf(of: LintCase, setting: Setting): Trial["config"] {
  const { rule, harness, folder, config = {} } = of;
  const entry = entryOf(of, setting);
  const off = { files: [folder], rules: { [rule]: false } };
  return {
    harnesses: { [harness]: {} },
    ...config,
    rules: {
      ...Object(config.rules),
      ...(entry === undefined ? {} : { [rule]: entry }),
    },
    ...(setting === "off in a folder"
      ? { overrides: [...listed(config.overrides), off] }
      : {}),
  };
}

/** The names a file must have to be one `lint` is given by name. */
const NAMED: ReadonlySet<string> = new Set([
  ...ADAPTERS.map(({ layout }) => layout.instructionFile),
  "SKILL.md",
]);

/** The files of a case worth naming: below the folder it is run from. */
const filesToName = ({ files, cwd = "" }: LintCase): readonly string[] =>
  Object.keys(files)
    .filter((path) => path.startsWith(cwd) && NAMED.has(basename(path)))
    .map((path) => (cwd === "" ? path : path.slice(cwd.length + 1)));

function asksOf(of: LintCase, setting: Setting): readonly Ask[] {
  if (of.edited !== undefined) return [{ by: "edit-hook", files: of.edited }];
  const whole: Ask = { by: "lint", args: of.args ?? [] };
  // A case with arguments names its files itself.
  return setting === "error" && of.args === undefined
    ? [
        whole,
        ...filesToName(of).map((file): Ask => ({ by: "lint-named", file })),
      ]
    : [whole];
}

/** The repositories one case is worth, one per setting. */
export const trialsOf = (of: LintCase): readonly Trial[] =>
  (["default", "error", "off in a folder"] as const)
    .filter(
      (setting) => setting !== "off in a folder" || of.folder !== undefined,
    )
    .map((setting) => ({
      of,
      setting,
      config: configOf(of, setting),
      asks: asksOf(of, setting),
    }));
