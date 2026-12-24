/**
 * The declaration language of the eval lock's spec encoder
 * (`./spec-encode.ts`): what each field of a spec holds, or why it is left
 * out of the hash. A declaration is data, written with {@link vocab}, and
 * `FieldsOf<Spec>` makes the compiler fail when a spec gains a field its
 * declaration does not name.
 */
/** Why a field is left out of the hash. */
export type OmitReason =
  /** A sample size or pacing knob: more trials measure the same thing. */
  | "knob"
  /** Already in the lock's inputs view, by content (a directory, a stub). */
  | "covered"
  /** Where a run executes, not what it measures (the sandbox). */
  | "placement"
  /** The lock's own settings: its name, mode and directory. */
  | "lock-config"
  /** Prose printed with the report, read by no run. */
  | "note"
  /** Accepted by the type and read by nothing. */
  | "unread"
  /** Read when the verdict is printed, after the measurement. */
  | "verdict";

/** What one spec field holds, as the encoder reads it. */
export type SpecField =
  | { readonly kind: "text" }
  | { readonly kind: "number" }
  | { readonly kind: "bool" }
  /** Plain JSON-like data: objects, lists, strings, finite numbers, RegExps. */
  | { readonly kind: "data" }
  /** A directory path, encoded by its content hash ({@link SpecIO.dirHash}). */
  | { readonly kind: "dir" }
  /**
   * A piece's key: plain data as `data` reads it, where an object whose one
   * field is {@link KEY_DIR} names a directory, encoded by its content as
   * `dir` encodes one, so a key holds no machine path.
   */
  | { readonly kind: "keyData" }
  /**
   * A directory a run loads a copy of, encoded as `dir` encodes one, by the
   * content of that copy ({@link SpecIO.copyHash}).
   */
  | { readonly kind: "copy" }
  /** A run's workspace, encoded by the content it copies ({@link SpecIO.workspaceHash}). */
  | { readonly kind: "workspace" }
  /** A check (`src/check.ts`), encoded by its `toJSON`. */
  | { readonly kind: "check" }
  /** A check, or a function standing in for one. */
  | { readonly kind: "predicate" }
  /** A function whose body the lock tracks as code, not as a spec value. */
  | { readonly kind: "code" }
  /** A harness adapter, encoded by its name. */
  | { readonly kind: "harness" }
  | { readonly kind: "list"; readonly of: SpecField }
  | { readonly kind: "record"; readonly of: SpecField }
  | { readonly kind: "optional"; readonly of: SpecField }
  | {
      readonly kind: "struct";
      readonly fields: Readonly<Record<string, SpecField>>;
    }
  | { readonly kind: "omit"; readonly why: OmitReason };

/**
 * The one field of a directory in a piece's key (`{ "~dir": path }`): the
 * `~` keeps it off any option name a schema would declare.
 */
export const KEY_DIR = "~dir";

/** A declaration for every key of `T`, so a new field cannot go undeclared. */
export type FieldsOf<T> = { readonly [K in keyof T]-?: SpecField };

/** The encoded form of a spec value. */
export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

/** The machine side of the encoder: a directory's content hash, and a workspace's. */
export interface SpecIO {
  readonly dirHash: (path: string) => string;
  /** The content of the copy a run loads of a directory; throws why it cannot be copied. */
  readonly copyHash: (copied: unknown) => string;
  /**
   * The content a run's workspace copies (its commit's tree, its patch, its
   * deps), hashed; throws why it cannot be read (a commit this clone lacks).
   */
  readonly workspaceHash: (workspace: unknown) => string;
}

/**
 * A {@link SpecIO} that hashes directories with `dirHash` and refuses a
 * copied one and a workspace: a value of `what` names none.
 */
export const dirsOnlyIO = (
  dirHash: (path: string) => string,
  what: string,
): SpecIO => ({
  dirHash,
  copyHash: () => {
    throw new Error(`${what} names no copied directory to hash`);
  },
  workspaceHash: () => {
    throw new Error(`${what} names no workspace to hash`);
  },
});

/** A {@link SpecIO} for a value that names no directory and no workspace. */
export const noDiskIO = (what: string): SpecIO =>
  dirsOnlyIO((path) => {
    throw new Error(`${what} names no directory to hash (${path})`);
  }, what);

/** A value the encoder cannot encode faithfully, and where it sits. */
export interface SpecRefusal {
  /** `spec.settings.limit`, `spec.fixture["a b.txt"]`, `spec.prompts[1]`. */
  readonly path: string;
  readonly why: string;
}

/** The builders a declaration is written with. */
export const vocab = {
  text: (): SpecField => ({ kind: "text" }),
  number: (): SpecField => ({ kind: "number" }),
  bool: (): SpecField => ({ kind: "bool" }),
  data: (): SpecField => ({ kind: "data" }),
  dir: (): SpecField => ({ kind: "dir" }),
  keyData: (): SpecField => ({ kind: "keyData" }),
  copy: (): SpecField => ({ kind: "copy" }),
  workspace: (): SpecField => ({ kind: "workspace" }),
  check: (): SpecField => ({ kind: "check" }),
  predicate: (): SpecField => ({ kind: "predicate" }),
  code: (): SpecField => ({ kind: "code" }),
  harness: (): SpecField => ({ kind: "harness" }),
  list: (of: SpecField): SpecField => ({ kind: "list", of }),
  record: (of: SpecField): SpecField => ({ kind: "record", of }),
  optional: (of: SpecField): SpecField => ({ kind: "optional", of }),
  struct: (fields: Readonly<Record<string, SpecField>>): SpecField => ({
    kind: "struct",
    fields,
  }),
  omit: (why: OmitReason): SpecField => ({ kind: "omit", why }),
};

/** A refusal as one line: `spec.settings.limit: NaN is not a finite number …`. */
export const specRefusalText = (r: SpecRefusal): string =>
  `${r.path}: ${r.why}`;

/** Where every refusal's path starts: the spec the encoder was handed (`./spec-encode.test.ts` binds the two). */
export const SPEC_ROOT = "spec";

/**
 * `r` named from `root` instead of {@link SPEC_ROOT}, for a value that is not a
 * spec (an eval's cases, its report).
 */
export const refusalAt = (r: SpecRefusal, root: string): SpecRefusal => ({
  ...r,
  path: root + r.path.slice(SPEC_ROOT.length),
});
