/**
 * Which module each specifier of an eval file is, on this machine, and what
 * it can leave behind (`src/core/eval-module-facts.ts`): testbud, one of
 * Node's own, a file of the project read the way the eval file is, or one
 * nobody read. Read by `src/host/eval-tracked.io.ts`.
 */
import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, extname } from "node:path";
import { fileURLToPath } from "node:url";

import type { Resolver } from "../core/eval-imports.js";
import type {
  Loaded,
  ModuleFacts,
  ModuleView,
} from "../core/eval-module-facts.js";
import { builtinKind } from "../core/eval-names.js";
import { readModule, type ModuleReading } from "../core/eval-reach.js";
import { packageAt } from "../core/eval-tracked.js";

const unknown = (why: string): ModuleFacts => ({ kind: "unknown", why });

const CODE = [".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"];

/** Where a project's modules are, and which of them are testbud. */
export interface ModulesAt {
  readonly resolver: Resolver | undefined;
  readonly isTestbud: (url: string) => boolean;
}

/** A specifier told apart, and the file it is when the project's own code has to be read. */
interface Found {
  readonly facts: ModuleFacts;
  readonly url?: string;
}

function builtin(specifier: string): ModuleFacts {
  const kind = builtinKind(specifier.replace(/^node:/u, ""));
  return kind === "unknown"
    ? unknown("a part of Node that can change what others see")
    : { kind };
}

function fileFound(url: string, isTestbud: ModulesAt["isTestbud"]): Found {
  const path = url.startsWith("file:") ? fileURLToPath(url) : "";
  const name = isTestbud(url) ? "testbud" : packageAt(path)?.name;
  if (name === undefined) return projectFile(url, extname(path));
  return {
    facts:
      name === "testbud"
        ? { kind: "testbud" }
        : unknown("a package, whose code testbud does not read"),
  };
}

function projectFile(url: string, extension: string): Found {
  if (extension === ".json") return { facts: { kind: "project" } };
  return CODE.includes(extension)
    ? { facts: { kind: "project" }, url }
    : { facts: unknown("which is not a code file testbud reads") };
}

/** The module `specifier` is when `from` loads it. */
function found(
  { specifier, kind }: Loaded,
  from: string,
  { resolver, isTestbud }: ModulesAt,
): Found {
  if (isBuiltin(specifier)) return { facts: builtin(specifier) };
  const url = resolver?.resolve(specifier, from, kind);
  return url === undefined
    ? { facts: unknown("which testbud cannot find") }
    : fileFound(url, isTestbud);
}

/** What the project file at `url` does itself, and the project files it loads. */
function reading(
  url: string,
  at: ModulesAt,
): ModuleReading & { readonly urls: readonly string[] } {
  const path = fileURLToPath(url);
  const text = readFileSync(path, "utf8");
  const read = readModule(
    { name: path, text },
    (specifier, kind) => found({ specifier, kind }, url, at).facts,
  );
  return {
    ...read,
    effect: read.effect && `${basename(path)} ${read.effect}`,
    urls: read.loads.flatMap((l) => found(l, url, at).url ?? []),
  };
}

/** The first effect among `urls` and every project file they load, each read once. */
function effectAmong(
  urls: readonly string[],
  at: ModulesAt,
  seen: ReadonlySet<string> = new Set(),
): string | undefined {
  const fresh = [...new Set(urls)].filter((u) => !seen.has(u));
  if (fresh.length === 0) return undefined;
  const readings = fresh.map((u) => reading(u, at));
  const own = readings.flatMap((r) => r.effect ?? []).at(0);
  const next = readings.flatMap((r) => r.urls);
  return own ?? effectAmong(next, at, new Set([...seen, ...fresh]));
}

/** A cache of what each specifier was told to be. */
interface Known {
  get(key: string): ModuleFacts | undefined;
  set(key: string, facts: ModuleFacts): unknown;
}

/** The modules the file at `entry` (a `file:` URL) can name. */
export function modulesOf(entry: string, at: ModulesAt): ModuleView {
  const known: Known = new Map<string, ModuleFacts>();
  const read = (loaded: Loaded): ModuleFacts => {
    const { facts, url } = found(loaded, entry, at);
    const effect = url === undefined ? undefined : effectAmong([url], at);
    return effect === undefined ? facts : unknown(`and ${effect}`);
  };
  return (specifier, kind) => {
    const key = `${kind} ${specifier}`;
    const facts = known.get(key) ?? read({ specifier, kind });
    known.set(key, facts);
    return facts;
  };
}
