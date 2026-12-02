import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  HelpCircle,
  LogOut,
  Minus,
  Target,
  XCircle,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ClientPortalPayload,
  ClientSemaphoreStatus,
  ResolvedClientActionsBlock,
  ResolvedClientEvolutionBlock,
  ResolvedClientGoalsBlock,
  ResolvedClientKpiBlock,
  ResolvedClientNoteBlock,
  ResolvedClientPortalBlock,
} from '../../types';
import {
  MONTHS_PT_FULL,
  formatCompactBR,
  formatIndicatorValue,
  formatPercentBR,
} from '../../utils/brNumber';

interface ClientPortalViewProps {
  payload: ClientPortalPayload;
  userName?: string;
  onChangePeriod: (year: number, month: number) => void;
  onLogout?: () => void;
  onExitPreview?: () => void;
  loading?: boolean;
}

function formatDateBR(iso: string): string {
  if (!iso) return '—';
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return iso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function formatPeriodKeyLabel(periodKey: string): string {
  const match = periodKey.match(/^(\d{4})-(\d{2})$/);
  if (!match) return periodKey;
  const m = Number(match[2]);
  return `${MONTHS_PT_FULL[m - 1] || match[2]} de ${match[1]}`;
}

function SemaphoreLabel({
  status,
  label,
}: {
  status: ClientSemaphoreStatus;
  label: string;
}) {
  if (status === 'good') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'warning') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'bad') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700">
        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
      <Minus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function InfoTooltipButton({
  title,
  explanation,
}: {
  title: string;
  explanation: string;
}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;

  if (!explanation) return null;

  return (
    <div
      className="relative inline-flex shrink-0"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={() => setPinned((prev) => !prev)}
        onBlur={() => {
          setPinned(false);
          setHovered(false);
        }}
        aria-label={`O que significa ${title}`}
        aria-expanded={open}
        className="w-6 h-6 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
      >
        <HelpCircle className="w-4 h-4" />
      </button>

      {open && (
        <div
          role="tooltip"
          className="absolute right-0 top-full mt-2 z-30 w-64 max-w-[calc(100vw-2.5rem)] rounded-xl bg-slate-900 text-white p-3.5 shadow-lg text-xs leading-relaxed"
        >
          <div className="font-semibold text-white mb-1">{title}</div>
          <p className="text-slate-200">{explanation}</p>
        </div>
      )}
    </div>
  );
}

function KpiCardItem({ block }: { block: ResolvedClientKpiBlock }) {
  const isLowerBetter = block.direction === 'lower_better';
  const momPositive =
    block.momPct !== null &&
    (isLowerBetter ? block.momPct <= 0 : block.momPct >= 0);

  return (
    <article
      data-testid="portal-kpi-card"
      className="rounded-xl bg-white border border-slate-200/90 p-5 flex flex-col justify-between transition-colors hover:border-slate-300"
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-700 leading-snug">
            {block.friendlyName}
          </h3>
          <InfoTooltipButton
            title={block.friendlyName}
            explanation={block.shortExplanation}
          />
        </div>

        <div className="mt-3 font-mono text-2xl sm:text-[28px] font-bold tracking-tight text-slate-950 tabular-nums">
          {block.value !== null
            ? formatIndicatorValue(block.value, block.unit, 2, block.customUnit)
            : '—'}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {block.momPct !== null ? (
            <span
              className={`inline-flex items-center gap-0.5 font-mono font-semibold tabular-nums ${
                momPositive ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {block.momPct >= 0 ? (
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {block.momPct >= 0 ? '+' : ''}
              {formatPercentBR(block.momPct, 1)}
            </span>
          ) : (
            <span className="text-slate-400">Sem comparativo anterior</span>
          )}
          {block.momPct !== null && (
            <span className="text-slate-500">vs mês anterior</span>
          )}
        </div>
      </div>

      <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
        <div className="text-xs text-slate-500">
          {block.targetValue !== null ? (
            <>
              Meta:{' '}
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                {formatIndicatorValue(block.targetValue, block.unit, 2, block.customUnit)}
              </span>
            </>
          ) : (
            <span>Acompanhamento mensal</span>
          )}
        </div>
        <SemaphoreLabel status={block.semaphore} label={block.semaphoreLabel} />
      </div>
    </article>
  );
}

function EvolutionChartBlock({ block }: { block: ResolvedClientEvolutionBlock }) {
  const hasAnyData = block.points.some((p) => p.value !== null);
  const hasTargetLine = block.points.some((p) => p.target !== null);

  return (
    <section
      data-testid="portal-evolution-chart"
      className="rounded-xl bg-white border border-slate-200/90 p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
            {block.friendlyName}
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>Últimos 12 meses</span>
            {hasTargetLine && block.targetValue !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Meta atual:{' '}
                  <strong className="font-mono text-slate-800 tabular-nums">
                    {formatIndicatorValue(block.targetValue, block.unit, 2, block.customUnit)}
                  </strong>
                </span>
              </>
            )}
          </div>
        </div>
        <InfoTooltipButton
          title={block.friendlyName}
          explanation={block.shortExplanation}
        />
      </div>

      {!hasAnyData ? (
        <div className="h-56 flex items-center justify-center text-sm text-slate-500 bg-slate-50 rounded-lg border border-slate-100">
          Ainda não há lançamentos registrados nos últimos 12 meses para este indicador.
        </div>
      ) : (
        <div className="h-64 sm:h-72 w-full overflow-hidden">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={block.points}
              margin={{ top: 10, right: 14, left: 0, bottom: 4 }}
            >
              <defs>
                <linearGradient id={`portalArea-${block.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1E3A8A" stopOpacity={0.18} />
                  <stop offset="100%" stopColor="#1E3A8A" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#64748B' }}
                axisLine={{ stroke: '#E2E8F0' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748B' }}
                axisLine={false}
                tickLine={false}
                width={68}
                tickFormatter={(v) =>
                  block.unit === 'percent'
                    ? `${Number(v).toFixed(0)}%`
                    : formatCompactBR(Number(v), block.unit)
                }
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '10px',
                  color: '#0F172A',
                  fontSize: '12px',
                  boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.12)',
                }}
                labelStyle={{ color: '#475569', marginBottom: 4, fontWeight: 600 }}
                itemStyle={{ fontWeight: 600 }}
                formatter={(val: unknown, name?: string | number) => {
                  const num = typeof val === 'number' ? val : null;
                  const formatted =
                    num !== null
                      ? formatIndicatorValue(num, block.unit, 2, block.customUnit)
                      : 'Sem dado';
                  return [formatted, String(name) === 'target' ? 'Meta' : 'Realizado'];
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                name="Realizado"
                stroke="#1E3A8A"
                strokeWidth={2.5}
                fill={`url(#portalArea-${block.id})`}
                connectNulls
                dot={{ r: 3.5, fill: '#1E3A8A', strokeWidth: 0 }}
                activeDot={{ r: 5, fill: '#1E3A8A' }}
              />
              {hasTargetLine && (
                <Line
                  type="monotone"
                  dataKey="target"
                  name="target"
                  stroke="#15803D"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={false}
                  connectNulls
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function GoalsVsRealizedBlock({ block }: { block: ResolvedClientGoalsBlock }) {
  return (
    <section
      data-testid="portal-goals-block"
      className="rounded-xl bg-white border border-slate-200/90 p-5 sm:p-6"
    >
      <div className="flex items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2">
          <Target className="w-4 h-4 text-slate-700" aria-hidden="true" />
          <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
            {block.title}
          </h3>
        </div>
        <span className="text-xs text-slate-500">
          {block.items.length} {block.items.length === 1 ? 'meta acompanhada' : 'metas acompanhadas'}
        </span>
      </div>

      {block.items.length === 0 ? (
        <p className="text-sm text-slate-500 py-4">
          Nenhuma meta selecionada para exibição neste período.
        </p>
      ) : (
        <div className="divide-y divide-slate-100">
          {block.items.map((goal) => {
            const barPct = Math.max(0, Math.min(100, goal.progressPct));
            const barColor =
              goal.semaphore === 'good'
                ? 'bg-emerald-600'
                : goal.semaphore === 'warning'
                  ? 'bg-amber-500'
                  : goal.semaphore === 'bad'
                    ? 'bg-rose-600'
                    : 'bg-slate-400';

            return (
              <div key={goal.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{goal.name}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span>
                        Realizado:{' '}
                        <strong className="font-mono text-slate-800 tabular-nums">
                          {goal.currentValue !== null
                            ? formatIndicatorValue(goal.currentValue, goal.unit, 2, goal.customUnit)
                            : '—'}
                        </strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Meta:{' '}
                        <strong className="font-mono text-slate-800 tabular-nums">
                          {formatIndicatorValue(goal.targetValue, goal.unit, 2, goal.customUnit)}
                        </strong>
                      </span>
                      {goal.dueDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Prazo: {formatDateBR(goal.dueDate)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <SemaphoreLabel status={goal.semaphore} label={goal.statusLabel} />
                    <span className="font-mono text-sm font-bold text-slate-900 tabular-nums w-12 text-right">
                      {goal.progressPct}%
                    </span>
                  </div>
                </div>

                <div className="mt-3 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                    style={{ width: `${barPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ActionPlansBlock({ block }: { block: ResolvedClientActionsBlock }) {
  const statusTone = (status: ResolvedClientActionsBlock['items'][number]['status']) => {
    if (status === 'done') return 'text-emerald-700 font-semibold';
    if (status === 'in_progress') return 'text-blue-700 font-semibold';
    if (status === 'waiting') return 'text-amber-700 font-semibold';
    return 'text-slate-600 font-medium';
  };

  return (
    <section
      data-testid="portal-actions-block"
      className="rounded-xl bg-white border border-slate-200/90 p-5 sm:p-6"
    >
      <div className="flex items-center justify-between gap-3 mb-4">
        <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
          {block.title}
        </h3>
        <span className="text-xs text-slate-500">
          {block.items.length} {block.items.length === 1 ? 'ação' : 'ações'}
        </span>
      </div>

      {block.items.length === 0 ? (
        <p className="text-sm text-slate-500 py-4">
          Nenhuma ação combinada selecionada para exibição no momento.
        </p>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 pr-4">Ação</th>
                  <th className="py-2.5 px-3 w-40">Responsável</th>
                  <th className="py-2.5 px-3 w-28">Prazo</th>
                  <th className="py-2.5 pl-3 w-36 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {block.items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 pr-4 font-medium text-slate-900">{item.title}</td>
                    <td className="py-3 px-3 text-slate-600 text-xs">{item.responsible}</td>
                    <td className="py-3 px-3 text-slate-600 font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatDateBR(item.dueDate)}
                    </td>
                    <td className={`py-3 pl-3 text-xs text-right whitespace-nowrap ${statusTone(item.status)}`}>
                      {item.statusLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile stacked list (prevents horizontal overflow at 390px) */}
          <div className="sm:hidden divide-y divide-slate-100">
            {block.items.map((item) => (
              <div key={item.id} className="py-3.5 first:pt-0 last:pb-0">
                <div className="text-sm font-medium text-slate-900">{item.title}</div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <span>{item.responsible}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatDateBR(item.dueDate)}</span>
                  <span aria-hidden="true">·</span>
                  <span className={statusTone(item.status)}>{item.statusLabel}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function ConsultantNoteBlock({
  block,
  consultant,
}: {
  block: ResolvedClientNoteBlock;
  consultant: ClientPortalPayload['consultant'];
}) {
  const hasContent = Boolean(block.happened || block.why || block.nextStep);

  return (
    <section
      data-testid="portal-consultant-note"
      className="rounded-xl bg-white border border-slate-200/90 p-5 sm:p-7"
    >
      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 border-b border-slate-100">
        <div>
          <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
            {block.title}
          </h3>
          <div className="mt-1 text-xs text-slate-500">
            Referência: {formatPeriodKeyLabel(block.periodKey)}
            {!block.isFromRequestedPeriod && ' · Último recado disponível'}
          </div>
        </div>
        <div className="text-xs text-slate-500">
          Por <strong className="font-semibold text-slate-800">{consultant.name}</strong>
          {consultant.title ? ` · ${consultant.title}` : ''}
        </div>
      </div>

      {!hasContent ? (
        <p className="mt-4 text-sm text-slate-500">
          Nenhum recado registrado pelo consultor para esta competência.
        </p>
      ) : (
        <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-6">
          {block.happened && (
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-1.5">
                O que aconteceu
              </div>
              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                {block.happened}
              </p>
            </div>
          )}
          {block.why && (
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-1.5">
                Por que aconteceu
              </div>
              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                {block.why}
              </p>
            </div>
          )}
          {block.nextStep && (
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-1.5">
                O que fazer agora
              </div>
              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                {block.nextStep}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

type RenderGroup =
  | { kind: 'kpi_group'; blocks: ResolvedClientKpiBlock[] }
  | { kind: 'single'; block: Exclude<ResolvedClientPortalBlock, ResolvedClientKpiBlock> };

export const ClientPortalView: React.FC<ClientPortalViewProps> = ({
  payload,
  userName,
  onChangePeriod,
  onLogout,
  onExitPreview,
  loading = false,
}) => {
  // Group consecutive KPI cards into balanced responsive grids while preserving exact consultant order
  const groups = useMemo<RenderGroup[]>(() => {
    const out: RenderGroup[] = [];
    for (const block of payload.blocks) {
      if (block.type === 'kpi_card') {
        const last = out[out.length - 1];
        if (last && last.kind === 'kpi_group') {
          last.blocks.push(block);
        } else {
          out.push({ kind: 'kpi_group', blocks: [block] });
        }
      } else {
        out.push({ kind: 'single', block });
      }
    }
    return out;
  }, [payload.blocks]);

  return (
    <div
      data-testid="client-portal-root"
      className="min-h-screen w-full overflow-x-hidden bg-[#F6F8FB] text-slate-900 font-sans antialiased"
    >
      {payload.isPreview && (
        <div className="bg-slate-900 text-white px-4 sm:px-8 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3">
          <span>
            Pré-visualização do Portal do Cliente — exibindo exatamente o que o cliente verá
            (somente leitura).
          </span>
          {onExitPreview && (
            <button
              type="button"
              onClick={onExitPreview}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-white text-slate-900 font-semibold hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar ao montador</span>
            </button>
          )}
        </div>
      )}

      {/* Clean 3-zone executive top bar */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200/90">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Company Wordmark (single-line) */}
          <div className="min-w-0">
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-950 block truncate">
              {payload.company.tradeName}
            </span>
          </div>

          {/* Zone 2: Period selector */}
          <div className="flex items-center gap-2 shrink-0">
            <Calendar className="w-4 h-4 text-slate-400 hidden sm:block" aria-hidden="true" />
            <div className="relative">
              <select
                aria-label="Selecionar mês"
                data-testid="portal-month-select"
                value={payload.period.month}
                onChange={(e) => onChangePeriod(payload.period.year, Number(e.target.value))}
                className="appearance-none h-9 pl-3 pr-7 rounded-lg border border-slate-200 bg-white text-xs sm:text-sm font-medium text-slate-800 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900 cursor-pointer"
              >
                {MONTHS_PT_FULL.map((mLabel, idx) => (
                  <option key={mLabel} value={idx + 1}>
                    {mLabel}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
            </div>

            <div className="relative">
              <select
                aria-label="Selecionar ano"
                data-testid="portal-year-select"
                value={payload.period.year}
                onChange={(e) => onChangePeriod(Number(e.target.value), payload.period.month)}
                className="appearance-none h-9 pl-3 pr-7 rounded-lg border border-slate-200 bg-white text-xs sm:text-sm font-mono font-medium text-slate-800 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900 cursor-pointer"
              >
                {payload.period.availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
            </div>
          </div>

          {/* Zone 3: Primary action (Exit preview or Logout) */}
          <div className="flex items-center gap-3 shrink-0">
            {userName && !payload.isPreview && (
              <span className="hidden md:inline text-xs font-medium text-slate-600 max-w-[160px] truncate">
                {userName}
              </span>
            )}
            {payload.isPreview && onExitPreview ? (
              <button
                type="button"
                onClick={onExitPreview}
                className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Fechar</span>
              </button>
            ) : onLogout ? (
              <button
                type="button"
                data-testid="portal-logout-btn"
                onClick={onLogout}
                className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sair</span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Main Executive Content */}
      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-7 sm:py-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-slate-950">
              Painel de Resultados
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-slate-500">
              {MONTHS_PT_FULL[payload.period.month - 1]} de {payload.period.year}
              {payload.company.segment ? ` · ${payload.company.segment}` : ''}
              {payload.publishedAt ? ` · Atualizado em ${formatDateBR(payload.publishedAt)}` : ''}
            </p>
          </div>
          {loading && (
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Clock className="w-3.5 h-3.5 animate-spin" />
              <span>Atualizando período...</span>
            </div>
          )}
        </div>

        {payload.blocks.length === 0 ? (
          <div className="rounded-xl bg-white border border-slate-200 p-10 text-center">
            <h2 className="font-display text-lg font-bold text-slate-900">
              {payload.isPreview
                ? 'Nenhum bloco adicionado ainda'
                : 'Seu painel está sendo preparado'}
            </h2>
            <p className="mt-2 text-sm text-slate-500 max-w-md mx-auto">
              {payload.isPreview
                ? 'Volte ao montador e adicione cartões de indicadores, gráficos, metas, planos de ação ou recado do consultor.'
                : 'Assim que o consultor publicar o acompanhamento da sua empresa, seus principais números aparecerão aqui.'}
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {groups.map((group, index) => {
              if (group.kind === 'kpi_group') {
                const colsClass =
                  group.blocks.length === 1
                    ? 'grid-cols-1 max-w-md'
                    : group.blocks.length === 2
                      ? 'grid-cols-1 sm:grid-cols-2'
                      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
                return (
                  <div key={`kpi-group-${index}`} className={`grid ${colsClass} gap-4`}>
                    {group.blocks.map((block) => (
                      <KpiCardItem key={block.id} block={block} />
                    ))}
                  </div>
                );
              }

              const block = group.block;
              if (block.type === 'evolution_chart') {
                return <EvolutionChartBlock key={block.id} block={block} />;
              }
              if (block.type === 'goals_vs_realized') {
                return <GoalsVsRealizedBlock key={block.id} block={block} />;
              }
              if (block.type === 'action_plans') {
                return <ActionPlansBlock key={block.id} block={block} />;
              }
              return (
                <ConsultantNoteBlock
                  key={block.id}
                  block={block}
                  consultant={payload.consultant}
                />
              );
            })}
          </div>
        )}

        <footer className="pt-8 pb-4 border-t border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
          <span>
            Acompanhamento executivo preparado por {payload.consultant.name}
          </span>
          <span>Portal de visualização somente leitura</span>
        </footer>
      </main>
    </div>
  );
};
