/**
 * The eval RECORDER: preloaded with `node --import` into every child `testbud
 * eval` starts, before any other module, so the lock can name what an eval's
 * result depends on (`src/eval-lock-tracking.ts` reads what it records).
 *
 * It records three things in every eval child, whatever the lock mode: the
 * mode can be set on the spec itself (`lock: { mode: "update" }`), which only
 * the eval's own code knows, so whether to record is decided when the lock is
 * written, not here.
 *
 * 1. EDGES — every `parentURL + specifier → url` the module resolver answers,
 *    and whether it was an `import` or a `require` (one that throws is kept
 *    apart, as unresolved), through a synchronous
 *    `module.registerHooks` resolve hook. It is registered first, so it sees
 *    the specifier as the importer wrote it and the URL the whole hook chain
 *    (tsx included) settled on. A resolve hook sees an
 *    edge even when the module was already loaded by testbud itself, which a
 *    load hook does not, and it must be in place before the first import, or
 *    the edges of testbud's own static imports into a module the eval also
 *    imports are never seen. Hence a preload, not a call in the eval program.
 * 2. READS — every path read through `node:fs`, with the files on the stack
 *    when it was read: a file read, opened for reading, looked for
 *    (`existsSync`, `access`, `stat`) or copied from. Which calls count is
 *    `src/core/eval-fs-surface.ts`. The lock keeps a read only when the eval's own code is
 *    on that stack; module sources, `node_modules` and the rest are dropped
 *    there, not here.
 * 3. ENV — every environment variable read BY NAME, with the files on the
 *    stack; a read Node's own built-ins make (`child_process` reading
 *    `NODE_V8_COVERAGE`) is not the eval's and is left out. Only names the eval DECLARES are hashed into the lock; the rest are
 *    named in a warning, never stored as values. Enumerating `process.env` (a
 *    spread, `Object.keys`, a child's env) is not a read of each name: it is
 *    recorded once, as an enumeration, so the machine's variable names never
 *    reach a lock.
 *
 * It imports nothing but Node built-ins: it runs before testbud is loaded and
 * must not load it. `module.registerHooks` is Node ≥ 22.15; on an older Node
 * it records `hooks: false`, and `--update` writes an untracked lock with one
 * line naming Node 22.15 as the cure.
 */
import nodeFs from "node:fs";
import nodeModule from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import type { ReadsSoFar } from "./core/eval-reads-so-far.js";
import type { RecordedRun } from "./core/eval-tracked.js";
import { RECORDER_SLOT } from "./core/eval-recorder-slot.js";
import { RECORDED_FS } from "./core/eval-fs-surface.js";

const SELF = import.meta.url;

/** The current stack's call sites, at most 40, the recorder's own frames left out. */
function stackSites(): NodeJS.CallSite[] {
  const prepare = Error.prepareStackTrace;
  const limit = Error.stackTraceLimit;
  const holder: { stack?: NodeJS.CallSite[] } = {};
  try {
    Error.stackTraceLimit = 40;
    Error.prepareStackTrace = (_e, sites): NodeJS.CallSite[] => sites;
    Error.captureStackTrace(holder, stackSites);
    return (holder.stack ?? []).filter((site) => site.getFileName() !== SELF);
  } finally {
    Error.prepareStackTrace = prepare;
    Error.stackTraceLimit = limit;
  }
}

/** File URLs on the current stack, the recorder's own frames left out. */
function stackFiles(sites: NodeJS.CallSite[] = stackSites()): Set<string> {
  return new Set(sites.flatMap((site) => fileOf(site.getFileName())));
}

/** A frame's file as a `file:` URL, or nothing for a built-in or eval'd frame. */
function fileOf(name: string | undefined | null): string[] {
  if (typeof name !== "string") return [];
  if (name.startsWith("file:")) return name === SELF ? [] : [name];
  return name.startsWith("/") ? [pathToFileURL(name).href] : [];
}

function note(
  into: Map<string, Set<string>>,
  key: string,
  files: Set<string> = stackFiles(),
): void {
  const seen = into.get(key);
  if (seen === undefined) into.set(key, files);
  else for (const f of files) seen.add(f);
}

/** The path an fs call names, or undefined for a file descriptor. */
function pathOf(target: unknown): string | undefined {
  if (typeof target === "string") return resolve(target);
  if (target instanceof URL) return fileURLToPath(target);
  if (Buffer.isBuffer(target)) return resolve(target.toString("utf8"));
  return undefined;
}

type Fn = ((...args: unknown[]) => unknown) & Record<string, unknown>;

/** The calls the recorder makes itself, taken before any is wrapped. */
const own = {
  statSync: nodeFs.statSync,
  readdirSync: nodeFs.readdirSync,
};

const { O_WRONLY, O_RDWR } = nodeFs.constants;

/** Whether an `open` flag reads the file: `r…`, or a number not opened write-only. */
function readsFlag(flags: unknown): boolean {
  if (typeof flags === "string") return flags.startsWith("r");
  if (typeof flags === "number")
    return (flags & (O_WRONLY | O_RDWR)) !== O_WRONLY;
  return true;
}

/** Every path under a directory `cp` copies, so each copied file is a read. */
function copiedFiles(dir: string): readonly string[] {
  try {
    if (!own.statSync(dir).isDirectory()) return [];
    return own
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .map((p) => resolve(dir, p));
  } catch {
    return [];
  }
}

/** The paths one call reads, by the name it was called as. */
function readPaths(name: string, args: readonly unknown[]): readonly string[] {
  const path = pathOf(args[0]);
  if (path === undefined) return [];
  if (name.startsWith("open") && name !== "openAsBlob" && !readsFlag(args[1]))
    return [];
  return name.startsWith("cp") ? [path, ...copiedFiles(path)] : [path];
}

/** A wrapper of `fn` that records each path it reads, keeping `fn`'s own properties. */
function wrap(fn: Fn, name: string, reads: Map<string, Set<string>>): Fn {
  const wrapped = function (this: unknown, ...args: unknown[]): unknown {
    const paths = readPaths(name, args);
    if (paths.length > 0) {
      const files = stackFiles();
      for (const p of paths) note(reads, p, new Set(files));
    }
    return fn.apply(this, args);
  } as Fn;
  // `realpathSync.native`, `exists[promisify.custom]`: kept, a function wrapped too.
  for (const key of Reflect.ownKeys(fn)) {
    if (key === "length" || key === "name" || key === "prototype") continue;
    const v: unknown = Reflect.get(fn, key);
    Reflect.set(
      wrapped,
      key,
      typeof v === "function" ? wrap(v as Fn, name, reads) : v,
    );
  }
  return wrapped;
}

function patchNames(
  holder: Record<string, unknown>,
  names: readonly string[],
  reads: Map<string, Set<string>>,
): void {
  for (const name of names) {
    const original = holder[name];
    if (typeof original === "function")
      holder[name] = wrap(original as Fn, name, reads);
  }
}

function patchFs(reads: Map<string, Set<string>>): void {
  patchNames(
    nodeFs as unknown as Record<string, unknown>,
    RECORDED_FS.fs,
    reads,
  );
  patchNames(
    nodeFs.promises as unknown as Record<string, unknown>,
    RECORDED_FS.promises,
    reads,
  );
  // ESM named imports of a built-in are bindings Node syncs only on request.
  nodeModule.syncBuiltinESMExports();
}

/**
 * Wrap `process.env`. An enumeration hands each listed name one free `get`
 * until the current synchronous step ends — a spread or a child's env fetches
 * each value once — and records the enumeration itself; any other `get`, or
 * an `in` test, is a read of that name.
 */
function proxyEnv(state: RecordedRun): void {
  const listed = new Set<string>();
  process.env = new Proxy(process.env, {
    ownKeys(target): (string | symbol)[] {
      const keys = Reflect.ownKeys(target);
      for (const k of keys) if (typeof k === "string") listed.add(k);
      for (const f of stackFiles()) state.envEnumerated.add(f);
      queueMicrotask(() => listed.clear());
      return keys;
    },
    get(target, key): unknown {
      if (typeof key === "string" && !listed.delete(key)) noteEnv(state, key);
      return Reflect.get(target, key);
    },
    has(target, key): boolean {
      if (typeof key === "string") noteEnv(state, key);
      return Reflect.has(target, key);
    },
    // A write goes to the env itself: the default trap passes the proxy as
    // the receiver, and `process.env` refuses the value-only descriptor that
    // produces, so `import "dotenv/config"` threw while the eval file loaded.
    set(target, key, value): boolean {
      return Reflect.set(target, key, value);
    },
  });
}

/**
 * Record a read of `name`, unless Node itself made it: a built-in reading its
 * own knob (`child_process` and `NODE_V8_COVERAGE`) is not the eval's choice.
 */
function noteEnv(state: RecordedRun, name: string): void {
  const sites = stackSites();
  if (sites[0]?.getFileName()?.startsWith("node:") === true) return;
  note(state.env, name, stackFiles(sites));
}

/**
 * Record every resolution, and every one that THROWS (an optional import in a
 * `try`): the module it asked for appearing later is a change too.
 */
function hookResolve(
  edges: RecordedRun["edges"],
  unresolved: RecordedRun["unresolved"],
): boolean {
  if (typeof nodeModule.registerHooks !== "function") return false;
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      const kind = context.conditions.includes("require")
        ? "require"
        : "import";
      const parent = context.parentURL ?? "";
      try {
        const resolved = nextResolve(specifier, context);
        edges.push([parent, specifier, resolved.url, kind]);
        return resolved;
      } catch (e) {
        unresolved.push([parent, specifier, kind]);
        throw e;
      }
    },
  });
  return true;
}

/** Empty `into` and fill it from `seen`, in place: the wrappers hold it by reference. */
function refill(
  into: Map<string, Set<string>>,
  seen: ReadsSoFar["reads"],
): void {
  into.clear();
  for (const [key, by] of seen) into.set(key, new Set(by));
}

function install(): void {
  const edges: RecordedRun["edges"] = [];
  const unresolved: RecordedRun["unresolved"] = [];
  const state: RecordedRun = {
    hooks: hookResolve(edges, unresolved),
    edges,
    unresolved,
    reads: new Map(),
    env: new Map(),
    envEnumerated: new Set(),
    startFrom(seen) {
      refill(state.reads, seen.reads);
      refill(state.env, seen.env);
      state.envEnumerated.clear();
      for (const file of seen.envEnumerated) state.envEnumerated.add(file);
    },
  };
  patchFs(state.reads);
  proxyEnv(state);
  Reflect.set(globalThis, RECORDER_SLOT, state);
}

install();
