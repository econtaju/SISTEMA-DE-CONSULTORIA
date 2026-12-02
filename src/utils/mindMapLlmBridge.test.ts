import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJsonFromLlmText,
  generateMindMapLlmGuideMarkdown,
  parseAndNormalizeMindMapImport,
  type MindMapLlmContextPayload,
} from './mindMapLlmBridge.ts';

function makeContext(): MindMapLlmContextPayload {
  return {
    company: {
      id: 1,
      tradeName: 'Vértice Distribuição',
      legalName: 'Vértice Distribuição Ltda',
      segment: 'Distribuição B2B',
      taxRegime: 'Lucro Presumido',
      city: 'Curitiba',
      state: 'PR',
      monitoringFrequency: 'Mensal',
      usarBsc: true,
      mission: 'Distribuir insumos com agilidade e previsibilidade.',
      vision: 'Ser líder regional em margem e nível de serviço.',
      valuesText: 'Disciplina, transparência e resultado.',
      description: 'Distribuidora regional de insumos.',
      notes: 'Foco em margem e estoque.',
    },
    initialAnalysis: {
      hasData: true,
      monthlyRevenue: 438000,
      contributionMarginPct: 36.3,
      netMarginPct: 13.8,
      breakEvenOperational: 265000,
      ncgValue: 185000,
      effectiveTaxRatePct: 11.33,
      notes: 'Estoque parado acima do ideal.',
    },
    objectives: [
      {
        id: 10,
        name: 'Elevar Margem de Contribuição',
        perspective: 'financeira',
        department: 'Financeiro',
        priority: 'alta',
        status: 'em_andamento',
        ownerName: 'Fernanda',
      },
    ],
    indicators: [
      {
        id: 20,
        code: 'MC_PCT',
        name: 'Margem de Contribuição',
        category: 'Financeiros',
        perspective: 'financeira',
        unit: 'percent',
        direction: 'higher_better',
        targetValue: 38,
        latestValue: 36.3,
        latestPeriod: '11/2026',
      },
    ],
    goals: [
      {
        id: 30,
        name: 'Atingir 38% de Margem',
        indicatorId: 20,
        objectiveId: 10,
        targetValue: 38,
        currentValue: 36.3,
        status: 'atencao',
        dueDate: '2026-12-31',
        ownerName: 'Fernanda',
      },
    ],
    diagnostics: [
      {
        id: 40,
        title: 'Desconto comercial sem alçada',
        kind: 'problema',
        area: 'Comercial',
        perspective: 'financeira',
        cause: 'Tabela antiga',
        priority: 'critica',
        gutScore: 100,
        status: 'em_tratamento',
      },
    ],
    actions: [
      {
        id: 50,
        title: 'Implantar alçadas de desconto',
        status: 'doing',
        priority: 'alta',
        who: 'Ricardo',
        dueDate: '2026-12-05',
        objectiveId: 10,
        indicatorId: 20,
        goalId: 30,
      },
    ],
    existingMaps: [{ id: 1, name: 'Mapa BSC', nodeCount: 9 }],
  };
}

test('generateMindMapLlmGuideMarkdown embeds real company planning IDs, Raio-X, and JSON contract', () => {
  const md = generateMindMapLlmGuideMarkdown(makeContext(), {
    customBrief: 'Mapear causas da queda de margem e ações rápidas para 90 dias.',
  });

  assert.ok(md.includes('Vértice Distribuição'));
  assert.ok(md.includes('Mapear causas da queda de margem'));
  assert.ok(md.includes('Elevar Margem de Contribuição'));
  assert.ok(md.includes('| 20 | `MC_PCT` | Margem de Contribuição'));
  assert.ok(md.includes('| 30 | Atingir 38% de Margem'));
  assert.ok(md.includes('| 40 | Desconto comercial sem alçada'));
  assert.ok(md.includes('| 50 | Implantar alçadas de desconto'));
  assert.ok(md.includes('NÃO calcule coordenadas'));
  assert.match(md, /"objectiveIds":\s*\[\s*10\s*\]/);
});

test('extractJsonFromLlmText extracts JSON cleanly from markdown fences and prose', () => {
  const raw = `Aqui está o mapa mental sugerido para a empresa:\n\n\`\`\`json\n{"name":"Mapa Teste","nodes":[{"id":"root","label":"Central"}]}\n\`\`\`\n\nQualquer ajuste, me avise!`;
  const extracted = extractJsonFromLlmText(raw);
  const parsed = JSON.parse(extracted);
  assert.equal(parsed.name, 'Mapa Teste');
  assert.equal(parsed.nodes.length, 1);
});

test('parseAndNormalizeMindMapImport auto-wires hierarchical edges, computes layout, and filters hallucinated IDs', () => {
  const llmOutput = `
  \`\`\`json
  {
    "name": "Diagnóstico Inicial 2027",
    "layoutType": "bilateral",
    "nodes": [
      {
        "id": "root",
        "parentId": null,
        "label": "Vértice Distribuição",
        "category": "root"
      },
      {
        "id": "fin",
        "parentId": "root",
        "label": "Margem & Custos",
        "category": "perspective",
        "perspective": "financeira",
        "objectiveIds": [10, 9999]
      },
      {
        "id": "prob-1",
        "parentId": "fin",
        "label": "Desconto excessivo",
        "category": "problema",
        "priority": "critica",
        "linkedIndicatorIds": [20, 8888],
        "linkedGoalIds": [30],
        "linkedActionIds": [50],
        "diagnosticId": 40
      }
    ],
    "edges": [
      {
        "source": "prob-1",
        "target": "root",
        "label": "Impacto direto",
        "isCrossLink": true
      }
    ]
  }
  \`\`\`
  `;

  const result = parseAndNormalizeMindMapImport(llmOutput, {
    autoLayout: true,
    validIds: {
      objectiveIds: new Set([10]),
      indicatorIds: new Set([20]),
      goalIds: new Set([30]),
      actionIds: new Set([50]),
      diagnosticIds: new Set([40]),
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.map.name, 'Diagnóstico Inicial 2027');
  assert.equal(result.map.nodes.length, 3);
  // 2 auto-synthesized tree edges (root->fin, fin->prob-1) + 1 cross-link = 3
  assert.equal(result.map.edges.length, 3);
  assert.equal(result.stats.crossLinkCount, 1);

  // Hallucinated IDs 9999 and 8888 filtered out while valid IDs kept
  assert.equal(result.stats.linkedObjectivesCount, 1);
  assert.equal(result.stats.linkedIndicatorsCount, 1);
  assert.equal(result.stats.linkedGoalsCount, 1);
  assert.equal(result.stats.linkedActionsCount, 1);
  assert.equal(result.stats.linkedDiagnosticsCount, 1);
  assert.equal(result.stats.ignoredInvalidLinksCount, 2);
  assert.ok(result.warnings.length >= 1);

  // Auto-layout assigned distinct non-zero coordinates
  const coords = new Set(result.map.nodes.map((n) => `${n.x},${n.y}`));
  assert.equal(coords.size, 3);
});

test('parseAndNormalizeMindMapImport rejects invalid JSON or empty nodes with clear PT-BR error', () => {
  const bad = parseAndNormalizeMindMapImport('texto sem json nenhum');
  assert.equal(bad.ok, false);

  const empty = parseAndNormalizeMindMapImport('{"name":"Vazio","nodes":[]}');
  assert.equal(empty.ok, false);
});
