import type {
  BscPerspectiveKey,
  MindMapData,
  MindMapEdge,
  MindMapLayoutType,
  MindMapNode,
  MindMapNodeCategory,
  MindMapNodeClassification,
  MindMapNodeShape,
} from '../types';
import { applyMindMapLayout, wouldCreateCycle } from './mindMapLayout.ts';

export interface MindMapLlmContextPayload {
  company: {
    id: number;
    tradeName: string;
    legalName: string;
    segment: string;
    taxRegime: string;
    city: string;
    state: string;
    monitoringFrequency: string;
    usarBsc: boolean;
    mission: string;
    vision: string;
    valuesText: string;
    description: string;
    notes: string;
  };
  initialAnalysis: {
    hasData: boolean;
    monthlyRevenue?: number | null;
    netMarginPct?: number | null;
    contributionMarginPct?: number | null;
    breakEvenOperational?: number | null;
    ncgValue?: number | null;
    effectiveTaxRatePct?: number | null;
    notes?: string;
  };
  objectives: {
    id: number;
    name: string;
    perspective: string;
    department: string;
    priority: string;
    status: string;
    ownerName: string;
  }[];
  indicators: {
    id: number;
    code: string;
    name: string;
    category: string;
    perspective: string;
    unit: string;
    direction: string;
    targetValue: number | null;
    latestValue: number | null;
    latestPeriod: string | null;
  }[];
  goals: {
    id: number;
    name: string;
    indicatorId: number | null;
    objectiveId: number | null;
    targetValue: number;
    currentValue: number | null;
    status: string;
    dueDate: string;
    ownerName: string;
  }[];
  diagnostics: {
    id: number;
    title: string;
    kind: string;
    area: string;
    perspective: string;
    cause: string;
    priority: string;
    gutScore: number;
    status: string;
  }[];
  actions: {
    id: number;
    title: string;
    status: string;
    priority: string;
    who: string;
    dueDate: string;
    objectiveId: number | null;
    indicatorId: number | null;
    goalId: number | null;
  }[];
  existingMaps: {
    id: number;
    name: string;
    nodeCount: number;
  }[];
}

export interface GenerateLlmGuideOptions {
  includePlanningData?: boolean;
  currentMap?: Pick<MindMapData, 'name' | 'description' | 'layoutType' | 'nodes' | 'edges'> | null;
  customBrief?: string;
}

export interface ValidPlanningIds {
  objectiveIds?: ReadonlySet<number>;
  indicatorIds?: ReadonlySet<number>;
  goalIds?: ReadonlySet<number>;
  actionIds?: ReadonlySet<number>;
  diagnosticIds?: ReadonlySet<number>;
}

export interface NormalizedMindMapImport {
  name: string;
  description: string;
  purpose: string;
  layoutType: MindMapLayoutType;
  nodes: MindMapNode[];
  edges: MindMapEdge[];
}

export interface MindMapImportStats {
  nodeCount: number;
  edgeCount: number;
  crossLinkCount: number;
  linkedObjectivesCount: number;
  linkedIndicatorsCount: number;
  linkedGoalsCount: number;
  linkedActionsCount: number;
  linkedDiagnosticsCount: number;
  ignoredInvalidLinksCount: number;
}

export type MindMapImportParseResult =
  | {
      ok: true;
      map: NormalizedMindMapImport;
      stats: MindMapImportStats;
      warnings: string[];
    }
  | {
      ok: false;
      error: string;
    };

const VALID_LAYOUT_TYPES = new Set<MindMapLayoutType>([
  'radial',
  'right',
  'left',
  'bilateral',
  'vertical',
  'org',
  'tree',
  'free',
]);

const VALID_CATEGORIES = new Set<MindMapNodeCategory>([
  'root',
  'perspective',
  'problema',
  'causa',
  'consequencia',
  'oportunidade',
  'hipotese',
  'solucao',
  'custom',
]);

const VALID_CLASSIFICATIONS = new Set<MindMapNodeClassification>([
  'problema',
  'causa',
  'consequencia',
  'oportunidade',
  'ideia',
  'solucao',
  'objetivo_estrategico',
  'indicador',
  'meta',
  'iniciativa',
  'acao',
  'informacao_livre',
]);

const VALID_PERSPECTIVES = new Set<BscPerspectiveKey>([
  'financeira',
  'clientes',
  'processos',
  'aprendizado',
]);

const VALID_SHAPES = new Set<MindMapNodeShape>(['rounded', 'pill', 'rect', 'diamond', 'note']);
const VALID_SIZES = new Set<'sm' | 'md' | 'lg'>(['sm', 'md', 'lg']);
const VALID_PRIORITIES = new Set<'critica' | 'alta' | 'media' | 'baixa'>([
  'critica',
  'alta',
  'media',
  'baixa',
]);
const VALID_STATUSES = new Set<'rascunho' | 'em_analise' | 'prioritario' | 'concluido'>([
  'rascunho',
  'em_analise',
  'prioritario',
  'concluido',
]);
const VALID_ICONS = new Set<string>([
  'compass',
  'dollar-sign',
  'users',
  'layers',
  'sparkles',
  'alert-triangle',
  'trending-up',
  'search',
  'package',
  'check-circle',
  'target',
  'sticky-note',
  'none',
]);
const VALID_EDGE_STYLES = new Set<'bezier' | 'straight' | 'step'>(['bezier', 'straight', 'step']);

const DEFAULT_COLOR_BY_CATEGORY: Record<MindMapNodeCategory, string> = {
  root: '#0F172A',
  perspective: '#6366F1',
  problema: '#F43F5E',
  causa: '#F97316',
  consequencia: '#EC4899',
  oportunidade: '#10B981',
  hipotese: '#8B5CF6',
  solucao: '#06B6D4',
  custom: '#6366F1',
};

const DEFAULT_COLOR_BY_PERSPECTIVE: Record<BscPerspectiveKey, string> = {
  financeira: '#6366F1',
  clientes: '#06B6D4',
  processos: '#10B981',
  aprendizado: '#F59E0B',
};

const DEFAULT_ICON_BY_CATEGORY: Record<MindMapNodeCategory, string> = {
  root: 'compass',
  perspective: 'layers',
  problema: 'alert-triangle',
  causa: 'search',
  consequencia: 'trending-up',
  oportunidade: 'sparkles',
  hipotese: 'target',
  solucao: 'check-circle',
  custom: 'none',
};

const DEFAULT_ICON_BY_PERSPECTIVE: Record<BscPerspectiveKey, string> = {
  financeira: 'dollar-sign',
  clientes: 'users',
  processos: 'layers',
  aprendizado: 'sparkles',
};

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{3}(?:[0-9A-Fa-f]{3})?$/;

function formatSimpleNumber(val: number | null | undefined, unit?: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const formatted = val.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  if (unit === 'currency') return `R$ ${formatted}`;
  if (unit === 'percent') return `${formatted}%`;
  return formatted;
}

function escapePipe(text: string): string {
  return (text || '').replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim();
}

/**
 * Generates a self-contained Markdown specification + real company planning context
 * ready to paste or upload into any external LLM (ChatGPT, Claude, Gemini)
 * so the LLM can design a Mind Map and return valid JSON ready for direct import.
 */
export function generateMindMapLlmGuideMarkdown(
  ctx: MindMapLlmContextPayload,
  options: GenerateLlmGuideOptions = {}
): string {
  const includePlanning = options.includePlanningData ?? true;
  const customBrief = options.customBrief?.trim() || '';
  const c = ctx.company;

  const lines: string[] = [];

  lines.push(`# Guia de Criação de Mapa Mental para Importação — ${c.tradeName}`);
  lines.push('');
  lines.push(
    '> **Instrução para a IA (LLM):** Você está ajudando um consultor empresarial a montar um **Mapa Mental visual** que será importado diretamente no sistema **Business Performance Hub**.'
  );
  lines.push(
    '> Leia o contexto real da empresa abaixo, organize as ideias de forma clara, estratégica e conectada ao planejamento existente, e responda **exclusivamente com um único bloco JSON válido** seguindo rigorosamente o contrato da Seção 3.'
  );
  lines.push('');

  if (customBrief) {
    lines.push('## 1. Pedido / Foco do Consultor para este Mapa');
    lines.push('');
    lines.push(customBrief);
    lines.push('');
  }

  lines.push(`## ${customBrief ? '2' : '1'}. Contexto da Empresa e Configurações do Planejamento`);
  lines.push('');
  lines.push(`- **Empresa:** ${c.tradeName}${c.legalName && c.legalName !== c.tradeName ? ` (${c.legalName})` : ''}`);
  if (c.segment) lines.push(`- **Segmento:** ${c.segment}`);
  if (c.taxRegime) lines.push(`- **Regime tributário:** ${c.taxRegime}`);
  if (c.city || c.state) lines.push(`- **Localização:** ${[c.city, c.state].filter(Boolean).join(' / ')}`);
  lines.push(`- **Frequência de acompanhamento:** ${c.monitoringFrequency || 'Mensal'}`);
  lines.push(
    `- **Usa perspectivas BSC (Balanced Scorecard):** ${c.usarBsc ? 'Sim (financeira, clientes, processos, aprendizado)' : 'Opcional (foco prático de negócio; perspectivas BSC podem ser usadas para organizar ramos se ajudar)'}`
  );
  if (c.mission) lines.push(`- **Missão:** ${c.mission}`);
  if (c.vision) lines.push(`- **Visão:** ${c.vision}`);
  if (c.valuesText) lines.push(`- **Valores:** ${c.valuesText}`);
  if (c.description) lines.push(`- **Descrição:** ${c.description}`);
  if (c.notes) lines.push(`- **Observações do consultor:** ${c.notes}`);
  lines.push('');

  if (includePlanning) {
    if (ctx.initialAnalysis.hasData) {
      const ia = ctx.initialAnalysis;
      lines.push('### Raio-X Inicial (Resumo Financeiro)');
      lines.push('');
      if (ia.monthlyRevenue != null) lines.push(`- Faturamento mensal base: ${formatSimpleNumber(ia.monthlyRevenue, 'currency')}`);
      if (ia.contributionMarginPct != null) lines.push(`- Margem de contribuição: ${formatSimpleNumber(ia.contributionMarginPct, 'percent')}`);
      if (ia.netMarginPct != null) lines.push(`- Margem líquida: ${formatSimpleNumber(ia.netMarginPct, 'percent')}`);
      if (ia.breakEvenOperational != null) lines.push(`- Ponto de equilíbrio operacional: ${formatSimpleNumber(ia.breakEvenOperational, 'currency')}`);
      if (ia.ncgValue != null) lines.push(`- Necessidade de Capital de Giro (NCG): ${formatSimpleNumber(ia.ncgValue, 'currency')}`);
      if (ia.effectiveTaxRatePct != null) lines.push(`- Alíquota efetiva estimada: ${formatSimpleNumber(ia.effectiveTaxRatePct, 'percent')}`);
      if (ia.notes) lines.push(`- Notas do Raio-X: ${ia.notes}`);
      lines.push('');
    }

    if (ctx.objectives.length > 0) {
      lines.push('### Objetivos Estratégicos cadastrados (use estes IDs em `objectiveIds`)');
      lines.push('');
      lines.push('| ID | Objetivo | Perspectiva | Área | Prioridade | Status |');
      lines.push('|---:|---|---|---|---|---|');
      for (const obj of ctx.objectives) {
        lines.push(
          `| ${obj.id} | ${escapePipe(obj.name)} | ${obj.perspective} | ${escapePipe(obj.department)} | ${obj.priority} | ${obj.status} |`
        );
      }
      lines.push('');
    }

    if (ctx.indicators.length > 0) {
      lines.push('### Indicadores / KPIs cadastrados (use estes IDs em `linkedIndicatorIds`)');
      lines.push('');
      lines.push('| ID | Código | Indicador | Categoria | Direção | Meta | Último realizado |');
      lines.push('|---:|---|---|---|---|---|---|');
      for (const ind of ctx.indicators) {
        const latestStr =
          ind.latestValue != null
            ? `${formatSimpleNumber(ind.latestValue, ind.unit)}${ind.latestPeriod ? ` (${ind.latestPeriod})` : ''}`
            : '—';
        lines.push(
          `| ${ind.id} | \`${escapePipe(ind.code)}\` | ${escapePipe(ind.name)} | ${escapePipe(ind.category)} | ${ind.direction} | ${formatSimpleNumber(ind.targetValue, ind.unit)} | ${latestStr} |`
        );
      }
      lines.push('');
    }

    if (ctx.goals.length > 0) {
      lines.push('### Metas ativas (use estes IDs em `linkedGoalIds`)');
      lines.push('');
      lines.push('| ID | Meta | Alvo | Atual | Status | Prazo |');
      lines.push('|---:|---|---|---|---|---|');
      for (const g of ctx.goals) {
        lines.push(
          `| ${g.id} | ${escapePipe(g.name)} | ${formatSimpleNumber(g.targetValue)} | ${formatSimpleNumber(g.currentValue)} | ${g.status} | ${g.dueDate || '—'} |`
        );
      }
      lines.push('');
    }

    if (ctx.diagnostics.length > 0) {
      lines.push('### Diagnósticos GUT já levantados (use estes IDs em `diagnosticId`)');
      lines.push('');
      lines.push('| ID | Diagnóstico | Tipo | Área | Prioridade | GUT | Status |');
      lines.push('|---:|---|---|---|---|---:|---|');
      for (const d of ctx.diagnostics) {
        lines.push(
          `| ${d.id} | ${escapePipe(d.title)} | ${d.kind} | ${escapePipe(d.area)} | ${d.priority} | ${d.gutScore} | ${d.status} |`
        );
      }
      lines.push('');
    }

    if (ctx.actions.length > 0) {
      lines.push('### Planos de Ação 5W2H existentes (use estes IDs em `linkedActionIds`)');
      lines.push('');
      lines.push('| ID | Ação | Status | Prioridade | Responsável | Prazo |');
      lines.push('|---:|---|---|---|---|---|');
      for (const a of ctx.actions) {
        lines.push(
          `| ${a.id} | ${escapePipe(a.title)} | ${a.status} | ${a.priority} | ${escapePipe(a.who || '—')} | ${a.dueDate || '—'} |`
        );
      }
      lines.push('');
    }
  }

  if (options.currentMap && options.currentMap.nodes.length > 0) {
    lines.push('### Mapa Mental atual selecionado (base para evoluir ou reorganizar)');
    lines.push('');
    lines.push(
      `Mapa atual: **${options.currentMap.name}** (layout: \`${options.currentMap.layoutType || 'radial'}\`, ${options.currentMap.nodes.length} nós).`
    );
    lines.push('');
    lines.push('```json');
    lines.push(
      JSON.stringify(
        {
          name: options.currentMap.name,
          layoutType: options.currentMap.layoutType || 'radial',
          nodes: options.currentMap.nodes.map((n) => ({
            id: n.id,
            parentId: n.parentId ?? null,
            label: n.label,
            description: n.description || undefined,
            category: n.category,
            classification: n.classification || undefined,
            perspective: n.perspective || undefined,
            priority: n.priority || undefined,
          })),
        },
        null,
        2
      )
    );
    lines.push('```');
    lines.push('');
  }

  const schemaSectionNum = customBrief ? '3' : '2';
  lines.push(`## ${schemaSectionNum}. Como funciona o Mapa Mental e Contrato JSON de Importação`);
  lines.push('');
  lines.push('### Regras importantes');
  lines.push('1. **NÃO calcule coordenadas `x` e `y`:** nosso importador aplica layout automático sem sobreposição com base em `layoutType` e na árvore `parentId`.');
  lines.push('2. **Hierarquia por `parentId`:** crie exatamente 1 nó raiz com `"category": "root"` e `"parentId": null`. Todos os outros nós devem apontar `parentId` para o `id` do nó pai. As linhas hierárquicas são geradas automaticamente.');
  lines.push('3. **Conexões cruzadas (`edges`):** o campo `edges` é opcional; use-o apenas para ligações transversais entre ramos diferentes (ex.: uma causa raiz afetando um indicador ou objetivo) com `"isCrossLink": true` e `"label"` curto.');
  lines.push('4. **Vínculos reais com o planejamento:** só informe `objectiveIds`, `linkedIndicatorIds`, `linkedGoalIds`, `linkedActionIds` ou `diagnosticId` usando **IDs numéricos reais** listados nas tabelas da Seção anterior. Nunca invente IDs.');
  lines.push('5. **Clareza visual:** mantenha `label` curto (2 a 7 palavras) e coloque o detalhamento analítico em `description` ou `notes`. Recomenda-se entre 10 e 35 nós bem agrupados em 3 a 5 ramos principais.');
  lines.push('');

  lines.push('### Valores aceitos em cada campo');
  lines.push('- `layoutType`: `"bilateral"` (recomendado para diagnóstico inicial), `"radial"`, `"right"`, `"left"`, `"vertical"`, `"org"`, `"tree"`');
  lines.push('- `category`: `"root"` | `"perspective"` | `"problema"` | `"causa"` | `"consequencia"` | `"oportunidade"` | `"hipotese"` | `"solucao"` | `"custom"`');
  lines.push('- `classification`: `"problema"` | `"causa"` | `"consequencia"` | `"oportunidade"` | `"ideia"` | `"solucao"` | `"objetivo_estrategico"` | `"indicador"` | `"meta"` | `"iniciativa"` | `"acao"` | `"informacao_livre"`');
  lines.push('- `perspective`: `"financeira"` | `"clientes"` | `"processos"` | `"aprendizado"` | `null`');
  lines.push('- `priority`: `"critica"` | `"alta"` | `"media"` | `"baixa"` | `null`');
  lines.push('- `status`: `"rascunho"` | `"em_analise"` | `"prioritario"` | `"concluido"` | `null`');
  lines.push('- `shape`: `"rounded"` (padrão) | `"pill"` | `"rect"` | `"diamond"` | `"note"`');
  lines.push('- `size`: `"sm"` | `"md"` | `"lg"`');
  lines.push('- `icon`: `"compass"` | `"dollar-sign"` | `"users"` | `"layers"` | `"sparkles"` | `"alert-triangle"` | `"trending-up"` | `"search"` | `"package"` | `"check-circle"` | `"target"` | `"sticky-note"` | `"none"`');
  lines.push('- `color`: cor hexadecimal opcional (ex.: `"#6366F1"` financeira, `"#06B6D4"` clientes, `"#10B981"` processos, `"#F59E0B"` aprendizado, `"#F43F5E"` problema, `"#F97316"` causa).');
  lines.push('');

  const sampleObjId = ctx.objectives[0]?.id;
  const sampleIndId = ctx.indicators[0]?.id;
  const sampleGoalId = ctx.goals[0]?.id;
  const sampleDiagId = ctx.diagnostics[0]?.id;
  const sampleActionId = ctx.actions[0]?.id;

  const exampleJson = {
    schemaVersion: 'bph-mindmap-v1',
    name: `Mapa Estratégico Inicial — ${c.tradeName}`,
    description: 'Estrutura visual conectando diagnóstico, causas raiz e prioridades do planejamento.',
    purpose: 'Alinhamento inicial da consultoria',
    layoutType: 'bilateral',
    nodes: [
      {
        id: 'root',
        parentId: null,
        label: c.tradeName,
        description: 'Visão central do diagnóstico e prioridades estratégicas.',
        category: 'root',
        color: '#0F172A',
        icon: 'compass',
        size: 'lg',
      },
      {
        id: 'ramo-fin',
        parentId: 'root',
        label: 'Financeiro & Margens',
        description: 'Rentabilidade, estrutura de custos e geração de caixa.',
        category: 'perspective',
        perspective: 'financeira',
        color: '#6366F1',
        icon: 'dollar-sign',
        ...(sampleObjId ? { objectiveIds: [sampleObjId] } : {}),
      },
      {
        id: 'prob-margem',
        parentId: 'ramo-fin',
        label: 'Pressão na margem de contribuição',
        description: 'Descontos comerciais e aumento de custo pressionando o resultado.',
        category: 'problema',
        classification: 'problema',
        perspective: 'financeira',
        priority: 'critica',
        status: 'prioritario',
        color: '#F43F5E',
        icon: 'alert-triangle',
        tags: ['margem', 'precificação'],
        ...(sampleIndId ? { linkedIndicatorIds: [sampleIndId] } : {}),
        ...(sampleDiagId ? { diagnosticId: sampleDiagId } : {}),
      },
      {
        id: 'sol-preco',
        parentId: 'prob-margem',
        label: 'Revisão de tabela e alçadas',
        description: 'Padronizar margem mínima por família de produto e alçada de desconto.',
        category: 'solucao',
        classification: 'acao',
        perspective: 'financeira',
        priority: 'alta',
        status: 'em_analise',
        color: '#10B981',
        icon: 'check-circle',
        ...(sampleGoalId ? { linkedGoalIds: [sampleGoalId] } : {}),
        ...(sampleActionId ? { linkedActionIds: [sampleActionId] } : {}),
      },
    ],
    edges: [
      {
        source: 'sol-preco',
        target: 'ramo-fin',
        label: 'Eleva margem',
        isCrossLink: true,
        dashed: true,
        color: '#10B981',
      },
    ],
  };

  lines.push(`## ${customBrief ? '4' : '3'}. Exemplo de Saída JSON Válida`);
  lines.push('');
  lines.push('Responda **somente** com um bloco JSON nesse formato (sem texto fora do bloco, ou dentro de ```json ... ```):');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(exampleJson, null, 2));
  lines.push('```');
  lines.push('');

  return lines.join('\n');
}

/**
 * Extracts a JSON payload from raw text that may contain Markdown code fences
 * or conversational text before/after the JSON block (common in LLM responses).
 */
export function extractJsonFromLlmText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // 1. Prefer fenced ```json ... ``` or ``` ... ``` block
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    const inside = fencedMatch[1].trim();
    if (inside.startsWith('{') || inside.startsWith('[')) {
      return inside;
    }
  }

  // 2. Fallback: find outermost JSON object braces
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return trimmed;
}

function sanitizePositiveIntArray(
  raw: unknown,
  validSet?: ReadonlySet<number>
): { values: number[]; ignoredCount: number } {
  if (!Array.isArray(raw)) return { values: [], ignoredCount: 0 };
  const unique = new Set<number>();
  let ignoredCount = 0;
  for (const item of raw) {
    const n = typeof item === 'number' ? item : Number(item);
    if (!Number.isInteger(n) || n <= 0) {
      ignoredCount += 1;
      continue;
    }
    if (validSet && !validSet.has(n)) {
      ignoredCount += 1;
      continue;
    }
    unique.add(n);
  }
  return { values: Array.from(unique), ignoredCount };
}

function sanitizeSafeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Parses, validates, sanitizes, auto-wires hierarchical edges, filters planning links,
 * and optionally auto-layouts a Mind Map JSON produced by an external LLM (or exported natively).
 */
export function parseAndNormalizeMindMapImport(
  rawInput: string | Record<string, unknown>,
  options: {
    validIds?: ValidPlanningIds;
    autoLayout?: boolean;
    fallbackName?: string;
  } = {}
): MindMapImportParseResult {
  let parsed: unknown;
  if (typeof rawInput === 'string') {
    const extracted = extractJsonFromLlmText(rawInput);
    if (!extracted) {
      return { ok: false, error: 'Cole o JSON gerado pela LLM ou selecione um arquivo .json.' };
    }

    try {
      parsed = JSON.parse(extracted);
    } catch (err) {
      return {
        ok: false,
        error: `JSON inválido: ${err instanceof Error ? err.message : 'verifique a formatação.'}`,
      };
    }
  } else {
    parsed = rawInput;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'O JSON precisa ser um objeto contendo a lista "nodes".' };
  }

  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.nodes) || obj.nodes.length === 0) {
    return { ok: false, error: 'O JSON não contém nenhum tópico em "nodes".' };
  }

  if (obj.nodes.length > 250) {
    return {
      ok: false,
      error: `O mapa excede o limite de 250 tópicos (${obj.nodes.length} recebidos). Peça à LLM um mapa mais sintético.`,
    };
  }

  const warnings: string[] = [];
  const rawName = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : options.fallbackName || 'Mapa Mental Importado';
  const name = rawName.slice(0, 140);
  const description = typeof obj.description === 'string' ? obj.description.trim().slice(0, 500) : '';
  const purpose = typeof obj.purpose === 'string' ? obj.purpose.trim().slice(0, 240) : '';

  const rawLayout = typeof obj.layoutType === 'string' ? obj.layoutType.trim() : 'bilateral';
  const layoutType: MindMapLayoutType = VALID_LAYOUT_TYPES.has(rawLayout as MindMapLayoutType)
    ? (rawLayout as MindMapLayoutType)
    : 'bilateral';

  const validIds = options.validIds;
  let ignoredInvalidLinksCount = 0;

  // First pass: normalize node IDs & properties
  const usedIds = new Set<string>();
  const idRemap = new Map<string, string>();
  const prelimNodes: { raw: Record<string, unknown>; id: string }[] = [];

  for (let i = 0; i < obj.nodes.length; i++) {
    const item = obj.nodes[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      warnings.push(`Item #${i + 1} em "nodes" foi ignorado por não ser um objeto válido.`);
      continue;
    }
    const rec = item as Record<string, unknown>;
    const rawId =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim().replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64)
        : `node-${i + 1}`;
    let uniqueId = rawId;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${rawId}-${suffix++}`;
    }
    if (uniqueId !== rawId && typeof rec.id === 'string') {
      warnings.push(`ID duplicado "${rec.id}" renomeado automaticamente para "${uniqueId}".`);
    }
    usedIds.add(uniqueId);
    if (typeof rec.id === 'string' && !idRemap.has(rec.id.trim())) {
      idRemap.set(rec.id.trim(), uniqueId);
    }
    prelimNodes.push({ raw: rec, id: uniqueId });
  }

  if (prelimNodes.length === 0) {
    return { ok: false, error: 'Nenhum tópico válido encontrado em "nodes".' };
  }

  const allNodesHaveCoords = prelimNodes.every(
    ({ raw }) => typeof raw.x === 'number' && Number.isFinite(raw.x) && typeof raw.y === 'number' && Number.isFinite(raw.y)
  );

  const normalizedNodes: MindMapNode[] = [];
  for (let i = 0; i < prelimNodes.length; i++) {
    const { raw, id } = prelimNodes[i];

    const label =
      typeof raw.label === 'string' && raw.label.trim()
        ? raw.label.trim().slice(0, 180)
        : `Tópico ${i + 1}`;
    const nodeDesc = typeof raw.description === 'string' ? raw.description.trim().slice(0, 1000) : '';

    const rawCat = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
    const category: MindMapNodeCategory = VALID_CATEGORIES.has(rawCat as MindMapNodeCategory)
      ? (rawCat as MindMapNodeCategory)
      : i === 0 && !raw.parentId
        ? 'root'
        : 'custom';

    const rawPersp = typeof raw.perspective === 'string' ? raw.perspective.trim().toLowerCase() : '';
    const perspective: BscPerspectiveKey | null = VALID_PERSPECTIVES.has(rawPersp as BscPerspectiveKey)
      ? (rawPersp as BscPerspectiveKey)
      : null;

    const rawClass = typeof raw.classification === 'string' ? raw.classification.trim().toLowerCase() : '';
    const classification: MindMapNodeClassification | null = VALID_CLASSIFICATIONS.has(
      rawClass as MindMapNodeClassification
    )
      ? (rawClass as MindMapNodeClassification)
      : null;

    const rawColor = typeof raw.color === 'string' ? raw.color.trim() : '';
    const color = HEX_COLOR_RE.test(rawColor)
      ? rawColor
      : perspective && category === 'perspective'
        ? DEFAULT_COLOR_BY_PERSPECTIVE[perspective]
        : DEFAULT_COLOR_BY_CATEGORY[category];

    const rawIcon = typeof raw.icon === 'string' ? raw.icon.trim().toLowerCase() : '';
    const icon = VALID_ICONS.has(rawIcon)
      ? rawIcon
      : perspective && category === 'perspective'
        ? DEFAULT_ICON_BY_PERSPECTIVE[perspective]
        : DEFAULT_ICON_BY_CATEGORY[category];

    const rawShape = typeof raw.shape === 'string' ? raw.shape.trim().toLowerCase() : '';
    const shape: MindMapNodeShape = VALID_SHAPES.has(rawShape as MindMapNodeShape)
      ? (rawShape as MindMapNodeShape)
      : 'rounded';

    const rawSize = typeof raw.size === 'string' ? raw.size.trim().toLowerCase() : '';
    const size: 'sm' | 'md' | 'lg' = VALID_SIZES.has(rawSize as 'sm' | 'md' | 'lg')
      ? (rawSize as 'sm' | 'md' | 'lg')
      : category === 'root'
        ? 'lg'
        : 'md';

    const rawPriority = typeof raw.priority === 'string' ? raw.priority.trim().toLowerCase() : '';
    const priority = VALID_PRIORITIES.has(rawPriority as 'critica' | 'alta' | 'media' | 'baixa')
      ? (rawPriority as 'critica' | 'alta' | 'media' | 'baixa')
      : null;

    const rawStatus = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : '';
    const status = VALID_STATUSES.has(rawStatus as 'rascunho' | 'em_analise' | 'prioritario' | 'concluido')
      ? (rawStatus as 'rascunho' | 'em_analise' | 'prioritario' | 'concluido')
      : null;

    const rawParent = typeof raw.parentId === 'string' && raw.parentId.trim() ? raw.parentId.trim() : null;
    const mappedParent = rawParent ? idRemap.get(rawParent) ?? (usedIds.has(rawParent) ? rawParent : null) : null;
    if (rawParent && !mappedParent) {
      warnings.push(`Nó "${label}" apontava para parentId inexistente ("${rawParent}") e foi reposicionado.`);
    }

    const tags = Array.isArray(raw.tags)
      ? raw.tags
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 40))
          .slice(0, 10)
      : [];

    const links = Array.isArray(raw.links)
      ? raw.links
          .map((lk, idx) => {
            if (!lk || typeof lk !== 'object') return null;
            const lrec = lk as Record<string, unknown>;
            const safeUrl = typeof lrec.url === 'string' ? sanitizeSafeUrl(lrec.url) : null;
            if (!safeUrl) return null;
            return {
              id: typeof lrec.id === 'string' && lrec.id.trim() ? lrec.id.trim() : `link-${id}-${idx}`,
              label:
                typeof lrec.label === 'string' && lrec.label.trim()
                  ? lrec.label.trim().slice(0, 80)
                  : safeUrl,
              url: safeUrl,
            };
          })
          .filter((x): x is { id: string; label: string; url: string } => Boolean(x))
      : undefined;

    // Planning entity links (strictly validated against company IDs when provided)
    const objLinks = sanitizePositiveIntArray(raw.objectiveIds, validIds?.objectiveIds);
    const indLinks = sanitizePositiveIntArray(raw.linkedIndicatorIds, validIds?.indicatorIds);
    const goalLinks = sanitizePositiveIntArray(raw.linkedGoalIds, validIds?.goalIds);
    const actLinks = sanitizePositiveIntArray(raw.linkedActionIds, validIds?.actionIds);
    ignoredInvalidLinksCount +=
      objLinks.ignoredCount + indLinks.ignoredCount + goalLinks.ignoredCount + actLinks.ignoredCount;

    let diagnosticId: number | null = null;
    if (raw.diagnosticId !== undefined && raw.diagnosticId !== null && raw.diagnosticId !== '') {
      const diagNum = Number(raw.diagnosticId);
      if (
        Number.isInteger(diagNum) &&
        diagNum > 0 &&
        (!validIds?.diagnosticIds || validIds.diagnosticIds.has(diagNum))
      ) {
        diagnosticId = diagNum;
      } else {
        ignoredInvalidLinksCount += 1;
      }
    }

    const x = typeof raw.x === 'number' && Number.isFinite(raw.x) ? raw.x : 0;
    const y = typeof raw.y === 'number' && Number.isFinite(raw.y) ? raw.y : 0;

    normalizedNodes.push({
      id,
      label,
      description: nodeDesc,
      category,
      classification,
      perspective,
      color,
      bgColor: typeof raw.bgColor === 'string' && HEX_COLOR_RE.test(raw.bgColor.trim()) ? raw.bgColor.trim() : undefined,
      textColor:
        typeof raw.textColor === 'string' && HEX_COLOR_RE.test(raw.textColor.trim()) ? raw.textColor.trim() : undefined,
      shape,
      size,
      icon,
      emoji: typeof raw.emoji === 'string' ? raw.emoji.trim().slice(0, 8) : undefined,
      tags: tags.length > 0 ? tags : undefined,
      priority,
      status,
      ownerName: typeof raw.ownerName === 'string' ? raw.ownerName.trim().slice(0, 80) : undefined,
      dueDate:
        typeof raw.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate.trim())
          ? raw.dueDate.trim()
          : undefined,
      notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 2000) : undefined,
      evidences: typeof raw.evidences === 'string' ? raw.evidences.trim().slice(0, 1000) : undefined,
      links,
      isNote: Boolean(raw.isNote || shape === 'note'),
      x,
      y,
      collapsed: Boolean(raw.collapsed),
      parentId: mappedParent === id ? null : mappedParent,
      diagnosticId,
      objectiveIds: objLinks.values.length > 0 ? objLinks.values : undefined,
      linkedIndicatorIds: indLinks.values.length > 0 ? indLinks.values : undefined,
      linkedGoalIds: goalLinks.values.length > 0 ? goalLinks.values : undefined,
      linkedActionIds: actLinks.values.length > 0 ? actLinks.values : undefined,
    });
  }

  // Ensure a primary root node exists and break any accidental parent cycles
  let primaryRoot = normalizedNodes.find((n) => n.category === 'root' && !n.parentId);
  if (!primaryRoot) {
    primaryRoot = normalizedNodes.find((n) => !n.parentId && !n.isNote) || normalizedNodes[0];
    primaryRoot.category = 'root';
    primaryRoot.parentId = null;
  }

  for (const node of normalizedNodes) {
    if (node.id === primaryRoot.id) continue;
    if (node.parentId && wouldCreateCycle(normalizedNodes, node.id, node.parentId)) {
      warnings.push(`Ciclo detectado no nó "${node.label}"; reconectado ao nó central.`);
      node.parentId = primaryRoot.id;
    } else if (!node.parentId && !node.isNote && node.category !== 'root') {
      // Orphan non-root node: attach cleanly under primary root so the visual graph stays cohesive
      node.parentId = primaryRoot.id;
    }
  }

  // Build edges: preserve explicit valid edges + synthesize missing parent -> child edges
  const normalizedEdges: MindMapEdge[] = [];
  const edgeKeys = new Set<string>();

  if (Array.isArray(obj.edges)) {
    const rawEdges = obj.edges.slice(0, 500);
    for (let i = 0; i < rawEdges.length; i++) {
      const item = rawEdges[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const rawSrc = typeof rec.source === 'string' ? rec.source.trim() : '';
      const rawTgt = typeof rec.target === 'string' ? rec.target.trim() : '';
      const source = idRemap.get(rawSrc) ?? (usedIds.has(rawSrc) ? rawSrc : '');
      const target = idRemap.get(rawTgt) ?? (usedIds.has(rawTgt) ? rawTgt : '');
      if (!source || !target || source === target) continue;

      const isCrossLink = Boolean(rec.isCrossLink);
      const dedupeKey = `${source}->${target}:${isCrossLink ? 'cross' : 'tree'}`;
      if (edgeKeys.has(dedupeKey)) continue;
      edgeKeys.add(dedupeKey);

      const rawStyle = typeof rec.edgeStyle === 'string' ? rec.edgeStyle.trim().toLowerCase() : '';
      const edgeStyle = VALID_EDGE_STYLES.has(rawStyle as 'bezier' | 'straight' | 'step')
        ? (rawStyle as 'bezier' | 'straight' | 'step')
        : layoutType === 'org' || layoutType === 'tree'
          ? 'step'
          : 'bezier';

      normalizedEdges.push({
        id:
          typeof rec.id === 'string' && rec.id.trim()
            ? rec.id.trim().slice(0, 80)
            : `e-${source}-${target}-${i + 1}`,
        source,
        target,
        label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim().slice(0, 80) : undefined,
        color:
          typeof rec.color === 'string' && HEX_COLOR_RE.test(rec.color.trim())
            ? rec.color.trim()
            : undefined,
        strokeWidth:
          typeof rec.strokeWidth === 'number' && rec.strokeWidth >= 1 && rec.strokeWidth <= 6
            ? rec.strokeWidth
            : undefined,
        edgeStyle,
        dashed: typeof rec.dashed === 'boolean' ? rec.dashed : isCrossLink ? true : undefined,
        isCrossLink,
      });
    }
  }

  for (const node of normalizedNodes) {
    if (!node.parentId) continue;
    const treeKey = `${node.parentId}->${node.id}:tree`;
    if (!edgeKeys.has(treeKey)) {
      edgeKeys.add(treeKey);
      normalizedEdges.push({
        id: `e-${node.parentId}-${node.id}`,
        source: node.parentId,
        target: node.id,
        edgeStyle: layoutType === 'org' || layoutType === 'tree' ? 'step' : 'bezier',
        isCrossLink: false,
      });
    }
  }

  // Apply deterministic non-overlapping layout whenever coords are missing OR autoLayout is requested
  const shouldApplyLayout =
    options.autoLayout !== false && (!allNodesHaveCoords || options.autoLayout === true) && layoutType !== 'free';

  const finalGraph = shouldApplyLayout
    ? applyMindMapLayout(normalizedNodes, normalizedEdges, layoutType)
    : { nodes: normalizedNodes, edges: normalizedEdges };

  if (ignoredInvalidLinksCount > 0) {
    warnings.push(
      `${ignoredInvalidLinksCount} vínculo(s) com IDs inexistentes nesta empresa foram ignorados automaticamente.`
    );
  }

  const stats: MindMapImportStats = {
    nodeCount: finalGraph.nodes.length,
    edgeCount: finalGraph.edges.length,
    crossLinkCount: finalGraph.edges.filter((e) => e.isCrossLink).length,
    linkedObjectivesCount: finalGraph.nodes.reduce((acc, n) => acc + (n.objectiveIds?.length || 0), 0),
    linkedIndicatorsCount: finalGraph.nodes.reduce((acc, n) => acc + (n.linkedIndicatorIds?.length || 0), 0),
    linkedGoalsCount: finalGraph.nodes.reduce((acc, n) => acc + (n.linkedGoalIds?.length || 0), 0),
    linkedActionsCount: finalGraph.nodes.reduce((acc, n) => acc + (n.linkedActionIds?.length || 0), 0),
    linkedDiagnosticsCount: finalGraph.nodes.filter((n) => Boolean(n.diagnosticId)).length,
    ignoredInvalidLinksCount,
  };

  return {
    ok: true,
    map: {
      name,
      description,
      purpose,
      layoutType,
      nodes: finalGraph.nodes,
      edges: finalGraph.edges,
    },
    stats,
    warnings,
  };
}
