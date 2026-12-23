/**
 * One source file as `src/core/eval-units.ts` and `src/core/eval-effects.ts`
 * read it: parsed by TypeScript, with each name resolved to what declares it
 * by TypeScript's own checker. Nothing else is loaded, so a name declared
 * outside the file has no declaration here.
 */
import type TS from "typescript";
import { ts } from "./typescript-lazy.js";

export type Node = Readonly<TS.Node>;

/** A parsed file whose names can be resolved. */
export interface EvalSource {
  readonly sf: Readonly<TS.SourceFile>;
  /** The nodes in this file that declare what `name` refers to; none for a global. */
  readonly declarationsOf: (
    name: Readonly<TS.Identifier>,
  ) => readonly TS.Node[];
}

const OPTIONS: Readonly<TS.CompilerOptions> = {
  allowJs: true,
  noLib: true,
  noResolve: true,
  types: [],
};

/** A compiler host that knows the one file. */
function hostOf(sf: Readonly<TS.SourceFile>): Readonly<TS.CompilerHost> {
  return {
    getSourceFile: (name) => (name === sf.fileName ? sf : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => undefined,
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (name) => name === sf.fileName,
    readFile: (name) => (name === sf.fileName ? sf.text : undefined),
  };
}

/** `text` parsed, or undefined when TypeScript cannot parse it. */
export function evalSourceOf(
  fileName: string,
  text: string,
): EvalSource | undefined {
  const latest = ts.ScriptTarget.Latest;
  const parsed = ts.createSourceFile(fileName, text, latest, true);
  const program = ts.createProgram([fileName], OPTIONS, hostOf(parsed));
  const sf = program.getSourceFile(fileName);
  if (sf === undefined || program.getSyntacticDiagnostics(sf).length > 0)
    return undefined;
  const checker = program.getTypeChecker();
  return {
    sf,
    declarationsOf: (name) =>
      (symbolOf(name, checker)?.declarations ?? []).filter(
        (d) => d.getSourceFile() === sf,
      ),
  };
}

/** What `name` refers to; for `{ name }` and `export { name }` the variable, not what it makes. */
function symbolOf(
  name: Readonly<TS.Identifier>,
  checker: Readonly<TS.TypeChecker>,
): Readonly<TS.Symbol> | undefined {
  const parent = name.parent;
  if (ts.isExportSpecifier(parent))
    return checker.getExportSpecifierLocalTargetSymbol(parent);
  return ts.isShorthandPropertyAssignment(parent)
    ? checker.getShorthandAssignmentValueSymbol(parent)
    : checker.getSymbolAtLocation(name);
}

/** The line `node` starts on, counted from 1. */
export function lineOf(node: Node): number {
  const sf = node.getSourceFile();
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

/** `node` without the parentheses and type assertions around it, which change nothing at run time. */
export function bare(node: Readonly<TS.Expression>): Readonly<TS.Expression> {
  return ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
    ? bare(node.expression)
    : node;
}

/** Keywords that are a value on their own, not part of the syntax around them. */
const isValueKeyword = (node: Node): boolean =>
  [
    ts.SyntaxKind.ThisKeyword,
    ts.SyntaxKind.SuperKeyword,
    ts.SyntaxKind.ImportKeyword,
    ts.SyntaxKind.NullKeyword,
    ts.SyntaxKind.TrueKeyword,
    ts.SyntaxKind.FalseKeyword,
  ].includes(node.kind);

/** Punctuation and keywords: the node they belong to says what they mean. */
const isMark = (node: Node): boolean =>
  ts.isTokenKind(node.kind) &&
  !ts.isIdentifier(node) &&
  !ts.isLiteralExpression(node) &&
  !isValueKeyword(node);

/** A type, a comment or a mark: gone, or already read, at run time. */
const isSilent = (node: Node): boolean =>
  ts.isTypeNode(node) ||
  ts.isTypeParameterDeclaration(node) ||
  ts.isJSDoc(node) ||
  isMark(node);

/** The children of `node` that exist at run time. */
function childrenOf(node: Node): readonly TS.Node[] {
  return node
    .getChildren()
    .flatMap((c) => (c.kind === ts.SyntaxKind.SyntaxList ? c.getChildren() : c))
    .filter((c) => !isSilent(c));
}

/** `node` and everything under it that exists at run time, not entering a node of `cut`. */
export function runtimeNodes(
  node: Node,
  cut: ReadonlySet<Node> = new Set(),
): readonly Node[] {
  return cut.has(node)
    ? []
    : [node, ...childrenOf(node).flatMap((c) => runtimeNodes(c, cut))];
}

/** The identifiers that only spell a property, a label or an outside name, and refer to nothing. */
function onlyNames(parent: Node): readonly (Node | undefined)[] {
  if (ts.isPropertyAccessExpression(parent)) return [parent.name];
  if (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent))
    return [parent.name];
  if (ts.isBindingElement(parent)) return [parent.propertyName];
  if (ts.isMetaProperty(parent)) return [parent.name];
  return ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)
    ? [parent.label]
    : [];
}

/** Whether `node` is a name that refers to a value. */
export const isReference = (node: Node): node is TS.Identifier =>
  ts.isIdentifier(node) && !onlyNames(node.parent).includes(node);
