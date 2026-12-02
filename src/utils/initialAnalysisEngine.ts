import type {
  BusinessActivityType,
  InitialAnalysisFinding,
  InitialAnalysisInput,
  InitialAnalysisResult,
  TaxRegimeComparisonItem,
  TaxRegimeKey,
} from '../types';

export const DEFAULT_INITIAL_ANALYSIS_INPUT: InitialAnalysisInput = {
  activityType: 'comercio',
  currentTaxRegime: 'simples_nacional',
  monthlyRevenue: 0,
  rbt12: null,
  monthlySalesCount: 0,
  salesDeductionsPct: 0,
  customEffectiveTaxPct: null,
  issRatePct: 3,
  icmsEffectivePct: 7,
  cmvOrDirectCost: 0,
  cardAndMarketplaceFees: 0,
  salesCommissions: 0,
  otherVariableCosts: 0,
  fixedExpenses: 0,
  payrollTotal: 0,
  proLabore: 0,
  debtServiceMonthly: 0,
  desiredProfit: 0,
  pmrDays: 30,
  pmeDays: 30,
  pmpDays: 30,
  currentCashBalance: 0,
  accountsReceivable: null,
  inventoryValue: null,
  accountsPayable: null,
  notes: '',
};

interface SimplesBracket {
  maxRbt12: number;
  nominalRate: number; // decimal e.g. 0.04
  deduction: number; // R$
}

// LC 123/2006 — Tabelas vigentes do Simples Nacional
const SIMPLES_ANEXO_I: SimplesBracket[] = [
  { maxRbt12: 180000, nominalRate: 0.04, deduction: 0 },
  { maxRbt12: 360000, nominalRate: 0.073, deduction: 5940 },
  { maxRbt12: 720000, nominalRate: 0.095, deduction: 13860 },
  { maxRbt12: 1800000, nominalRate: 0.107, deduction: 22500 },
  { maxRbt12: 3600000, nominalRate: 0.143, deduction: 87300 },
  { maxRbt12: 4800000, nominalRate: 0.19, deduction: 378000 },
];

const SIMPLES_ANEXO_II: SimplesBracket[] = [
  { maxRbt12: 180000, nominalRate: 0.045, deduction: 0 },
  { maxRbt12: 360000, nominalRate: 0.078, deduction: 5940 },
  { maxRbt12: 720000, nominalRate: 0.1, deduction: 13860 },
  { maxRbt12: 1800000, nominalRate: 0.112, deduction: 22500 },
  { maxRbt12: 3600000, nominalRate: 0.147, deduction: 85500 },
  { maxRbt12: 4800000, nominalRate: 0.3, deduction: 720000 },
];

const SIMPLES_ANEXO_III: SimplesBracket[] = [
  { maxRbt12: 180000, nominalRate: 0.06, deduction: 0 },
  { maxRbt12: 360000, nominalRate: 0.112, deduction: 9360 },
  { maxRbt12: 720000, nominalRate: 0.135, deduction: 17640 },
  { maxRbt12: 1800000, nominalRate: 0.16, deduction: 35640 },
  { maxRbt12: 3600000, nominalRate: 0.21, deduction: 125640 },
  { maxRbt12: 4800000, nominalRate: 0.33, deduction: 648000 },
];

const SIMPLES_ANEXO_V: SimplesBracket[] = [
  { maxRbt12: 180000, nominalRate: 0.155, deduction: 0 },
  { maxRbt12: 360000, nominalRate: 0.18, deduction: 4500 },
  { maxRbt12: 720000, nominalRate: 0.195, deduction: 9900 },
  { maxRbt12: 1800000, nominalRate: 0.205, deduction: 17100 },
  { maxRbt12: 3600000, nominalRate: 0.23, deduction: 62100 },
  { maxRbt12: 4800000, nominalRate: 0.305, deduction: 540000 },
];

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function clampNonNeg(n: number | null | undefined): number {
  if (n === null || n === undefined || !Number.isFinite(n)) return 0;
  return Math.max(0, n);
}

/**
 * Calculates the real effective Simples Nacional rate (%) using LC 123/2006 progressive formula:
 * Alíquota Efetiva = ((RBT12 * Alíquota Nominal) - Parcela a Deduzir) / RBT12
 */
export function computeSimplesEffectiveRatePct(
  rbt12: number,
  table: SimplesBracket[]
): { eligible: boolean; ratePct: number; faixa: number; aboveSublimit: boolean } {
  if (rbt12 <= 0) {
    return { eligible: true, ratePct: table[0].nominalRate * 100, faixa: 1, aboveSublimit: false };
  }
  if (rbt12 > 4800000) {
    return { eligible: false, ratePct: 0, faixa: 6, aboveSublimit: true };
  }
  const idx = table.findIndex((b) => rbt12 <= b.maxRbt12);
  const bracket = idx >= 0 ? table[idx] : table[table.length - 1];
  const faixa = idx >= 0 ? idx + 1 : table.length;
  const eff = ((rbt12 * bracket.nominalRate) - bracket.deduction) / rbt12;
  return {
    eligible: true,
    ratePct: round2(Math.max(0, eff * 100)),
    faixa,
    aboveSublimit: rbt12 > 3600000,
  };
}

export function mapCompanyTaxRegimeToKey(regimeLabel: string | undefined): TaxRegimeKey {
  const s = (regimeLabel || '').toLowerCase();
  if (s.includes('mei')) return 'mei';
  if (s.includes('simples')) return 'simples_nacional';
  if (s.includes('real')) return 'lucro_real';
  return 'lucro_presumido';
}

export function mapTaxRegimeKeyToLabel(key: TaxRegimeKey): string {
  switch (key) {
    case 'mei':
      return 'MEI';
    case 'simples_nacional':
      return 'Simples Nacional';
    case 'lucro_real':
      return 'Lucro Real';
    default:
      return 'Lucro Presumido';
  }
}

export function inferActivityFromSegment(segment: string | undefined): BusinessActivityType {
  const s = (segment || '').toLowerCase();
  if (s.includes('indústr') || s.includes('industr') || s.includes('fábric') || s.includes('fabric')) {
    return 'industria';
  }
  if (
    s.includes('serviç') ||
    s.includes('servic') ||
    s.includes('consult') ||
    s.includes('clínic') ||
    s.includes('clinic') ||
    s.includes('saúde') ||
    s.includes('saude') ||
    s.includes('agênc') ||
    s.includes('agenc') ||
    s.includes('tecnolog') ||
    s.includes('software')
  ) {
    return 'servicos';
  }
  if (s.includes('misto')) return 'misto';
  return 'comercio';
}

/**
 * Full small-business initial financial discovery, working capital (NCG),
 * break-even, and comparative Brazilian tax planning calculation engine.
 */
export function calculateInitialAnalysis(rawInput: InitialAnalysisInput): InitialAnalysisResult {
  const monthlyRevenue = clampNonNeg(rawInput.monthlyRevenue);
  const rbt12Effective =
    rawInput.rbt12 && rawInput.rbt12 > 0 ? rawInput.rbt12 : monthlyRevenue * 12;
  const monthlySalesCount = clampNonNeg(rawInput.monthlySalesCount);
  const salesDeductionsPct = Math.min(80, clampNonNeg(rawInput.salesDeductionsPct));
  const issRatePct = Math.min(5, Math.max(2, rawInput.issRatePct || 3));
  const icmsEffectivePct = Math.min(25, clampNonNeg(rawInput.icmsEffectivePct));

  const cmv = clampNonNeg(rawInput.cmvOrDirectCost);
  const cardFees = clampNonNeg(rawInput.cardAndMarketplaceFees);
  const commissions = clampNonNeg(rawInput.salesCommissions);
  const otherVar = clampNonNeg(rawInput.otherVariableCosts);

  const fixedExpenses = clampNonNeg(rawInput.fixedExpenses);
  const payrollTotal = clampNonNeg(rawInput.payrollTotal);
  const proLabore = clampNonNeg(rawInput.proLabore);
  const debtService = clampNonNeg(rawInput.debtServiceMonthly);
  const desiredProfit = clampNonNeg(rawInput.desiredProfit);

  const pmrDays = clampNonNeg(rawInput.pmrDays);
  const pmeDays = rawInput.activityType === 'servicos' ? clampNonNeg(rawInput.pmeDays) : clampNonNeg(rawInput.pmeDays);
  const pmpDays = clampNonNeg(rawInput.pmpDays);
  const currentCash = clampNonNeg(rawInput.currentCashBalance);

  const deductionsValue = round2(monthlyRevenue * (salesDeductionsPct / 100));
  const taxableRevenue = Math.max(0, monthlyRevenue - deductionsValue);

  const totalPayrollForFatorR = payrollTotal + proLabore;
  const fatorRPct =
    rbt12Effective > 0 ? round2(((totalPayrollForFatorR * 12) / rbt12Effective) * 100) : 0;
  const fatorRApplicable = rawInput.activityType === 'servicos';

  // --- Comparative Tax Engine (MEI, Simples Nacional, Lucro Presumido, Lucro Real) ---
  const totalFixedCosts = round2(fixedExpenses + payrollTotal + proLabore);
  const totalVariableCosts = round2(cmv + cardFees + commissions + otherVar);
  const inssPatronalRate = 0.278; // 20% CPP + ~7.8% RAT/Terceiros padrão fora do Simples
  const monthlyInssPatronal = round2(totalPayrollForFatorR * inssPatronalRate);

  const taxComparison: TaxRegimeComparisonItem[] = [];

  // 1) MEI (only eligible if RBT12 <= R$ 81.000)
  if (rawInput.currentTaxRegime === 'mei' || rbt12Effective <= 100000) {
    const meiEligible = rbt12Effective <= 81000;
    const meiDas =
      rawInput.activityType === 'servicos'
        ? 81.9
        : rawInput.activityType === 'misto'
          ? 82.9
          : 77.9;
    taxComparison.push({
      regime: 'mei',
      label: 'MEI (Microempreendedor Individual)',
      anexoLabel: 'DAS Fixo Mensal',
      eligible: meiEligible,
      ineligibilityReason: meiEligible
        ? undefined
        : 'Receita anual excede o teto legal de R$ 81.000/ano do MEI.',
      monthlySalesTax: meiEligible ? meiDas : 0,
      monthlyProfitTax: 0,
      monthlyPayrollInssEstimate: 0,
      monthlyTotalBurden: meiEligible ? meiDas : 0,
      annualTotalBurden: meiEligible ? round2(meiDas * 12) : 0,
      effectiveSalesTaxPct:
        meiEligible && monthlyRevenue > 0 ? round2((meiDas / monthlyRevenue) * 100) : 0,
      effectiveTotalBurdenPct:
        meiEligible && monthlyRevenue > 0 ? round2((meiDas / monthlyRevenue) * 100) : 0,
      annualSavingsVsCurrent: 0,
      notes: 'Limite de R$ 81 mil/ano e até 1 funcionário CLT.',
    });
  }

  // 2) Simples Nacional
  let simplesTable = SIMPLES_ANEXO_I;
  let anexoLabel = 'Anexo I (Comércio)';
  if (rawInput.activityType === 'industria') {
    simplesTable = SIMPLES_ANEXO_II;
    anexoLabel = 'Anexo II (Indústria)';
  } else if (rawInput.activityType === 'servicos') {
    if (fatorRPct >= 28) {
      simplesTable = SIMPLES_ANEXO_III;
      anexoLabel = `Anexo III (Serviços · Fator R ${fatorRPct.toFixed(1)}% ≥ 28%)`;
    } else {
      simplesTable = SIMPLES_ANEXO_V;
      anexoLabel = `Anexo V (Serviços · Fator R ${fatorRPct.toFixed(1)}% < 28%)`;
    }
  } else if (rawInput.activityType === 'misto') {
    // 50% Anexo I + 50% Anexo III blend
    anexoLabel = 'Misto (Anexo I + Anexo III)';
  }

  let simplesEligible = rbt12Effective <= 4800000;
  let simplesRatePct = 0;
  let simplesAboveSublimit = rbt12Effective > 3600000;

  if (rawInput.activityType === 'misto') {
    const a1 = computeSimplesEffectiveRatePct(rbt12Effective, SIMPLES_ANEXO_I);
    const a3 = computeSimplesEffectiveRatePct(rbt12Effective, SIMPLES_ANEXO_III);
    simplesEligible = a1.eligible && a3.eligible;
    simplesRatePct = round2((a1.ratePct + a3.ratePct) / 2);
    simplesAboveSublimit = a1.aboveSublimit;
  } else {
    const sRes = computeSimplesEffectiveRatePct(rbt12Effective, simplesTable);
    simplesEligible = sRes.eligible;
    simplesRatePct = sRes.ratePct;
    simplesAboveSublimit = sRes.aboveSublimit;
  }

  // If above sublimite (R$ 3,6M to R$ 4,8M), ICMS/ISS is paid outside DAS
  const sublimitExtraPct = simplesAboveSublimit
    ? rawInput.activityType === 'servicos'
      ? issRatePct
      : icmsEffectivePct
    : 0;
  const simplesEffectiveTotalPct = round2(simplesRatePct + sublimitExtraPct);
  const simplesMonthlyTax = simplesEligible
    ? round2(taxableRevenue * (simplesEffectiveTotalPct / 100))
    : 0;

  taxComparison.push({
    regime: 'simples_nacional',
    label: 'Simples Nacional',
    anexoLabel,
    eligible: simplesEligible,
    ineligibilityReason: simplesEligible
      ? undefined
      : 'RBT12 excede o teto de R$ 4,8 milhões/ano do Simples Nacional.',
    monthlySalesTax: simplesMonthlyTax,
    monthlyProfitTax: 0,
    monthlyPayrollInssEstimate: 0, // CPP já incluso no DAS (exceto Anexo IV)
    monthlyTotalBurden: simplesMonthlyTax,
    annualTotalBurden: round2(simplesMonthlyTax * 12),
    effectiveSalesTaxPct: simplesEligible ? simplesEffectiveTotalPct : 0,
    effectiveTotalBurdenPct:
      simplesEligible && monthlyRevenue > 0
        ? round2((simplesMonthlyTax / monthlyRevenue) * 100)
        : 0,
    annualSavingsVsCurrent: 0,
    notes: simplesAboveSublimit
      ? 'Acima do sublimite de R$ 3,6M: ICMS/ISS recolhido fora do DAS. CPP inclusa.'
      : 'Inclui CPP (INSS Patronal) na guia única DAS.',
  });

  // Fator R Optimization Opportunity (Services with Fator R < 28% inside Simples)
  let fatorRAdditionalPayrollNeeded = 0;
  let fatorRAnnualNetSavings = 0;
  if (fatorRApplicable && simplesEligible && fatorRPct < 28 && monthlyRevenue > 0) {
    const targetMonthlyPayroll = (rbt12Effective * 0.28) / 12;
    fatorRAdditionalPayrollNeeded = round2(Math.max(0, targetMonthlyPayroll - totalPayrollForFatorR));
    const anexo3Res = computeSimplesEffectiveRatePct(rbt12Effective, SIMPLES_ANEXO_III);
    const anexo5Res = computeSimplesEffectiveRatePct(rbt12Effective, SIMPLES_ANEXO_V);
    const grossMonthlyDasSavings = taxableRevenue * ((anexo5Res.ratePct - anexo3Res.ratePct) / 100);
    // Conservative estimate of extra INSS (11%) + IRPF (~15% avg incremental) on additional pró-labore
    const extraOwnerCharges = fatorRAdditionalPayrollNeeded * 0.26;
    const netMonthlyGain = grossMonthlyDasSavings - extraOwnerCharges;
    if (netMonthlyGain > 0) {
      fatorRAnnualNetSavings = round2(netMonthlyGain * 12);
    }
  }

  // 3) Lucro Presumido (eligible up to R$ 78M/year)
  const lpEligible = rbt12Effective <= 78000000;
  const lpPisCofins = taxableRevenue * 0.0365;
  const lpIndirectTax =
    rawInput.activityType === 'servicos'
      ? taxableRevenue * (issRatePct / 100)
      : rawInput.activityType === 'misto'
        ? taxableRevenue * ((issRatePct + icmsEffectivePct) / 200)
        : taxableRevenue * (icmsEffectivePct / 100);
  const lpIrpjBasePct =
    rawInput.activityType === 'servicos'
      ? 0.32
      : rawInput.activityType === 'misto'
        ? 0.2
        : 0.08;
  const lpCsllBasePct =
    rawInput.activityType === 'servicos'
      ? 0.32
      : rawInput.activityType === 'misto'
        ? 0.22
        : 0.12;
  const lpIrpjBase = taxableRevenue * lpIrpjBasePct;
  const lpCsllBase = taxableRevenue * lpCsllBasePct;
  const lpIrpj = lpIrpjBase * 0.15 + Math.max(0, lpIrpjBase - 20000) * 0.1;
  const lpCsll = lpCsllBase * 0.09;

  const lpMonthlySalesTax = round2(lpPisCofins + lpIndirectTax);
  const lpMonthlyProfitTax = round2(lpIrpj + lpCsll);
  const lpMonthlyTotalBurden = round2(lpMonthlySalesTax + lpMonthlyProfitTax + monthlyInssPatronal);

  taxComparison.push({
    regime: 'lucro_presumido',
    label: 'Lucro Presumido',
    anexoLabel:
      rawInput.activityType === 'servicos'
        ? 'Presunção 32% IRPJ / 32% CSLL'
        : rawInput.activityType === 'misto'
          ? 'Presunção Mista 20% / 22%'
          : 'Presunção 8% IRPJ / 12% CSLL',
    eligible: lpEligible,
    ineligibilityReason: lpEligible ? undefined : 'Faturamento anual acima de R$ 78M.',
    monthlySalesTax: lpMonthlySalesTax,
    monthlyProfitTax: lpMonthlyProfitTax,
    monthlyPayrollInssEstimate: monthlyInssPatronal,
    monthlyTotalBurden: lpMonthlyTotalBurden,
    annualTotalBurden: round2(lpMonthlyTotalBurden * 12),
    effectiveSalesTaxPct:
      monthlyRevenue > 0
        ? round2(((lpMonthlySalesTax + lpMonthlyProfitTax) / monthlyRevenue) * 100)
        : 0,
    effectiveTotalBurdenPct:
      monthlyRevenue > 0 ? round2((lpMonthlyTotalBurden / monthlyRevenue) * 100) : 0,
    annualSavingsVsCurrent: 0,
    notes: 'PIS/COFINS 3,65% cumulativo + IRPJ/CSLL presumidos + ISS/ICMS + INSS Patronal s/ folha.',
  });

  // 4) Lucro Real (always eligible; non-cumulative PIS/COFINS 9.25% with credits on CMV & ~30% fixed rent/energy)
  const lrPisCofinsDebit = taxableRevenue * 0.0925;
  const creditableBase = cmv + fixedExpenses * 0.3;
  const lrPisCofinsCredit = creditableBase * 0.0925;
  const lrPisCofinsNet = Math.max(0, lrPisCofinsDebit - lrPisCofinsCredit);
  const lrIndirectTax = lpIndirectTax;
  const lrMonthlySalesTax = round2(lrPisCofinsNet + lrIndirectTax);

  // Real pre-tax accounting profit (LAIR)
  const lair =
    taxableRevenue -
    lrMonthlySalesTax -
    totalVariableCosts -
    totalFixedCosts -
    monthlyInssPatronal;
  const lrIrpj = lair > 0 ? lair * 0.15 + Math.max(0, lair - 20000) * 0.1 : 0;
  const lrCsll = lair > 0 ? lair * 0.09 : 0;
  const lrMonthlyProfitTax = round2(lrIrpj + lrCsll);
  const lrMonthlyTotalBurden = round2(lrMonthlySalesTax + lrMonthlyProfitTax + monthlyInssPatronal);

  taxComparison.push({
    regime: 'lucro_real',
    label: 'Lucro Real',
    anexoLabel: lair <= 0 ? 'Prejuízo fiscal (IRPJ/CSLL = R$ 0)' : 'Apuração sobre lucro efetivo',
    eligible: true,
    monthlySalesTax: lrMonthlySalesTax,
    monthlyProfitTax: lrMonthlyProfitTax,
    monthlyPayrollInssEstimate: monthlyInssPatronal,
    monthlyTotalBurden: lrMonthlyTotalBurden,
    annualTotalBurden: round2(lrMonthlyTotalBurden * 12),
    effectiveSalesTaxPct:
      monthlyRevenue > 0
        ? round2(((lrMonthlySalesTax + lrMonthlyProfitTax) / monthlyRevenue) * 100)
        : 0,
    effectiveTotalBurdenPct:
      monthlyRevenue > 0 ? round2((lrMonthlyTotalBurden / monthlyRevenue) * 100) : 0,
    annualSavingsVsCurrent: 0,
    notes:
      'PIS/COFINS 9,25% com créditos de CMV/insumos + IRPJ/CSLL só sobre o lucro real + INSS Patronal.',
  });

  // Determine current regime baseline & best eligible regime
  const currentRegimeSummary =
    taxComparison.find((t) => t.regime === rawInput.currentTaxRegime) ||
    taxComparison.find((t) => t.eligible) ||
    null;

  const currentAnnualBurden = currentRegimeSummary?.annualTotalBurden ?? 0;
  for (const item of taxComparison) {
    item.annualSavingsVsCurrent = item.eligible
      ? round2(currentAnnualBurden - item.annualTotalBurden)
      : 0;
  }

  const eligibleRegimes = taxComparison.filter((t) => t.eligible);
  const bestRegime =
    eligibleRegimes.length > 0
      ? eligibleRegimes.reduce((best, cur) =>
          cur.annualTotalBurden < best.annualTotalBurden ? cur : best
        )
      : null;

  const potentialAnnualTaxSavings =
    bestRegime && currentRegimeSummary
      ? round2(Math.max(0, currentRegimeSummary.annualTotalBurden - bestRegime.annualTotalBurden))
      : 0;

  // --- Core Financial Discovery Metrics (using custom tax override OR current regime real calculation) ---
  const autoEffectiveTaxPct =
    currentRegimeSummary && currentRegimeSummary.eligible
      ? currentRegimeSummary.effectiveSalesTaxPct
      : bestRegime?.effectiveSalesTaxPct ?? 0;

  const effectiveTaxRatePct =
    rawInput.customEffectiveTaxPct !== null &&
    rawInput.customEffectiveTaxPct !== undefined &&
    Number.isFinite(rawInput.customEffectiveTaxPct) &&
    rawInput.customEffectiveTaxPct >= 0
      ? round2(rawInput.customEffectiveTaxPct)
      : autoEffectiveTaxPct;

  const estimatedTaxValue = round2(taxableRevenue * (effectiveTaxRatePct / 100));
  const netRevenue = round2(Math.max(0, monthlyRevenue - deductionsValue - estimatedTaxValue));

  const grossProfit = round2(netRevenue - cmv);
  const grossMarginPct = monthlyRevenue > 0 ? round2((grossProfit / monthlyRevenue) * 100) : 0;

  // Contribution Margin = Gross Revenue - Deductions - Sales Taxes - CMV - Variable Expenses
  const totalVariableWithTaxes = round2(
    deductionsValue + estimatedTaxValue + totalVariableCosts
  );
  const contributionMargin = round2(monthlyRevenue - totalVariableWithTaxes);
  const contributionMarginPct =
    monthlyRevenue > 0 ? round2((contributionMargin / monthlyRevenue) * 100) : 0;

  // Include INSS patronal inside fixed cost reality if outside Simples/MEI and user did not already bake it in
  const ebitda = round2(contributionMargin - totalFixedCosts);
  const ebitdaMarginPct = monthlyRevenue > 0 ? round2((ebitda / monthlyRevenue) * 100) : 0;

  // Net Profit = EBITDA (since sales + profit taxes are already reflected in effectiveTaxRatePct)
  const netProfit = ebitda;
  const netMarginPct = monthlyRevenue > 0 ? round2((netProfit / monthlyRevenue) * 100) : 0;
  const freeCashFlowAfterDebt = round2(netProfit - debtService);

  const ticketMedio =
    monthlySalesCount > 0 ? round2(monthlyRevenue / monthlySalesCount) : null;

  // Break-Even Points (requires positive MC%)
  const mcRatio = contributionMarginPct / 100;
  const breakEvenOperational =
    mcRatio > 0.001 ? round2(totalFixedCosts / mcRatio) : null;
  const breakEvenFinancial =
    mcRatio > 0.001 ? round2((totalFixedCosts + debtService) / mcRatio) : null;
  const breakEvenEconomic =
    mcRatio > 0.001 ? round2((totalFixedCosts + desiredProfit) / mcRatio) : null;

  const breakEvenSalesCount =
    breakEvenOperational !== null && ticketMedio && ticketMedio > 0
      ? Math.ceil(breakEvenOperational / ticketMedio)
      : null;

  const safetyMarginPct =
    breakEvenOperational !== null && monthlyRevenue > 0
      ? round2(((monthlyRevenue - breakEvenOperational) / monthlyRevenue) * 100)
      : null;

  // Suggested Markup (to achieve desiredProfit or 15% default target net margin)
  const variableNonCmvPct =
    monthlyRevenue > 0
      ? ((deductionsValue + estimatedTaxValue + cardFees + commissions + otherVar) / monthlyRevenue) * 100
      : effectiveTaxRatePct;
  const fixedCostRatioPct =
    monthlyRevenue > 0 ? round2((totalFixedCosts / monthlyRevenue) * 100) : 0;
  const payrollRatioPct =
    monthlyRevenue > 0 ? round2((totalPayrollForFatorR / monthlyRevenue) * 100) : 0;
  const targetProfitPct =
    monthlyRevenue > 0 && desiredProfit > 0 ? (desiredProfit / monthlyRevenue) * 100 : 15;
  const markupDivisor = 1 - (variableNonCmvPct + fixedCostRatioPct + targetProfitPct) / 100;
  const suggestedMarkupDivisor = markupDivisor > 0.05 ? round2(markupDivisor) : null;
  const suggestedMarkupMultiplier =
    suggestedMarkupDivisor && suggestedMarkupDivisor > 0
      ? round2(1 / suggestedMarkupDivisor)
      : null;

  // --- Working Capital & NCG ---
  const operationalCycleDays = round2(pmeDays + pmrDays);
  const financialCycleDays = round2(pmeDays + pmrDays - pmpDays);

  const arValue =
    rawInput.accountsReceivable !== null && rawInput.accountsReceivable > 0
      ? rawInput.accountsReceivable
      : round2((monthlyRevenue / 30) * pmrDays);
  const invValue =
    rawInput.inventoryValue !== null && rawInput.inventoryValue > 0
      ? rawInput.inventoryValue
      : round2((cmv / 30) * pmeDays);
  const apValue =
    rawInput.accountsPayable !== null && rawInput.accountsPayable > 0
      ? rawInput.accountsPayable
      : round2((cmv / 30) * pmpDays);

  const acoEstimated = round2(arValue + invValue);
  const pcoEstimated = round2(apValue);
  const ncgValue = round2(acoEstimated - pcoEstimated);
  const ncgPctRevenue = monthlyRevenue > 0 ? round2((ncgValue / monthlyRevenue) * 100) : 0;
  const treasuryBalance = round2(currentCash - ncgValue);
  const cashRunwayMonths =
    totalFixedCosts + debtService > 0
      ? round2(currentCash / (totalFixedCosts + debtService))
      : null;

  // --- Automated Consulting Findings (Real Thresholds, Zero Fabricated Data) ---
  const findings: InitialAnalysisFinding[] = [];

  if (monthlyRevenue > 0) {
    if (breakEvenOperational !== null && monthlyRevenue < breakEvenOperational) {
      const gap = round2(breakEvenOperational - monthlyRevenue);
      findings.push({
        id: 'below-breakeven',
        severity: 'critica',
        perspective: 'financeira',
        title: 'Faturamento abaixo do Ponto de Equilíbrio Operacional',
        description: `A operação fatura R$ ${monthlyRevenue.toLocaleString('pt-BR')} frente a um Ponto de Equilíbrio de R$ ${breakEvenOperational.toLocaleString('pt-BR')}, gerando déficit mensal de R$ ${Math.abs(netProfit).toLocaleString('pt-BR')}.`,
        cause: `Estrutura fixa de ${fixedCostRatioPct.toFixed(1)}% da receita ou Margem de Contribuição insuficiente (${contributionMarginPct.toFixed(1)}%).`,
        metricLabel: `Gap de R$ ${gap.toLocaleString('pt-BR')}/mês`,
        recommendedAction: 'Revisar precificação/mix de maior margem e cortar despesas fixas não essenciais para reduzir o PE.',
      });
    } else if (safetyMarginPct !== null && safetyMarginPct < 15) {
      findings.push({
        id: 'low-safety-margin',
        severity: 'alta',
        perspective: 'financeira',
        title: 'Margem de Segurança Operacional apertada',
        description: `Uma queda de apenas ${safetyMarginPct.toFixed(1)}% nas vendas já leva a empresa ao prejuízo operacional.`,
        cause: 'Faturamento muito próximo do Ponto de Equilíbrio.',
        metricLabel: `Margem de segurança: ${safetyMarginPct.toFixed(1)}%`,
        recommendedAction: 'Elevar receita recorrente e ampliar Margem de Contribuição para buscar margem de segurança acima de 20%.',
      });
    }

    const mcFloor = rawInput.activityType === 'servicos' ? 45 : 30;
    if (contributionMarginPct < mcFloor) {
      findings.push({
        id: 'low-contribution-margin',
        severity: contributionMarginPct < mcFloor - 10 ? 'critica' : 'alta',
        perspective: 'financeira',
        title: `Margem de Contribuição comprimida (${contributionMarginPct.toFixed(1)}%)`,
        description: `Cada R$ 100 vendidos deixam apenas R$ ${contributionMarginPct.toFixed(2)} para pagar custos fixos e gerar lucro (referência mínima recomendada: ${mcFloor}%).`,
        cause: 'CMV elevado, descontos sem critério, taxas de cartão/marketplace ou carga tributária acima do ideal.',
        metricLabel: `MC: ${contributionMarginPct.toFixed(1)}% (ref. ≥ ${mcFloor}%)`,
        recommendedAction: 'Auditar formação de preços (Markup), renegociar fornecedores e limitar descontos comerciais.',
      });
    }

    if (ncgValue > 0 && treasuryBalance < 0) {
      findings.push({
        id: 'negative-treasury-ncg',
        severity: 'critica',
        perspective: 'financeira',
        title: 'Descasamento de Capital de Giro (NCG maior que o Caixa)',
        description: `A operação exige R$ ${ncgValue.toLocaleString('pt-BR')} de capital de giro (Ciclo Financeiro de ${financialCycleDays} dias), superando o caixa disponível em R$ ${Math.abs(treasuryBalance).toLocaleString('pt-BR')}.`,
        cause: `Prazo médio de recebimento (${pmrDays}d) + estoque (${pmeDays}d) muito superior ao prazo com fornecedores (${pmpDays}d).`,
        metricLabel: `NCG: R$ ${ncgValue.toLocaleString('pt-BR')} · Saldo Tesouraria negativo`,
        recommendedAction: 'Encurtar recebimento (incentivo ao PIX/antecipação controlada), reduzir estoque parado e alongar prazo com fornecedores.',
      });
    } else if (financialCycleDays > 45) {
      findings.push({
        id: 'long-financial-cycle',
        severity: 'alta',
        perspective: 'processos',
        title: `Ciclo Financeiro longo (${financialCycleDays} dias)`,
        description: `A empresa financia ${financialCycleDays} dias de operação antes de receber das vendas, pressionando o caixa conforme cresce.`,
        cause: `PME (${pmeDays}d) + PMR (${pmrDays}d) acima do PMP (${pmpDays}d).`,
        metricLabel: `Ciclo Financeiro: ${financialCycleDays} dias`,
        recommendedAction: 'Implementar política de giro de estoque (Curva ABC) e revisão de parcelamento comercial.',
      });
    }

    if (potentialAnnualTaxSavings >= 6000 && bestRegime && currentRegimeSummary && bestRegime.regime !== currentRegimeSummary.regime) {
      findings.push({
        id: 'tax-regime-opportunity',
        severity: 'oportunidade',
        perspective: 'financeira',
        title: `Economia Tributária estimada de R$ ${potentialAnnualTaxSavings.toLocaleString('pt-BR')}/ano`,
        description: `O enquadramento em ${bestRegime.label} projeta carga total de ${bestRegime.effectiveTotalBurdenPct.toFixed(2)}% contra ${currentRegimeSummary.effectiveTotalBurdenPct.toFixed(2)}% no regime atual (${currentRegimeSummary.label}).`,
        cause: 'Enquadramento tributário atual menos eficiente para a faixa de faturamento e estrutura de margem/folha.',
        metricLabel: `Economia potencial: R$ ${potentialAnnualTaxSavings.toLocaleString('pt-BR')}/ano`,
        recommendedAction: `Realizar estudo contábil formal para migração para ${bestRegime.label} na próxima janela fiscal.`,
      });
    }

    if (fatorRAnnualNetSavings >= 4000) {
      findings.push({
        id: 'fator-r-opportunity',
        severity: 'oportunidade',
        perspective: 'financeira',
        title: `Oportunidade Fator R: migrar do Anexo V para Anexo III`,
        description: `Folha + Pró-labore representa ${fatorRPct.toFixed(1)}% da receita (mínimo 28%). Ajustar R$ ${fatorRAdditionalPayrollNeeded.toLocaleString('pt-BR')}/mês no pró-labore/folha pode gerar economia líquida estimada de R$ ${fatorRAnnualNetSavings.toLocaleString('pt-BR')}/ano.`,
        cause: 'Serviço tributado no Anexo V (alíquota inicial 15,5%) quando poderia enquadrar no Anexo III (a partir de 6%).',
        metricLabel: `Economia líquida est.: R$ ${fatorRAnnualNetSavings.toLocaleString('pt-BR')}/ano`,
        recommendedAction: 'Validar com o contador o planejamento mensal de pró-labore para manter Fator R ≥ 28%.',
      });
    }

    if (debtService > 0 && freeCashFlowAfterDebt < 0 && netProfit >= 0) {
      findings.push({
        id: 'debt-service-pressure',
        severity: 'alta',
        perspective: 'financeira',
        title: 'Parcelas de dívidas consomem todo o lucro operacional',
        description: `A operação gera lucro de R$ ${netProfit.toLocaleString('pt-BR')}/mês, mas o serviço da dívida (R$ ${debtService.toLocaleString('pt-BR')}/mês) deixa o caixa livre negativo em R$ ${Math.abs(freeCashFlowAfterDebt).toLocaleString('pt-BR')}.`,
        cause: 'Endividamento de curto prazo ou juros elevados incompatíveis com a geração de EBITDA.',
        metricLabel: `Fluxo após dívidas: -R$ ${Math.abs(freeCashFlowAfterDebt).toLocaleString('pt-BR')}/mês`,
        recommendedAction: 'Reestruturar perfil das dívidas (alongamento de prazos/redução de taxa) e priorizar geração de caixa.',
      });
    }
  }

  return {
    monthlyRevenue,
    rbt12Effective,
    ticketMedio,
    deductionsValue,
    estimatedTaxValue,
    effectiveTaxRatePct,
    netRevenue,
    totalVariableCosts,
    totalVariableWithTaxes,
    grossProfit,
    grossMarginPct,
    contributionMargin,
    contributionMarginPct,
    totalFixedCosts,
    ebitda,
    ebitdaMarginPct,
    netProfit,
    netMarginPct,
    freeCashFlowAfterDebt,
    breakEvenOperational,
    breakEvenFinancial,
    breakEvenEconomic,
    breakEvenSalesCount,
    safetyMarginPct,
    suggestedMarkupMultiplier,
    suggestedMarkupDivisor,
    operationalCycleDays,
    financialCycleDays,
    acoEstimated,
    pcoEstimated,
    ncgValue,
    ncgPctRevenue,
    treasuryBalance,
    cashRunwayMonths,
    fixedCostRatioPct,
    payrollRatioPct,
    fatorRPct,
    fatorRApplicable,
    fatorRAdditionalPayrollNeeded,
    fatorRAnnualNetSavings,
    taxComparison,
    bestRegime,
    currentRegimeSummary,
    potentialAnnualTaxSavings,
    findings,
  };
}
