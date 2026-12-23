/**
 * The names `src/core/eval-effects.ts` reads code by: the globals and built-in
 * modules whose use leaves nothing behind for other code to see, and the
 * methods that change what they are called on. A name on none of the first two
 * lists counts as leaving something behind.
 */

/** Globals that hold no state an eval can reach, whatever is passed to them. */
const PURE_GLOBALS = new Set(
  (
    "Array Object Map Set Date Promise RegExp URL URLSearchParams Symbol " +
    "Error TypeError RangeError SyntaxError AggregateError " +
    "JSON Math Number String Boolean BigInt Intl console structuredClone " +
    "parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent " +
    "encodeURI decodeURI TextEncoder TextDecoder setTimeout clearTimeout " +
    "undefined NaN Infinity arguments __dirname __filename process"
  ).split(" "),
);

export const isPureGlobal = (name: string): boolean => PURE_GLOBALS.has(name);

/** The only members read of two globals that could also change shared state. */
const MEMBERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "Object",
    new Set(
      (
        "keys values entries fromEntries is hasOwn groupBy isFrozen create " +
        "getOwnPropertyNames assign freeze seal"
      ).split(" "),
    ),
  ],
  [
    "process",
    new Set("env cwd platform arch version versions argv pid".split(" ")),
  ],
]);

/** The members of the global `name` that are safe to read; undefined for every member. */
export const safeMembersOf = (name: string): ReadonlySet<string> | undefined =>
  MEMBERS.get(name);

/** The `Object` functions that change, and return, their first argument. */
export const CHANGES_FIRST = new Set(["assign", "freeze", "seal"]);

/** Built-in modules none of whose functions changes state another module sees. */
const PURE_BUILTINS = new Set(
  (
    "path path/posix path/win32 url os util crypto assert assert/strict " +
    "querystring string_decoder"
  ).split(" "),
);

/** What a built-in module can do: nothing seen elsewhere, only through its readers, or anything. */
export function builtinKind(name: string): "builtin" | "readers" | "unknown" {
  if (PURE_BUILTINS.has(name)) return "builtin";
  return name === "fs" || name === "fs/promises" ? "readers" : "unknown";
}

const FS_READERS = new Set(
  (
    "readFileSync existsSync readdirSync statSync lstatSync realpathSync " +
    "readlinkSync accessSync readFile readdir stat lstat realpath readlink access"
  ).split(" "),
);

export const isFsReader = (name: string): boolean => FS_READERS.has(name);

const CHANGERS = new Set(
  (
    "push pop shift unshift splice sort reverse fill copyWithin copy add delete " +
    "clear append update digest next return throw call apply bind inherits " +
    "on once off emit"
  ).split(" "),
);

/** Whether a method or function called `name` may change what it is given. */
export const isChanger = (name: string): boolean =>
  CHANGERS.has(name) ||
  /^(?:set(?:$|[A-Z])|write|randomFill|getRandom)/u.test(name);

/** Methods that answer with a new array or string, never with what they were called on. */
export const COPIES = new Set(
  (
    "map filter slice concat flat flatMap split toSorted toReversed toSpliced " +
    "with matchAll trim"
  ).split(" "),
);

/** Array methods that call the function they are given before they answer. */
export const CALLS_NOW = new Set(
  (
    "map forEach filter some every find findIndex findLast findLastIndex " +
    "flatMap reduce reduceRight"
  ).split(" "),
);

/** The {@link CALLS_NOW} methods whose second argument is a `this`. */
export const TAKES_THIS = new Set(
  [...CALLS_NOW].filter((name) => !name.startsWith("reduce")),
);

/** Methods that answer with an iterator, which its reader uses up. */
export const ITERATORS = new Set(["values", "entries", "keys", "matchAll"]);

/** String methods that leave a `g` or `y` pattern given to them as they found it. */
export const TAKES_PATTERN = new Set(
  "replace replaceAll match matchAll split search".split(" "),
);

/** Names that reach the object every other object is built on. */
export const isProtoName = (name: string): boolean =>
  ["prototype", "constructor"].includes(name) || name.startsWith("__");
