/**
 * Core's functions that take the linters, called as the CLI calls them: with
 * the built-in ones handed in. For a test whose subject is something else.
 */
import * as compile from "../core/compile.js";
import * as types from "../core/generate-types.js";
import * as check from "../core/linter-check.js";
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

export const compileInstructionFile = (
  spec: Parameters<typeof compile.compileInstructionFile>[0],
  options: Options<typeof compile.compileInstructionFile, 1>,
): ReturnType<typeof compile.compileInstructionFile> =>
  compile.compileInstructionFile(spec, { ...options, linterRegistry });

export const compileAgent = (
  spec: Parameters<typeof compile.compileAgent>[0],
  options: Options<typeof compile.compileAgent, 1>,
): ReturnType<typeof compile.compileAgent> =>
  compile.compileAgent(spec, { ...options, linterRegistry });

export const generateTypes = (
  options: Options<typeof types.generateTypes, 0>,
): ReturnType<typeof types.generateTypes> =>
  types.generateTypes({ ...options, linterRegistry });
