import type {
  ActionPlan,
  ActionStatus,
  ClientDashboardBlock,
  ClientMonthlyNoteContent,
  ClientSemaphoreStatus,
  Goal,
  Indicator,
  MonthlyEntry,
  ResolvedClientPortalBlock,
  UserProfile,
} from '../types';
import {
  calculateGoalProgress,
  computeIndicatorAnalytics,
  evaluateTargetSentiment,
} from './analyticsEngine.ts';
import { formatPeriodKey, resolveUnifiedIndicatorTarget } from './goalTargetResolver.ts';
import { MONTHS_PT_SHORT } from './brNumber.ts';

export const FRIENDLY_INDICATOR_DEFAULTS: Record<
  string,
  { friendlyName: string; shortExplanation: string }
> = {
  FATURAMENTO_BRUTO: {
    friendlyName: 'Total vendido no mês',
    shortExplanation: 'Soma de todas as vendas e serviços faturados antes de impostos e descontos.',
  },
  RECEITA_LIQUIDA: {
    friendlyName: 'Receita que entra na empresa',
    shortExplanation: 'Valor das vendas depois de descontar impostos sobre vendas e devoluções.',
  },
  LUCRO_BRUTO: {
    friendlyName: 'Sobra após custo das vendas',
    shortExplanation: 'O que resta do faturamento depois de pagar o custo direto do produto ou serviço.',
  },
  MARGEM_BRUTA: {
    friendlyName: 'Percentual de sobra bruta',
    shortExplanation: 'De cada R$ 100 vendidos, quanto sobra após pagar os custos diretos.',
  },
  MARGEM_CONTRIBUICAO: {
    friendlyName: 'Margem de contribuição',
    shortExplanation: 'Dinheiro que sobra das vendas para pagar as despesas fixas e gerar lucro.',
  },
  MARGEM_CONTRIBUICAO_PCT: {
    friendlyName: 'Percentual de contribuição',
    shortExplanation: 'Percentual de cada venda disponível para cobrir a estrutura fixa da empresa.',
  },
  EBITDA: {
    friendlyName: 'Geração de caixa operacional',
    shortExplanation: 'Resultado gerado pela operação da empresa antes de juros, impostos e depreciação.',
  },
  MARGEM_EBITDA: {
    friendlyName: 'Eficiência operacional (%)',
    shortExplanation: 'Percentual da receita que se transforma em geração de caixa da operação.',
  },
  LUCRO_LIQUIDO: {
    friendlyName: 'Quanto sobrou no mês',
    shortExplanation: 'O que realmente fica no bolso da empresa depois de pagar todas as contas e impostos.',
  },
  MARGEM_LIQUIDA: {
    friendlyName: 'Lucro líquido em %',
    shortExplanation: 'De cada R$ 100 vendidos, quanto virou lucro final da empresa.',
  },
  CMV_PCT: {
    friendlyName: 'Peso do custo das mercadorias',
    shortExplanation: 'Percentual da receita gasto na compra ou produção do que foi vendido.',
  },
  INADIMPLENCIA: {
    friendlyName: 'Atrasos de recebimento',
    shortExplanation: 'Percentual das vendas que ainda não foram pagas no prazo combinado.',
  },
  TICKET_MEDIO: {
    friendlyName: 'Valor médio por venda',
    shortExplanation: 'Quanto cada cliente gasta em média por compra ou contrato.',
  },
};

export const ACTION_STATUS_LABELS_CLIENT: Record<ActionStatus, string> = {
  backlog: 'Planejada',
  todo: 'A fazer',
  in_progress: 'Em andamento',
  waiting: 'Aguardando',
  done: 'Concluída',
};

export function normalizeBlocksOrder(blocks: ClientDashboardBlock[]): ClientDashboardBlock[] {
  return [...blocks]
    .sort((a, b) => a.order - b.order)
    .map((block, index) => ({ ...block, order: index }));
}

export function reorderClientBlocks(
  blocks: ClientDashboardBlock[],
  sourceId: string,
  targetId: string
): ClientDashboardBlock[] {
  if (sourceId === targetId) return normalizeBlocksOrder(blocks);
  const ordered = normalizeBlocksOrder(blocks);
  const fromIdx = ordered.findIndex((b) => b.id === sourceId);
  const toIdx = ordered.findIndex((b) => b.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return ordered;

  const next = [...ordered];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next.map((b, idx) => ({ ...b, order: idx }));
}

export function moveClientBlock(
  blocks: ClientDashboardBlock[],
  blockId: string,
  direction: 'up' | 'down'
): ClientDashboardBlock[] {
  const ordered = normalizeBlocksOrder(blocks);
  const idx = ordered.findIndex((b) => b.id === blockId);
  if (idx === -1) return ordered;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= ordered.length) return ordered;
  const next = [...ordered];
  [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
  return next.map((b, i) => ({ ...b, order: i }));
}

export function hasDraftDiffFromPublished(
  draftBlocks: ClientDashboardBlock[],
  publishedBlocks: ClientDashboardBlock[],
  status: 'draft' | 'published'
): boolean {
  if (status !== 'published') return draftBlocks.length > 0;
  return (
    JSON.stringify(normalizeBlocksOrder(draftBlocks)) !==
    JSON.stringify(normalizeBlocksOrder(publishedBlocks))
  );
}

export function getDefaultFriendlyIndicatorMeta(indicator: Pick<Indicator, 'code' | 'name' | 'description'>): {
  friendlyName: string;
  shortExplanation: string;
} {
  const preset = FRIENDLY_INDICATOR_DEFAULTS[indicator.code.toUpperCase()];
  if (preset) return preset;
  return {
    friendlyName: indicator.name,
    shortExplanation: indicator.description || `Acompanhamento mensal de ${indicator.name}.`,
  };
}

/**
 * Generates a balanced starter Client Dashboard layout from existing company data.
 */
export function buildSuggestedClientBlocks(
  indicators: Indicator[],
  goals: Goal[],
  actions: ActionPlan[],
  year: number,
  month: number
): ClientDashboardBlock[] {
  const blocks: ClientDashboardBlock[] = [];
  let order = 0;

  const preferredCodes = [
    'FATURAMENTO_BRUTO',
    'LUCRO_LIQUIDO',
    'MARGEM_LIQUIDA',
    'EBITDA',
    'MARGEM_BRUTA',
    'RECEITA_LIQUIDA',
  ];

  const pickedIndicators: Indicator[] = [];
  for (const code of preferredCodes) {
    const found = indicators.find(
      (i) => i.code.toUpperCase() === code && i.status !== 'inativo'
    );
    if (found && pickedIndicators.length < 3) {
      pickedIndicators.push(found);
    }
  }
  for (const ind of indicators) {
    if (pickedIndicators.length >= 3) break;
    if (ind.status !== 'inativo' && !pickedIndicators.some((p) => p.id === ind.id)) {
      pickedIndicators.push(ind);
    }
  }

  for (const ind of pickedIndicators) {
    const meta = getDefaultFriendlyIndicatorMeta(ind);
    blocks.push({
      id: `kpi-${ind.id}-${order}`,
      type: 'kpi_card',
      order: order++,
      indicatorId: ind.id,
      friendlyName: meta.friendlyName,
      shortExplanation: meta.shortExplanation,
    });
  }

  if (pickedIndicators[0]) {
    const primary = pickedIndicators[0];
    const meta = getDefaultFriendlyIndicatorMeta(primary);
    blocks.push({
      id: `evo-${primary.id}-${order}`,
      type: 'evolution_chart',
      order: order++,
      indicatorId: primary.id,
      friendlyName: `Evolução: ${meta.friendlyName}`,
      shortExplanation: meta.shortExplanation,
    });
  }

  const activeGoals = goals.slice(0, 4);
  if (activeGoals.length > 0) {
    blocks.push({
      id: `goals-${order}`,
      type: 'goals_vs_realized',
      order: order++,
      friendlyName: 'Acompanhamento de Metas',
      goalIds: activeGoals.map((g) => g.id),
    });
  }

  const openActions = actions.filter((a) => a.status !== 'done').slice(0, 5);
  if (openActions.length > 0) {
    blocks.push({
      id: `actions-${order}`,
      type: 'action_plans',
      order: order++,
      friendlyName: 'Próximas ações combinadas',
      actionPlanIds: openActions.map((a) => a.id),
    });
  }

  const periodKey = formatPeriodKey(year, month);
  blocks.push({
    id: `note-${order}`,
    type: 'consultant_note',
    order: order++,
    friendlyName: 'Recado do consultor',
    monthlyNotes: {
      [periodKey]: {
        title: 'Resumo executivo do mês',
        happened: '',
        why: '',
        nextStep: '',
      },
    },
  });

  return blocks;
}

function mapSentimentToSemaphore(
  sentiment: 'positive' | 'warning' | 'critical' | 'neutral',
  hasTarget: boolean
): { semaphore: ClientSemaphoreStatus; label: string } {
  if (!hasTarget) return { semaphore: 'neutral', label: 'Sem meta definida' };
  if (sentiment === 'positive') return { semaphore: 'good', label: 'Dentro da meta' };
  if (sentiment === 'warning') return { semaphore: 'warning', label: 'Em atenção' };
  if (sentiment === 'critical') return { semaphore: 'bad', label: 'Abaixo da meta' };
  return { semaphore: 'neutral', label: 'Sem dados no mês' };
}

function resolveLast12Months(year: number, month: number): { year: number; month: number }[] {
  const result: { year: number; month: number }[] = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    result.push({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 });
  }
  return result;
}

function resolveMonthlyNote(
  block: ClientDashboardBlock,
  year: number,
  month: number
): { content: ClientMonthlyNoteContent; isFromRequestedPeriod: boolean; periodKey: string } {
  const requestedKey = formatPeriodKey(year, month);
  const notesMap = block.monthlyNotes || {};
  const exact = notesMap[requestedKey];
  if (exact && (exact.happened || exact.why || exact.nextStep || exact.title)) {
    return { content: exact, isFromRequestedPeriod: true, periodKey: requestedKey };
  }

  // Fallback to most recent note on or before requested period
  const priorKeys = Object.keys(notesMap)
    .filter((k) => {
      const n = notesMap[k];
      return k <= requestedKey && n && (n.happened || n.why || n.nextStep);
    })
    .sort()
    .reverse();

  if (priorKeys.length > 0) {
    const key = priorKeys[0];
    return { content: notesMap[key], isFromRequestedPeriod: false, periodKey: key };
  }

  if (
    block.defaultNote &&
    (block.defaultNote.happened || block.defaultNote.why || block.defaultNote.nextStep)
  ) {
    return { content: block.defaultNote, isFromRequestedPeriod: false, periodKey: requestedKey };
  }

  return {
    content: {
      title: block.friendlyName || 'Recado do consultor',
      happened: '',
      why: '',
      nextStep: '',
    },
    isFromRequestedPeriod: true,
    periodKey: requestedKey,
  };
}

/**
 * Pure server-side projection of published/draft client blocks into strictly scoped,
 * read-only Client Portal data. Never leaks unselected indicators, goals, or actions.
 */
export function resolveClientPortalBlocks(params: {
  blocks: ClientDashboardBlock[];
  indicators: Indicator[];
  entries: MonthlyEntry[];
  goals: Goal[];
  actions: ActionPlan[];
  year: number;
  month: number;
}): ResolvedClientPortalBlock[] {
  const { blocks, indicators, entries, goals, actions, year, month } = params;
  const indicatorById = new Map(indicators.map((i) => [i.id, i]));
  const goalById = new Map(goals.map((g) => [g.id, g]));
  const actionById = new Map(actions.map((a) => [a.id, a]));
  const ordered = normalizeBlocksOrder(blocks);
  const trailing12 = resolveLast12Months(year, month);

  const resolved: ResolvedClientPortalBlock[] = [];

  for (const block of ordered) {
    if (block.type === 'kpi_card') {
      if (!block.indicatorId) continue;
      const ind = indicatorById.get(block.indicatorId);
      if (!ind) continue;
      const unified = resolveUnifiedIndicatorTarget(ind, goals, year, month);
      const analytics = computeIndicatorAnalytics(
        ind,
        entries,
        indicators,
        year,
        month,
        unified.value
      );
      const sem = mapSentimentToSemaphore(analytics.targetSentiment, unified.value !== null);
      const fallbackMeta = getDefaultFriendlyIndicatorMeta(ind);
      resolved.push({
        id: block.id,
        type: 'kpi_card',
        order: block.order,
        friendlyName: (block.friendlyName || '').trim() || fallbackMeta.friendlyName,
        technicalName: ind.name,
        shortExplanation: (block.shortExplanation || '').trim() || fallbackMeta.shortExplanation,
        unit: ind.unit,
        customUnit: ind.customUnit || '',
        direction: ind.direction,
        value: analytics.currentValue,
        previousValue: analytics.previousMonthValue,
        momPct: analytics.momPercent,
        targetValue: unified.value,
        targetAchievementPct: analytics.targetAttainmentPercent,
        semaphore: sem.semaphore,
        semaphoreLabel: sem.label,
      });
    } else if (block.type === 'evolution_chart') {
      if (!block.indicatorId) continue;
      const ind = indicatorById.get(block.indicatorId);
      if (!ind) continue;
      const currentTarget = resolveUnifiedIndicatorTarget(ind, goals, year, month).value;
      const fallbackMeta = getDefaultFriendlyIndicatorMeta(ind);
      const points = trailing12.map((slot) => {
        const slotTarget = resolveUnifiedIndicatorTarget(ind, goals, slot.year, slot.month).value;
        const slotAnalytics = computeIndicatorAnalytics(
          ind,
          entries,
          indicators,
          slot.year,
          slot.month,
          slotTarget
        );
        return {
          year: slot.year,
          month: slot.month,
          label: `${MONTHS_PT_SHORT[slot.month - 1]}/${String(slot.year).slice(-2)}`,
          value: slotAnalytics.currentValue,
          target: slotTarget,
        };
      });
      resolved.push({
        id: block.id,
        type: 'evolution_chart',
        order: block.order,
        friendlyName: (block.friendlyName || '').trim() || `Evolução — ${fallbackMeta.friendlyName}`,
        technicalName: ind.name,
        shortExplanation: (block.shortExplanation || '').trim() || fallbackMeta.shortExplanation,
        unit: ind.unit,
        customUnit: ind.customUnit || '',
        direction: ind.direction,
        targetValue: currentTarget,
        points,
      });
    } else if (block.type === 'goals_vs_realized') {
      const selectedGoalIds = block.goalIds || [];
      const items = selectedGoalIds
        .map((gid) => goalById.get(gid))
        .filter((g): g is Goal => Boolean(g))
        .map((goal) => {
          const linkedInd = goal.indicatorId ? indicatorById.get(goal.indicatorId) : undefined;
          let currentValue: number | null = goal.currentValue;
          if (linkedInd) {
            const analytics = computeIndicatorAnalytics(
              linkedInd,
              entries,
              indicators,
              year,
              month,
              goal.targetValue
            );
            if (analytics.currentValue !== null) {
              currentValue = analytics.currentValue;
            }
          }
          const periodKey = formatPeriodKey(year, month);
          const effectiveTarget =
            goal.monthlyTargets && typeof goal.monthlyTargets[periodKey] === 'number'
              ? goal.monthlyTargets[periodKey]
              : goal.targetValue;

          const progress = calculateGoalProgress({
            initialValue: goal.initialValue,
            currentValue,
            targetValue: effectiveTarget,
            rangeMin: goal.rangeMin,
            rangeMax: goal.rangeMax,
            direction: goal.direction,
          });
          const progressPct = Math.round(progress.percent);
          const sentiment = evaluateTargetSentiment(
            currentValue,
            effectiveTarget,
            goal.direction,
            goal.rangeMin,
            goal.rangeMax,
            goal.tolerancePercent
          );
          const sem = mapSentimentToSemaphore(sentiment, Number.isFinite(effectiveTarget));

          return {
            id: goal.id,
            name: goal.name,
            unit: linkedInd?.unit || 'currency',
            customUnit: linkedInd?.customUnit || '',
            currentValue,
            targetValue: effectiveTarget,
            progressPct: Math.max(0, Math.min(150, progressPct)),
            dueDate: goal.dueDate || '',
            semaphore: sem.semaphore,
            statusLabel: progressPct >= 100 ? 'Meta atingida' : sem.label,
          };
        });

      resolved.push({
        id: block.id,
        type: 'goals_vs_realized',
        order: block.order,
        title: (block.friendlyName || '').trim() || 'Metas vs Realizado',
        items,
      });
    } else if (block.type === 'action_plans') {
      const selectedIds = block.actionPlanIds || [];
      const items = selectedIds
        .map((aid) => actionById.get(aid))
        .filter((a): a is ActionPlan => Boolean(a))
        .map((action) => ({
          id: action.id,
          title: action.title,
          responsible: action.who || 'A definir',
          dueDate: action.dueDate || '',
          status: action.status,
          statusLabel: ACTION_STATUS_LABELS_CLIENT[action.status] || action.status,
          progressPct: action.completionPercent || 0,
        }));

      resolved.push({
        id: block.id,
        type: 'action_plans',
        order: block.order,
        title: (block.friendlyName || '').trim() || 'Planos de ação',
        items,
      });
    } else if (block.type === 'consultant_note') {
      const note = resolveMonthlyNote(block, year, month);
      resolved.push({
        id: block.id,
        type: 'consultant_note',
        order: block.order,
        periodKey: note.periodKey,
        title: (note.content.title || block.friendlyName || '').trim() || 'Recado do consultor',
        happened: note.content.happened || '',
        why: note.content.why || '',
        nextStep: note.content.nextStep || '',
        isFromRequestedPeriod: note.isFromRequestedPeriod,
      });
    }
  }

  return resolved;
}

/**
 * Pure RBAC route access evaluator:
 * - CLIENT users can ONLY access `/portal` (any other route redirects to `/portal`).
 * - ADMIN / CONSULTANT users can access consultant routes (and `/portal` redirects to `/dashboard`).
 */
export function evaluatePortalRoleAccess(
  role: UserProfile['role'],
  pathname: string
): { mode: 'portal' | 'consultant'; canonicalPath?: string } {
  const clean = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (role === 'CLIENT') {
    return { mode: 'portal', canonicalPath: '/portal' };
  }
  if (clean === '/portal' || clean.startsWith('/portal/')) {
    return { mode: 'consultant', canonicalPath: '/dashboard' };
  }
  return { mode: 'consultant' };
}
