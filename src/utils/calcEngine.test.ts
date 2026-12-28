import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQuickSheetFormula,
  createSheetTemplateData,
  evaluateCalcBoard,
  evaluateFormulaExpression,
  evaluateScientificExpression,
  evaluateSheet,
  formatCalcValue,
  mutateSheetStructure,
  parseLocalizedNumber,
} from './calcEngine.ts';
import type { MindMapEdge, MindMapNode } from '../types.ts';

test('parseLocalizedNumber parses Brazilian currency, thousands, decimals, and percentages accurately', () => {
  assert.deepEqual(parseLocalizedNumber('R$ 1.250,50'), {
    value: 1250.5,
    isPercent: false,
    isCurrency: true,
  });
  assert.deepEqual(parseLocalizedNumber('150.000'), {
    value: 150000,
    isPercent: false,
    isCurrency: false,
  });
  assert.deepEqual(parseLocalizedNumber('18,5%'), {
    value: 0.185,
    isPercent: true,
    isCurrency: false,
  });
  assert.equal(parseLocalizedNumber('Texto livre'), null);
});

test('evaluateFormulaExpression computes arithmetic, percentages, PT-BR functions, and error guards safely', () => {
  const vars: Record<string, number> = { A1: 1000, B1: 250, C1: 0 };
  const resolve = (k: string) => (k in vars ? vars[k] : null);

  assert.equal(evaluateFormulaExpression('=A1+B1', resolve).value, 1250);
  assert.equal(evaluateFormulaExpression('=A1-B1', resolve).value, 750);
  assert.equal(evaluateFormulaExpression('=A1*2', resolve).value, 2000);
  assert.equal(evaluateFormulaExpression('=A1/B1', resolve).value, 4);

  // Intuitive spreadsheet percentage math
  assert.equal(evaluateFormulaExpression('=A1+10%', resolve).value, 1100);
  assert.equal(evaluateFormulaExpression('=A1-15%', resolve).value, 850);
  assert.equal(evaluateFormulaExpression('=A1*15%', resolve).value, 150);
  assert.equal(evaluateFormulaExpression('=VAR(100;125)', resolve).value, 0.25);
  assert.equal(evaluateFormulaExpression('=MARGEM(200;120)', resolve).value, 0.4);
  assert.equal(evaluateFormulaExpression('=SE(A1>500; 10; 0)', resolve).value, 10);

  // Error handling
  assert.equal(evaluateFormulaExpression('=A1/C1', resolve).error, '#DIV/0!');
  assert.equal(evaluateFormulaExpression('=Z99+1', resolve).error, '#REF!');
});

test('evaluateSheet evaluates DRE template, detects cycles, and formats PT-BR currency/percent', () => {
  const dre = createSheetTemplateData('dre');
  const res = evaluateSheet(dre.sheetData);

  // Margem de Contribuição = 150000 - 67500 = 82500 (55,0%)
  assert.equal(res['B4'].numericValue, 82500);
  assert.equal(res['C4'].numericValue, 0.55);
  assert.equal(res['C4'].displayValue, '55,0%');

  // Resultado Operacional = 82500 - 52000 = 30500
  assert.equal(res['B6'].numericValue, 30500);
  assert.ok(res['B6'].displayValue.includes('30.500,00'));

  // Cycle detection inside sheet
  const cyclic = {
    rows: 2,
    cols: 2,
    cells: {
      A1: { raw: '=B1+1' },
      B1: { raw: '=A1+1' },
    },
  };
  const cycRes = evaluateSheet(cyclic);
  assert.equal(cycRes['A1'].error, '#CICLO!');
  assert.equal(cycRes['B1'].error, '#CICLO!');
});

test('buildQuickSheetFormula auto-detects contiguous numeric ranges above or left', () => {
  const sheet = {
    rows: 5,
    cols: 3,
    cells: {
      B2: { raw: '100' },
      B3: { raw: '200' },
      B4: { raw: '300' },
    },
  };
  const ev = evaluateSheet(sheet);
  assert.equal(buildQuickSheetFormula(sheet, ev, 'B5', 'sum').raw, '=SOMA(B2:B4)');
  assert.equal(buildQuickSheetFormula(sheet, ev, 'B5', 'var_pct').raw, '=VAR(B3;B4)');
  assert.equal(buildQuickSheetFormula(sheet, ev, 'B5', 'margin_pct').format, 'percent');

  const grown = mutateSheetStructure(sheet, 'add_row');
  assert.equal(grown.rows, 6);
  const shrunk = mutateSheetStructure(grown, 'remove_col');
  assert.equal(shrunk.cols, 2);
});

test('evaluateCalcBoard propagates connected calc_cards topologically, feeds sheets, and catches cycles', () => {
  const nodes: MindMapNode[] = [
    {
      id: 'c1',
      label: 'Receita',
      description: '',
      category: 'custom',
      elementKind: 'calc_card',
      color: '#C99D2E',
      icon: '',
      x: 0,
      y: 0,
      calcData: { code: 'V1', value: 200000, operation: 'manual', format: 'currency' },
    },
    {
      id: 'c2',
      label: 'Custos',
      description: '',
      category: 'custom',
      elementKind: 'calc_card',
      color: '#C99D2E',
      icon: '',
      x: 0,
      y: 160,
      calcData: { code: 'V2', value: 130000, operation: 'manual', format: 'currency' },
    },
    {
      id: 'c3',
      label: 'Lucro Bruto',
      description: '',
      category: 'custom',
      elementKind: 'calc_card',
      color: '#10B981',
      icon: '',
      x: 320,
      y: 80,
      calcData: { code: 'V3', value: null, operation: 'subtract', format: 'currency' },
    },
    {
      id: 'c4',
      label: 'Margem %',
      description: '',
      category: 'custom',
      elementKind: 'calc_card',
      color: '#06B6D4',
      icon: '',
      x: 620,
      y: 80,
      calcData: { code: 'V4', value: null, operation: 'formula', formula: '=V3/V1', format: 'percent' },
    },
    {
      id: 's1',
      label: 'Tabela ligada',
      description: '',
      category: 'custom',
      elementKind: 'sheet',
      color: '#C99D2E',
      icon: '',
      x: 0,
      y: 360,
      sheetData: {
        rows: 2,
        cols: 2,
        cells: {
          A1: { raw: 'Lucro + 10%' },
          B1: { raw: '=V3+10%', format: 'currency' },
        },
      },
    },
  ];
  const edges: MindMapEdge[] = [
    { id: 'e1', source: 'c1', target: 'c3', arrowEnd: true },
    { id: 'e2', source: 'c2', target: 'c3', arrowEnd: true },
  ];

  const board = evaluateCalcBoard(nodes, edges);
  assert.equal(board.calcCards['c3'].numericValue, 70000);
  assert.equal(board.calcCards['c4'].numericValue, 0.35);
  assert.equal(board.calcCards['c4'].displayValue, '35,0%');
  assert.equal(board.sheets['s1']['B1'].numericValue, 77000);
  assert.equal(formatCalcValue(0.35, 'percent', 1), '35,0%');

  // Cycle between c1 <-> c3
  const cycNodes = nodes.map((n) =>
    n.id === 'c1'
      ? { ...n, calcData: { ...n.calcData!, operation: 'formula' as const, formula: '=V3+1' } }
      : n
  );
  const cycBoard = evaluateCalcBoard(cycNodes, edges);
  assert.equal(cycBoard.calcCards['c1'].error, '#CICLO!');
  assert.equal(cycBoard.calcCards['c3'].error, '#CICLO!');
});

test('evaluateScientificExpression computes scientific, trig, factorial, and statistical functions accurately', () => {
  assert.equal(evaluateScientificExpression('MEDIA(10; 20; 30)').value, 20);
  // Auto-balances unclosed parentheses for keypad entry
  assert.equal(evaluateScientificExpression('MEDIA(100; 200; 300').value, 200);
  assert.equal(evaluateScientificExpression('SOMA(15; 25; 60)').value, 100);
  assert.equal(evaluateScientificExpression('SQRT(144) + 2^3').value, 20);
  assert.equal(evaluateScientificExpression('FAT(5)').value, 120);
  assert.equal(evaluateScientificExpression('LOG(1000)').value, 3);
  assert.equal(evaluateScientificExpression('SIN(30)', 'deg').value, 0.5);
  assert.equal(evaluateScientificExpression('COS(0)', 'rad').value, 1);
  assert.equal(evaluateScientificExpression('MEDIANA(10; 50; 20; 40)').value, 30);
  assert.ok(Math.abs((evaluateScientificExpression('π * 2').value ?? 0) - Math.PI * 2) < 1e-9);
  assert.equal(evaluateScientificExpression('SQRT(-4)').error, '#DOM!');
});
