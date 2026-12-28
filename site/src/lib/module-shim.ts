/**
 * Browser stand-in for `node:module`, aliased in `vite.aliases.ts`.
 *
 * The engine is an ES module package. A few of its modules load a library
 * LAZILY, with `createRequire(import.meta.url)("markdown-it")`, so a compiled
 * hook in Node does not pay for a parser it never uses (see the header of
 * `src/core/markdown.ts`). The browser has no `require`, so here every such
 * library is bundled up front and handed out by name — the same objects Node's
 * `require` returns. A name the audit reaches but this table lacks throws,
 * naming this file, rather than failing somewhere inside the engine.
 *
 * THE ONE EXCEPTION is the shell parser, `sh-syntax/sync`: a WASM module (4 MB)
 * that a browser can only compile asynchronously, while the engine's `require`
 * is synchronous. So it is NOT bundled up front — that would stall the whole
 * page on the download — and {@link loadShellParser} fetches and compiles it
 * once, before an audit runs. An audit that reaches the parser first throws,
 * naming this file, instead of reading every command as unparsable.
 */
import * as iarnaToml from "@iarna/toml";
import * as jsYaml from "js-yaml";
import * as jsoncParser from "jsonc-parser";
import markdownIt from "markdown-it";
import * as minimatch from "minimatch";
import { getProcessor } from "@sh-syntax/sync-processor";
import { createProcessorAPI } from "@sh-syntax/sync-api";
import wasmUrl from "sh-syntax/main.wasm?url";

const BUNDLED: Readonly<Record<string, unknown>> = {
  "@iarna/toml": iarnaToml,
  "js-yaml": jsYaml,
  "jsonc-parser": jsoncParser,
  "markdown-it": markdownIt,
  minimatch,
};

let shSyntax: unknown;
let loading: Promise<void> | undefined;

/**
 * Fetch and compile the shell parser once; every audit awaits this first. A
 * failed load is not cached, so a later call retries the download.
 */
export function loadShellParser(): Promise<void> {
  loading ??= compileWasm().then(
    (module) => {
      shSyntax = createProcessorAPI(getProcessor(module));
      rootTheProcess();
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/**
 * The parser's Go runtime defines a `process` whose `cwd()` throws, and `pathe`
 * asks it for the folder to resolve a relative path from. A fetched repository
 * has none, so it is `/`, as in the engine's own `src/posix-path.ts`.
 */
function rootTheProcess(): void {
  const { process } = globalThis as { process?: { cwd?: () => string } };
  if (process !== undefined) process.cwd = () => "/";
}

async function compileWasm(): Promise<WebAssembly.Module> {
  const response = await fetch(wasmUrl);
  if (!response.ok)
    throw new Error(`the shell parser did not load: ${response.status}`);
  return WebAssembly.compile(await response.arrayBuffer());
}

export function createRequire(_from: string | URL): (id: string) => unknown {
  return (id) => {
    if (Object.hasOwn(BUNDLED, id)) return BUNDLED[id];
    if (id === "sh-syntax/sync") {
      if (shSyntax !== undefined) return shSyntax;
      throw new Error(
        "the in-browser audit reached the shell parser before loadShellParser() (site/src/lib/module-shim.ts) finished",
      );
    }
    throw new Error(
      `the in-browser audit reached require("${id}"), which site/src/lib/module-shim.ts does not bundle`,
    );
  };
}
