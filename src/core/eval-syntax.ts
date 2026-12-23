/**
 * The syntax `src/core/eval-effects.ts` has rules for. A node of any other
 * kind (a class, `this`, a getter, `delete`, syntax newer than this list) is
 * one whose effects it cannot tell.
 */
import * as R from "remeda";
import type TS from "typescript";
import type { Node } from "./eval-source.js";
import { ts } from "./typescript-lazy.js";

/** Values, names and the literals that hold them. */
const knownExpressions = (
  k: typeof TS.SyntaxKind,
): readonly TS.SyntaxKind[] => [
  ...[k.Identifier, k.StringLiteral, k.NumericLiteral, k.BigIntLiteral],
  ...[k.RegularExpressionLiteral, k.NoSubstitutionTemplateLiteral],
  ...[k.TrueKeyword, k.FalseKeyword, k.NullKeyword, k.ImportKeyword],
  ...[k.TemplateExpression, k.TemplateSpan, k.OmittedExpression],
  ...[k.ObjectLiteralExpression, k.ArrayLiteralExpression, k.SpreadElement],
  ...[k.PropertyAssignment, k.ShorthandPropertyAssignment],
  ...[k.SpreadAssignment, k.MethodDeclaration, k.ComputedPropertyName],
  ...[k.ArrowFunction, k.FunctionExpression, k.ParenthesizedExpression],
  ...[k.ConditionalExpression, k.BinaryExpression, k.PrefixUnaryExpression],
  ...[k.PostfixUnaryExpression, k.TypeOfExpression, k.VoidExpression],
  ...[k.AwaitExpression, k.PropertyAccessExpression],
  ...[k.ElementAccessExpression, k.CallExpression, k.NewExpression],
  ...[k.TaggedTemplateExpression, k.AsExpression, k.SatisfiesExpression],
  ...[k.NonNullExpression, k.TypeAssertionExpression, k.MetaProperty],
];

/** Declarations and the statements of a function's body. */
const knownStatements = (k: typeof TS.SyntaxKind): readonly TS.SyntaxKind[] => [
  ...[k.FunctionDeclaration, k.Parameter, k.ObjectBindingPattern],
  ...[k.ArrayBindingPattern, k.BindingElement, k.VariableStatement],
  ...[k.VariableDeclarationList, k.VariableDeclaration, k.Block],
  ...[k.ReturnStatement, k.IfStatement, k.ForStatement, k.ForOfStatement],
  ...[k.ForInStatement, k.WhileStatement, k.DoStatement, k.BreakStatement],
  ...[k.ContinueStatement, k.LabeledStatement, k.SwitchStatement],
  ...[k.CaseBlock, k.CaseClause, k.DefaultClause, k.ThrowStatement],
  ...[k.TryStatement, k.CatchClause, k.ExpressionStatement, k.EmptyStatement],
];

/** The syntax the rules read; made on first use, since `ts` loads then. */
const known = R.once(
  (): ReadonlySet<TS.SyntaxKind> =>
    new Set([
      ...knownExpressions(ts.SyntaxKind),
      ...knownStatements(ts.SyntaxKind),
    ]),
);

const isGenerator = (node: Node): boolean =>
  ts.isFunctionLike(node) &&
  "asteriskToken" in node &&
  node.asteriskToken !== undefined;

/** `using` and `await using` run code of their own when their block ends. */
const isUsing = (node: Node): boolean =>
  ts.isVariableDeclarationList(node) &&
  /^(?:await\s+)?using\b/u.test(node.getText());

/** Whether the rules can say what `node` does. */
export const isKnownSyntax = (node: Node): boolean =>
  known().has(node.kind) && !isGenerator(node) && !isUsing(node);
