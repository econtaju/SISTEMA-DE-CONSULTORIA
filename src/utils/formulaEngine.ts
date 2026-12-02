/**
 * Safe, non-eval Formula Engine for Business Performance Hub.
 *
 * Supported syntax:
 *   - Indicator references by code: {RECEITA_LIQUIDA}
 *   - Previous month reference: PREV({RECEITA_LIQUIDA})
 *   - Year-to-date sum reference: YTD({RECEITA_LIQUIDA})
 *   - Year-to-date average reference: AVG({RECEITA_LIQUIDA})
 *   - Arithmetic operators: + - * / (also accepts × ÷ −)
 *   - Parentheses: ( ... )
 *   - Numeric constants: 100, 0.35, 12,5
 */

export type FormulaTokenType =
  | 'NUMBER'
  | 'REF'
  | 'FUNC'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA';

export interface FormulaToken {
  type: FormulaTokenType;
  value: string;
}

export type FormulaNode =
  | { kind: 'number'; value: number }
  | { kind: 'ref'; code: string }
  | { kind: 'func'; name: 'PREV' | 'YTD' | 'AVG'; args: FormulaNode[] }
  | { kind: 'unary'; op: '-'; expr: FormulaNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: FormulaNode; right: FormulaNode };

export interface FormulaEvalContext {
  /** Value of indicator code for current period (null = missing / not entered) */
  getCurrentValue: (code: string) => number | null;
  /** Value of indicator code for previous period */
  getPreviousValue?: (code: string) => number | null;
  /** Year-to-date sum for indicator code up to current period */
  getYtdValue?: (code: string) => number | null;
  /** Average across populated periods up to current period */
  getAvgValue?: (code: string) => number | null;
}

export interface FormulaEvalResult {
  value: number | null;
  error?: 'SYNTAX' | 'DIV_ZERO' | 'MISSING_DATA' | 'CIRCULAR' | 'UNKNOWN_FUNC';
  message?: string;
}

const ALLOWED_FUNCS = new Set(['PREV', 'YTD', 'AVG']);

export function tokenizeFormula(input: string): FormulaToken[] {
  const normalized = input
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\u2212/g, '-');

  const tokens: FormulaToken[] = [];
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '{') {
      const end = normalized.indexOf('}', i + 1);
      if (end === -1) {
        throw new Error('Referência de indicador não fechada com "}".');
      }
      const code = normalized.slice(i + 1, end).trim();
      if (!code || !/^[A-Za-z0-9_.-]+$/.test(code)) {
        throw new Error(`Código de indicador inválido: "{${code}}".`);
      }
      tokens.push({ type: 'REF', value: code });
      i = end + 1;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(normalized[i + 1] || ''))) {
      let start = i;
      let hasDecimal = false;
      while (i < normalized.length) {
        const c = normalized[i];
        if (/[0-9]/.test(c)) {
          i++;
        } else if ((c === '.' || c === ',') && !hasDecimal) {
          hasDecimal = true;
          i++;
        } else {
          break;
        }
      }
      const rawNum = normalized.slice(start, i).replace(',', '.');
      if (Number.isNaN(Number(rawNum))) {
        throw new Error(`Número inválido: "${rawNum}".`);
      }
      tokens.push({ type: 'NUMBER', value: rawNum });
      continue;
    }

    if (/[A-Za-z]/.test(ch)) {
      const start = i;
      while (i < normalized.length && /[A-Za-z0-9_]/.test(normalized[i])) {
        i++;
      }
      const ident = normalized.slice(start, i).toUpperCase();
      if (!ALLOWED_FUNCS.has(ident)) {
        throw new Error(`Função não suportada: "${ident}". Use PREV, YTD ou AVG.`);
      }
      tokens.push({ type: 'FUNC', value: ident });
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }

    throw new Error(`Caractere não permitido na fórmula: "${ch}".`);
  }

  return tokens;
}

class FormulaParser {
  private pos = 0;
  constructor(private readonly tokens: FormulaToken[]) {}

  private peek(): FormulaToken | undefined {
    return this.tokens[this.pos];
  }

  private consume(): FormulaToken {
    return this.tokens[this.pos++];
  }

  public parse(): FormulaNode {
    if (this.tokens.length === 0) {
      throw new Error('A fórmula está vazia.');
    }
    const expr = this.parseAddSub();
    if (this.pos < this.tokens.length) {
      throw new Error(`Token inesperado: "${this.tokens[this.pos].value}".`);
    }
    return expr;
  }

  private parseAddSub(): FormulaNode {
    let left = this.parseMulDiv();
    while (this.peek()?.type === 'OP' && (this.peek()!.value === '+' || this.peek()!.value === '-')) {
      const op = this.consume().value as '+' | '-';
      const right = this.parseMulDiv();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMulDiv(): FormulaNode {
    let left = this.parseUnary();
    while (this.peek()?.type === 'OP' && (this.peek()!.value === '*' || this.peek()!.value === '/')) {
      const op = this.consume().value as '*' | '/';
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): FormulaNode {
    if (this.peek()?.type === 'OP' && this.peek()!.value === '-') {
      this.consume();
      return { kind: 'unary', op: '-', expr: this.parseUnary() };
    }
    if (this.peek()?.type === 'OP' && this.peek()!.value === '+') {
      this.consume();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  private parsePrimary(): FormulaNode {
    const tok = this.peek();
    if (!tok) {
      throw new Error('Expressão incompleta na fórmula.');
    }

    if (tok.type === 'NUMBER') {
      this.consume();
      return { kind: 'number', value: Number(tok.value) };
    }

    if (tok.type === 'REF') {
      this.consume();
      return { kind: 'ref', code: tok.value };
    }

    if (tok.type === 'FUNC') {
      const name = this.consume().value as 'PREV' | 'YTD' | 'AVG';
      if (this.peek()?.type !== 'LPAREN') {
        throw new Error(`Esperado "(" após a função ${name}.`);
      }
      this.consume(); // (
      const args: FormulaNode[] = [];
      if (this.peek()?.type !== 'RPAREN') {
        args.push(this.parseAddSub());
        while (this.peek()?.type === 'COMMA') {
          this.consume();
          args.push(this.parseAddSub());
        }
      }
      if (this.peek()?.type !== 'RPAREN') {
        throw new Error(`Esperado ")" para fechar a função ${name}.`);
      }
      this.consume(); // )
      if (args.length === 0) {
        throw new Error(`A função ${name} exige ao menos um argumento.`);
      }
      if ((name === 'PREV' || name === 'YTD') && (args.length !== 1 || args[0].kind !== 'ref')) {
        throw new Error(`A função ${name} exige exatamente uma referência de indicador, ex.: ${name}({CODIGO}).`);
      }
      return { kind: 'func', name, args };
    }

    if (tok.type === 'LPAREN') {
      this.consume();
      const inner = this.parseAddSub();
      if (this.peek()?.type !== 'RPAREN') {
        throw new Error('Parêntese "(" sem fechamento ")".');
      }
      this.consume();
      return inner;
    }

    throw new Error(`Expressão inesperada próxima a "${tok.value}".`);
  }
}

export function parseFormula(formula: string): FormulaNode {
  const tokens = tokenizeFormula(formula);
  return new FormulaParser(tokens).parse();
}

export function extractFormulaDependencies(formula: string): string[] {
  if (!formula || !formula.trim()) return [];
  const deps = new Set<string>();
  const regex = /\{([A-Za-z0-9_.-]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(formula)) !== null) {
    deps.add(match[1]);
  }
  return Array.from(deps);
}

/**
 * Validates formula syntax, referenced codes, and checks for circular dependencies.
 */
export function validateFormula(
  targetCode: string,
  formula: string,
  allIndicators: { code: string; formula?: string | null; type?: string }[]
): { valid: boolean; error?: string; dependencies: string[] } {
  if (!formula || !formula.trim()) {
    return { valid: false, error: 'Informe uma fórmula válida.', dependencies: [] };
  }
  try {
    parseFormula(formula);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro de sintaxe na fórmula.';
    return { valid: false, error: message, dependencies: [] };
  }

  const dependencies = extractFormulaDependencies(formula);
  const codeSet = new Set(allIndicators.map((i) => i.code));
  codeSet.add(targetCode);

  for (const dep of dependencies) {
    if (!codeSet.has(dep)) {
      return {
        valid: false,
        error: `Indicador referenciado não encontrado: {${dep}}.`,
        dependencies,
      };
    }
    if (dep === targetCode) {
      return {
        valid: false,
        error: `Referência circular detectada: o indicador "${targetCode}" não pode referenciar a si mesmo.`,
        dependencies,
      };
    }
  }

  // Build graph and run DFS cycle check
  const graph = new Map<string, string[]>();
  for (const ind of allIndicators) {
    if (ind.code === targetCode) continue;
    graph.set(ind.code, extractFormulaDependencies(ind.formula || ''));
  }
  graph.set(targetCode, dependencies);

  const visiting = new Set<string>();
  const visited = new Set<string>();

  const hasCycle = (node: string): boolean => {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    const neighbors = graph.get(node) || [];
    for (const next of neighbors) {
      if (hasCycle(next)) return true;
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  };

  if (hasCycle(targetCode)) {
    return {
      valid: false,
      error: 'Referência circular detectada entre indicadores dependentes.',
      dependencies,
    };
  }

  return { valid: true, dependencies };
}

/**
 * Evaluates a parsed or raw formula against a context.
 * Distinguishes null (missing data) from 0, and catches division by zero cleanly.
 */
export function evaluateFormula(
  formula: string,
  ctx: FormulaEvalContext
): FormulaEvalResult {
  let ast: FormulaNode;
  try {
    ast = parseFormula(formula);
  } catch (err: unknown) {
    return {
      value: null,
      error: 'SYNTAX',
      message: err instanceof Error ? err.message : 'Fórmula inválida.',
    };
  }

  let divZero = false;
  let missing = false;

  const evalNode = (node: FormulaNode): number | null => {
    switch (node.kind) {
      case 'number':
        return node.value;
      case 'ref': {
        const val = ctx.getCurrentValue(node.code);
        if (val === null || val === undefined || Number.isNaN(val)) {
          missing = true;
          return null;
        }
        return val;
      }
      case 'unary': {
        const v = evalNode(node.expr);
        if (v === null) return null;
        return -v;
      }
      case 'func': {
        if (node.name === 'PREV') {
          const refNode = node.args[0] as { kind: 'ref'; code: string };
          const v = ctx.getPreviousValue ? ctx.getPreviousValue(refNode.code) : null;
          if (v === null || v === undefined) {
            missing = true;
            return null;
          }
          return v;
        }
        if (node.name === 'YTD') {
          const refNode = node.args[0] as { kind: 'ref'; code: string };
          const v = ctx.getYtdValue ? ctx.getYtdValue(refNode.code) : null;
          if (v === null || v === undefined) {
            missing = true;
            return null;
          }
          return v;
        }
        if (node.name === 'AVG') {
          if (node.args.length === 1 && node.args[0].kind === 'ref' && ctx.getAvgValue) {
            const v = ctx.getAvgValue(node.args[0].code);
            if (v === null || v === undefined) {
              missing = true;
              return null;
            }
            return v;
          }
          const vals: number[] = [];
          for (const arg of node.args) {
            const v = evalNode(arg);
            if (v !== null) vals.push(v);
          }
          if (vals.length === 0) {
            missing = true;
            return null;
          }
          return vals.reduce((a, b) => a + b, 0) / vals.length;
        }
        return null;
      }
      case 'binary': {
        const l = evalNode(node.left);
        const r = evalNode(node.right);
        if (l === null || r === null) return null;
        if (node.op === '+') return l + r;
        if (node.op === '-') return l - r;
        if (node.op === '*') return l * r;
        if (node.op === '/') {
          if (r === 0) {
            divZero = true;
            return null;
          }
          return l / r;
        }
        return null;
      }
    }
  };

  const result = evalNode(ast);
  if (divZero) {
    return { value: null, error: 'DIV_ZERO', message: 'Divisão por zero.' };
  }
  if (result === null || missing) {
    return { value: null, error: 'MISSING_DATA', message: 'Dados de origem pendentes.' };
  }
  const rounded = Math.round(result * 1_000_000) / 1_000_000;
  return { value: Object.is(rounded, -0) ? 0 : rounded };
}

/**
 * Returns calculated indicators ordered topologically so dependencies compute first.
 */
export function sortIndicatorsTopologically<
  T extends { code: string; formula?: string | null; type: string }
>(indicators: T[]): T[] {
  const byCode = new Map(indicators.map((i) => [i.code, i]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: T[] = [];

  const visit = (ind: T) => {
    if (visited.has(ind.code) || visiting.has(ind.code)) return;
    visiting.add(ind.code);
    const deps = extractFormulaDependencies(ind.formula || '');
    for (const depCode of deps) {
      const dep = byCode.get(depCode);
      if (dep) visit(dep);
    }
    visiting.delete(ind.code);
    visited.add(ind.code);
    ordered.push(ind);
  };

  for (const ind of indicators) {
    visit(ind);
  }
  return ordered;
}

/**
 * Converts a raw formula string into human-readable form substituting {CODE} with Indicator Names.
 */
export function formatFormulaHuman(
  formula: string,
  codeToName: Record<string, string>
): string {
  if (!formula) return '';
  return formula
    .replace(/\{([A-Za-z0-9_.-]+)\}/g, (_, code) => codeToName[code] || code)
    .replace(/\*/g, '×')
    .replace(/\//g, '÷')
    .replace(/-/g, '−');
}
