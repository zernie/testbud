/**
 * Core's functions that take the linters, called as the CLI calls them: with
 * the built-in ones handed in. For a test whose subject is something else. The
 * compilers give their text as a string here, which only a test may have.
 */
import * as generator from "../core/compile-generator.js";
import * as compile from "../core/compile.js";
import * as types from "../core/generate-types.js";
import * as check from "../core/linter-check.js";
import { openText, type CompiledText } from "../core/sealed-text.js";
import { LINTER_REGISTRY } from "./registry.io.js";

const linterRegistry = LINTER_REGISTRY;

/** The options (argument `N` of `F`) without the linters. */
type Options<F extends (...args: never[]) => unknown, N extends number> = Omit<
  Parameters<F>[N],
  "linterRegistry"
>;

export const checkLinterRule = (
  ref: string,
  basePath: string,
  options: Options<typeof check.checkLinterRule, 2> = {},
): ReturnType<typeof check.checkLinterRule> =>
  check.checkLinterRule(ref, basePath, { ...options, linterRegistry });

/** `R` with its rendered text as a string. */
type Text<R> = Omit<R, "markdown"> & { readonly markdown: string };
const text = <R extends { readonly markdown: CompiledText }>(
  r: R,
): Text<R> => ({
  ...r,
  markdown: openText(r.markdown),
});
type Result<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;

type Instruction = Text<
  Omit<Result<typeof compile.compileInstructionFile>, "outputs">
> & { readonly outputs: readonly Text<compile.CompiledOutput>[] };

export const compileInstructionFile = async (
  spec: Parameters<typeof compile.compileInstructionFile>[0],
  options: Options<typeof compile.compileInstructionFile, 1>,
): Promise<Instruction> => {
  const r = await compile.compileInstructionFile(spec, {
    ...options,
    linterRegistry,
  });
  return { ...text(r), outputs: r.outputs.map(text) };
};

export const compileAgent = async (
  spec: Parameters<typeof compile.compileAgent>[0],
  options: Options<typeof compile.compileAgent, 1>,
): Promise<Text<Result<typeof compile.compileAgent>>> =>
  text(await compile.compileAgent(spec, { ...options, linterRegistry }));

type Skill = Text<Omit<Result<typeof compile.compileSkill>, "companion">> & {
  readonly companion: Text<compile.CompiledCompanion> | null;
};

export const compileSkill = async (
  ...args: Parameters<typeof compile.compileSkill>
): Promise<Skill> => {
  const r = await compile.compileSkill(...args);
  return { ...text(r), companion: r.companion && text(r.companion) };
};

export const compileRailway = (
  ...args: Parameters<typeof compile.compileRailway>
): Text<Result<typeof compile.compileRailway>> =>
  text(compile.compileRailway(...args));

export const compileGeneratorSkill = (
  ...args: Parameters<typeof generator.compileGeneratorSkill>
): Text<Result<typeof generator.compileGeneratorSkill>> =>
  text(generator.compileGeneratorSkill(...args));

export const generateTypes = (
  options: Options<typeof types.generateTypes, 0>,
): ReturnType<typeof types.generateTypes> =>
  types.generateTypes({ ...options, linterRegistry });

export const compileGenerator = (
  ...args: Parameters<typeof generator.compileGenerator>
): Text<Result<typeof generator.compileGenerator>> =>
  text(generator.compileGenerator(...args));
