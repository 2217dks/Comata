import { create, all, type MathNode } from 'mathjs';

const math = create(all, {});
// Keep a private reference to parse before locking the instance down.
const parse = math.parse;

// Lock down dangerous entry points (per mathjs security guidance).
math.import(
  {
    import: () => { throw new Error('Function import is disabled'); },
    createUnit: () => { throw new Error('Function createUnit is disabled'); },
    evaluate: () => { throw new Error('Function evaluate is disabled'); },
    parse: () => { throw new Error('Function parse is disabled'); },
    simplify: () => { throw new Error('Function simplify is disabled'); },
    derivative: () => { throw new Error('Function derivative is disabled'); },
    resolve: () => { throw new Error('Function resolve is disabled'); },
    reviver: () => { throw new Error('Function reviver is disabled'); },
  },
  { override: true },
);

const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'sec', 'csc', 'cot',
  'exp', 'log', 'log10', 'log2', 'ln', 'sqrt', 'cbrt', 'abs', 'floor', 'ceil', 'round', 'sign',
  'min', 'max', 'mod', 'pow', 'nthRoot', 'hypot',
]);
const CONSTANTS = new Set(['pi', 'e', 'PI', 'E', 'tau', 'phi']);

export type Compiled = {
  kind: 'explicit' | 'implicit';
  fn: (scope: Record<string, number>) => number;
  params: string[];
  tex: string;
};

/** Build a reusable scope once per plotted expression, not once per sample. */
export function createEvaluationScope(scope: Record<string, number> = {}): Record<string, number> {
  return { pi: Math.PI, PI: Math.PI, e: Math.E, E: Math.E, tau: Math.PI * 2, phi: 1.6180339887, ...scope };
}

export function stripLhs(expr: string) {
  const m = /^\s*(?:[a-zA-Z]\s*(?:\(\s*[a-zA-Z](?:\s*,\s*[a-zA-Z])?\s*\))?)\s*=(?!=)\s*(.*)$/.exec(expr);
  return m ? m[1] : expr;
}

/**
 * Safe compile: AST is validated to only contain arithmetic, numbers,
 * whitelisted functions and single-identifier symbols. No assignment, no
 * property access, no function definitions.
 */
export function compileExpression(expr: string, mode: '2d' | '3d'): Compiled {
  const input = expr.trim().replace(/\bln\s*\(/g, 'log(');
  if (!input) throw new Error('Type an expression');
  if (input.length > 400) throw new Error('Expression too long');
  const sides = input.split('=');
  if (sides.length > 2 || sides.some(s => !s.trim())) throw new Error('Use one equation with expressions on both sides');
  const dependent = mode === '2d' ? 'y' : 'z';
  const rhs = sides.at(-1)!;
  const rhsNode = parse(rhs);
  let referencesDependent = false;
  rhsNode.traverse(n => { if (n.type === 'SymbolNode' && (n as unknown as { name: string }).name === dependent) referencesDependent = true; });
  const lhs = sides[0].trim();
  const functionAssignment = sides.length === 2 && (mode === '2d' ? /^[a-zA-Z]\s*\(\s*x\s*\)$/ : /^[a-zA-Z]\s*\(\s*x\s*,\s*y\s*\)$/).test(lhs);
  const explicit = sides.length === 1 ? !referencesDependent : (lhs === dependent || functionAssignment) && !referencesDependent;
  const expression = explicit ? rhs : sides.length === 2 ? `(${functionAssignment ? dependent : sides[0]})-(${rhs})` : input;
  const node: MathNode = explicit ? rhsNode : parse(expression);
  const params = new Set<string>();
  const indep = mode === '3d' ? (explicit ? ['x', 'y'] : ['x', 'y', 'z']) : (explicit ? ['x'] : ['x', 'y']);
  node.traverse((n: MathNode, _path: string, parent: MathNode | null) => {
    switch (n.type) {
      case 'OperatorNode':
      case 'ParenthesisNode':
      case 'ConstantNode':
        return;
      case 'FunctionNode': {
        const name = (n as unknown as { fn: { name?: string } }).fn?.name;
        if (!name || !FUNCTIONS.has(name)) throw new Error(`Unknown function "${name ?? '?'}"`);
        return;
      }
      case 'SymbolNode': {
        const name = (n as unknown as { name: string }).name;
        if (parent && parent.type === 'FunctionNode' && (parent as unknown as { fn: MathNode }).fn === n) return;
        if (CONSTANTS.has(name) || indep.includes(name)) return;
        if (!/^[a-zA-Z][a-zA-Z0-9_]{0,7}$/.test(name)) throw new Error(`Invalid name "${name}"`);
        params.add(name);
        return;
      }
      default:
        throw new Error(`"${n.type.replace('Node', '')}" isn't allowed here`);
    }
  });
  const code = node.compile();
  const evaluationScope: Record<string, number> = {
    pi: Math.PI, PI: Math.PI, e: Math.E, E: Math.E, tau: Math.PI * 2, phi: 1.6180339887,
  };
  const scopeNames = [...new Set([...params, ...indep])];
  const tex = (() => {
    try {
      if (sides.length === 2) return `${parse(sides[0]).toTex({ parenthesis: 'keep' })} = ${rhsNode.toTex({ parenthesis: 'keep' })}`;
      const expressionTex = node.toTex({ parenthesis: 'keep' });
      return explicit ? `${dependent} = ${expressionTex}` : `${expressionTex} = 0`;
    } catch { return input; }
  })();
  return {
    kind: explicit ? 'explicit' : 'implicit',
    fn: (scope) => {
      for (const name of scopeNames) {
        if (Object.prototype.hasOwnProperty.call(scope, name)) evaluationScope[name] = scope[name];
        else delete evaluationScope[name];
      }
      const v = code.evaluate(evaluationScope);
      return typeof v === 'number' ? v : Number(v);
    },
    params: [...params],
    tex,
  };
}

export const PLOT_COLORS = ['#e4572e', '#1f8a7d', '#2f4b9a', '#c99a06', '#8e4ea0', '#d43f6f'];
