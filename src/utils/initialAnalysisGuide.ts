import type {
  BusinessActivityType,
  InitialAnalysisInput,
  InitialAnalysisResult,
} from '../types';
import { formatCurrencyBR, formatPercentBR } from './brNumber';

export type GuideStepId = 'taxes' | 'margins' | 'breakeven' | 'ncg' | 'actions';

export type ActionPillar =
  | 'impostos'
  | 'margens'
  | 'ponto_equilibrio'
  | 'ncg'
  | 'governanca';

export interface SmeProfilePreset {
  activityType: BusinessActivityType;
  label: string;
  shortLabel: string;
  examples: string;
  mcBenchmarkPct: number;
  netMarginBenchmarkPct: number;
  typicalCycleDays: string;
  keyFocus: string;
  sampleInput: Partial<InitialAnalysisInput>;
}

export interface SuggestedProfileAction {
  id: string;
  title: string;
  pillar: ActionPillar;
  pillarLabel: string;
  priority: 'critica' | 'alta' | 'media';
  what: string;
  why: string;
  how: string;
  who: string;
  whereText: string;
  impactLabel: string;
  linkedIndicatorCode: string;
  relatedFindingId?: string;
  defaultSelected: boolean;
}

export interface GuideStepEvaluation {
  id: GuideStepId;
  number: number;
  label: string;
  shortLabel: string;
  completed: boolean;
  headlineMetric: string;
}

export const SME_PROFILE_PRESETS: Record<BusinessActivityType, SmeProfilePreset> = {
  comercio: {
    activityType: 'comercio',
    label: 'Comércio & Varejo',
    shortLabel: 'Comércio',
    examples: 'Lojas físicas, distribuidoras, mercados, e-commerce, autopeças',
    mcBenchmarkPct: 32,
    netMarginBenchmarkPct: 10,
    typicalCycleDays: '15 a 40 dias',
    keyFocus: 'Giro de estoque (Curva ABC), CMV, markup, taxas de cartão e Simples Anexo I',
    sampleInput: {
      activityType: 'comercio',
      currentTaxRegime: 'simples_nacional',
      monthlyRevenue: 120000,
      monthlySalesCount: 480,
      salesDeductionsPct: 1.5,
      cmvOrDirectCost: 66000,
      cardAndMarketplaceFees: 4200,
      salesCommissions: 3600,
      otherVariableCosts: 1800,
      fixedExpenses: 16500,
      payrollTotal: 11000,
      proLabore: 6500,
      debtServiceMonthly: 3500,
      desiredProfit: 15000,
      pmrDays: 25,
      pmeDays: 45,
      pmpDays: 20,
      currentCashBalance: 35000,
    },
  },
  servicos: {
    activityType: 'servicos',
    label: 'Serviços & Especialidades',
    shortLabel: 'Serviços',
    examples: 'Clínicas, escritórios, agências, TI, consultorias, manutenção',
    mcBenchmarkPct: 50,
    netMarginBenchmarkPct: 18,
    typicalCycleDays: '10 a 30 dias',
    keyFocus: 'Fator R ≥ 28% (Anexo V → III), precificação por hora/contrato, recorrência e PMR',
    sampleInput: {
      activityType: 'servicos',
      currentTaxRegime: 'simples_nacional',
      monthlyRevenue: 85000,
      monthlySalesCount: 85,
      salesDeductionsPct: 0,
      cmvOrDirectCost: 12000,
      cardAndMarketplaceFees: 2500,
      salesCommissions: 3500,
      otherVariableCosts: 0,
      fixedExpenses: 22000,
      payrollTotal: 10000,
      proLabore: 8000,
      debtServiceMonthly: 4000,
      desiredProfit: 20000,
      pmrDays: 35,
      pmeDays: 0,
      pmpDays: 15,
      currentCashBalance: 25000,
    },
  },
  industria: {
    activityType: 'industria',
    label: 'Indústria & Produção',
    shortLabel: 'Indústria',
    examples: 'Confecções, marcenarias, alimentos, metalurgia, gráficas',
    mcBenchmarkPct: 36,
    netMarginBenchmarkPct: 12,
    typicalCycleDays: '30 a 60 dias',
    keyFocus: 'Ficha técnica de insumos, perdas de produção, estoque de matéria-prima e Anexo II',
    sampleInput: {
      activityType: 'industria',
      currentTaxRegime: 'simples_nacional',
      monthlyRevenue: 180000,
      monthlySalesCount: 90,
      salesDeductionsPct: 2,
      cmvOrDirectCost: 88000,
      cardAndMarketplaceFees: 2700,
      salesCommissions: 5400,
      otherVariableCosts: 5400,
      fixedExpenses: 26000,
      payrollTotal: 24000,
      proLabore: 9000,
      debtServiceMonthly: 6500,
      desiredProfit: 24000,
      pmrDays: 40,
      pmeDays: 50,
      pmpDays: 28,
      currentCashBalance: 55000,
    },
  },
  misto: {
    activityType: 'misto',
    label: 'Misto (Comércio + Serviços)',
    shortLabel: 'Misto',
    examples: 'Oficinas mecânicas, clínicas com loja, instaladoras, TI com hardware',
    mcBenchmarkPct: 40,
    netMarginBenchmarkPct: 14,
    typicalCycleDays: '20 a 45 dias',
    keyFocus: 'Segregação fiscal NF-e vs NFS-e, margens separadas de peças vs mão de obra e giro',
    sampleInput: {
      activityType: 'misto',
      currentTaxRegime: 'simples_nacional',
      monthlyRevenue: 110000,
      monthlySalesCount: 160,
      salesDeductionsPct: 1,
      cmvOrDirectCost: 44000,
      cardAndMarketplaceFees: 3300,
      salesCommissions: 3300,
      otherVariableCosts: 1600,
      fixedExpenses: 19000,
      payrollTotal: 15000,
      proLabore: 7500,
      debtServiceMonthly: 3000,
      desiredProfit: 16000,
      pmrDays: 30,
      pmeDays: 30,
      pmpDays: 20,
      currentCashBalance: 30000,
    },
  },
};

export function evaluateGuideSteps(
  input: InitialAnalysisInput,
  analysis: InitialAnalysisResult,
  selectedActionsCount: number
): GuideStepEvaluation[] {
  const hasRevenue = input.monthlyRevenue > 0;
  const hasMargins =
    hasRevenue &&
    (input.cmvOrDirectCost > 0 ||
      input.cardAndMarketplaceFees > 0 ||
      input.salesCommissions > 0 ||
      input.otherVariableCosts > 0 ||
      analysis.estimatedTaxValue > 0);
  const hasBreakEven =
    hasRevenue && (input.fixedExpenses > 0 || input.payrollTotal > 0 || input.proLabore > 0);
  const hasNcg =
    hasRevenue &&
    (input.currentCashBalance > 0 ||
      input.pmrDays > 0 ||
      input.pmeDays > 0 ||
      input.pmpDays > 0 ||
      (input.accountsReceivable ?? 0) > 0);

  return [
    {
      id: 'taxes',
      number: 1,
      label: 'Perfil & Impostos',
      shortLabel: '1. Impostos',
      completed: hasRevenue,
      headlineMetric: hasRevenue
        ? `Alíquota ${formatPercentBR(analysis.effectiveTaxRatePct, 1)}`
        : 'Pendente',
    },
    {
      id: 'margins',
      number: 2,
      label: 'Margens & Custos',
      shortLabel: '2. Margens',
      completed: hasMargins,
      headlineMetric: hasRevenue
        ? `MC ${formatPercentBR(analysis.contributionMarginPct, 1)}`
        : 'Pendente',
    },
    {
      id: 'breakeven',
      number: 3,
      label: 'Ponto de Equilíbrio',
      shortLabel: '3. Equilíbrio',
      completed: hasBreakEven,
      headlineMetric:
        hasBreakEven && analysis.breakEvenOperational !== null
          ? formatCurrencyBR(analysis.breakEvenOperational)
          : 'Pendente',
    },
    {
      id: 'ncg',
      number: 4,
      label: 'Capital de Giro (NCG)',
      shortLabel: '4. NCG & Caixa',
      completed: hasNcg,
      headlineMetric: hasNcg
        ? `${formatCurrencyBR(analysis.ncgValue)} · ${analysis.financialCycleDays}d`
        : 'Pendente',
    },
    {
      id: 'actions',
      number: 5,
      label: 'Ações & Conectar',
      shortLabel: '5. Ações',
      completed: hasRevenue && selectedActionsCount > 0,
      headlineMetric: `${selectedActionsCount} selecionada(s)`,
    },
  ];
}

/**
 * Generates actionable, profile-tailored 5W2H recommendations based on the small business
 * profile (Comércio, Serviços, Indústria, Misto) and the exact numbers discovered in the guide.
 */
export function generateProfileSuggestedActions(
  input: InitialAnalysisInput,
  analysis: InitialAnalysisResult
): SuggestedProfileAction[] {
  const profile = SME_PROFILE_PRESETS[input.activityType];
  const actions: SuggestedProfileAction[] = [];

  if (analysis.monthlyRevenue <= 0) {
    return actions;
  }

  // 1) IMPOSTOS — Fator R (Serviços) or Regime Migration Opportunity
  if (analysis.fatorRApplicable && analysis.fatorRAnnualNetSavings >= 3000) {
    actions.push({
      id: 'act-fator-r',
      title: 'Estruturar planejamento mensal do Fator R (Anexo V → Anexo III)',
      pillar: 'impostos',
      pillarLabel: 'Impostos',
      priority: 'alta',
      what: `Ajustar pró-labore/folha em cerca de ${formatCurrencyBR(analysis.fatorRAdditionalPayrollNeeded)}/mês para manter o Fator R acima de 28%.`,
      why: `No perfil de ${profile.shortLabel}, a folha + pró-labore atual está em ${formatPercentBR(analysis.fatorRPct, 1)} da receita, mantendo a empresa no Anexo V (alíquota mais pesada).`,
      how: 'Reunir com a contabilidade para simular o pró-labore mensal ideal dos sócios, acompanhar o acumulado de 12 meses (FS12/RBT12) antes do fechamento do DAS e formalizar a retirada.',
      who: 'Diretoria & Contabilidade',
      whereText: 'Fiscal / Financeiro',
      impactLabel: `Economia líquida est. de ${formatCurrencyBR(analysis.fatorRAnnualNetSavings)}/ano`,
      linkedIndicatorCode: 'ALIQUOTA_EFETIVA',
      relatedFindingId: 'fator-r-opportunity',
      defaultSelected: true,
    });
  } else if (
    analysis.bestRegime &&
    analysis.currentRegimeSummary &&
    analysis.bestRegime.regime !== analysis.currentRegimeSummary.regime &&
    analysis.potentialAnnualTaxSavings >= 4800
  ) {
    actions.push({
      id: 'act-tax-regime',
      title: `Estudo formal de migração para ${analysis.bestRegime.label}`,
      pillar: 'impostos',
      pillarLabel: 'Impostos',
      priority: 'alta',
      what: `Avaliar enquadramento tributário em ${analysis.bestRegime.label} frente ao regime atual (${analysis.currentRegimeSummary.label}).`,
      why: `A carga total atual estimada é ${formatPercentBR(analysis.currentRegimeSummary.effectiveTotalBurdenPct, 1)} contra ${formatPercentBR(analysis.bestRegime.effectiveTotalBurdenPct, 1)} no cenário mais eficiente.`,
      how:
        input.activityType === 'comercio'
          ? 'Levantar NCMs com ICMS-ST e PIS/COFINS monofásico junto à contabilidade para validar a economia real na janela fiscal.'
          : input.activityType === 'misto'
            ? 'Separar faturamento de mercadorias (NF-e) e serviços (NFS-e) no ERP e validar enquadramento fiscal com a contabilidade.'
            : 'Apresentar DRE gerencial dos últimos 12 meses ao contador e validar créditos de insumos, aluguel e encargos patronais.',
      who: 'Diretoria & Contabilidade',
      whereText: 'Fiscal / Tributário',
      impactLabel: `Economia potencial de ${formatCurrencyBR(analysis.potentialAnnualTaxSavings)}/ano`,
      linkedIndicatorCode: 'ALIQUOTA_EFETIVA',
      relatedFindingId: 'tax-regime-opportunity',
      defaultSelected: true,
    });
  } else if (input.activityType === 'misto') {
    actions.push({
      id: 'act-misto-segregacao',
      title: 'Implantar segregação fiscal de receitas (NF-e Mercadorias vs NFS-e Serviços)',
      pillar: 'impostos',
      pillarLabel: 'Impostos',
      priority: 'media',
      what: 'Separar faturamento de produtos e serviços no faturamento mensal e na apuração do DAS/impostos.',
      why: 'Empresas mistas frequentemente pagam alíquota de serviço sobre peças/produtos por falta de segregação fiscal correta.',
      how: 'Configurar categorias fiscais distintas no emissor/ERP, revisar CFOP/CNAE com o contador e conferir a segregação mensal no fechamento.',
      who: 'Financeiro & Contabilidade',
      whereText: 'Faturamento / Fiscal',
      impactLabel: 'Redução de tributação indevida sobre peças/produtos',
      linkedIndicatorCode: 'ALIQUOTA_EFETIVA',
      defaultSelected: true,
    });
  }

  // 2) PONTO DE EQUILÍBRIO — Deficit or Tight Safety Margin
  if (analysis.breakEvenOperational !== null && analysis.monthlyRevenue < analysis.breakEvenOperational) {
    const gap = analysis.breakEvenOperational - analysis.monthlyRevenue;
    actions.push({
      id: 'act-breakeven-recovery',
      title: 'Plano emergencial para superar o Ponto de Equilíbrio Operacional',
      pillar: 'ponto_equilibrio',
      pillarLabel: 'Ponto de Equilíbrio',
      priority: 'critica',
      what: `Eliminar o gap mensal de ${formatCurrencyBR(gap)} entre faturamento atual (${formatCurrencyBR(analysis.monthlyRevenue)}) e Ponto de Equilíbrio (${formatCurrencyBR(analysis.breakEvenOperational)}).`,
      why: `A estrutura fixa atual (${formatCurrencyBR(analysis.totalFixedCosts)}/mês) consome ${formatPercentBR(analysis.fixedCostRatioPct, 1)} da receita e gera déficit de ${formatCurrencyBR(Math.abs(analysis.netProfit))}/mês.`,
      how:
        input.activityType === 'servicos'
          ? 'Renegociar contratos fixos ociosos, empacotar serviços recorrentes de maior ticket e revisar precificação da hora técnica.'
          : 'Revisar linha a linha todas as despesas fixas para corte imediato de 10% a 15% e concentrar metas comerciais nos itens de maior margem de contribuição.',
      who: 'Diretoria & Comercial',
      whereText: 'Financeiro / Comercial',
      impactLabel: `Fechar déficit de ${formatCurrencyBR(Math.abs(analysis.netProfit))}/mês`,
      linkedIndicatorCode: 'PONTO_EQUILIBRIO',
      relatedFindingId: 'below-breakeven',
      defaultSelected: true,
    });
  } else if (analysis.safetyMarginPct !== null && analysis.safetyMarginPct < 18) {
    actions.push({
      id: 'act-safety-margin',
      title: 'Ampliar Margem de Segurança Operacional acima de 20%',
      pillar: 'ponto_equilibrio',
      pillarLabel: 'Ponto de Equilíbrio',
      priority: 'alta',
      what: `Aumentar a distância entre o faturamento atual e o Ponto de Equilíbrio (${formatCurrencyBR(analysis.breakEvenOperational ?? 0)}).`,
      why: `A margem de segurança está em ${formatPercentBR(analysis.safetyMarginPct, 1)} — qualquer oscilação sazonal coloca o mês no vermelho.`,
      how:
        input.activityType === 'servicos'
          ? 'Criar planos de recorrência/retainer para clientes ativos e travar crescimento de despesas fixas até atingir margem de segurança > 20%.'
          : 'Estabelecer meta semanal de faturamento com mix prioritário de alta MC e renegociar contratos fixos (aluguel, software, utilidades).',
      who: 'Diretoria & Comercial',
      whereText: 'Comercial / Financeiro',
      impactLabel: `Elevar segurança de ${formatPercentBR(analysis.safetyMarginPct, 1)} para ≥ 20%`,
      linkedIndicatorCode: 'PONTO_EQUILIBRIO',
      relatedFindingId: 'low-safety-margin',
      defaultSelected: true,
    });
  }

  // 3) MARGENS — MC below profile benchmark OR profile-specific pricing action
  if (analysis.contributionMarginPct < profile.mcBenchmarkPct) {
    const gapPp = Math.max(1, profile.mcBenchmarkPct - analysis.contributionMarginPct);
    const monthlyGain = (gapPp / 100) * analysis.monthlyRevenue;
    const profileHow =
      input.activityType === 'comercio'
        ? 'Auditar markup por categoria (Curva ABC), renegociar tabela com top 5 fornecedores, limitar descontos no caixa e revisar taxas de maquininha/marketplace.'
        : input.activityType === 'industria'
          ? 'Atualizar ficha técnica de todos os produtos, medir índice de perdas/refugo na produção e reajustar preços de itens com MC abaixo de 30%.'
          : input.activityType === 'servicos'
            ? 'Mapear horas reais gastas por cliente/serviço, reajustar contratos defasados e eliminar retrabalho que consome custo direto.'
            : 'Separar a margem de peças/produtos da margem de mão de obra e aplicar política formal de markup e descontos máximos.';

    actions.push({
      id: 'act-margin-recovery',
      title: `Recuperar Margem de Contribuição para o padrão de ${profile.shortLabel} (≥ ${profile.mcBenchmarkPct}%)`,
      pillar: 'margens',
      pillarLabel: 'Margens',
      priority: analysis.contributionMarginPct < profile.mcBenchmarkPct - 8 ? 'critica' : 'alta',
      what: `Elevar a Margem de Contribuição de ${formatPercentBR(analysis.contributionMarginPct, 1)} para pelo menos ${profile.mcBenchmarkPct}%.`,
      why: `A MC atual está ${formatPercentBR(gapPp, 1)} abaixo da referência do perfil ${profile.shortLabel}, exigindo faturamento bem maior para pagar os custos fixos.`,
      how: profileHow,
      who: input.activityType === 'industria' ? 'Produção & Compras' : 'Comercial & Compras',
      whereText: 'Precificação / Operações',
      impactLabel: `+${formatCurrencyBR(monthlyGain)}/mês no lucro com o mesmo faturamento`,
      linkedIndicatorCode: 'MARGEM_CONTRIB_PCT',
      relatedFindingId: 'low-contribution-margin',
      defaultSelected: true,
    });
  } else {
    const proactiveTitle =
      input.activityType === 'comercio'
        ? 'Revisar Curva ABC de produtos e política de markup no varejo'
        : input.activityType === 'industria'
          ? 'Padronizar ficha técnica de custos e controle de perdas na produção'
          : input.activityType === 'servicos'
            ? 'Padronizar tabela de precificação e rentabilidade por contrato/serviço'
            : 'Acompanhar margem separada de mercadorias vs serviços mensalmente';

    actions.push({
      id: 'act-margin-protect',
      title: proactiveTitle,
      pillar: 'margens',
      pillarLabel: 'Margens',
      priority: 'media',
      what: `Proteger a Margem de Contribuição atual (${formatPercentBR(analysis.contributionMarginPct, 1)}) e ampliar ticket médio (${analysis.ticketMedio ? formatCurrencyBR(analysis.ticketMedio) : 'a medir'}).`,
      why: `A margem está saudável para o perfil ${profile.shortLabel}, mas pequenas variações de insumos, descontos ou taxas corroem o lucro sem controle mensal.`,
      how: 'Implementar revisão trimestral de preços/markup, monitorar taxas de meios de pagamento e acompanhar o relatório mensal de MC nos Lançamentos.',
      who: 'Comercial & Financeiro',
      whereText: 'Precificação / Comercial',
      impactLabel: `Proteger MC de ${formatPercentBR(analysis.contributionMarginPct, 1)}`,
      linkedIndicatorCode: 'MARGEM_CONTRIB_PCT',
      defaultSelected: false,
    });
  }

  // 4) NCG & CAPITAL DE GIRO
  if (analysis.ncgValue > 0 && analysis.treasuryBalance < 0) {
    const cashDeficit = Math.abs(analysis.treasuryBalance);
    const ncgHow =
      input.activityType === 'comercio' || input.activityType === 'industria'
        ? `Reduzir PME (${input.pmeDays}d) liquidando estoque parado (Curva C), incentivar PIX/à vista para baixar PMR (${input.pmrDays}d) e negociar +10 a +15 dias no PMP (${input.pmpDays}d) com fornecedores.`
        : `Implementar cobrança antecipada/recorrente (PIX ou boleto na assinatura) para reduzir PMR de ${input.pmrDays}d para ≤ 20d e alinhar vencimentos de fornecedores ao recebimento.`;

    actions.push({
      id: 'act-ncg-cash-gap',
      title: 'Equilibrar Capital de Giro (NCG) e eliminar déficit de tesouraria',
      pillar: 'ncg',
      pillarLabel: 'NCG & Caixa',
      priority: 'critica',
      what: `Reduzir a NCG atual de ${formatCurrencyBR(analysis.ncgValue)} (Ciclo Financeiro de ${analysis.financialCycleDays} dias) para caber no caixa da operação.`,
      why: `O caixa disponível (${formatCurrencyBR(input.currentCashBalance)}) está ${formatCurrencyBR(cashDeficit)} abaixo da NCG, forçando antecipação cara ou cheque especial.`,
      how: ncgHow,
      who: 'Financeiro & Compras',
      whereText: 'Tesouraria / Crédito',
      impactLabel: `Liberar até ${formatCurrencyBR(analysis.ncgValue * 0.25)} em caixa operacional`,
      linkedIndicatorCode: 'NCG',
      relatedFindingId: 'negative-treasury-ncg',
      defaultSelected: true,
    });
  } else if (analysis.financialCycleDays > 35) {
    actions.push({
      id: 'act-ncg-cycle',
      title: `Encurtar Ciclo Financeiro de ${analysis.financialCycleDays} dias para liberar caixa`,
      pillar: 'ncg',
      pillarLabel: 'NCG & Caixa',
      priority: 'alta',
      what: `Reduzir em pelo menos 10 dias a combinação PME (${input.pmeDays}d) + PMR (${input.pmrDays}d) − PMP (${input.pmpDays}d).`,
      why: `Cada dia a mais no ciclo financeiro consome cerca de ${formatCurrencyBR(analysis.monthlyRevenue / 30)} de capital de giro conforme a empresa cresce.`,
      how:
        input.activityType === 'servicos'
          ? 'Exigir sinal na contratação, automatizar régua de cobrança contra inadimplência e revisar prazos de faturamento.'
          : 'Revisar lote mínimo de compra, eliminar giro lento no estoque e renegociar prazo de pagamento com os 3 maiores fornecedores.',
      who: 'Financeiro & Operações',
      whereText: 'Tesouraria / Estoque',
      impactLabel: `Liberar ~${formatCurrencyBR((analysis.monthlyRevenue / 30) * 10)} no giro`,
      linkedIndicatorCode: 'NCG',
      relatedFindingId: 'long-financial-cycle',
      defaultSelected: true,
    });
  } else {
    actions.push({
      id: 'act-cash-reserve',
      title: 'Construir reserva de caixa mínima de 3 meses de estrutura fixa',
      pillar: 'ncg',
      pillarLabel: 'NCG & Caixa',
      priority: 'media',
      what: `Elevar o fôlego de caixa atual (${analysis.cashRunwayMonths !== null ? `${analysis.cashRunwayMonths.toFixed(1)} meses` : 'não medido'}) para 3 meses de custos fixos (${formatCurrencyBR(analysis.totalFixedCosts * 3)}).`,
      why: 'Empresas pequenas com caixa enxuto ficam vulneráveis a quedas sazonais ou atrasos de grandes clientes.',
      how: 'Separar conta bancária exclusiva para reserva de liquidez, destinar 20% a 30% do lucro livre mensal e proibir retiradas fora do pró-labore definido.',
      who: 'Diretoria & Financeiro',
      whereText: 'Tesouraria',
      impactLabel: `Meta de reserva: ${formatCurrencyBR(analysis.totalFixedCosts * 3)}`,
      linkedIndicatorCode: 'CAPITAL_GIRO',
      defaultSelected: (analysis.cashRunwayMonths ?? 0) < 2,
    });
  }

  // 5) DÍVIDAS / GOVERNANÇA — Debt service pressure or monthly closing ritual
  if (input.debtServiceMonthly > 0 && analysis.freeCashFlowAfterDebt < 0) {
    actions.push({
      id: 'act-debt-restructure',
      title: 'Reestruturar perfil de dívidas e parcelas bancárias',
      pillar: 'governanca',
      pillarLabel: 'Caixa & Dívidas',
      priority: 'critica',
      what: `Reduzir o peso mensal de parcelas (${formatCurrencyBR(input.debtServiceMonthly)}/mês) que hoje consome o resultado operacional.`,
      why: `Mesmo antes de investimentos, o fluxo após dívidas fica negativo em ${formatCurrencyBR(Math.abs(analysis.freeCashFlowAfterDebt))}/mês.`,
      how: 'Mapear saldo devedor, CET e vencimento de cada contrato; consolidar linhas caras de curto prazo em prazo maior e suspender novas contratações até normalizar o caixa.',
      who: 'Diretoria & Financeiro',
      whereText: 'Financeiro',
      impactLabel: `Estancar saída líquida de ${formatCurrencyBR(Math.abs(analysis.freeCashFlowAfterDebt))}/mês`,
      linkedIndicatorCode: 'LUCRO_LIQUIDO',
      relatedFindingId: 'debt-service-pressure',
      defaultSelected: true,
    });
  }

  // Always offer the foundational monthly evolution governance ritual
  actions.push({
    id: 'act-monthly-ritual',
    title: 'Implantar ritual mensal de fechamento DRE e revisão de metas (até dia 5)',
    pillar: 'governanca',
    pillarLabel: 'Governança',
    priority: 'media',
    what: 'Alimentar os Lançamentos mensais e revisar Dashboard, Metas e Planos 5W2H todo mês com o empresário.',
    why: 'O Raio-X cria a fotografia inicial; a evolução consistente exige disciplina mensal comparando realizado vs meta.',
    how: 'Separar contas PF e PJ, conciliar extratos bancários semanalmente, preencher a aba Lançamentos até o 5º dia útil e registrar ata na aba Acompanhamentos.',
    who: 'Consultoria & Diretoria',
    whereText: 'Gestão / Diretoria',
    impactLabel: 'Visibilidade mensal completa de Jan a Dez',
    linkedIndicatorCode: 'LUCRO_LIQUIDO',
    defaultSelected: actions.filter((a) => a.defaultSelected).length < 3,
  });

  return actions;
}
