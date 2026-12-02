import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calculator,
  Check,
  CheckSquare,
  Compass,
  Factory,
  Link2,
  Scale,
  ShoppingBag,
  Sparkles,
  Square,
  TrendingUp,
  Wallet,
  Wrench,
} from 'lucide-react';
import type {
  BusinessActivityType,
  Company,
  InitialAnalysisInput,
  InitialAnalysisResult,
  TaxRegimeKey,
} from '../../types';
import {
  SME_PROFILE_PRESETS,
  evaluateGuideSteps,
  type GuideStepId,
  type SuggestedProfileAction,
} from '../../utils/initialAnalysisGuide';
import { mapTaxRegimeKeyToLabel } from '../../utils/initialAnalysisEngine';
import {
  MONTHS_PT_FULL,
  formatBRNumber,
  formatCompactBR,
  formatCurrencyBR,
  formatPercentBR,
} from '../../utils/brNumber';
import { BrNumericInput } from '../ui/BrNumericInput';
import { SearchableSelect } from '../ui/SearchableSelect';

export interface GuideSyncOptions {
  syncIndicatorsAndEntries: boolean;
  syncDiagnostics: boolean;
  syncMindMap: boolean;
  syncGoalsAndActions: boolean;
  updateCompanyTaxRegime: boolean;
}

interface InteractiveDiscoveryGuideProps {
  company: Company;
  input: InitialAnalysisInput;
  analysis: InitialAnalysisResult;
  suggestedActions: SuggestedProfileAction[];
  selectedActionIds: Set<string>;
  onToggleAction: (id: string) => void;
  onSelectAllActions: (mode: 'all' | 'priority') => void;
  onUpdateField: <K extends keyof InitialAnalysisInput>(
    key: K,
    value: InitialAnalysisInput[K]
  ) => void;
  onApplyProfileSample: (activityType: BusinessActivityType) => void;
  applyYear: number;
  applyMonth: number;
  onChangeApplyPeriod: (year: number, month: number) => void;
  syncOptions: GuideSyncOptions;
  onChangeSyncOptions: (next: GuideSyncOptions) => void;
  applying: boolean;
  onFinishAndConnect: () => void;
  onOpenFullPanel: () => void;
}

const TAX_REGIME_OPTIONS: { value: TaxRegimeKey; label: string }[] = [
  { value: 'simples_nacional', label: 'Simples Nacional' },
  { value: 'lucro_presumido', label: 'Lucro Presumido' },
  { value: 'lucro_real', label: 'Lucro Real' },
  { value: 'mei', label: 'MEI' },
];

const PROFILE_ICONS: Record<BusinessActivityType, React.ComponentType<{ className?: string }>> = {
  comercio: ShoppingBag,
  servicos: Building2,
  industria: Factory,
  misto: Wrench,
};

const STEP_ORDER: GuideStepId[] = ['taxes', 'margins', 'breakeven', 'ncg', 'actions'];

const PRIORITY_TEXT: Record<'critica' | 'alta' | 'media', { label: string; cls: string }> = {
  critica: { label: 'Crítica', cls: 'text-rose-600 dark:text-rose-400' },
  alta: { label: 'Alta', cls: 'text-amber-600 dark:text-amber-400' },
  media: { label: 'Recomendada', cls: 'text-indigo-600 dark:text-indigo-400' },
};

export const InteractiveDiscoveryGuide: React.FC<InteractiveDiscoveryGuideProps> = ({
  company,
  input,
  analysis,
  suggestedActions,
  selectedActionIds,
  onToggleAction,
  onSelectAllActions,
  onUpdateField,
  onApplyProfileSample,
  applyYear,
  applyMonth,
  onChangeApplyPeriod,
  syncOptions,
  onChangeSyncOptions,
  applying,
  onFinishAndConnect,
  onOpenFullPanel,
}) => {
  const [step, setStep] = useState<GuideStepId>('taxes');

  const profile = SME_PROFILE_PRESETS[input.activityType];
  const selectedCount = suggestedActions.filter((a) => selectedActionIds.has(a.id)).length;
  const steps = useMemo(
    () => evaluateGuideSteps(input, analysis, selectedCount),
    [input, analysis, selectedCount]
  );

  const currentIdx = STEP_ORDER.indexOf(step);
  const canGoPrev = currentIdx > 0;
  const canGoNext = currentIdx < STEP_ORDER.length - 1;
  const hasRevenue = analysis.monthlyRevenue > 0;

  const goPrev = () => {
    if (canGoPrev) setStep(STEP_ORDER[currentIdx - 1]);
  };
  const goNext = () => {
    if (canGoNext) setStep(STEP_ORDER[currentIdx + 1]);
  };

  return (
    <section
      data-testid="interactive-discovery-guide"
      className="space-y-4"
    >
      {/* 5-Step Guided Discovery Stepper */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs">
            <Compass className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span className="font-semibold text-slate-900 dark:text-white">
              Guia Interativo de Diagnóstico Inicial
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500 dark:text-slate-400">
              Perfil ativo: <strong className="text-slate-800 dark:text-slate-200">{profile.label}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onApplyProfileSample(input.activityType)}
              data-testid="guide-fill-sample-btn"
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Simular exemplo ({profile.shortLabel})</span>
            </button>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <button
              type="button"
              onClick={onOpenFullPanel}
              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
            >
              Ver painel completo
            </button>
          </div>
        </div>

        <div className="mt-2.5 grid grid-cols-2 md:grid-cols-5 gap-2">
          {steps.map((s) => {
            const isActive = s.id === step;
            return (
              <button
                key={s.id}
                type="button"
                data-guide-step={s.id}
                onClick={() => setStep(s.id)}
                className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                  isActive
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/15'
                    : s.completed
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 hover:border-slate-300 dark:hover:border-slate-700'
                      : 'border-dashed border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`text-xs font-semibold truncate ${
                      isActive
                        ? 'text-indigo-700 dark:text-indigo-300'
                        : 'text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    {s.shortLabel}
                  </span>
                  {s.completed ? (
                    <span className="w-4 h-4 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5" />
                    </span>
                  ) : (
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {s.number}/5
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                  {s.headlineMetric}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Guided Step Body: Left Question Card (7 cols) + Right Live Discovery Card (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT 7 COLS: Focused Step Inputs / Suggested Actions */}
        <div className="xl:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
          {/* STEP 1: PERFIL & IMPOSTOS */}
          {step === 'taxes' && (
            <>
              <div>
                <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  Etapa 1 de 5 · Perfil da Empresa & Impostos
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                  Qual é o perfil da empresa e quanto ela fatura por mês?
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Escolha o perfil para calibrar os benchmarks de margem, ciclo financeiro, tabela tributária e as ações recomendadas automaticamente.
                </p>
              </div>

              {/* Interactive SME Profile Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(Object.keys(SME_PROFILE_PRESETS) as BusinessActivityType[]).map((key) => {
                  const preset = SME_PROFILE_PRESETS[key];
                  const Icon = PROFILE_ICONS[key];
                  const active = input.activityType === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      data-profile-card={key}
                      onClick={() => onUpdateField('activityType', key)}
                      className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-500/15'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
                            }`}
                          />
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {preset.label}
                          </span>
                        </div>
                        <span className="shrink-0 whitespace-nowrap text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          MC ref. ≥ {preset.mcBenchmarkPct}%
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {preset.examples}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Regime tributário atual
                  </label>
                  <SearchableSelect
                    ariaLabel="Regime tributário atual"
                    clearable={false}
                    value={input.currentTaxRegime}
                    onChange={(v) => onUpdateField('currentTaxRegime', v as TaxRegimeKey)}
                    options={TAX_REGIME_OPTIONS}
                  />
                </div>
                <BrNumericInput
                  label="Faturamento bruto mensal médio *"
                  ariaLabel="Faturamento bruto mensal médio"
                  unit="currency"
                  value={input.monthlyRevenue}
                  onConfirm={(v) => onUpdateField('monthlyRevenue', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Faturamento acumulado 12 meses (RBT12)"
                  ariaLabel="Faturamento últimos 12 meses"
                  unit="currency"
                  placeholder="Automático (12× mensal)"
                  value={input.rbt12}
                  onConfirm={(v) => onUpdateField('rbt12', v !== null && v > 0 ? v : null)}
                />
                <BrNumericInput
                  label="Qtde. de vendas / atendimentos no mês"
                  ariaLabel="Quantidade de vendas no mês"
                  unit="integer"
                  value={input.monthlySalesCount}
                  onConfirm={(v) =>
                    onUpdateField('monthlySalesCount', Math.max(0, Math.round(v ?? 0)))
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-2 border-t border-slate-100 dark:border-slate-800">
                <BrNumericInput
                  label="Alíquota efetiva real (%)"
                  ariaLabel="Alíquota real atual"
                  unit="percent"
                  decimals={2}
                  placeholder="Auto tabela"
                  value={input.customEffectiveTaxPct}
                  onConfirm={(v) =>
                    onUpdateField(
                      'customEffectiveTaxPct',
                      v !== null && v >= 0 ? Math.min(60, v) : null
                    )
                  }
                />
                <BrNumericInput
                  label="ISS municipal (%)"
                  ariaLabel="ISS municipal"
                  unit="percent"
                  decimals={1}
                  value={input.issRatePct}
                  onConfirm={(v) => onUpdateField('issRatePct', Math.min(5, Math.max(2, v ?? 3)))}
                />
                <BrNumericInput
                  label="ICMS líquido (%)"
                  ariaLabel="ICMS líquido"
                  unit="percent"
                  decimals={1}
                  value={input.icmsEffectivePct}
                  onConfirm={(v) =>
                    onUpdateField('icmsEffectivePct', Math.min(25, Math.max(0, v ?? 7)))
                  }
                />
              </div>
            </>
          )}

          {/* STEP 2: MARGENS & CUSTOS VARIÁVEIS */}
          {step === 'margins' && (
            <>
              <div>
                <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  Etapa 2 de 5 · Margens & Custos Variáveis
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                  Quanto sobra de cada venda antes das despesas fixas?
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Informe apenas os gastos que acontecem quando a empresa vende (mercadoria/insumos, cartão, comissões, frete). Isso revela a Margem Bruta, a Margem de Contribuição e o Markup.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
                <BrNumericInput
                  label={
                    input.activityType === 'servicos'
                      ? 'Custo direto da entrega / terceiros'
                      : input.activityType === 'industria'
                        ? 'Matéria-prima e insumos de produção (CPV)'
                        : 'CMV — Custo das mercadorias vendidas'
                  }
                  ariaLabel="CMV ou custo direto"
                  unit="currency"
                  value={input.cmvOrDirectCost}
                  onConfirm={(v) => onUpdateField('cmvOrDirectCost', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Taxas de cartão, PIX e marketplaces"
                  ariaLabel="Taxas de cartão e marketplace"
                  unit="currency"
                  value={input.cardAndMarketplaceFees}
                  onConfirm={(v) => onUpdateField('cardAndMarketplaceFees', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Comissões sobre vendas"
                  ariaLabel="Comissões sobre vendas"
                  unit="currency"
                  value={input.salesCommissions}
                  onConfirm={(v) => onUpdateField('salesCommissions', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Outros custos variáveis (embalagem, frete)"
                  ariaLabel="Outros custos variáveis"
                  unit="currency"
                  value={input.otherVariableCosts}
                  onConfirm={(v) => onUpdateField('otherVariableCosts', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Devoluções e descontos médios (%)"
                  ariaLabel="Devoluções e descontos"
                  unit="percent"
                  decimals={1}
                  value={input.salesDeductionsPct}
                  onConfirm={(v) =>
                    onUpdateField('salesDeductionsPct', Math.min(50, Math.max(0, v ?? 0)))
                  }
                />
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                <strong className="text-slate-900 dark:text-white">Dica para {profile.shortLabel}:</strong>{' '}
                {profile.keyFocus}.
              </div>
            </>
          )}

          {/* STEP 3: PONTO DE EQUILÍBRIO & ESTRUTURA FIXA */}
          {step === 'breakeven' && (
            <>
              <div>
                <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  Etapa 3 de 5 · Ponto de Equilíbrio & Lucro Alvo
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                  Quanto custa manter a empresa de portas abertas todo mês?
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Some despesas fixas, folha e pró-labore. Informar dívidas e lucro desejado revela o Ponto de Equilíbrio Operacional, Financeiro e Econômico.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
                <BrNumericInput
                  label="Despesas fixas (aluguel, luz, sistemas, marketing fixo)"
                  ariaLabel="Despesas fixas operacionais"
                  unit="currency"
                  value={input.fixedExpenses}
                  onConfirm={(v) => onUpdateField('fixedExpenses', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Folha de pagamento + encargos"
                  ariaLabel="Folha de pagamento e encargos"
                  unit="currency"
                  value={input.payrollTotal}
                  onConfirm={(v) => onUpdateField('payrollTotal', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Pró-labore dos sócios (entra no Fator R)"
                  ariaLabel="Pró-labore dos sócios"
                  unit="currency"
                  value={input.proLabore}
                  onConfirm={(v) => onUpdateField('proLabore', Math.max(0, v ?? 0))}
                />
                <BrNumericInput
                  label="Parcelas de empréstimos / financiamentos (mês)"
                  ariaLabel="Parcelas mensais de dívidas"
                  unit="currency"
                  value={input.debtServiceMonthly}
                  onConfirm={(v) => onUpdateField('debtServiceMonthly', Math.max(0, v ?? 0))}
                />
              </div>

              <BrNumericInput
                label="Lucro líquido mensal desejado pelo empresário (gera meta automática)"
                ariaLabel="Lucro líquido mensal desejado"
                unit="currency"
                value={input.desiredProfit}
                onConfirm={(v) => onUpdateField('desiredProfit', Math.max(0, v ?? 0))}
              />
            </>
          )}

          {/* STEP 4: CAPITAL DE GIRO (NCG) & CAIXA */}
          {step === 'ncg' && (
            <>
              <div>
                <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  Etapa 4 de 5 · Capital de Giro (NCG), Prazos & Caixa
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                  Em quantos dias a empresa recebe, gira estoque e paga fornecedores?
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Mesmo empresas lucrativas quebram por falta de giro. Os prazos médios (PMR, PME e PMP) e o caixa atual mostram se a operação exige capital de giro além do disponível.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <BrNumericInput
                  label="PMR — Prazo recebimento"
                  ariaLabel="Prazo médio de recebimento em dias"
                  unit="days"
                  decimals={0}
                  value={input.pmrDays}
                  onConfirm={(v) =>
                    onUpdateField('pmrDays', Math.min(365, Math.max(0, Math.round(v ?? 0))))
                  }
                />
                <BrNumericInput
                  label="PME — Prazo de estoque"
                  ariaLabel="Prazo médio de estoque em dias"
                  unit="days"
                  decimals={0}
                  value={input.pmeDays}
                  onConfirm={(v) =>
                    onUpdateField('pmeDays', Math.min(365, Math.max(0, Math.round(v ?? 0))))
                  }
                />
                <BrNumericInput
                  label="PMP — Prazo fornecedores"
                  ariaLabel="Prazo médio de pagamento em dias"
                  unit="days"
                  decimals={0}
                  value={input.pmpDays}
                  onConfirm={(v) =>
                    onUpdateField('pmpDays', Math.min(365, Math.max(0, Math.round(v ?? 0))))
                  }
                />
              </div>

              <BrNumericInput
                label="Saldo de caixa e bancos disponível hoje"
                ariaLabel="Saldo de caixa atual"
                unit="currency"
                value={input.currentCashBalance}
                onConfirm={(v) => onUpdateField('currentCashBalance', Math.max(0, v ?? 0))}
              />

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Saldos patrimoniais reais (opcional — deixe em branco para estimar pelos prazos)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <BrNumericInput
                    label="Contas a Receber"
                    ariaLabel="Saldo de contas a receber"
                    unit="currency"
                    placeholder="Auto PMR"
                    value={input.accountsReceivable}
                    onConfirm={(v) =>
                      onUpdateField('accountsReceivable', v !== null && v >= 0 ? v : null)
                    }
                  />
                  <BrNumericInput
                    label="Estoque Atual"
                    ariaLabel="Saldo de estoque atual"
                    unit="currency"
                    placeholder="Auto PME"
                    value={input.inventoryValue}
                    onConfirm={(v) =>
                      onUpdateField('inventoryValue', v !== null && v >= 0 ? v : null)
                    }
                  />
                  <BrNumericInput
                    label="Contas a Pagar"
                    ariaLabel="Saldo de contas a pagar"
                    unit="currency"
                    placeholder="Auto PMP"
                    value={input.accountsPayable}
                    onConfirm={(v) =>
                      onUpdateField('accountsPayable', v !== null && v >= 0 ? v : null)
                    }
                  />
                </div>
              </div>
            </>
          )}

          {/* STEP 5: AÇÕES SUGERIDAS PELO PERFIL & CONEXÃO */}
          {step === 'actions' && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    Etapa 5 de 5 · Ações Sugeridas para {profile.label}
                  </div>
                  <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                    Selecione as ações 5W2H para alimentar o plano da empresa
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Ações geradas automaticamente a partir do perfil de <strong>{profile.shortLabel}</strong> e dos indicadores descobertos nas etapas anteriores.
                  </p>
                </div>
                {suggestedActions.length > 0 && (
                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectAllActions('priority')}
                      className="font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                    >
                      Prioritárias
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => onSelectAllActions('all')}
                      className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Todas ({suggestedActions.length})
                    </button>
                  </div>
                )}
              </div>

              {!hasRevenue ? (
                <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Volte à Etapa 1 e informe o faturamento mensal da empresa para gerar as sugestões personalizadas de ações.
                </div>
              ) : (
                <div data-testid="guide-suggested-actions-list" className="space-y-2.5">
                  {suggestedActions.map((act) => {
                    const checked = selectedActionIds.has(act.id);
                    const prio = PRIORITY_TEXT[act.priority];
                    return (
                      <div
                        key={act.id}
                        role="checkbox"
                        aria-checked={checked}
                        tabIndex={0}
                        onClick={() => onToggleAction(act.id)}
                        onKeyDown={(e) => {
                          if (e.key === ' ' || e.key === 'Enter') {
                            e.preventDefault();
                            onToggleAction(act.id);
                          }
                        }}
                        className={`rounded-lg border p-3.5 transition-colors cursor-pointer ${
                          checked
                            ? 'border-indigo-400 dark:border-indigo-600 bg-indigo-50/40 dark:bg-indigo-950/25'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 text-indigo-600 dark:text-indigo-400 shrink-0">
                            {checked ? (
                              <CheckSquare className="w-4 h-4" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {act.title}
                              </span>
                              <span className="text-[11px] font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                                {act.impactLabel}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className={`font-semibold ${prio.cls}`}>{prio.label}</span>
                              <span> · {act.pillarLabel}</span>
                              <span> · Resp.: {act.who}</span>
                            </div>
                            <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                              <strong>Por quê:</strong> {act.why}
                            </p>
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              <strong className="text-slate-800 dark:text-slate-200">Como executar:</strong>{' '}
                              {act.how}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* Bottom Stepper Navigation */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={goPrev}
              disabled={!canGoPrev}
              className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Etapa anterior</span>
            </button>

            {canGoNext ? (
              <button
                type="button"
                onClick={goNext}
                data-testid="guide-next-step-btn"
                className="btn-gold-primary h-9 px-4 rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Próxima etapa</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onFinishAndConnect}
                disabled={!hasRevenue || applying}
                data-testid="guide-finish-apply-btn"
                className="btn-gold-primary h-9 px-4 rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>
                  {applying
                    ? 'Alimentando sistema...'
                    : `Finalizar Guia e Alimentar Sistema (${selectedCount} ações)`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* RIGHT 5 COLS: Context-Aware Live Discovery Card */}
        <aside className="xl:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          {step === 'taxes' && (
            <>
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Descoberta Tributária em Tempo Real
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Alíquota efetiva</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                    {hasRevenue ? formatPercentBR(analysis.effectiveTaxRatePct, 2) : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    {hasRevenue ? `${formatCurrencyBR(analysis.estimatedTaxValue)}/mês` : 'Aguardando receita'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Ticket médio</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {analysis.ticketMedio !== null ? formatCurrencyBR(analysis.ticketMedio) : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    RBT12: {hasRevenue ? formatCompactBR(analysis.rbt12Effective, 'currency') : '—'}
                  </div>
                </div>
              </div>

              {hasRevenue && (
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Comparativo rápido de regimes (carga total/mês)
                  </div>
                  {analysis.taxComparison
                    .filter((t) => t.eligible)
                    .map((item) => {
                      const isBest = analysis.bestRegime?.regime === item.regime;
                      return (
                        <div
                          key={item.regime}
                          className="flex items-center justify-between gap-2 py-1.5 text-xs border-b last:border-b-0 border-slate-100 dark:border-slate-800/70"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {item.label}
                            </span>
                            {isBest && (
                              <span className="ml-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                · Menor carga
                              </span>
                            )}
                          </div>
                          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatCurrencyBR(item.monthlyTotalBurden)} ({formatPercentBR(item.effectiveTotalBurdenPct, 1)})
                          </span>
                        </div>
                      );
                    })}
                </div>
              )}

              {hasRevenue && analysis.fatorRApplicable && analysis.fatorRAnnualNetSavings > 0 && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 text-xs text-emerald-900 dark:text-emerald-200">
                  <strong>Fator R detectado:</strong> economia líquida estimada de{' '}
                  <strong className="font-mono">{formatCurrencyBR(analysis.fatorRAnnualNetSavings)}/ano</strong>{' '}
                  ao migrar do Anexo V para o Anexo III.
                </div>
              )}
            </>
          )}

          {step === 'margins' && (
            <>
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Descoberta de Margens & Precificação
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Margem de Contribuição
                  </div>
                  <div
                    className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                      !hasRevenue
                        ? 'text-slate-900 dark:text-white'
                        : analysis.contributionMarginPct >= profile.mcBenchmarkPct
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {hasRevenue ? formatPercentBR(analysis.contributionMarginPct, 1) : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Ref. {profile.shortLabel}: ≥ {profile.mcBenchmarkPct}%
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">MC em Reais</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {hasRevenue ? formatCurrencyBR(analysis.contributionMargin) : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Margem Bruta: {hasRevenue ? formatPercentBR(analysis.grossMarginPct, 1) : '—'}
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Total custos variáveis (ex-impostos)</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                    {formatCurrencyBR(analysis.totalVariableCosts)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Impostos + deduções sobre vendas</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                    {formatCurrencyBR(analysis.estimatedTaxValue + analysis.deductionsValue)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Markup sugerido (p/ lucro alvo)</span>
                  <span className="font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
                    {analysis.suggestedMarkupMultiplier !== null
                      ? `${formatBRNumber(analysis.suggestedMarkupMultiplier, 2)}x`
                      : 'Ajustar custos/lucro'}
                  </span>
                </div>
              </div>
            </>
          )}

          {step === 'breakeven' && (
            <>
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Descoberta do Ponto de Equilíbrio
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">PE Operacional</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {analysis.breakEvenOperational !== null
                      ? formatCurrencyBR(analysis.breakEvenOperational)
                      : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    {analysis.breakEvenSalesCount !== null
                      ? `${formatBRNumber(analysis.breakEvenSalesCount, 0)} vendas/mês`
                      : 'Paga custos fixos'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Lucro Líquido</div>
                  <div
                    className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                      analysis.netProfit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {hasRevenue ? formatCurrencyBR(analysis.netProfit) : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Margem: {hasRevenue ? formatPercentBR(analysis.netMarginPct, 1) : '—'}
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">PE Financeiro (c/ parcelas de dívida)</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                    {analysis.breakEvenFinancial !== null
                      ? formatCurrencyBR(analysis.breakEvenFinancial)
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">PE Econômico (c/ lucro desejado)</span>
                  <span className="font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
                    {analysis.breakEvenEconomic !== null
                      ? formatCurrencyBR(analysis.breakEvenEconomic)
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Margem de Segurança</span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      (analysis.safetyMarginPct ?? 0) < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : (analysis.safetyMarginPct ?? 0) < 15
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {analysis.safetyMarginPct !== null
                      ? formatPercentBR(analysis.safetyMarginPct, 1)
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Caixa livre após dívidas</span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      analysis.freeCashFlowAfterDebt >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatCurrencyBR(analysis.freeCashFlowAfterDebt)}
                  </span>
                </div>
              </div>
            </>
          )}

          {step === 'ncg' && (
            <>
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Descoberta de Giro (NCG) & Caixa
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">NCG Estimada</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
                    {formatCurrencyBR(analysis.ncgValue)}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Ciclo fin.: {analysis.financialCycleDays} dias
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Saldo de Tesouraria</div>
                  <div
                    className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                      analysis.treasuryBalance < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {formatCurrencyBR(analysis.treasuryBalance)}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Fôlego:{' '}
                    {analysis.cashRunwayMonths !== null
                      ? `${formatBRNumber(analysis.cashRunwayMonths, 1)} meses`
                      : '—'}
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">ACO (Contas a Receber + Estoque)</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                    {formatCurrencyBR(analysis.acoEstimated)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">PCO (Fornecedores a Pagar)</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                    {formatCurrencyBR(analysis.pcoEstimated)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Referência típica ({profile.shortLabel})</span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {profile.typicalCycleDays}
                  </span>
                </div>
              </div>
            </>
          )}

          {step === 'actions' && (
            <>
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Alimentar o Restante do Sistema
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Confirme a competência inicial e os módulos de <strong>{company.tradeName}</strong> que receberão os dados coletados neste guia.
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Mês de referência
                  </label>
                  <SearchableSelect
                    ariaLabel="Mês da linha de base do guia"
                    clearable={false}
                    value={String(applyMonth)}
                    onChange={(v) => onChangeApplyPeriod(applyYear, Number(v))}
                    options={MONTHS_PT_FULL.map((m, idx) => ({
                      value: String(idx + 1),
                      label: m,
                    }))}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Ano de referência
                  </label>
                  <SearchableSelect
                    ariaLabel="Ano da linha de base do guia"
                    clearable={false}
                    value={String(applyYear)}
                    onChange={(v) => onChangeApplyPeriod(Number(v), applyMonth)}
                    options={[2024, 2025, 2026, 2027].map((y) => ({
                      value: String(y),
                      label: String(y),
                    }))}
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                {[
                  {
                    key: 'syncIndicatorsAndEntries' as const,
                    label: 'Indicadores, Lançamentos 12M & Dashboard',
                    detail: '23 KPIs essenciais + fórmulas recalculadas',
                  },
                  {
                    key: 'syncDiagnostics' as const,
                    label: 'Diagnóstico Empresarial (Matriz GUT)',
                    detail: `${analysis.findings.length} achado(s) detectado(s)`,
                  },
                  {
                    key: 'syncMindMap' as const,
                    label: 'Mapa Mental Estratégico',
                    detail: 'Ramo Raio-X Financeiro & Tributário',
                  },
                  {
                    key: 'syncGoalsAndActions' as const,
                    label: 'Metas & Planos de Ação 5W2H',
                    detail: `${selectedCount} ação(ões) selecionada(s) + metas de lucro/PE/NCG`,
                  },
                  {
                    key: 'updateCompanyTaxRegime' as const,
                    label: `Atualizar regime da empresa (${mapTaxRegimeKeyToLabel(input.currentTaxRegime)})`,
                    detail: 'Sincroniza o cadastro da empresa',
                  },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-start gap-2.5 p-2 rounded-lg border border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={syncOptions[opt.key]}
                      onChange={(e) =>
                        onChangeSyncOptions({ ...syncOptions, [opt.key]: e.target.checked })
                      }
                      className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-slate-900 dark:text-white">{opt.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{opt.detail}</div>
                    </div>
                  </label>
                ))}
              </div>
            </>
          )}

          {/* Persistent 4-Pillar Mini Summary Strip inside Live Preview */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
            <div className="flex justify-between gap-1 text-slate-500 dark:text-slate-400">
              <span>Impostos:</span>
              <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {hasRevenue ? formatPercentBR(analysis.effectiveTaxRatePct, 1) : '—'}
              </strong>
            </div>
            <div className="flex justify-between gap-1 text-slate-500 dark:text-slate-400">
              <span>MC:</span>
              <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {hasRevenue ? formatPercentBR(analysis.contributionMarginPct, 1) : '—'}
              </strong>
            </div>
            <div className="flex justify-between gap-1 text-slate-500 dark:text-slate-400">
              <span>Equilíbrio:</span>
              <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {analysis.breakEvenOperational !== null
                  ? formatCompactBR(analysis.breakEvenOperational, 'currency')
                  : '—'}
              </strong>
            </div>
            <div className="flex justify-between gap-1 text-slate-500 dark:text-slate-400">
              <span>NCG:</span>
              <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {hasRevenue ? formatCompactBR(analysis.ncgValue, 'currency') : '—'}
              </strong>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
};
