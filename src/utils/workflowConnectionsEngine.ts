import type {
  ActionPlan,
  AutoMeetingAgendaResult,
  Diagnostic,
  DiagnosticSuggestion,
  Goal,
  Indicator,
  Meeting,
  MonthlyEntry,
  PortfolioCompanyAlert,
  ReportMeetingBlocks,
} from '../types.ts';
import {
  computeIndicatorAnalytics,
  evaluateTargetSentiment,
} from './analyticsEngine.ts';
import {
  formatIndicatorValue,
  formatPercentBR,
  MONTHS_PT_FULL,
  MONTHS_PT_SHORT,
} from './brNumber.ts';
import { resolveUnifiedIndicatorTarget } from './goalTargetResolver.ts';

function formatDateBR(iso: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function getPreviousYearMonth(year: number, month: number): { year: number; month: number } {
  if (month <= 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month - 1 };
}

function daysBetweenIso(fromIso: string, toIso: string): number | null {
  if (!fromIso || !toIso) return null;
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

export interface PortfolioAlertCompanyInput {
  companyId: number;
  companyName: string;
  isDemo: boolean;
  year: number;
  month: number;
  todayIso: string;
  indicators: Indicator[];
  entries: MonthlyEntry[];
  goals: Goal[];
  actions: ActionPlan[];
  meetings: Meeting[];
  portalStatus: 'draft' | 'published';
  portalPublishedBlocksCount: number;
  portalHasUnpublishedChanges: boolean;
}

/**
 * Computes all 6 dynamic portfolio alerts for a single company (zero manual setup):
 * 1. Missing monthly entries for the selected period
 * 2. Indicators outside performance range (warning/critical vs unified target/range)
 * 3. Goals in "em_atraso" or "atencao"
 * 4. Overdue action plans
 * 5. Meetings scheduled within the next 7 days
 * 6. Month closed (all manual entries filled) but not yet published (or outdated) on Client Portal
 */
export function computeCompanyPortfolioAlerts(
  input: PortfolioAlertCompanyInput
): PortfolioCompanyAlert[] {
  const {
    companyId,
    companyName,
    isDemo,
    year,
    month,
    todayIso,
    indicators,
    entries,
    goals,
    actions,
    meetings,
    portalStatus,
    portalPublishedBlocksCount,
    portalHasUnpublishedChanges,
  } = input;

  const alerts: PortfolioCompanyAlert[] = [];
  const activeIndicators = indicators.filter((i) => i.status === 'ativo');
  const manualIndicators = activeIndicators.filter((i) => i.type === 'manual');

  const monthEntryMap = new Map<number, number | null>();
  for (const e of entries) {
    if (e.year === year && e.month === month) {
      monthEntryMap.set(e.indicatorId, e.value);
    }
  }

  // 1. Sem lançamentos no mês selecionado
  const missingManual = manualIndicators.filter((i) => {
    const val = monthEntryMap.get(i.id);
    return val === undefined || val === null;
  });
  const filledManualCount = manualIndicators.length - missingManual.length;

  if (manualIndicators.length > 0 && missingManual.length > 0) {
    const isTotalMissing = filledManualCount === 0;
    alerts.push({
      id: `c${companyId}-missing-entries-${year}-${month}`,
      companyId,
      companyName,
      isDemo,
      type: 'missing_entries',
      severity: isTotalMissing ? 'critical' : 'warning',
      title: isTotalMissing
        ? `Sem lançamentos em ${MONTHS_PT_SHORT[month - 1]}/${year}`
        : `${missingManual.length} lançamento(s) pendente(s) em ${MONTHS_PT_SHORT[month - 1]}`,
      detail: isTotalMissing
        ? `Nenhum dos ${manualIndicators.length} indicadores manuais foi preenchido neste mês.`
        : `Faltam ${missingManual.length} de ${manualIndicators.length} indicadores manuais no período.`,
      count: missingManual.length,
      ctaLabel: 'Lançar mês',
      targetModule: 'entries',
    });
  }

  // 2. Indicador fora da faixa de desempenho
  const outOfRangeNames: string[] = [];
  let criticalCount = 0;
  for (const ind of activeIndicators) {
    const val = monthEntryMap.get(ind.id) ?? null;
    if (val === null) continue;
    const resolvedTarget = resolveUnifiedIndicatorTarget(ind, goals, year, month);
    const effectiveTarget = resolvedTarget.value;
    if (effectiveTarget === null && ind.direction !== 'target_range') continue;
    const sentiment = evaluateTargetSentiment(
      val,
      effectiveTarget,
      ind.direction,
      ind.targetRangeMin,
      ind.targetRangeMax
    );
    if (sentiment === 'critical' || sentiment === 'warning') {
      outOfRangeNames.push(ind.name);
      if (sentiment === 'critical') criticalCount++;
    }
  }

  if (outOfRangeNames.length > 0) {
    alerts.push({
      id: `c${companyId}-out-of-range-${year}-${month}`,
      companyId,
      companyName,
      isDemo,
      type: 'indicator_out_of_range',
      severity: criticalCount > 0 ? 'critical' : 'warning',
      title: `${outOfRangeNames.length} indicador(es) fora da faixa`,
      detail:
        outOfRangeNames.slice(0, 3).join(', ') +
        (outOfRangeNames.length > 3 ? ` e +${outOfRangeNames.length - 3}` : ''),
      count: outOfRangeNames.length,
      ctaLabel: 'Ver dashboard',
      targetModule: 'dashboard',
    });
  }

  // 3. Meta em "em_atraso" ou "atencao"
  const overdueGoals = goals.filter((g) => g.status === 'em_atraso');
  const attentionGoals = goals.filter((g) => g.status === 'atencao');
  const flaggedGoalsCount = overdueGoals.length + attentionGoals.length;

  if (flaggedGoalsCount > 0) {
    const parts: string[] = [];
    if (overdueGoals.length > 0) parts.push(`${overdueGoals.length} em atraso`);
    if (attentionGoals.length > 0) parts.push(`${attentionGoals.length} em atenção`);
    alerts.push({
      id: `c${companyId}-goals-flagged`,
      companyId,
      companyName,
      isDemo,
      type: 'goal_attention_or_overdue',
      severity: overdueGoals.length > 0 ? 'critical' : 'warning',
      title: `${flaggedGoalsCount} meta(s) precisam de atenção`,
      detail: parts.join(' · '),
      count: flaggedGoalsCount,
      ctaLabel: 'Abrir metas',
      targetModule: 'goals',
    });
  }

  // 4. Plano de ação vencido
  const overdueActions = actions.filter(
    (a) =>
      a.status !== 'done' &&
      Boolean(a.dueDate) &&
      a.dueDate.slice(0, 10) < todayIso.slice(0, 10)
  );
  if (overdueActions.length > 0) {
    alerts.push({
      id: `c${companyId}-overdue-actions`,
      companyId,
      companyName,
      isDemo,
      type: 'overdue_action_plan',
      severity: 'critical',
      title: `${overdueActions.length} plano(s) de ação vencido(s)`,
      detail:
        overdueActions
          .slice(0, 2)
          .map((a) => `${a.title} (${formatDateBR(a.dueDate)})`)
          .join(' · ') +
        (overdueActions.length > 2 ? ` e +${overdueActions.length - 2}` : ''),
      count: overdueActions.length,
      ctaLabel: 'Ver planos 5W2H',
      targetModule: 'actions',
    });
  }

  // 5. Reunião prevista para os próximos 7 dias
  const upcomingWithin7d = meetings
    .map((m) => {
      const candidateDates = [m.nextMeetingDate, m.meetingDate].filter(Boolean);
      let bestDate: string | null = null;
      let bestDiff: number | null = null;
      for (const dt of candidateDates) {
        const diff = daysBetweenIso(todayIso, dt);
        if (diff !== null && diff >= 0 && diff <= 7) {
          if (bestDiff === null || diff < bestDiff) {
            bestDiff = diff;
            bestDate = dt.slice(0, 10);
          }
        }
      }
      return bestDate !== null && bestDiff !== null
        ? { meeting: m, date: bestDate, diffDays: bestDiff }
        : null;
    })
    .filter((item): item is { meeting: Meeting; date: string; diffDays: number } => item !== null)
    .sort((a, b) => a.diffDays - b.diffDays);

  if (upcomingWithin7d.length > 0) {
    const next = upcomingWithin7d[0];
    const whenText =
      next.diffDays === 0
        ? 'hoje'
        : next.diffDays === 1
          ? 'amanhã'
          : `em ${next.diffDays} dias (${formatDateBR(next.date)})`;
    alerts.push({
      id: `c${companyId}-meeting-7d-${next.date}`,
      companyId,
      companyName,
      isDemo,
      type: 'upcoming_meeting_7d',
      severity: 'info',
      title: `Reunião prevista ${whenText}`,
      detail: next.meeting.title,
      count: upcomingWithin7d.length,
      ctaLabel: 'Preparar reunião',
      targetModule: 'meetings',
    });
  }

  // 6. Mês fechado mas NÃO publicado no Portal do Cliente
  const isMonthClosed = manualIndicators.length > 0 && missingManual.length === 0;
  const needsPortalPublish =
    portalStatus !== 'published' ||
    portalPublishedBlocksCount === 0 ||
    portalHasUnpublishedChanges;

  if (isMonthClosed && needsPortalPublish) {
    alerts.push({
      id: `c${companyId}-portal-unpublished-${year}-${month}`,
      companyId,
      companyName,
      isDemo,
      type: 'closed_month_unpublished',
      severity: 'warning',
      title: `${MONTHS_PT_SHORT[month - 1]}/${year} fechado, mas não publicado no Portal`,
      detail:
        portalStatus !== 'published' || portalPublishedBlocksCount === 0
          ? 'Todos os lançamentos do mês estão completos. Publique o painel para o cliente acompanhar.'
          : 'Existem alterações em rascunho ainda não publicadas no Portal do Cliente.',
      count: 1,
      ctaLabel: 'Publicar no portal',
      targetModule: 'dashboard',
      targetDashboardTab: 'client_portal',
    });
  }

  return alerts;
}

/**
 * Splits multi-line / bulleted / numbered decisions or pending items into individual actionable lines.
 */
export function parseMeetingDecisionItems(rawText: string): string[] {
  if (!rawText || !rawText.trim()) return [];
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const cleaned: string[] = [];
  for (const line of rawLines) {
    // Ignore purely structural section headers like "PENDÊNCIAS:" or "---"
    if (/^[-–—=]{3,}$/.test(line)) continue;
    if (/^[A-ZÀ-Ú0-9\s/]+:$/.test(line) && line.length < 48) continue;

    // Strip leading bullets / numbering like "- ", "• ", "* ", "1. ", "1) ", "[ ] "
    const stripped = line
      .replace(/^(\[[ xX]?\]\s*|[-•*–—]\s*|\d+[.)]\s*)/, '')
      .trim();

    if (stripped.length >= 3) {
      cleaned.push(stripped);
    }
  }
  return cleaned;
}

export interface AutoMeetingAgendaInput {
  companyName: string;
  year: number;
  month: number;
  todayIso: string;
  indicators: Indicator[];
  entries: MonthlyEntry[];
  goals: Goal[];
  actions: ActionPlan[];
  previousMeeting: Meeting | null;
}

/**
 * Generates an editable pre-filled meeting agenda based on live period data:
 * - Indicators with largest MoM variation vs previous month
 * - Goals in "atencao" or "em_atraso"
 * - Overdue action plans or due within the next 14 days
 * - Pending items / decisions from the previous meeting
 */
export function buildAutoMeetingAgenda(
  input: AutoMeetingAgendaInput
): AutoMeetingAgendaResult {
  const {
    companyName,
    year,
    month,
    todayIso,
    indicators,
    entries,
    goals,
    actions,
    previousMeeting,
  } = input;

  const monthFull = MONTHS_PT_FULL[month - 1] || String(month);
  const monthShort = MONTHS_PT_SHORT[month - 1] || String(month);
  const suggestedTitle = `Acompanhamento Mensal — ${monthFull}/${year}`;

  const activeIndicators = indicators.filter((i) => i.status === 'ativo');

  // 1. Top varying indicators vs previous month
  const varying = activeIndicators
    .map((ind) => {
      const analytics = computeIndicatorAnalytics(ind, entries, indicators, year, month);
      return { ind, analytics };
    })
    .filter(
      ({ analytics }) =>
        analytics.currentValue !== null &&
        analytics.momPercent !== null &&
        Math.abs(analytics.momPercent) >= 1
    )
    .sort(
      (a, b) =>
        Math.abs(b.analytics.momPercent ?? 0) - Math.abs(a.analytics.momPercent ?? 0)
    )
    .slice(0, 5);

  // 2. Goals in attention or overdue
  const attentionGoals = goals.filter(
    (g) => g.status === 'em_atraso' || g.status === 'atencao'
  );

  // 3. Overdue or upcoming (14d) action plans
  const urgentActions = actions
    .filter((a) => {
      if (a.status === 'done' || !a.dueDate) return false;
      const diff = daysBetweenIso(todayIso, a.dueDate);
      return diff !== null && diff <= 14;
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 6);

  // 4. Previous meeting pendencies / decisions
  const prevPendingLines = previousMeeting
    ? parseMeetingDecisionItems(previousMeeting.pendingItems)
    : [];
  const prevDecisionLines = previousMeeting
    ? parseMeetingDecisionItems(previousMeeting.decisions).slice(0, 3)
    : [];

  const agendaSections: string[] = [];
  const resultsLines: string[] = [];

  if (varying.length > 0) {
    agendaSections.push(
      `1. Maiores variações de indicadores (${monthShort}/${year} vs mês anterior):\n` +
        varying
          .map(({ ind, analytics }) => {
            const valStr = formatIndicatorValue(
              analytics.currentValue,
              ind.unit,
              ind.decimals,
              ind.customUnit
            );
            const pct = analytics.momPercent ?? 0;
            const sign = pct > 0 ? '+' : '';
            const line = `- ${ind.name}: ${valStr} (${sign}${formatPercentBR(pct, 1)} vs mês anterior)`;
            resultsLines.push(line);
            return line;
          })
          .join('\n')
    );
  } else {
    agendaSections.push(
      `1. Revisão geral dos indicadores de ${monthFull}/${year} (${companyName}).`
    );
  }

  if (attentionGoals.length > 0) {
    agendaSections.push(
      `2. Metas em atenção ou atraso (${attentionGoals.length}):\n` +
        attentionGoals
          .slice(0, 5)
          .map((g) => {
            const statusLabel = g.status === 'em_atraso' ? 'Em atraso' : 'Em atenção';
            const due = g.dueDate ? ` · Prazo: ${formatDateBR(g.dueDate)}` : '';
            return `- [${statusLabel}] ${g.name}${due}`;
          })
          .join('\n')
    );
  }

  if (urgentActions.length > 0) {
    agendaSections.push(
      `3. Planos de ação vencidos ou próximos do prazo (${urgentActions.length}):\n` +
        urgentActions
          .map((a) => {
            const diff = daysBetweenIso(todayIso, a.dueDate) ?? 0;
            const tag =
              diff < 0
                ? `Vencido há ${Math.abs(diff)} dia(s)`
                : diff === 0
                  ? 'Vence hoje'
                  : `Vence em ${diff} dia(s)`;
            const owner = a.who ? ` · Resp.: ${a.who}` : '';
            return `- [${tag}] ${a.title}${owner} (${a.completionPercent}%)`;
          })
          .join('\n')
    );
  }

  const carryOverPending: string[] = [];
  if (prevPendingLines.length > 0 || prevDecisionLines.length > 0) {
    const prevDate = previousMeeting ? formatDateBR(previousMeeting.meetingDate) : '';
    const blockLines: string[] = [];
    for (const p of prevPendingLines) {
      blockLines.push(`- [Pendência anterior] ${p}`);
      carryOverPending.push(`- ${p}`);
    }
    for (const dec of prevDecisionLines) {
      blockLines.push(`- [Verificar decisão] ${dec}`);
    }
    agendaSections.push(
      `4. Follow-up da reunião anterior${prevDate ? ` (${prevDate})` : ''}:\n` +
        blockLines.join('\n')
    );
  }

  return {
    suggestedTitle,
    agenda: agendaSections.join('\n\n'),
    resultsAnalyzed:
      resultsLines.length > 0
        ? `Destaques de ${monthFull}/${year}:\n${resultsLines.join('\n')}`
        : '',
    pendingItems: carryOverPending.join('\n'),
    summary: {
      varyingIndicatorsCount: varying.length,
      attentionGoalsCount: attentionGoals.length,
      urgentActionsCount: urgentActions.length,
      previousPendingCount: prevPendingLines.length + prevDecisionLines.length,
    },
  };
}

/**
 * Generates an executive report draft from a consulting meeting without retyping.
 */
export function buildReportDraftFromMeeting(params: {
  meeting: Meeting;
  linkedActions: ActionPlan[];
  companyName: string;
  year: number;
  month: number;
}): {
  title: string;
  reportType: 'reuniao';
  observations: string;
  consultantConclusion: string;
  meetingBlocks: ReportMeetingBlocks;
} {
  const { meeting, linkedActions, companyName, year, month } = params;
  const dateBr = formatDateBR(meeting.meetingDate);
  const title = `Relatório da Reunião — ${meeting.title} (${dateBr})`;

  const obsParts: string[] = [];
  obsParts.push(
    `Síntese da reunião de acompanhamento realizada em ${dateBr} com ${companyName}${
      meeting.participants ? ` (Participantes: ${meeting.participants})` : ''
    }.`
  );
  if (meeting.resultsAnalyzed.trim()) {
    obsParts.push(`Resultados analisados:\n${meeting.resultsAnalyzed.trim()}`);
  }
  if (meeting.positives.trim()) {
    obsParts.push(`Pontos positivos:\n${meeting.positives.trim()}`);
  }
  if (meeting.problemsIdentified.trim()) {
    obsParts.push(`Pontos de atenção levantados:\n${meeting.problemsIdentified.trim()}`);
  }

  const conclusionParts: string[] = [];
  if (meeting.recommendations.trim()) {
    conclusionParts.push(meeting.recommendations.trim());
  }
  if (linkedActions.length > 0) {
    conclusionParts.push(
      `Foram vinculados ${linkedActions.length} plano(s) de ação 5W2H para acompanhamento até o próximo encontro.`
    );
  }
  if (meeting.nextMeetingDate) {
    conclusionParts.push(
      `Próximo comitê previsto para ${formatDateBR(meeting.nextMeetingDate)}.`
    );
  }

  const nextStepsBlock =
    meeting.nextSteps.trim() ||
    (linkedActions.length > 0
      ? linkedActions
          .map(
            (a) =>
              `- ${a.title}${a.who ? ` (${a.who})` : ''}${
                a.dueDate ? ` — prazo ${formatDateBR(a.dueDate)}` : ''
              }`
          )
          .join('\n')
      : '');

  return {
    title,
    reportType: 'reuniao',
    observations: obsParts.join('\n\n'),
    consultantConclusion:
      conclusionParts.join('\n\n') ||
      `Acompanhamento referente a ${MONTHS_PT_FULL[month - 1]}/${year} registrado e pronto para validação.`,
    meetingBlocks: {
      meetingDate: meeting.meetingDate,
      meetingTitle: meeting.title,
      participants: meeting.participants,
      agenda: meeting.agenda,
      decisions: meeting.decisions,
      pendingItems: meeting.pendingItems,
      nextSteps: nextStepsBlock,
      nextMeetingDate: meeting.nextMeetingDate,
    },
  };
}

/**
 * Detects indicators that stayed outside their performance band (warning or critical)
 * for 2 consecutive months (selected month AND immediately preceding month) and do NOT
 * already have an open/in-progress diagnostic linked to that indicator.
 * Always returns SUGGESTIONS — never auto-creates records.
 */
export function detectTwoConsecutiveOutOfRangeIndicators(params: {
  year: number;
  month: number;
  indicators: Indicator[];
  entries: MonthlyEntry[];
  goals: Goal[];
  existingDiagnostics: Diagnostic[];
}): DiagnosticSuggestion[] {
  const { year, month, indicators, entries, goals, existingDiagnostics } = params;
  const prev = getPreviousYearMonth(year, month);

  const activeDiagIndicatorIds = new Set<number>();
  const activeDiagTitlesLower = new Set<string>();
  for (const d of existingDiagnostics) {
    if (d.status === 'resolvido') continue;
    if (d.indicatorId) activeDiagIndicatorIds.add(d.indicatorId);
    activeDiagTitlesLower.add(d.title.toLowerCase());
  }

  const entryLookup = new Map<string, number | null>();
  for (const e of entries) {
    entryLookup.set(`${e.indicatorId}:${e.year}-${e.month}`, e.value);
  }

  const suggestions: DiagnosticSuggestion[] = [];

  for (const ind of indicators) {
    if (ind.status !== 'ativo') continue;
    if (activeDiagIndicatorIds.has(ind.id)) continue;

    // Avoid duplicate suggestion if consultant already created a diagnostic mentioning this indicator's exact name
    const nameLower = ind.name.toLowerCase();
    if (
      Array.from(activeDiagTitlesLower).some(
        (t) => t.includes(nameLower) && (t.includes('fora da faixa') || t.includes('queda') || t.includes('desvio'))
      )
    ) {
      continue;
    }

    const valPrev = entryLookup.get(`${ind.id}:${prev.year}-${prev.month}`) ?? null;
    const valCurr = entryLookup.get(`${ind.id}:${year}-${month}`) ?? null;
    if (valPrev === null || valCurr === null) continue;

    const targetPrev = resolveUnifiedIndicatorTarget(ind, goals, prev.year, prev.month);
    const targetCurr = resolveUnifiedIndicatorTarget(ind, goals, year, month);

    if (
      (targetPrev.value === null && ind.direction !== 'target_range') ||
      (targetCurr.value === null && ind.direction !== 'target_range')
    ) {
      continue;
    }

    const sentPrev = evaluateTargetSentiment(
      valPrev,
      targetPrev.value,
      ind.direction,
      ind.targetRangeMin,
      ind.targetRangeMax
    );
    const sentCurr = evaluateTargetSentiment(
      valCurr,
      targetCurr.value,
      ind.direction,
      ind.targetRangeMin,
      ind.targetRangeMax
    );

    const isOutPrev = sentPrev === 'critical' || sentPrev === 'warning';
    const isOutCurr = sentCurr === 'critical' || sentCurr === 'warning';

    if (!isOutPrev || !isOutCurr) continue;

    const formatTarget = (tVal: number | null) => {
      if (ind.direction === 'target_range' && ind.targetRangeMin !== null && ind.targetRangeMax !== null) {
        return `${formatIndicatorValue(ind.targetRangeMin, ind.unit, ind.decimals, ind.customUnit)} a ${formatIndicatorValue(ind.targetRangeMax, ind.unit, ind.decimals, ind.customUnit)}`;
      }
      return tVal !== null
        ? formatIndicatorValue(tVal, ind.unit, ind.decimals, ind.customUnit)
        : '—';
    };

    const prevLabel = `${MONTHS_PT_SHORT[prev.month - 1]}/${prev.year}`;
    const currLabel = `${MONTHS_PT_SHORT[month - 1]}/${year}`;
    const prevValFmt = formatIndicatorValue(valPrev, ind.unit, ind.decimals, ind.customUnit);
    const currValFmt = formatIndicatorValue(valCurr, ind.unit, ind.decimals, ind.customUnit);
    const currTargetFmt = formatTarget(targetCurr.value);
    const prevTargetFmt = formatTarget(targetPrev.value);

    const isSevere = sentCurr === 'critical' && sentPrev === 'critical';

    suggestions.push({
      indicatorId: ind.id,
      indicatorCode: ind.code,
      indicatorName: ind.name,
      category: ind.category,
      perspective: ind.perspective,
      unit: ind.unit,
      customUnit: ind.customUnit,
      decimals: ind.decimals,
      direction: ind.direction,
      monthsOutOfRange: [
        {
          year: prev.year,
          month: prev.month,
          label: prevLabel,
          value: valPrev,
          targetLabel: prevTargetFmt,
          sentiment: sentPrev,
        },
        {
          year,
          month,
          label: currLabel,
          value: valCurr,
          targetLabel: currTargetFmt,
          sentiment: sentCurr,
        },
      ],
      suggestedDiagnostic: {
        title: `Desvio recorrente em ${ind.name} (2 meses fora da faixa)`,
        description: `O indicador ${ind.name} permaneceu fora da faixa esperada por dois meses consecutivos: ${prevLabel} (${prevValFmt} vs meta ${prevTargetFmt}) e ${currLabel} (${currValFmt} vs meta ${currTargetFmt}).`,
        kind: 'problema',
        area: ind.department || ind.category || 'Financeiro',
        perspective: ind.perspective || 'financeira',
        cause: `Investigar causas operacionais/comerciais que mantiveram ${ind.name} fora da meta nos últimos 2 meses.`,
        evidences: `${prevLabel}: ${prevValFmt} (meta ${prevTargetFmt}) | ${currLabel}: ${currValFmt} (meta ${currTargetFmt})`,
        priority: isSevere ? 'critica' : 'alta',
        gravity: isSevere ? 5 : 4,
        urgency: isSevere ? 5 : 4,
        impact: 4,
        indicatorId: ind.id,
      },
    });
  }

  return suggestions;
}

/**
 * Evaluates directional progress of an indicator linked to an Action Plan
 * from its baseline (start of action) to its current value.
 */
export function evaluateActionIndicatorImpact(params: {
  direction: Indicator['direction'];
  baselineValue: number | null;
  currentValue: number | null;
}): {
  delta: number | null;
  deltaPercent: number | null;
  trend: 'improved' | 'worsened' | 'stable' | 'no_data';
} {
  const { direction, baselineValue, currentValue } = params;
  if (baselineValue === null || currentValue === null) {
    return { delta: null, deltaPercent: null, trend: 'no_data' };
  }
  const delta = currentValue - baselineValue;
  const deltaPercent =
    baselineValue !== 0 ? (delta / Math.abs(baselineValue)) * 100 : null;

  if (Math.abs(delta) < 1e-9) {
    return { delta: 0, deltaPercent: 0, trend: 'stable' };
  }

  if (direction === 'lower_better') {
    return {
      delta,
      deltaPercent,
      trend: delta < 0 ? 'improved' : 'worsened',
    };
  }
  if (direction === 'higher_better') {
    return {
      delta,
      deltaPercent,
      trend: delta > 0 ? 'improved' : 'worsened',
    };
  }
  return { delta, deltaPercent, trend: 'stable' };
}
