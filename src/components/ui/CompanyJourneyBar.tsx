import React, { useEffect, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type { CompanyJourneySummary, NavModule } from '../../types';
import { apiFetch } from '../../services/api';

interface CompanyJourneyBarProps {
  companyId: number;
  year: number;
  activeModule: NavModule;
  refreshTick?: number;
  onNavigate: (mod: NavModule) => void;
}

export const CompanyJourneyBar: React.FC<CompanyJourneyBarProps> = ({
  companyId,
  year,
  activeModule,
  refreshTick = 0,
  onNavigate,
}) => {
  const [journey, setJourney] = useState<CompanyJourneySummary | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<CompanyJourneySummary>(`/api/companies/${companyId}/journey?year=${year}`)
      .then((data) => {
        if (active) setJourney(data);
      })
      .catch(() => {
        if (active) setJourney(null);
      });
    return () => {
      active = false;
    };
  }, [companyId, year, refreshTick]);

  if (!journey) return null;

  const progressPct = Math.round((journey.completedStages / Math.max(1, journey.totalStages)) * 100);
  const nextStage = journey.stages.find((s) => s.module === journey.nextRecommendedModule);

  return (
    <section
      aria-label="Jornada conectada de consultoria"
      data-journey-bar="true"
      className="surface-executive rounded-xl px-3.5 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Jornada
          </span>
          <div className="w-20 h-1.5 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden shrink-0">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#E5C158] to-[#B6881D] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="font-mono tabular-nums text-[11px] font-semibold text-[#8F6710] dark:text-[#E5C158] whitespace-nowrap">
            {journey.completedStages}/{journey.totalStages} ({progressPct}%)
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
          {journey.stages.map((stage) => {
            const isCurrent =
              activeModule === stage.module ||
              (stage.id === 'entries' && (activeModule === 'indicators' || activeModule === 'dashboard')) ||
              (stage.id === 'diagnostics' && activeModule === 'mindmap') ||
              (stage.id === 'bsc' && (activeModule === 'strategy' || activeModule === 'simulations')) ||
              (stage.id === 'goals' && activeModule === 'actions') ||
              (stage.id === 'reports' && activeModule === 'meetings');

            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => onNavigate(stage.module)}
                title={`${stage.shortLabel} — ${stage.metricText} · ${stage.description}`}
                className={`px-2.5 py-1 rounded-md border text-[11px] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isCurrent
                    ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#75530B] dark:text-[#F0D078] font-semibold'
                    : stage.completed
                      ? 'border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:border-[#D4AF37]/40'
                      : 'border-dashed border-slate-200 dark:border-white/[0.08] text-slate-500 dark:text-slate-400 hover:border-[#D4AF37]/40'
                }`}
              >
                {stage.completed && (
                  <Check className="w-3 h-3 text-emerald-500 dark:text-emerald-400 shrink-0" />
                )}
                <span>{stage.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {nextStage && nextStage.module !== activeModule && (
          <button
            type="button"
            onClick={() => onNavigate(nextStage.module)}
            className="text-xs font-semibold text-[#8F6710] dark:text-[#E5C158] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Próxima: {nextStage.shortLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </section>
  );
};
