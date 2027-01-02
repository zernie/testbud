/**
 * One build of testbud, kept loaded: it runs the `lint` commands it is sent, one
 * after another, and answers with what each printed. Starting Node for each of
 * the thousands of runs of `tools/compare-lint.ts` would take most of the time.
 *
 * Started by `lint-runs.test-support.ts` as a program of its own, by Node
 * itself, so it imports nothing of ours: what it loads is the build it is given.
 */
import { pathToFileURL } from "node:url";

/** One command: where, with what arguments, and what else is in the environment. */
export interface Job {
  readonly cwd: string;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

type Call = (...args: readonly unknown[]) => unknown;
const isCall = (value: unknown): value is Call => typeof value === "function";

/** The build's `run`, which its own program calls too. */
async function loaded(main: string): Promise<Call> {
  const build: unknown = await import(pathToFileURL(main).href);
  const run: unknown = Reflect.get(Object(build), "run");
  if (!isCall(run))
    throw new Error(`${main} has no run(): is it a built testbud?`);
  return run;
}

const run = await loaded(process.argv[2] ?? "");

/** Run `argv` and give what it ended with; what it throws ends it with 2, as in the program. */
async function exitOf(argv: readonly string[]): Promise<number> {
  try {
    const end: unknown = await run(argv);
    const code: unknown = Reflect.get(Object(end), "code");
    return typeof code === "number" ? code : Number.NaN;
  } catch (error) {
    process.stdout.write(`✗ ${String(error)}\n`);
    return 2;
  }
}

/** Keep what is printed while `act` runs. Both streams go to one text. */
async function captured(
  act: () => Promise<number>,
): Promise<{ readonly exit: number; readonly out: string }> {
  const streams = [process.stdout, process.stderr] as const;
  const writes: readonly unknown[] = streams.map((stream) =>
    Reflect.get(stream, "write"),
  );
  let out = "";
  const keep = (chunk: unknown, ...rest: readonly unknown[]): boolean => {
    out += String(chunk);
    rest.find(isCall)?.();
    return true;
  };
  streams.forEach((stream) => Reflect.set(stream, "write", keep));
  const exit = await act().finally(() => {
    streams.forEach((stream, n) => Reflect.set(stream, "write", writes[n]));
  });
  return { exit, out };
}

process.on("message", ({ cwd, argv, env }: Job) => {
  const before = { ...process.env };
  process.chdir(cwd);
  Object.assign(process.env, env);
  void captured(() => exitOf(argv)).then((printed) => {
    process.env = before;
    process.send?.(printed);
  });
});
process.send?.("ready");
