import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Edit3,
  FileBarChart2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  ActionPlan,
  AutoMeetingAgendaResult,
  Indicator,
  Meeting,
  NavModule,
  SavedReport,
} from '../types';
import { apiFetch } from '../services/api';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { Modal } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { parseMeetingDecisionItems } from '../utils/workflowConnectionsEngine';
import { MONTHS_PT_FULL } from '../utils/brNumber';

interface MeetingsModuleProps {
  companyId: number;
  year: number;
  month: number;
  onNavigate: (mod: NavModule) => void;
  onOpenGeneratedReport?: (reportId: number) => void;
}

const EMPTY_MEETING = {
  meetingDate: new Date().toISOString().slice(0, 10),
  title: '',
  participants: '',
  agenda: '',
  resultsAnalyzed: '',
  positives: '',
  problemsIdentified: '',
  decisions: '',
  pendingItems: '',
  recommendations: '',
  nextSteps: '',
  nextMeetingDate: '',
};

function formatDateBR(iso: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export const MeetingsModule: React.FC<MeetingsModuleProps> = ({
  companyId,
  year,
  month,
  onNavigate,
  onOpenGeneratedReport,
}) => {
  const { notify } = useToast();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [actions, setActions] = useState<ActionPlan[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'minutes' | 'timeline'>('minutes');
  const [selectedMeetingId, setSelectedMeetingId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Meeting | null>(null);
  const [form, setForm] = useState(EMPTY_MEETING);
  const [saving, setSaving] = useState(false);

  // Auto-agenda state
  const [autoAgendaLoading, setAutoAgendaLoading] = useState(false);
  const [autoAgendaSummary, setAutoAgendaSummary] =
    useState<AutoMeetingAgendaResult['summary'] | null>(null);

  // Meeting -> Report generation state
  const [generatingReport, setGeneratingReport] = useState(false);

  // One-click action plan from meeting / specific decision
  const [actionSourceMeeting, setActionSourceMeeting] = useState<Meeting | null>(null);
  const [actionSourceLabel, setActionSourceLabel] = useState<string>('');
  const [actionForm, setActionForm] = useState({
    title: '',
    why: '',
    who: '',
    whereText: '',
    dueDate: '',
    how: '',
    howMuch: 0,
    indicatorId: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [mData, aData, iData] = await Promise.all([
        apiFetch<Meeting[]>(`/api/companies/${companyId}/meetings`),
        apiFetch<ActionPlan[]>(
          `/api/companies/${companyId}/action-plans?year=${year}&month=${month}`
        ),
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
      ]);
      setMeetings(mData);
      setActions(aData);
      setIndicators(iData.filter((i) => i.status === 'ativo'));
      setSelectedMeetingId((prev) =>
        prev && mData.some((m) => m.id === prev) ? prev : (mData[0]?.id ?? null)
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar reuniões.', 'error');
    } finally {
      setLoading(false);
    }
  }, [companyId, year, month, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedMeeting = meetings.find((m) => m.id === selectedMeetingId) || meetings[0] || null;

  const selectedMeetingActions = useMemo(
    () => (selectedMeeting ? actions.filter((a) => a.meetingId === selectedMeeting.id) : []),
    [actions, selectedMeeting]
  );

  const decisionItems = useMemo(
    () => (selectedMeeting ? parseMeetingDecisionItems(selectedMeeting.decisions) : []),
    [selectedMeeting]
  );

  const pendingItemsList = useMemo(
    () => (selectedMeeting ? parseMeetingDecisionItems(selectedMeeting.pendingItems) : []),
    [selectedMeeting]
  );

  const fetchAutoAgenda = useCallback(
    async (applyToTitle = true) => {
      setAutoAgendaLoading(true);
      try {
        const auto = await apiFetch<AutoMeetingAgendaResult>(
          `/api/companies/${companyId}/meetings/auto-agenda?year=${year}&month=${month}`
        );
        setAutoAgendaSummary(auto.summary);
        setForm((prev) => ({
          ...prev,
          title: applyToTitle && !prev.title.trim() ? auto.suggestedTitle : prev.title,
          agenda: auto.agenda,
          resultsAnalyzed: auto.resultsAnalyzed || prev.resultsAnalyzed,
          pendingItems: auto.pendingItems || prev.pendingItems,
        }));
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Não foi possível montar a pauta automática.',
          'error'
        );
      } finally {
        setAutoAgendaLoading(false);
      }
    },
    [companyId, year, month, notify]
  );

  const openCreate = () => {
    setEditing(null);
    setAutoAgendaSummary(null);
    setForm({ ...EMPTY_MEETING, meetingDate: new Date().toISOString().slice(0, 10) });
    setModalOpen(true);
    void fetchAutoAgenda(true);
  };

  const openEdit = (m: Meeting) => {
    setEditing(m);
    setAutoAgendaSummary(null);
    setForm({
      meetingDate: m.meetingDate,
      title: m.title,
      participants: m.participants,
      agenda: m.agenda,
      resultsAnalyzed: m.resultsAnalyzed,
      positives: m.positives,
      problemsIdentified: m.problemsIdentified,
      decisions: m.decisions,
      pendingItems: m.pendingItems,
      recommendations: m.recommendations,
      nextSteps: m.nextSteps,
      nextMeetingDate: m.nextMeetingDate,
    });
    setModalOpen(true);
  };

  const handleSaveMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      notify('Informe o título da reunião.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const updated = await apiFetch<Meeting>(
          `/api/companies/${companyId}/meetings/${editing.id}`,
          { method: 'PUT', body: JSON.stringify(form) }
        );
        setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        setSelectedMeetingId(updated.id);
        notify('Ata de acompanhamento atualizada.');
      } else {
        const created = await apiFetch<Meeting>(`/api/companies/${companyId}/meetings`, {
          method: 'POST',
          body: JSON.stringify(form),
        });
        setMeetings((prev) => [created, ...prev]);
        setSelectedMeetingId(created.id);
        notify('Reunião registrada na linha do tempo.');
      }
      setModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar reunião.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMeeting = async (m: Meeting) => {
    try {
      await apiFetch(`/api/companies/${companyId}/meetings/${m.id}`, { method: 'DELETE' });
      const remaining = meetings.filter((x) => x.id !== m.id);
      setMeetings(remaining);
      setSelectedMeetingId(remaining[0]?.id ?? null);
      notify('Registro de reunião removido.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao remover reunião.', 'error');
    }
  };

  const openCreateActionFromMeeting = (
    m: Meeting,
    presetItem?: { kind: 'decision' | 'pending'; text: string }
  ) => {
    setActionSourceMeeting(m);
    const kindLabel = presetItem
      ? presetItem.kind === 'decision'
        ? 'Decisão'
        : 'Pendência'
      : 'Reunião';
    setActionSourceLabel(
      presetItem
        ? `${kindLabel} da reunião "${m.title}" (${formatDateBR(m.meetingDate)})`
        : `Origem: ${m.title}`
    );
    setActionForm({
      title: presetItem ? presetItem.text : '',
      why: presetItem
        ? `${kindLabel} registrada na reunião "${m.title}" (${formatDateBR(m.meetingDate)}): ${presetItem.text}`
        : m.problemsIdentified || m.decisions || `Definido na reunião "${m.title}"`,
      who: '',
      whereText: '',
      dueDate: m.nextMeetingDate || `${year}-12-31`,
      how: m.nextSteps || '',
      howMuch: 0,
      indicatorId: '',
    });
  };

  const handleCreateActionFromMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionSourceMeeting || !actionForm.title.trim()) {
      notify('Informe o título da ação.', 'error');
      return;
    }
    setSaving(true);
    try {
      const created = await apiFetch<ActionPlan>(`/api/companies/${companyId}/action-plans`, {
        method: 'POST',
        body: JSON.stringify({
          title: actionForm.title.trim(),
          what: actionForm.title.trim(),
          why: actionForm.why.trim(),
          who: actionForm.who.trim(),
          whereText: actionForm.whereText.trim(),
          how: actionForm.how.trim(),
          howMuch: actionForm.howMuch,
          dueDate: actionForm.dueDate,
          whenDate: actionForm.dueDate,
          indicatorId: actionForm.indicatorId ? Number(actionForm.indicatorId) : null,
          meetingId: actionSourceMeeting.id,
          status: 'todo',
          priority: 'alta',
        }),
      });
      setActions((prev) => [created, ...prev]);
      setActionSourceMeeting(null);
      notify('Plano 5W2H criado e vinculado à reunião.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar ação.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateReportFromMeeting = async (m: Meeting) => {
    setGeneratingReport(true);
    try {
      const report = await apiFetch<SavedReport>(
        `/api/companies/${companyId}/meetings/${m.id}/generate-report`,
        {
          method: 'POST',
          body: JSON.stringify({ year, month }),
        }
      );
      notify('Relatório da reunião gerado com pauta, decisões e próximos passos.');
      if (onOpenGeneratedReport) {
        onOpenGeneratedReport(report.id);
      } else {
        onNavigate('reports');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao gerar relatório da reunião.', 'error');
    } finally {
      setGeneratingReport(false);
    }
  };

  const hasMatchingLinkedAction = (itemText: string) => {
    const norm = itemText.trim().toLowerCase();
    return selectedMeetingActions.some(
      (a) =>
        a.title.trim().toLowerCase() === norm ||
        a.what.trim().toLowerCase() === norm ||
        a.why.toLowerCase().includes(norm.slice(0, 32))
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Acompanhamentos e Reuniões
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Pauta automática com os desvios do período, decisões convertidas em 5W2H em 1 clique e geração direta de relatório.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('minutes')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                activeTab === 'minutes'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Atas estruturadas
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('timeline')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                activeTab === 'timeline'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Linha do tempo
            </button>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Nova reunião</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
          Carregando histórico de acompanhamentos...
        </div>
      ) : meetings.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="w-6 h-6" />}
          title="Nenhuma reunião registrada"
          description="Ao clicar em Nova reunião, a pauta já nasce pré-preenchida com variações de indicadores, metas em atenção e ações próximas do prazo."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              Registrar primeira reunião
            </button>
          }
        />
      ) : activeTab === 'minutes' ? (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          {/* Left Meeting List */}
          <div className="lg:col-span-4 space-y-2.5">
            {meetings.map((m) => {
              const linkedCount = actions.filter((a) => a.meetingId === m.id).length;
              const isSelected = selectedMeeting?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMeetingId(m.id)}
                  className={`w-full text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50/60 dark:bg-indigo-950/30 border-indigo-400 dark:border-indigo-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                    <span>{formatDateBR(m.meetingDate)}</span>
                    {linkedCount > 0 && (
                      <span className="text-indigo-600 dark:text-indigo-400 font-sans font-medium">
                        {linkedCount} ação(ões)
                      </span>
                    )}
                  </div>
                  <div className="mt-1 font-display text-sm font-bold text-slate-900 dark:text-white">
                    {m.title}
                  </div>
                  {m.participants && (
                    <div className="mt-1 text-xs text-slate-500 truncate">{m.participants}</div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right Meeting Detail Reader */}
          {selectedMeeting && (
            <div className="lg:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-6">
              <div className="flex flex-col gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-mono tabular-nums text-slate-500">
                      Realizada em {formatDateBR(selectedMeeting.meetingDate)}
                      {selectedMeeting.nextMeetingDate && (
                        <> · Próximo encontro: {formatDateBR(selectedMeeting.nextMeetingDate)}</>
                      )}
                    </div>
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
                      {selectedMeeting.title}
                    </h2>
                    {selectedMeeting.participants && (
                      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{selectedMeeting.participants}</span>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(selectedMeeting)}
                      aria-label="Editar ata"
                      className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMeeting(selectedMeeting)}
                      aria-label="Excluir reunião"
                      className="h-9 px-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={generatingReport}
                    onClick={() => void handleGenerateReportFromMeeting(selectedMeeting)}
                    className="h-9 px-3.5 rounded-lg btn-gold-primary text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    <FileBarChart2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {generatingReport ? 'Gerando...' : 'Gerar relatório desta reunião'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openCreateActionFromMeeting(selectedMeeting)}
                    className="h-9 px-3 rounded-lg border border-indigo-200 dark:border-indigo-500/40 bg-indigo-50/70 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Criar plano 5W2H</span>
                  </button>
                </div>
              </div>

              {/* Structured Minutes Sections */}
              <div className="grid sm:grid-cols-2 gap-4 text-sm">
                {[
                  { label: 'Pauta da reunião', val: selectedMeeting.agenda },
                  { label: 'Resultados analisados', val: selectedMeeting.resultsAnalyzed },
                  { label: 'Pontos positivos', val: selectedMeeting.positives },
                  { label: 'Problemas identificados', val: selectedMeeting.problemsIdentified },
                  { label: 'Recomendações da consultoria', val: selectedMeeting.recommendations },
                  { label: 'Próximos passos', val: selectedMeeting.nextSteps },
                ].map((sec) => (
                  <div
                    key={sec.label}
                    className="rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3.5"
                  >
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {sec.label}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                      {sec.val || 'Nenhum registro informado.'}
                    </p>
                  </div>
                ))}
              </div>

              {/* Actionable Decisions & Pending Items (1-Click -> 5W2H) */}
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="rounded-xl bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Decisões tomadas ({decisionItems.length})
                    </h3>
                    <span className="text-[11px] text-slate-500">1 clique → 5W2H</span>
                  </div>
                  {decisionItems.length === 0 ? (
                    <p className="text-xs text-slate-500">Nenhuma decisão registrada nesta ata.</p>
                  ) : (
                    <div className="space-y-2">
                      {decisionItems.map((item, idx) => {
                        const alreadyLinked = hasMatchingLinkedAction(item);
                        return (
                          <div
                            key={`${idx}-${item.slice(0, 16)}`}
                            className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2.5 flex items-start justify-between gap-2.5"
                          >
                            <p className="text-xs text-slate-800 dark:text-slate-200 leading-snug flex-1">
                              {item}
                            </p>
                            {alreadyLinked ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>5W2H criado</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openCreateActionFromMeeting(selectedMeeting, {
                                    kind: 'decision',
                                    text: item,
                                  })
                                }
                                className="px-2.5 py-1 rounded-md bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Criar plano 5W2H
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Pendências em aberto ({pendingItemsList.length})
                    </h3>
                    <span className="text-[11px] text-slate-500">1 clique → 5W2H</span>
                  </div>
                  {pendingItemsList.length === 0 ? (
                    <p className="text-xs text-slate-500">Nenhuma pendência registrada nesta ata.</p>
                  ) : (
                    <div className="space-y-2">
                      {pendingItemsList.map((item, idx) => {
                        const alreadyLinked = hasMatchingLinkedAction(item);
                        return (
                          <div
                            key={`${idx}-${item.slice(0, 16)}`}
                            className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2.5 flex items-start justify-between gap-2.5"
                          >
                            <p className="text-xs text-slate-800 dark:text-slate-200 leading-snug flex-1">
                              {item}
                            </p>
                            {alreadyLinked ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>5W2H criado</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openCreateActionFromMeeting(selectedMeeting, {
                                    kind: 'pending',
                                    text: item,
                                  })
                                }
                                className="px-2.5 py-1 rounded-md bg-amber-50 dark:bg-[#D4AF37]/15 hover:bg-amber-100 dark:hover:bg-[#D4AF37]/25 text-amber-800 dark:text-[#F0D078] text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Criar plano 5W2H
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Linked Action Plans */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Planos de ação originados desta reunião ({selectedMeetingActions.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigate('actions')}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Ver todos os planos</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                {selectedMeetingActions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Nenhuma ação gerada a partir desta ata ainda. Clique em "Criar plano 5W2H" em qualquer decisão ou pendência acima.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedMeetingActions.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <CheckCircle2
                            className={`w-4 h-4 shrink-0 ${
                              a.status === 'done' ? 'text-emerald-500' : 'text-indigo-500'
                            }`}
                          />
                          <span className="font-medium text-slate-900 dark:text-white truncate">
                            {a.title}
                          </span>
                        </div>
                        <span className="text-slate-500 shrink-0 font-mono tabular-nums">
                          {a.who || '—'} · {formatDateBR(a.dueDate)} · {a.completionPercent}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Consulting Timeline View */
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
          <div className="relative pl-6 border-l border-slate-200 dark:border-slate-800 space-y-6">
            {meetings.map((m) => (
              <div key={m.id} className="relative">
                <span className="w-3 h-3 rounded-full bg-indigo-600 border-2 border-white dark:border-slate-900 absolute -left-[31px] top-1" />
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    {m.title}
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {formatDateBR(m.meetingDate)}
                  </span>
                </div>
                {m.resultsAnalyzed && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-line">
                    <strong>Análise:</strong> {m.resultsAnalyzed}
                  </p>
                )}
                {m.decisions && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-line">
                    <strong>Decisões:</strong> {m.decisions}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMeetingId(m.id);
                      setActiveTab('minutes');
                    }}
                    className="text-indigo-600 dark:text-indigo-400 font-medium hover:underline cursor-pointer"
                  >
                    Abrir ata completa
                  </button>
                  <button
                    type="button"
                    onClick={() => openCreateActionFromMeeting(m)}
                    className="text-slate-600 dark:text-slate-300 hover:text-indigo-600 cursor-pointer"
                  >
                    + Gerar plano 5W2H
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGenerateReportFromMeeting(m)}
                    className="text-[#8F6710] dark:text-[#E5C158] font-medium hover:underline cursor-pointer"
                  >
                    Gerar relatório
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create / Edit Meeting Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Editar Ata de Acompanhamento' : 'Registrar Reunião de Consultoria'}
        size="xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="meeting-form"
              disabled={saving}
              className="h-10 px-5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Salvar ata'}
            </button>
          </>
        }
      >
        <form id="meeting-form" onSubmit={handleSaveMeeting} className="space-y-4">
          {!editing && (
            <div className="rounded-lg border border-[#D4AF37]/30 bg-amber-50/60 dark:bg-[#D4AF37]/[0.06] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-start gap-2 text-slate-700 dark:text-slate-200">
                <Sparkles className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158] shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">
                    {autoAgendaLoading
                      ? `Montando pauta automática para ${MONTHS_PT_FULL[month - 1]}/${year}...`
                      : `Pauta pré-preenchida automaticamente (${MONTHS_PT_FULL[month - 1]}/${year})`}
                  </span>
                  {autoAgendaSummary && !autoAgendaLoading && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {autoAgendaSummary.varyingIndicatorsCount} indicador(es) com variação ·{' '}
                      {autoAgendaSummary.attentionGoalsCount} meta(s) em atenção/atraso ·{' '}
                      {autoAgendaSummary.urgentActionsCount} plano(s) vencido(s)/próximo(s) ·{' '}
                      {autoAgendaSummary.previousPendingCount} item(ns) da reunião anterior. Tudo editável.
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={autoAgendaLoading}
                onClick={() => void fetchAutoAgenda(false)}
                className="px-2.5 py-1 rounded-md border border-[#D4AF37]/40 text-[11px] font-semibold text-[#8F6710] dark:text-[#F0D078] hover:bg-[#D4AF37]/10 inline-flex items-center gap-1 shrink-0 self-start sm:self-center cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${autoAgendaLoading ? 'animate-spin' : ''}`} />
                <span>Atualizar pauta</span>
              </button>
            </div>
          )}

          <div className="grid sm:grid-cols-12 gap-4">
            <div className="sm:col-span-6">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Título da reunião *
              </label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Ex.: Fechamento Gerencial Mensal — Novembro"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Data da reunião *
              </label>
              <input
                type="date"
                required
                value={form.meetingDate}
                onChange={(e) => setForm((f) => ({ ...f, meetingDate: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Próxima reunião
              </label>
              <input
                type="date"
                value={form.nextMeetingDate}
                onChange={(e) => setForm((f) => ({ ...f, nextMeetingDate: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Participantes
            </label>
            <input
              type="text"
              value={form.participants}
              onChange={(e) => setForm((f) => ({ ...f, participants: e.target.value }))}
              placeholder="Ex.: Diretor Financeiro, Gerente Comercial, Consultor"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Pauta (editável)
            </label>
            <textarea
              rows={5}
              value={form.agenda}
              onChange={(e) => setForm((f) => ({ ...f, agenda: e.target.value }))}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            {[
              { key: 'resultsAnalyzed', label: 'Resultados analisados', rows: 3 },
              { key: 'decisions', label: 'Decisões tomadas (uma por linha para virar 5W2H)', rows: 3 },
              { key: 'pendingItems', label: 'Pendências (uma por linha para virar 5W2H)', rows: 3 },
              { key: 'nextSteps', label: 'Próximos passos', rows: 3 },
              { key: 'positives', label: 'Pontos positivos', rows: 2 },
              { key: 'problemsIdentified', label: 'Problemas identificados', rows: 2 },
              { key: 'recommendations', label: 'Recomendações da consultoria', rows: 2 },
            ].map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {field.label}
                </label>
                <textarea
                  rows={field.rows}
                  value={form[field.key as keyof typeof form]}
                  onChange={(e) => setForm((f) => ({ ...f, [field.key]: e.target.value }))}
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            ))}
          </div>
        </form>
      </Modal>

      {/* One-Click Action Plan from Meeting / Decision Modal */}
      <Modal
        open={Boolean(actionSourceMeeting)}
        onClose={() => setActionSourceMeeting(null)}
        title="Criar Plano 5W2H a partir da Reunião"
        subtitle={actionSourceLabel || undefined}
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setActionSourceMeeting(null)}
              className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="meeting-action-form"
              disabled={saving}
              className="h-10 px-5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? 'Criando...' : 'Criar plano 5W2H'}
            </button>
          </>
        }
      >
        <form id="meeting-action-form" onSubmit={handleCreateActionFromMeeting} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              O quê (Título da ação) *
            </label>
            <input
              type="text"
              required
              value={actionForm.title}
              onChange={(e) => setActionForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Ex.: Implantar régua automatizada de cobrança D+5"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Responsável (Quem)
              </label>
              <input
                type="text"
                value={actionForm.who}
                onChange={(e) => setActionForm((f) => ({ ...f, who: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Prazo (Quando)
              </label>
              <input
                type="date"
                value={actionForm.dueDate}
                onChange={(e) => setActionForm((f) => ({ ...f, dueDate: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Custo estimado (R$)
              </label>
              <BrNumericInput
                variant="form"
                unit="currency"
                decimals={2}
                value={actionForm.howMuch}
                onConfirm={(val) => setActionForm((f) => ({ ...f, howMuch: val ?? 0 }))}
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Indicador que esta ação deve melhorar (opcional)
            </label>
            <SearchableSelect
              placeholder="Vincular indicador para acompanhar Início vs Atual..."
              value={actionForm.indicatorId}
              onChange={(v) => setActionForm((f) => ({ ...f, indicatorId: String(v || '') }))}
              options={indicators.map((i) => ({
                value: String(i.id),
                label: i.name,
                group: i.category,
              }))}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Por quê (Decisão / contexto da reunião)
            </label>
            <textarea
              rows={2}
              value={actionForm.why}
              onChange={(e) => setActionForm((f) => ({ ...f, why: e.target.value }))}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Como executar
            </label>
            <textarea
              rows={2}
              value={actionForm.how}
              onChange={(e) => setActionForm((f) => ({ ...f, how: e.target.value }))}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
