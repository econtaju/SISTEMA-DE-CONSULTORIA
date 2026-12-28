import type {
  CalcCardData,
  CalcCardOperation,
  CalcFormat,
  IndicatorUnit,
  MindMapEdge,
  MindMapNode,
  SheetCellData,
  SheetNodeData,
} from '../types';

export interface EvaluatedCell {
  raw: string;
  numericValue: number | null;
  displayValue: string;
  isFormula: boolean;
  effectiveFormat: CalcFormat;
  error?: string;
  referencedRefs: string[];
}

export interface EvaluatedCalcCard {
  code: string;
  numericValue: number | null;
  displayValue: string;
  error?: string;
  summary: string;
  inputCount: number;
  inputSummaries: { id: string; code: string; label: string; value: number | null; formatted: string }[];
}

export interface EvaluatedCalcBoard {
  sheets: Record<string, Record<string, EvaluatedCell>>;
  calcCards: Record<string, EvaluatedCalcCard>;
}

export function colIndexToLetter(colIdx: number): string {
  let n = Math.max(0, Math.floor(colIdx));
  let res = '';
  while (true) {
    res = String.fromCharCode(65 + (n % 26)) + res;
    n = Math.floor(n / 26) - 1;
    if (n < 0) break;
  }
  return res;
}

export function letterToColIndex(letters: string): number {
  const clean = letters.toUpperCase().trim();
  let result = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    result = result * 26 + (code - 64);
  }
  return result - 1;
}

export function toCellRef(row1Based: number, col0Based: number): string {
  return `${colIndexToLetter(col0Based)}${row1Based}`;
}

export function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Za-z]{1,2})([1-9]\d*)$/.exec(ref.trim());
  if (!m) return null;
  const col = letterToColIndex(m[1]);
  const row = Number(m[2]);
  if (col < 0 || !Number.isFinite(row) || row < 1) return null;
  return { row, col };
}

export function expandCellRange(startRef: string, endRef: string): string[] {
  const a = parseCellRef(startRef);
  const b = parseCellRef(endRef);
  if (!a || !b) return [];
  const rMin = Math.min(a.row, b.row);
  const rMax = Math.max(a.row, b.row);
  const cMin = Math.min(a.col, b.col);
  const cMax = Math.max(a.col, b.col);
  // Guard against runaway huge ranges
  if ((rMax - rMin + 1) * (cMax - cMin + 1) > 400) return [];
  const refs: string[] = [];
  for (let r = rMin; r <= rMax; r++) {
    for (let c = cMin; c <= cMax; c++) {
      refs.push(toCellRef(r, c));
    }
  }
  return refs;
}

/**
 * Parses PT-BR and international numeric literals:
 * "R$ 1.250,50", "150.000", "12,5%", "-45.8", "1200", etc.
 */
export function parseLocalizedNumber(
  input: string
): { value: number; isPercent: boolean; isCurrency: boolean } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const isCurrency = /^[-+]?\s*R\$\s*/i.test(trimmed);
  const isPercent = trimmed.endsWith('%');

  let cleaned = trimmed
    .replace(/R\$/gi, '')
    .replace(/%/g, '')
    .replace(/\s+/g, '');

  if (!/^[-+]?[\d.,]+$/.test(cleaned)) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // Whichever appears last is the decimal separator
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      // PT-BR: 1.250,50 -> 1250.50
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US: 1,250.50 -> 1250.50
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 6) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    // Disambiguate PT-BR thousands ("150.000" or "1.200.000") vs decimal ("12.5" or "12.50")
    const parts = cleaned.split('.');
    if (parts.length > 2 && parts.slice(1).every((p) => p.length === 3)) {
      cleaned = parts.join('');
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].replace(/^[-+]/, '').length >= 1) {
      // e.g. "150.000" or "1.500" in Brazilian business context -> thousands
      cleaned = parts.join('');
    }
  }

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return null;

  return {
    value: isPercent ? parsed / 100 : parsed,
    isPercent,
    isCurrency,
  };
}

export function indicatorUnitToCalcFormat(unit: IndicatorUnit): Exclude<CalcFormat, 'auto' | 'text'> {
  if (unit === 'currency') return 'currency';
  if (unit === 'percent') return 'percent';
  return 'number';
}

export function formatCalcValue(
  value: number | null,
  format: CalcFormat = 'number',
  decimals?: number
): string {
  if (value === null || !Number.isFinite(value)) return '—';

  if (format === 'currency') {
    const dec = decimals ?? 2;
    return value.toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });
  }

  if (format === 'percent') {
    const dec = decimals ?? 1;
    const pctVal = value * 100;
    return `${pctVal.toLocaleString('pt-BR', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    })}%`;
  }

  const isInt = Math.abs(value - Math.round(value)) < 1e-9;
  const dec = decimals ?? (isInt ? 0 : 2);
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

// ---------- Safe Recursive-Descent Formula Parser (Zero eval) ----------

type TokenType = 'NUMBER' | 'IDENT' | 'RANGE' | 'OP' | 'LPAREN' | 'RPAREN' | 'SEP' | 'PERCENT' | 'COMP';

interface Token {
  type: TokenType;
  value: string;
}

class FormulaEvalError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

function tokenizeFormula(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = src.length;

  while (i < len) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Comparison operators (for SE/IF)
    const two = src.slice(i, i + 2);
    if (two === '>=' || two === '<=' || two === '<>' || two === '!=') {
      tokens.push({ type: 'COMP', value: two });
      i += 2;
      continue;
    }
    if (ch === '>' || ch === '<' || ch === '=') {
      tokens.push({ type: 'COMP', value: ch });
      i++;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }
    if (ch === '×') {
      tokens.push({ type: 'OP', value: '*' });
      i++;
      continue;
    }
    if (ch === '÷') {
      tokens.push({ type: 'OP', value: '/' });
      i++;
      continue;
    }
    if (ch === '−') {
      tokens.push({ type: 'OP', value: '-' });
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
    if (ch === ';') {
      tokens.push({ type: 'SEP', value: ';' });
      i++;
      continue;
    }
    if (ch === '%') {
      tokens.push({ type: 'PERCENT', value: '%' });
      i++;
      continue;
    }

    // Number literal (supports 12.5 or 12,5; comma inside function args acts as SEP if followed by space or non-digit)
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(src[i + 1] || ''))) {
      let numStr = '';
      while (i < len && /[\d.]/.test(src[i])) {
        numStr += src[i];
        i++;
      }
      // Decimal comma (PT-BR) when followed by digits
      if (src[i] === ',' && /\d/.test(src[i + 1] || '')) {
        numStr += '.';
        i++;
        while (i < len && /\d/.test(src[i])) {
          numStr += src[i];
          i++;
        }
      }
      tokens.push({ type: 'NUMBER', value: numStr });
      continue;
    }

    if (ch === ',') {
      tokens.push({ type: 'SEP', value: ',' });
      i++;
      continue;
    }

    if (ch === 'π') {
      tokens.push({ type: 'IDENT', value: 'PI' });
      i++;
      continue;
    }

    // Identifier, cell reference, or range (e.g., A1, B2:B5, SOMA, V1)
    if (/[A-Za-zÀ-ÿ_]/.test(ch)) {
      let id = '';
      while (i < len && /[A-Za-zÀ-ÿ0-9_]/.test(src[i])) {
        id += src[i];
        i++;
      }
      if (src[i] === ':' && /[A-Za-z]/.test(src[i + 1] || '')) {
        i++; // consume ':'
        let endId = '';
        while (i < len && /[A-Za-z0-9]/.test(src[i])) {
          endId += src[i];
          i++;
        }
        tokens.push({ type: 'RANGE', value: `${id.toUpperCase()}:${endId.toUpperCase()}` });
      } else {
        tokens.push({ type: 'IDENT', value: id.toUpperCase() });
      }
      continue;
    }

    throw new FormulaEvalError('#ERRO!');
  }

  return tokens;
}

interface ParsedExprResult {
  value: number;
  isPercentLiteral?: boolean;
}

export function evaluateFormulaExpression(
  formulaRaw: string,
  resolveRef: (ident: string) => number | null,
  resolveRange?: (startRef: string, endRef: string) => number[],
  options?: { angleMode?: 'deg' | 'rad' }
): { value: number | null; error?: string; referencedRefs: string[] } {
  const cleaned = formulaRaw.trim().replace(/^=/, '').trim();
  if (!cleaned) return { value: null, referencedRefs: [] };
  const angleMode = options?.angleMode || 'deg';
  const toRad = (v: number) => (angleMode === 'deg' ? (v * Math.PI) / 180 : v);
  const fromRad = (v: number) => (angleMode === 'deg' ? (v * 180) / Math.PI : v);

  const referencedSet = new Set<string>();
  let tokens: Token[];
  try {
    tokens = tokenizeFormula(cleaned);
  } catch (err) {
    return {
      value: null,
      error: err instanceof FormulaEvalError ? err.code : '#ERRO!',
      referencedRefs: [],
    };
  }

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseComparison = (): ParsedExprResult => {
    const left = parseAddSub();
    if (peek()?.type === 'COMP') {
      const op = consume().value;
      const right = parseAddSub();
      let boolVal = false;
      if (op === '>') boolVal = left.value > right.value;
      else if (op === '<') boolVal = left.value < right.value;
      else if (op === '>=') boolVal = left.value >= right.value;
      else if (op === '<=') boolVal = left.value <= right.value;
      else if (op === '=') boolVal = Math.abs(left.value - right.value) < 1e-9;
      else if (op === '<>' || op === '!=') boolVal = Math.abs(left.value - right.value) >= 1e-9;
      return { value: boolVal ? 1 : 0 };
    }
    return left;
  };

  // Supports intuitive spreadsheet percentage math: 100 + 10% = 110, 100 - 15% = 85
  const parseAddSub = (): ParsedExprResult => {
    let left = parseMulDiv();
    while (peek()?.type === 'OP' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value;
      const right = parseMulDiv();
      if (right.isPercentLiteral) {
        const delta = left.value * right.value;
        left = { value: op === '+' ? left.value + delta : left.value - delta };
      } else {
        left = { value: op === '+' ? left.value + right.value : left.value - right.value };
      }
    }
    return left;
  };

  const parseMulDiv = (): ParsedExprResult => {
    let left = parsePower();
    while (peek()?.type === 'OP' && (peek()!.value === '*' || peek()!.value === '/')) {
      const op = consume().value;
      const right = parsePower();
      if (op === '*') {
        left = { value: left.value * right.value };
      } else {
        if (Math.abs(right.value) < 1e-12) {
          throw new FormulaEvalError('#DIV/0!');
        }
        left = { value: left.value / right.value };
      }
    }
    return left;
  };

  const parsePower = (): ParsedExprResult => {
    let left = parseUnary();
    while (peek()?.type === 'OP' && peek()!.value === '^') {
      consume();
      const right = parseUnary();
      left = { value: Math.pow(left.value, right.value) };
    }
    return left;
  };

  const parseUnary = (): ParsedExprResult => {
    if (peek()?.type === 'OP' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value;
      const operand = parseUnary();
      return {
        value: op === '-' ? -operand.value : operand.value,
        isPercentLiteral: operand.isPercentLiteral,
      };
    }
    return parsePostfix();
  };

  const parsePostfix = (): ParsedExprResult => {
    const atom = parsePrimary();
    if (peek()?.type === 'PERCENT') {
      consume();
      return { value: atom.value / 100, isPercentLiteral: true };
    }
    return atom;
  };

  const parseFunctionCall = (fnName: string): ParsedExprResult => {
    consume(); // '('
    const argValues: number[] = [];
    const rawArgs: number[][] = [];

    if (peek()?.type !== 'RPAREN') {
      while (true) {
        if (peek()?.type === 'RANGE') {
          const rangeTok = consume().value;
          const [startRef, endRef] = rangeTok.split(':');
          const expanded = expandCellRange(startRef, endRef);
          expanded.forEach((r) => referencedSet.add(r));
          const vals = resolveRange ? resolveRange(startRef, endRef) : [];
          rawArgs.push(vals);
          argValues.push(...vals);
        } else {
          const val = parseComparison().value;
          rawArgs.push([val]);
          argValues.push(val);
        }
        if (peek()?.type === 'SEP') {
          consume();
        } else {
          break;
        }
      }
    }

    if (peek()?.type !== 'RPAREN') {
      throw new FormulaEvalError('#ERRO!');
    }
    consume(); // ')'

    const normalized = fnName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();

    if (normalized === 'SOMA' || normalized === 'SUM') {
      return { value: argValues.reduce((acc, v) => acc + v, 0) };
    }
    if (normalized === 'MEDIA' || normalized === 'AVG' || normalized === 'AVERAGE') {
      if (argValues.length === 0) return { value: 0 };
      return { value: argValues.reduce((acc, v) => acc + v, 0) / argValues.length };
    }
    if (normalized === 'MIN') {
      return { value: argValues.length ? Math.min(...argValues) : 0 };
    }
    if (normalized === 'MAX') {
      return { value: argValues.length ? Math.max(...argValues) : 0 };
    }
    if (normalized === 'ABS') {
      return { value: Math.abs(argValues[0] ?? 0) };
    }
    if (normalized === 'ARRED' || normalized === 'ROUND') {
      const val = argValues[0] ?? 0;
      const digits = Math.max(0, Math.min(6, Math.round(argValues[1] ?? 2)));
      const factor = Math.pow(10, digits);
      return { value: Math.round(val * factor) / factor };
    }
    if (normalized === 'SE' || normalized === 'IF') {
      const cond = rawArgs[0]?.[0] ?? 0;
      const ifTrue = rawArgs[1]?.[0] ?? 0;
      const ifFalse = rawArgs[2]?.[0] ?? 0;
      return { value: cond !== 0 ? ifTrue : ifFalse };
    }
    if (normalized === 'VAR' || normalized === 'VARPCT') {
      // VAR(anterior; novo) => (novo - anterior) / anterior
      const oldVal = rawArgs[0]?.[0] ?? 0;
      const newVal = rawArgs[1]?.[0] ?? 0;
      if (Math.abs(oldVal) < 1e-12) throw new FormulaEvalError('#DIV/0!');
      return { value: (newVal - oldVal) / Math.abs(oldVal) };
    }
    if (normalized === 'MARGEM') {
      // MARGEM(receita; custo) => (receita - custo) / receita
      const rev = rawArgs[0]?.[0] ?? 0;
      const cost = rawArgs[1]?.[0] ?? 0;
      if (Math.abs(rev) < 1e-12) throw new FormulaEvalError('#DIV/0!');
      return { value: (rev - cost) / rev };
    }
    if (normalized === 'SQRT' || normalized === 'RAIZ') {
      const v = argValues[0] ?? 0;
      if (v < 0) throw new FormulaEvalError('#DOM!');
      return { value: Math.sqrt(v) };
    }
    if (normalized === 'SIN' || normalized === 'SEN') {
      return { value: Math.sin(toRad(argValues[0] ?? 0)) };
    }
    if (normalized === 'COS') {
      return { value: Math.cos(toRad(argValues[0] ?? 0)) };
    }
    if (normalized === 'TAN' || normalized === 'TG') {
      const rad = toRad(argValues[0] ?? 0);
      if (Math.abs(Math.cos(rad)) < 1e-12) throw new FormulaEvalError('#DIV/0!');
      return { value: Math.tan(rad) };
    }
    if (normalized === 'ASIN' || normalized === 'ASEN') {
      const v = argValues[0] ?? 0;
      if (v < -1 || v > 1) throw new FormulaEvalError('#DOM!');
      return { value: fromRad(Math.asin(v)) };
    }
    if (normalized === 'ACOS') {
      const v = argValues[0] ?? 0;
      if (v < -1 || v > 1) throw new FormulaEvalError('#DOM!');
      return { value: fromRad(Math.acos(v)) };
    }
    if (normalized === 'ATAN' || normalized === 'ATG') {
      return { value: fromRad(Math.atan(argValues[0] ?? 0)) };
    }
    if (normalized === 'LOG' || normalized === 'LOG10') {
      const v = argValues[0] ?? 0;
      if (v <= 0) throw new FormulaEvalError('#DOM!');
      return { value: Math.log10(v) };
    }
    if (normalized === 'LN') {
      const v = argValues[0] ?? 0;
      if (v <= 0) throw new FormulaEvalError('#DOM!');
      return { value: Math.log(v) };
    }
    if (normalized === 'EXP') {
      return { value: Math.exp(argValues[0] ?? 0) };
    }
    if (normalized === 'POW' || normalized === 'POT') {
      return { value: Math.pow(rawArgs[0]?.[0] ?? 0, rawArgs[1]?.[0] ?? 1) };
    }
    if (normalized === 'FAT' || normalized === 'FACT') {
      const n = Math.round(argValues[0] ?? 0);
      if (n < 0 || n > 170) throw new FormulaEvalError('#DOM!');
      let acc = 1;
      for (let k = 2; k <= n; k++) acc *= k;
      return { value: acc };
    }
    if (normalized === 'MEDIANA' || normalized === 'MEDIAN') {
      if (argValues.length === 0) return { value: 0 };
      const sorted = [...argValues].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return {
        value:
          sorted.length % 2 !== 0
            ? sorted[mid]
            : (sorted[mid - 1] + sorted[mid]) / 2,
      };
    }
    if (normalized === 'DESVPAD' || normalized === 'STDEV') {
      if (argValues.length < 2) return { value: 0 };
      const mean = argValues.reduce((a, b) => a + b, 0) / argValues.length;
      const variance =
        argValues.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) /
        (argValues.length - 1);
      return { value: Math.sqrt(variance) };
    }
    if (normalized === 'CONT' || normalized === 'COUNT') {
      return { value: argValues.length };
    }

    throw new FormulaEvalError('#ERRO!');
  };

  const parsePrimary = (): ParsedExprResult => {
    const tok = peek();
    if (!tok) throw new FormulaEvalError('#ERRO!');

    if (tok.type === 'NUMBER') {
      consume();
      const val = Number(tok.value);
      if (!Number.isFinite(val)) throw new FormulaEvalError('#ERRO!');
      return { value: val };
    }

    if (tok.type === 'LPAREN') {
      consume();
      const inner = parseComparison();
      if (peek()?.type !== 'RPAREN') throw new FormulaEvalError('#ERRO!');
      consume();
      return inner;
    }

    if (tok.type === 'IDENT') {
      consume();
      if (peek()?.type === 'LPAREN') {
        return parseFunctionCall(tok.value);
      }
      if (tok.value === 'PI') {
        return { value: Math.PI };
      }
      const resolved = resolveRef(tok.value);
      if (resolved === null || !Number.isFinite(resolved)) {
        if (tok.value === 'E') {
          return { value: Math.E };
        }
        referencedSet.add(tok.value);
        throw new FormulaEvalError('#REF!');
      }
      referencedSet.add(tok.value);
      return { value: resolved };
    }

    throw new FormulaEvalError('#ERRO!');
  };

  try {
    const res = parseComparison();
    if (pos < tokens.length) {
      throw new FormulaEvalError('#ERRO!');
    }
    if (!Number.isFinite(res.value)) {
      throw new FormulaEvalError('#ERRO!');
    }
    return { value: res.value, referencedRefs: Array.from(referencedSet) };
  } catch (err) {
    const code = err instanceof FormulaEvalError ? err.code : '#ERRO!';
    return { value: null, error: code, referencedRefs: Array.from(referencedSet) };
  }
}

/**
 * Evaluates a free-form scientific calculator expression (e.g., "MEDIA(120; 150; 180)",
 * "sin(30) + sqrt(16)", "(1500 + 250) * 12%", "2^8", "FAT(5)").
 * Auto-balances trailing open parentheses for fast keypad entry.
 */
export function evaluateScientificExpression(
  exprRaw: string,
  angleMode: 'deg' | 'rad' = 'deg',
  externalVars: Record<string, number> = {}
): { value: number | null; error?: string } {
  let expr = exprRaw.trim();
  if (!expr) return { value: null };

  // Auto-close unmatched opening parentheses so "MEDIA(10;20;30" evaluates smoothly
  let depth = 0;
  for (const ch of expr) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
  }
  if (depth > 0) {
    expr = expr + ')'.repeat(depth);
  }

  const out = evaluateFormulaExpression(
    expr,
    (ident) => {
      const up = ident.toUpperCase();
      return up in externalVars ? externalVars[up] : null;
    },
    undefined,
    { angleMode }
  );

  if (out.error) return { value: null, error: out.error };
  if (out.value === null) return { value: null };
  // Clean floating point noise like sin(30°) = 0.49999999999999994 -> 0.5
  const cleanedVal = Math.abs(out.value) < 1e-12 ? 0 : Number(out.value.toPrecision(12));
  return { value: cleanedVal };
}

// ---------- Mini-Spreadsheet Evaluation ----------

export function evaluateSheet(
  sheet: SheetNodeData,
  externalVars: Record<string, number> = {}
): Record<string, EvaluatedCell> {
  const results: Record<string, EvaluatedCell> = {};
  const visiting = new Set<string>();

  const evalCell = (ref: string): EvaluatedCell => {
    const key = ref.toUpperCase();
    if (results[key]) return results[key];

    const cell: SheetCellData | undefined = sheet.cells[key];
    const raw = (cell?.raw ?? '').trim();

    if (!raw) {
      const empty: EvaluatedCell = {
        raw: '',
        numericValue: null,
        displayValue: '',
        isFormula: false,
        effectiveFormat: cell?.format || 'auto',
        referencedRefs: [],
      };
      results[key] = empty;
      return empty;
    }

    if (visiting.has(key)) {
      return {
        raw,
        numericValue: null,
        displayValue: '#CICLO!',
        isFormula: true,
        effectiveFormat: cell?.format || 'auto',
        error: '#CICLO!',
        referencedRefs: [],
      };
    }

    if (raw.startsWith('=')) {
      visiting.add(key);
      let cycleHit = false;
      let nestedError: string | undefined;

      const resolveRef = (ident: string): number | null => {
        const up = ident.toUpperCase();
        const parsed = parseCellRef(up);
        if (parsed && parsed.row <= sheet.rows && parsed.col < sheet.cols) {
          if (visiting.has(up)) {
            cycleHit = true;
            return null;
          }
          const target = evalCell(up);
          if (target.error) {
            nestedError = target.error;
            return null;
          }
          return target.numericValue ?? 0;
        }
        if (up in externalVars) {
          return externalVars[up];
        }
        return null;
      };

      const resolveRange = (startRef: string, endRef: string): number[] => {
        const refs = expandCellRange(startRef, endRef);
        const vals: number[] = [];
        for (const r of refs) {
          if (visiting.has(r)) {
            cycleHit = true;
            continue;
          }
          const ev = evalCell(r);
          if (ev.error) {
            nestedError = ev.error;
            continue;
          }
          if (ev.numericValue !== null) {
            vals.push(ev.numericValue);
          }
        }
        return vals;
      };

      const out = evaluateFormulaExpression(raw, resolveRef, resolveRange);
      visiting.delete(key);

      const finalError = cycleHit ? '#CICLO!' : nestedError || out.error;
      // Auto-infer format from formula or referenced cells when format is 'auto'
      let effFormat: CalcFormat = cell?.format || 'auto';
      if (effFormat === 'auto') {
        const upperRaw = raw.toUpperCase();
        if (upperRaw.includes('VAR(') || upperRaw.includes('VARPCT(') || upperRaw.includes('MARGEM(')) {
          effFormat = 'percent';
        } else {
          // Inherit currency if any referenced cell is currency
          const refHasCurrency = out.referencedRefs.some(
            (r) => results[r]?.effectiveFormat === 'currency'
          );
          effFormat = refHasCurrency ? 'currency' : 'number';
        }
      }

      const evaluated: EvaluatedCell = {
        raw,
        numericValue: finalError ? null : out.value,
        displayValue: finalError
          ? finalError
          : formatCalcValue(out.value, effFormat, cell?.decimals),
        isFormula: true,
        effectiveFormat: effFormat,
        error: finalError,
        referencedRefs: out.referencedRefs,
      };
      results[key] = evaluated;
      return evaluated;
    }

    // Plain literal (number or text)
    if (cell?.format === 'text') {
      const txt: EvaluatedCell = {
        raw,
        numericValue: null,
        displayValue: raw,
        isFormula: false,
        effectiveFormat: 'text',
        referencedRefs: [],
      };
      results[key] = txt;
      return txt;
    }

    const parsed = parseLocalizedNumber(raw);
    if (parsed) {
      let effFormat: CalcFormat = cell?.format || 'auto';
      if (effFormat === 'auto') {
        effFormat = parsed.isPercent ? 'percent' : parsed.isCurrency ? 'currency' : 'number';
      }
      // If user typed "15" in a cell explicitly formatted as percent without '%', interpret as 15% (0.15) when > 1 or keep decimal if <= 1?
      // Better: if raw did not include '%' and format is explicitly 'percent', keep raw decimal if <= 1 or divide by 100? Standard rule: always respect parsed.value; if user types "15%" it's 0.15!
      const val = parsed.value;
      const evaluated: EvaluatedCell = {
        raw,
        numericValue: val,
        displayValue: formatCalcValue(val, effFormat, cell?.decimals),
        isFormula: false,
        effectiveFormat: effFormat,
        referencedRefs: [],
      };
      results[key] = evaluated;
      return evaluated;
    }

    const textCell: EvaluatedCell = {
      raw,
      numericValue: null,
      displayValue: raw,
      isFormula: false,
      effectiveFormat: 'text',
      referencedRefs: [],
    };
    results[key] = textCell;
    return textCell;
  };

  for (let r = 1; r <= sheet.rows; r++) {
    for (let c = 0; c < sheet.cols; c++) {
      evalCell(toCellRef(r, c));
    }
  }

  return results;
}

// ---------- Connected Calc Cards + Full Board Evaluation ----------

export function evaluateCalcBoard(
  nodes: MindMapNode[],
  edges: MindMapEdge[]
): EvaluatedCalcBoard {
  const calcCardNodes = nodes.filter((n) => n.elementKind === 'calc_card' && n.calcData);
  const calcById = new Map<string, MindMapNode>(calcCardNodes.map((n) => [n.id, n]));
  const calcByCode = new Map<string, MindMapNode>();
  for (const n of calcCardNodes) {
    const code = (n.calcData!.code || '').trim().toUpperCase();
    if (code) calcByCode.set(code, n);
  }

  // Incoming edges from other calc_cards preserve edge creation order
  const incomingCalcMap = new Map<string, MindMapNode[]>();
  for (const e of edges) {
    const src = calcById.get(e.source);
    const tgt = calcById.get(e.target);
    if (src && tgt && src.id !== tgt.id) {
      const list = incomingCalcMap.get(tgt.id) || [];
      if (!list.some((item) => item.id === src.id)) {
        list.push(src);
      }
      incomingCalcMap.set(tgt.id, list);
    }
  }

  const calcResults: Record<string, EvaluatedCalcCard> = {};
  const visitingCards = new Set<string>();

  const evalCalcCard = (nodeId: string): EvaluatedCalcCard => {
    if (calcResults[nodeId]) return calcResults[nodeId];
    const node = calcById.get(nodeId);
    if (!node || !node.calcData) {
      return {
        code: '',
        numericValue: null,
        displayValue: '—',
        summary: '',
        inputCount: 0,
        inputSummaries: [],
      };
    }

    const data = node.calcData;
    const code = (data.code || 'V1').trim().toUpperCase();

    if (visitingCards.has(nodeId)) {
      return {
        code,
        numericValue: null,
        displayValue: '#CICLO!',
        error: '#CICLO!',
        summary: 'Referência circular entre cards',
        inputCount: 0,
        inputSummaries: [],
      };
    }

    visitingCards.add(nodeId);

    const incoming = incomingCalcMap.get(nodeId) || [];
    const inputSummaries = incoming.map((src) => {
      const ev = evalCalcCard(src.id);
      return {
        id: src.id,
        code: ev.code,
        label: src.label,
        value: ev.numericValue,
        formatted: ev.displayValue,
      };
    });

    const op: CalcCardOperation = data.operation || 'manual';
    let value: number | null = null;
    let error: string | undefined;
    let summary = '';

    // Propagate cycle or upstream error when computing from connected inputs
    const upstreamCycle = incoming.some((src) => visitingCards.has(src.id) || calcResults[src.id]?.error === '#CICLO!');

    if (op === 'manual') {
      value = data.value ?? null;
      summary = data.sourceLabel
        ? `Ref.: ${data.sourceLabel}${data.sourcePeriod ? ` · ${data.sourcePeriod}` : ''}`
        : 'Valor de entrada livre';
    } else if (op === 'formula') {
      const expr = (data.formula || '').trim();
      if (!expr) {
        summary = 'Digite uma fórmula (ex.: =V1*15%)';
      } else {
        let cycleHit = false;
        let nestedErr: string | undefined;
        const out = evaluateFormulaExpression(expr, (ident) => {
          const up = ident.toUpperCase();
          const refNode = calcByCode.get(up);
          if (!refNode) return null;
          if (visitingCards.has(refNode.id)) {
            cycleHit = true;
            return null;
          }
          const ev = evalCalcCard(refNode.id);
          if (ev.error) {
            nestedErr = ev.error;
            return null;
          }
          return ev.numericValue ?? 0;
        });
        error = cycleHit ? '#CICLO!' : nestedErr || out.error;
        value = error ? null : out.value;
        summary = expr.startsWith('=') ? expr : `=${expr}`;
      }
    } else {
      // Visual connected operation over incoming arrows
      if (upstreamCycle) {
        error = '#CICLO!';
      } else if (inputSummaries.length === 0) {
        summary = 'Conecte cards com seta (7) para calcular';
      } else {
        const vals = inputSummaries.map((i) => i.value ?? 0);
        const labels = inputSummaries.map((i) => `${i.code} (${i.formatted})`);
        if (op === 'sum') {
          value = vals.reduce((a, b) => a + b, 0);
          summary = labels.join(' + ');
        } else if (op === 'subtract') {
          value = vals.slice(1).reduce((a, b) => a - b, vals[0]);
          summary = labels.join(' − ');
        } else if (op === 'multiply') {
          value = vals.reduce((a, b) => a * b, 1);
          summary = labels.join(' × ');
        } else if (op === 'divide') {
          if (vals.length < 2) {
            value = vals[0];
            summary = `${labels[0]} ÷ (conecte 2º card)`;
          } else {
            let acc = vals[0];
            for (let i = 1; i < vals.length; i++) {
              if (Math.abs(vals[i]) < 1e-12) {
                error = '#DIV/0!';
                break;
              }
              acc /= vals[i];
            }
            if (!error) value = acc;
            summary = labels.join(' ÷ ');
          }
        } else if (op === 'percent_of') {
          if (vals.length < 2) {
            value = null;
            summary = 'Conecte parte e total (A ÷ B)';
          } else if (Math.abs(vals[1]) < 1e-12) {
            error = '#DIV/0!';
            summary = `${labels[0]} ÷ ${labels[1]}`;
          } else {
            value = vals[0] / vals[1];
            summary = `${labels[0]} ÷ ${labels[1]}`;
          }
        } else if (op === 'percent_change') {
          if (vals.length < 2) {
            value = null;
            summary = 'Conecte base e cenário (variação %)';
          } else if (Math.abs(vals[0]) < 1e-12) {
            error = '#DIV/0!';
            summary = `Var. ${labels[0]} → ${labels[1]}`;
          } else {
            value = (vals[1] - vals[0]) / Math.abs(vals[0]);
            summary = `Var. ${labels[0]} → ${labels[1]}`;
          }
        }
      }
    }

    visitingCards.delete(nodeId);

    const effFormat =
      op === 'percent_of' || op === 'percent_change' ? 'percent' : data.format || 'currency';

    const result: EvaluatedCalcCard = {
      code,
      numericValue: error ? null : value,
      displayValue: error ? error : formatCalcValue(value, effFormat, data.decimals),
      error,
      summary,
      inputCount: inputSummaries.length,
      inputSummaries,
    };
    calcResults[nodeId] = result;
    return result;
  };

  for (const n of calcCardNodes) {
    evalCalcCard(n.id);
  }

  // Expose calc card values as external variables (e.g. =V1*1.1 inside a Mini-planilha!)
  const externalVars: Record<string, number> = {};
  for (const [id, ev] of Object.entries(calcResults)) {
    if (ev.code && ev.numericValue !== null && !ev.error) {
      externalVars[ev.code] = ev.numericValue;
    }
    void id;
  }

  const sheetResults: Record<string, Record<string, EvaluatedCell>> = {};
  for (const n of nodes) {
    if (n.elementKind === 'sheet' && n.sheetData) {
      sheetResults[n.id] = evaluateSheet(n.sheetData, externalVars);
    }
  }

  return { sheets: sheetResults, calcCards: calcResults };
}

// ---------- Quick Formula Builders & Templates ----------

export type QuickSheetFormulaAction =
  | 'sum'
  | 'avg'
  | 'subtract'
  | 'multiply'
  | 'divide'
  | 'margin_pct'
  | 'var_pct';

/**
 * Smartly builds a formula for `activeRef` by inspecting contiguous numeric cells above
 * (or to the left) so the consultant can calculate in 1 click without memorizing syntax.
 */
export function buildQuickSheetFormula(
  sheet: SheetNodeData,
  evaluated: Record<string, EvaluatedCell>,
  activeRef: string,
  action: QuickSheetFormulaAction
): { raw: string; format?: CalcFormat } {
  const pos = parseCellRef(activeRef);
  if (!pos) return { raw: '=' };

  // Find contiguous numeric cells directly above
  const aboveRefs: string[] = [];
  for (let r = pos.row - 1; r >= 1; r--) {
    const ref = toCellRef(r, pos.col);
    const ev = evaluated[ref];
    if (ev && ev.numericValue !== null) {
      aboveRefs.unshift(ref);
    } else if (aboveRefs.length > 0) {
      break;
    }
  }

  // Find contiguous numeric cells directly to the left
  const leftRefs: string[] = [];
  for (let c = pos.col - 1; c >= 0; c--) {
    const ref = toCellRef(pos.row, c);
    const ev = evaluated[ref];
    if (ev && ev.numericValue !== null) {
      leftRefs.unshift(ref);
    } else if (leftRefs.length > 0) {
      break;
    }
  }

  const preferred = aboveRefs.length >= 2 ? aboveRefs : leftRefs.length >= 2 ? leftRefs : aboveRefs.length ? aboveRefs : leftRefs;

  if (action === 'sum') {
    if (preferred.length >= 2) {
      return { raw: `=SOMA(${preferred[0]}:${preferred[preferred.length - 1]})` };
    }
    if (preferred.length === 1) return { raw: `=${preferred[0]}+` };
    return { raw: '=SOMA(B2:B4)' };
  }

  if (action === 'avg') {
    if (preferred.length >= 2) {
      return { raw: `=MEDIA(${preferred[0]}:${preferred[preferred.length - 1]})` };
    }
    return { raw: '=MEDIA(B2:B4)' };
  }

  const pair = leftRefs.length >= 2
    ? [leftRefs[leftRefs.length - 2], leftRefs[leftRefs.length - 1]]
    : aboveRefs.length >= 2
    ? [aboveRefs[aboveRefs.length - 2], aboveRefs[aboveRefs.length - 1]]
    : null;

  if (action === 'subtract') {
    return { raw: pair ? `=${pair[0]}-${pair[1]}` : '=B2-B3' };
  }
  if (action === 'multiply') {
    return { raw: pair ? `=${pair[0]}*${pair[1]}` : '=B2*C2' };
  }
  if (action === 'divide') {
    return { raw: pair ? `=${pair[0]}/${pair[1]}` : '=B2/C2' };
  }
  if (action === 'margin_pct') {
    return {
      raw: pair ? `=(${pair[0]}-${pair[1]})/${pair[0]}` : '=(B2-B3)/B2',
      format: 'percent',
    };
  }
  if (action === 'var_pct') {
    return {
      raw: pair ? `=VAR(${pair[0]};${pair[1]})` : '=VAR(B2;C2)',
      format: 'percent',
    };
  }

  return { raw: '=' };
}

export function mutateSheetStructure(
  sheet: SheetNodeData,
  action: 'add_row' | 'remove_row' | 'add_col' | 'remove_col'
): SheetNodeData {
  const nextCells: Record<string, SheetCellData> = { ...sheet.cells };
  let rows = sheet.rows;
  let cols = sheet.cols;

  if (action === 'add_row') {
    rows = Math.min(20, rows + 1);
  } else if (action === 'remove_row' && rows > 2) {
    for (let c = 0; c < cols; c++) {
      delete nextCells[toCellRef(rows, c)];
    }
    rows = rows - 1;
  } else if (action === 'add_col') {
    cols = Math.min(10, cols + 1);
  } else if (action === 'remove_col' && cols > 2) {
    const colIdx = cols - 1;
    for (let r = 1; r <= rows; r++) {
      delete nextCells[toCellRef(r, colIdx)];
    }
    cols = cols - 1;
  }

  return { ...sheet, rows, cols, cells: nextCells };
}

export function nextCalcCardCode(nodes: MindMapNode[]): string {
  const used = new Set(
    nodes
      .filter((n) => n.elementKind === 'calc_card' && n.calcData?.code)
      .map((n) => n.calcData!.code.trim().toUpperCase())
  );
  for (let i = 1; i <= 99; i++) {
    const candidate = `V${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `V${Date.now() % 1000}`;
}

export const SHEET_TEMPLATES: {
  id: 'blank' | 'dre' | 'meta' | 'pricing';
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: 'blank',
    label: 'Planilha em branco',
    shortLabel: 'Em branco',
    description: 'Tabela limpa 5×3 pronta para digitar números e fórmulas',
  },
  {
    id: 'dre',
    label: 'Simulador de Margem / DRE',
    shortLabel: 'Margem / DRE',
    description: 'Receita, custos, despesas e margem líquida em %',
  },
  {
    id: 'meta',
    label: 'Cenários & Meta (%)',
    shortLabel: 'Cenários / Meta',
    description: 'Compare Atual vs. Meta com variação % automática',
  },
  {
    id: 'pricing',
    label: 'Precificação & Lucro',
    shortLabel: 'Precificação',
    description: 'Custo unitário, margem desejada, impostos e preço final',
  },
];

export function createSheetTemplateData(
  template: 'blank' | 'dre' | 'meta' | 'pricing' = 'blank'
): { label: string; width: number; height: number; sheetData: SheetNodeData } {
  if (template === 'dre') {
    return {
      label: 'Simulador de Margem (DRE Rápida)',
      width: 540,
      height: 310,
      sheetData: {
        rows: 6,
        cols: 3,
        template: 'dre',
        cells: {
          A1: { raw: 'Linha', format: 'text', bold: true },
          B1: { raw: 'Valor (R$)', format: 'text', bold: true },
          C1: { raw: '% Receita', format: 'text', bold: true },
          A2: { raw: 'Faturamento Bruto', format: 'text' },
          B2: { raw: '150000', format: 'currency' },
          C2: { raw: '=B2/B2', format: 'percent' },
          A3: { raw: 'Custos Variáveis', format: 'text' },
          B3: { raw: '67500', format: 'currency' },
          C3: { raw: '=B3/B2', format: 'percent' },
          A4: { raw: 'Margem de Contribuição', format: 'text', bold: true },
          B4: { raw: '=B2-B3', format: 'currency', bold: true },
          C4: { raw: '=B4/B2', format: 'percent', bold: true },
          A5: { raw: 'Despesas Fixas', format: 'text' },
          B5: { raw: '52000', format: 'currency' },
          C5: { raw: '=B5/B2', format: 'percent' },
          A6: { raw: 'Resultado Operacional', format: 'text', bold: true },
          B6: { raw: '=B4-B5', format: 'currency', bold: true },
          C6: { raw: '=B6/B2', format: 'percent', bold: true },
        },
      },
    };
  }

  if (template === 'meta') {
    return {
      label: 'Simulador de Metas e Cenários',
      width: 580,
      height: 290,
      sheetData: {
        rows: 5,
        cols: 4,
        template: 'meta',
        cells: {
          A1: { raw: 'Alavanca', format: 'text', bold: true },
          B1: { raw: 'Atual', format: 'text', bold: true },
          C1: { raw: 'Cenário Meta', format: 'text', bold: true },
          D1: { raw: 'Variação %', format: 'text', bold: true },
          A2: { raw: 'Clientes Ativos', format: 'text' },
          B2: { raw: '120', format: 'number' },
          C2: { raw: '=B2+15%', format: 'number' },
          D2: { raw: '=VAR(B2;C2)', format: 'percent' },
          A3: { raw: 'Ticket Médio', format: 'text' },
          B3: { raw: '1250', format: 'currency' },
          C3: { raw: '=B3+10%', format: 'currency' },
          D3: { raw: '=VAR(B3;C3)', format: 'percent' },
          A4: { raw: 'Receita Mensal', format: 'text', bold: true },
          B4: { raw: '=B2*B3', format: 'currency', bold: true },
          C4: { raw: '=C2*C3', format: 'currency', bold: true },
          D4: { raw: '=VAR(B4;C4)', format: 'percent', bold: true },
          A5: { raw: 'Ganho Incremental', format: 'text', bold: true },
          B5: { raw: '', format: 'text' },
          C5: { raw: '=C4-B4', format: 'currency', bold: true },
          D5: { raw: '=(C4-B4)/B4', format: 'percent', bold: true },
        },
      },
    };
  }

  if (template === 'pricing') {
    return {
      label: 'Simulador de Precificação',
      width: 520,
      height: 290,
      sheetData: {
        rows: 5,
        cols: 3,
        template: 'pricing',
        cells: {
          A1: { raw: 'Componente', format: 'text', bold: true },
          B1: { raw: 'Valor', format: 'text', bold: true },
          C1: { raw: 'Observação', format: 'text', bold: true },
          A2: { raw: 'Custo Unitário', format: 'text' },
          B2: { raw: '180', format: 'currency' },
          C2: { raw: 'Base de compra/produção', format: 'text' },
          A3: { raw: 'Impostos + Comissão', format: 'text' },
          B3: { raw: '18%', format: 'percent' },
          C3: { raw: 'Sobre preço de venda', format: 'text' },
          A4: { raw: 'Preço de Venda', format: 'text', bold: true },
          B4: { raw: '320', format: 'currency', bold: true },
          C4: { raw: 'Teste alterar aqui', format: 'text' },
          A5: { raw: 'Margem Líquida', format: 'text', bold: true },
          B5: { raw: '=(B4-B2-(B4*B3))/B4', format: 'percent', bold: true },
          C5: { raw: '=B4-B2-(B4*B3)', format: 'currency', bold: true },
        },
      },
    };
  }

  return {
    label: 'Mini-Planilha de Simulação',
    width: 500,
    height: 280,
    sheetData: {
      rows: 5,
      cols: 3,
      template: 'blank',
      cells: {
        A1: { raw: 'Item', format: 'text', bold: true },
        B1: { raw: 'Valor', format: 'text', bold: true },
        C1: { raw: 'Simulação', format: 'text', bold: true },
        A2: { raw: 'Linha 1', format: 'text' },
        B2: { raw: '1000', format: 'currency' },
        C2: { raw: '=B2+10%', format: 'currency' },
        A3: { raw: 'Linha 2', format: 'text' },
        B3: { raw: '500', format: 'currency' },
        C3: { raw: '=B3*2', format: 'currency' },
        A4: { raw: 'Total', format: 'text', bold: true },
        B4: { raw: '=SOMA(B2:B3)', format: 'currency', bold: true },
        C4: { raw: '=SOMA(C2:C3)', format: 'currency', bold: true },
        A5: { raw: 'Variação %', format: 'text', bold: true },
        B5: { raw: '', format: 'text' },
        C5: { raw: '=VAR(B4;C4)', format: 'percent', bold: true },
      },
    },
  };
}
