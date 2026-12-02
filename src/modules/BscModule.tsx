import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Edit3,
  Link2,
  Plus,
  Save,
  Trash2,
  Unlink,
} from 'lucide-react';
import type {
  ActionPlan,
  BscPerspectiveKey,
  Company,
  Goal,
  Indicator,
  ObjectiveRelation,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import { Modal } from '../components/ui/Modal';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { useToast } from '../components/ui/Toast';
import { BSC_PERSPECTIVES } from '../utils/predefinedLibrary';
import { calculateGoalProgress } from '../utils/analyticsEngine';

interface BscModuleProps {
  company: Company;
  mode: 'strategy' | 'bsc';
  onCompanyUpdated: () => Promise<void>;
}

const EMPTY_OBJ = {
  name: '',
  description: '',
  perspective: '' as BscPerspectiveKey | '',
  department: 'Diretoria',
  justification: '',
  ownerName: '',
  startDate: new Date().toISOString().slice(0, 10),
  dueDate: `${new Date().getFullYear()}-12-31`,
  priority: 'alta' as StrategicObjective['priority'],
  status: 'em_andamento' as StrategicObjective['status'],
  weight: 20,
  initiativesText: '',
  linkedIndicatorIds: [] as string[],
};

const OBJ_STATUS_LABELS: Record<StrategicObjective['status'], string> = {
  nao_iniciado: 'Não iniciado',
  em_andamento: 'Em andamento',
  em_risco: 'Em risco',
  concluido: 'Concluído',
};

export const BscModule: React.FC<BscModuleProps> = ({
  company,
  mode,
  onCompanyUpdated,
}) => {
  const { notify } = useToast();
  const [activeTab, setActiveTab] = useState<'map' | 'cascade' | 'planning'>(
    mode === 'strategy' ? 'planning' : 'map'
  );
  const [objectives, setObjectives] = useState<StrategicObjective[]>([]);
  const [relations, setRelations] = useState<ObjectiveRelation[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [actions, setActions] = useState<ActionPlan[]>([]);

  // Strategy identity fields
  const [mission, setMission] = useState(company.mission || '');
  const [vision, setVision] = useState(company.vision || '');
  const [valuesText, setValuesText] = useState(company.valuesText || '');

  // Objective CRUD modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_OBJ);

  // Cause & Effect relation modal
  const [relModalOpen, setRelModalOpen] = useState(false);
  const [relSource, setRelSource] = useState('');
  const [relTarget, setRelTarget] = useState('');
  const [relDesc, setRelDesc] = useState('');

  // Cascade expanded nodes
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({
    financeira: true,
    clientes: true,
    processos: true,
    aprendizado: true,
  });

  useEffect(() => {
    if (!company.usarBsc) {
      setActiveTab('planning');
    } else {
      setActiveTab(mode === 'strategy' ? 'planning' : 'map');
    }
  }, [mode, company.usarBsc]);

  useEffect(() => {
    setMission(company.mission || '');
    setVision(company.vision || '');
    setValuesText(company.valuesText || '');
  }, [company]);

  const loadData = async () => {
    try {
      const [bsc, inds, gRes, acts] = await Promise.all([
        apiFetch<{ objectives: StrategicObjective[]; relations: ObjectiveRelation[] }>(
          `/api/companies/${company.id}/bsc`
        ),
        apiFetch<Indicator[]>(`/api/companies/${company.id}/indicators`),
        apiFetch<{ goals: Goal[] }>(`/api/companies/${company.id}/goals`),
        apiFetch<ActionPlan[]>(`/api/companies/${company.id}/action-plans`),
      ]);
      setObjectives(bsc.objectives);
      setRelations(bsc.relations);
      setIndicators(inds);
      setGoals(gRes.goals);
      setActions(acts);
    } catch {
      notify('Erro ao carregar dados do Balanced Scorecard.', 'error');
    }
  };

  useEffect(() => {
    void loadData();
  }, [company.id]);

  const saveIdentity = async () => {
    try {
      await apiFetch(`/api/companies/${company.id}`, {
        method: 'PUT',
        body: JSON.stringify({ mission, vision, valuesText }),
      });
      await onCompanyUpdated();
      notify('Diretrizes estratégicas (Missão, Visão e Valores) salvas.');
    } catch {
      notify('Erro ao salvar diretrizes.', 'error');
    }
  };

  const openCreateObj = (persp?: BscPerspectiveKey | '') => {
    setEditingId(null);
    const defaultPersp = persp !== undefined ? persp : company.usarBsc ? 'financeira' : '';
    setForm({ ...EMPTY_OBJ, perspective: defaultPersp });
    setModalOpen(true);
  };

  const openEditObj = (o: StrategicObjective) => {
    setEditingId(o.id);
    setForm({
      name: o.name,
      description: o.description,
      perspective: o.perspective || '',
      department: o.department,
      justification: o.justification,
      ownerName: o.ownerName,
      startDate: o.startDate,
      dueDate: o.dueDate,
      priority: o.priority,
      status: o.status,
      weight: o.weight,
      initiativesText: (o.initiatives || []).join('\n'),
      linkedIndicatorIds: indicators
        .filter((i) => i.objectiveId === o.id)
        .map((i) => String(i.id)),
    });
    setModalOpen(true);
  };

  const handleSaveObj = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const payload = {
      name: form.name.trim(),
      description: form.description,
      perspective: form.perspective,
      department: form.department,
      justification: form.justification,
      ownerName: form.ownerName,
      startDate: form.startDate,
      dueDate: form.dueDate,
      priority: form.priority,
      status: form.status,
      weight: form.weight,
      initiatives: form.initiativesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      linkedIndicatorIds: form.linkedIndicatorIds.map(Number),
    };
    try {
      if (editingId) {
        await apiFetch(`/api/companies/${company.id}/bsc/objectives/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Objetivo estratégico atualizado.');
      } else {
        await apiFetch(`/api/companies/${company.id}/bsc/objectives`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Objetivo estratégico criado.');
      }
      setModalOpen(false);
      await loadData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar objetivo.', 'error');
    }
  };

  const handleDeleteObj = async (id: number) => {
    try {
      await apiFetch(`/api/companies/${company.id}/bsc/objectives/${id}`, { method: 'DELETE' });
      notify('Objetivo arquivado.');
      await loadData();
    } catch {
      notify('Erro ao arquivar objetivo.', 'error');
    }
  };

  const handleCreateRelation = async () => {
    if (!relSource || !relTarget || relSource === relTarget) {
      notify('Selecione dois objetivos diferentes.', 'error');
      return;
    }
    try {
      const updated = await apiFetch<ObjectiveRelation[]>(
        `/api/companies/${company.id}/bsc/relations`,
        {
          method: 'POST',
          body: JSON.stringify({
            sourceObjectiveId: Number(relSource),
            targetObjectiveId: Number(relTarget),
            description: relDesc,
          }),
        }
      );
      setRelations(updated);
      setRelModalOpen(false);
      setRelSource('');
      setRelTarget('');
      setRelDesc('');
      notify('Relação de causa e efeito criada.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao conectar objetivos.', 'error');
    }
  };

  const handleDeleteRelation = async (id: number) => {
    try {
      await apiFetch(`/api/companies/${company.id}/bsc/relations/${id}`, { method: 'DELETE' });
      setRelations((prev) => prev.filter((r) => r.id !== id));
    } catch {
      notify('Erro ao remover relação.', 'error');
    }
  };

  const getObjectiveProgress = (objId: number) => {
    const objGoals = goals.filter((g) => g.objectiveId === objId);
    if (objGoals.length > 0) {
      const avg =
        objGoals.reduce((acc, g) => acc + calculateGoalProgress(g).percent, 0) / objGoals.length;
      return Math.round(avg);
    }
    const objActions = actions.filter((a) => a.objectiveId === objId);
    if (objActions.length > 0) {
      return Math.round(
        objActions.reduce((acc, a) => acc + a.completionPercent, 0) / objActions.length
      );
    }
    return 0;
  };

  const objById = useMemo(() => new Map(objectives.map((o) => [o.id, o])), [objectives]);

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {mode === 'strategy' ? 'Identidade & Objetivos' : 'Mapa BSC'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {mode === 'strategy'
              ? 'Defina Missão, Visão, Valores e os objetivos estratégicos que orientam metas e ações.'
              : 'Visão Balanced Scorecard dos objetivos estratégicos nas 4 perspectivas e relações de causa e efeito.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {company.usarBsc && mode === 'bsc' && (
            <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {[
                { key: 'map', label: 'Mapa estratégico' },
                { key: 'cascade', label: 'Cascata BSC' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key as typeof activeTab)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === t.key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {company.usarBsc && mode === 'bsc' && (
            <button
              type="button"
              onClick={() => setRelModalOpen(true)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5 text-cyan-600" />
              <span>Causa e efeito</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => openCreateObj()}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Novo objetivo</span>
          </button>
        </div>
      </div>

      {/* TAB 1: STRATEGIC MAP (4 Horizontal BSC Layers + Cause-Effect Relations) */}
      {activeTab === 'map' && (
        <div className="space-y-4">
          {BSC_PERSPECTIVES.map((persp) => {
            const layerObjs = objectives.filter((o) => o.perspective === persp.key);
            return (
              <section
                key={persp.key}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: persp.color }}
                    />
                    <div>
                      <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        {persp.label}
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {persp.description}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCreateObj(persp.key)}
                    className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
                  >
                    + Adicionar objetivo
                  </button>
                </div>

                <div className="p-4">
                  {layerObjs.length === 0 ? (
                    <div className="py-5 text-center text-xs text-slate-400">
                      Nenhum objetivo estratégico cadastrado nesta perspectiva.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                      {layerObjs.map((obj) => {
                        const objInds = indicators.filter((i) => i.objectiveId === obj.id);
                        const objGoals = goals.filter((g) => g.objectiveId === obj.id);
                        const progress = getObjectiveProgress(obj.id);
                        const outgoing = relations.filter((r) => r.sourceObjectiveId === obj.id);
                        return (
                          <div
                            key={obj.id}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-4 flex flex-col justify-between gap-3"
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                                  {obj.name}
                                </h3>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => openEditObj(obj)}
                                    aria-label={`Editar ${obj.name}`}
                                    className="p-1 rounded text-slate-400 hover:text-indigo-600 cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteObj(obj.id)}
                                    aria-label={`Arquivar ${obj.name}`}
                                    className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              <div className="mt-1.5 text-[11px] text-slate-500">
                                {obj.department} · {OBJ_STATUS_LABELS[obj.status]} · Peso{' '}
                                <span className="font-mono">{obj.weight}%</span>
                              </div>

                              {/* Progress Bar */}
                              <div className="mt-3">
                                <div className="flex justify-between text-[11px] mb-1">
                                  <span className="text-slate-500">Progresso consolidado</span>
                                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                    {progress}%
                                  </span>
                                </div>
                                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                  <div
                                    className="h-full rounded-full"
                                    style={{ width: `${progress}%`, backgroundColor: persp.color }}
                                  />
                                </div>
                              </div>

                              <div className="mt-3 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                                <div>
                                  <strong>Indicadores ({objInds.length}):</strong>{' '}
                                  {objInds.map((i) => i.name).join(', ') || 'Nenhum vinculado'}
                                </div>
                                <div>
                                  <strong>Metas ({objGoals.length}):</strong>{' '}
                                  {objGoals.map((g) => g.name).join(', ') || 'Nenhuma vinculada'}
                                </div>
                              </div>
                            </div>

                            {outgoing.length > 0 && (
                              <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 space-y-1">
                                {outgoing.map((rel) => (
                                  <div
                                    key={rel.id}
                                    className="text-[11px] text-indigo-700 dark:text-indigo-400 flex items-center justify-between gap-1"
                                  >
                                    <span className="inline-flex items-center gap-1 truncate">
                                      <ArrowRight className="w-3 h-3 shrink-0" />
                                      <span className="truncate">
                                        Impulsiona: {objById.get(rel.targetObjectiveId)?.name}
                                      </span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteRelation(rel.id)}
                                      aria-label="Desconectar causa e efeito"
                                      className="text-slate-400 hover:text-rose-500 cursor-pointer"
                                    >
                                      <Unlink className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* TAB 2: BSC CASCADE TREE */}
      {activeTab === 'cascade' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="text-xs text-slate-500 pb-2 border-b border-slate-100 dark:border-slate-800">
            Estratégia empresarial → Perspectiva → Objetivo estratégico → Departamento → Indicador →
            Meta → Iniciativa → Plano de ação
          </div>
          {BSC_PERSPECTIVES.map((persp) => {
            const pObjs = objectives.filter((o) => o.perspective === persp.key);
            const pOpen = Boolean(expandedKeys[persp.key]);
            return (
              <div
                key={persp.key}
                className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedKeys((prev) => ({ ...prev, [persp.key]: !prev[persp.key] }))
                  }
                  className="w-full px-4 py-3 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    {pOpen ? (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    )}
                    <span
                      className="w-2.5 h-2.5 rounded-sm"
                      style={{ backgroundColor: persp.color }}
                    />
                    <span className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {persp.label}
                    </span>
                    <span className="text-xs text-slate-500">· {pObjs.length} objetivo(s)</span>
                  </div>
                </button>

                {pOpen && (
                  <div className="p-4 space-y-3">
                    {pObjs.length === 0 ? (
                      <p className="text-xs text-slate-400 pl-6">Sem objetivos nesta perspectiva.</p>
                    ) : (
                      pObjs.map((obj) => {
                        const oKey = `obj-${obj.id}`;
                        const oOpen = expandedKeys[oKey] ?? true;
                        const objInds = indicators.filter((i) => i.objectiveId === obj.id);
                        const objGoals = goals.filter((g) => g.objectiveId === obj.id);
                        const objActs = actions.filter((a) => a.objectiveId === obj.id);
                        return (
                          <div
                            key={obj.id}
                            className="ml-3 pl-4 border-l border-slate-200 dark:border-slate-700 space-y-2"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedKeys((prev) => ({ ...prev, [oKey]: !oOpen }))
                              }
                              className="flex items-center gap-2 text-left cursor-pointer"
                            >
                              {oOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                              )}
                              <span className="text-sm font-bold text-slate-900 dark:text-white">
                                {obj.name}
                              </span>
                              <span className="text-xs text-slate-500">
                                ({obj.department} · {obj.ownerName || 'Sem resp.'})
                              </span>
                            </button>

                            {oOpen && (
                              <div className="ml-5 grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 p-3 border border-slate-200/70 dark:border-slate-800">
                                  <div className="text-[11px] font-bold text-slate-500 mb-1.5">
                                    Indicadores ({objInds.length})
                                  </div>
                                  {objInds.length === 0 ? (
                                    <div className="text-xs text-slate-400">Nenhum vinculado</div>
                                  ) : (
                                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                                      {objInds.map((i) => (
                                        <li key={i.id}>• {i.name}</li>
                                      ))}
                                    </ul>
                                  )}
                                </div>

                                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 p-3 border border-slate-200/70 dark:border-slate-800">
                                  <div className="text-[11px] font-bold text-slate-500 mb-1.5">
                                    Metas ({objGoals.length})
                                  </div>
                                  {objGoals.length === 0 ? (
                                    <div className="text-xs text-slate-400">Nenhuma vinculada</div>
                                  ) : (
                                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                                      {objGoals.map((g) => (
                                        <li key={g.id}>
                                          • {g.name}{' '}
                                          <span className="font-mono text-indigo-600 dark:text-indigo-400">
                                            ({calculateGoalProgress(g).percent}%)
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>

                                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 p-3 border border-slate-200/70 dark:border-slate-800">
                                  <div className="text-[11px] font-bold text-slate-500 mb-1.5">
                                    Iniciativas & Planos de Ação ({objActs.length})
                                  </div>
                                  {objActs.length === 0 && obj.initiatives.length === 0 ? (
                                    <div className="text-xs text-slate-400">Nenhuma ação vinculada</div>
                                  ) : (
                                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                                      {objActs.map((a) => (
                                        <li key={a.id}>
                                          • {a.title}{' '}
                                          <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                            ({a.completionPercent}%)
                                          </span>
                                        </li>
                                      ))}
                                      {obj.initiatives.map((init, idx) => (
                                        <li key={idx} className="text-slate-500">
                                          ↳ {init}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: STRATEGIC PLANNING (Mission / Vision / Values + Objectives List) */}
      {activeTab === 'planning' && (
        <div className="space-y-6">
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Identidade estratégica da empresa
                </h2>
                <p className="text-xs text-slate-500">
                  Missão, Visão e Valores que orientam o desdobramento do Balanced Scorecard.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void saveIdentity()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Salvar diretrizes</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Missão
                </label>
                <textarea
                  rows={3}
                  value={mission}
                  onChange={(e) => setMission(e.target.value)}
                  placeholder="Por que a empresa existe e qual valor entrega..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Visão de futuro
                </label>
                <textarea
                  rows={3}
                  value={vision}
                  onChange={(e) => setVision(e.target.value)}
                  placeholder="Onde a empresa quer chegar nos próximos 3 a 5 anos..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Valores e princípios
                </label>
                <textarea
                  rows={3}
                  value={valuesText}
                  onChange={(e) => setValuesText(e.target.value)}
                  placeholder="Comportamentos inegociáveis na tomada de decisão..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
            </div>
          </section>

          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Catálogo de objetivos estratégicos ({objectives.length})
              </h2>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-3 px-4">Objetivo</th>
                  <th className="py-3 px-4">Perspectiva</th>
                  <th className="py-3 px-4">Departamento / Resp.</th>
                  <th className="py-3 px-4">Prazo</th>
                  <th className="py-3 px-4">Progresso</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {objectives.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{o.name}</div>
                      {o.justification && (
                        <div className="text-[11px] text-slate-500 truncate max-w-md">
                          {o.justification}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {BSC_PERSPECTIVES.find((p) => p.key === o.perspective)?.shortLabel || '—'}
                    </td>
                    <td className="py-3 px-4">
                      {o.department} · {o.ownerName || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono">{o.dueDate || '—'}</td>
                    <td className="py-3 px-4 font-mono font-bold text-indigo-600 dark:text-indigo-400">
                      {getObjectiveProgress(o.id)}%
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEditObj(o)}
                        className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline cursor-pointer"
                      >
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* Create / Edit Strategic Objective Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Editar objetivo estratégico' : 'Novo objetivo estratégico (BSC)'}
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="bsc-obj-form"
              className="px-5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Salvar objetivo
            </button>
          </>
        }
      >
        <form id="bsc-obj-form" onSubmit={handleSaveObj} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Nome do objetivo estratégico *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <SearchableSelect
              label="Perspectiva BSC (opcional)"
              clearable={true}
              placeholder="Sem perspectiva (opcional)"
              value={form.perspective}
              onChange={(v) => setForm({ ...form, perspective: v as BscPerspectiveKey | '' })}
              options={[
                { value: '', label: 'Sem perspectiva (opcional)' },
                ...BSC_PERSPECTIVES.map((p) => ({ value: p.key, label: p.label })),
              ]}
            />

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Departamento / Área
              </label>
              <input
                type="text"
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Responsável
              </label>
              <input
                type="text"
                value={form.ownerName}
                onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <SearchableSelect
              label="Status"
              clearable={false}
              value={form.status}
              onChange={(v) => setForm({ ...form, status: v as StrategicObjective['status'] })}
              options={[
                { value: 'nao_iniciado', label: 'Não iniciado' },
                { value: 'em_andamento', label: 'Em andamento' },
                { value: 'em_risco', label: 'Em risco' },
                { value: 'concluido', label: 'Concluído' },
              ]}
            />

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Início
              </label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Prazo final
              </label>
              <input
                type="date"
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <SearchableSelect
                multiple
                label="Indicadores associados"
                placeholder="Selecione um ou mais indicadores..."
                value={form.linkedIndicatorIds}
                onChange={(vals) => setForm({ ...form, linkedIndicatorIds: vals })}
                options={indicators.map((i) => ({
                  value: String(i.id),
                  label: i.name,
                  group: i.category,
                }))}
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Justificativa e descrição
              </label>
              <textarea
                rows={2}
                value={form.justification}
                onChange={(e) => setForm({ ...form, justification: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Iniciativas estratégicas (uma por linha)
              </label>
              <textarea
                rows={3}
                value={form.initiativesText}
                onChange={(e) => setForm({ ...form, initiativesText: e.target.value })}
                placeholder="Ex.: Revisar tabela de preços por curva ABC&#10;Renegociar contratos com fornecedores"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Cause-and-Effect Relation Modal */}
      <Modal
        open={relModalOpen}
        onClose={() => setRelModalOpen(false)}
        title="Conectar relação de causa e efeito (BSC)"
        subtitle="Indique como o alcance de um objetivo de base impulsiona outro objetivo de perspectiva superior."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRelModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleCreateRelation()}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Criar conexão
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <SearchableSelect
            label="Objetivo de origem (Causa)"
            placeholder="Selecionar objetivo..."
            value={relSource}
            onChange={setRelSource}
            options={objectives.map((o) => ({
              value: String(o.id),
              label: o.name,
              group: BSC_PERSPECTIVES.find((p) => p.key === o.perspective)?.label,
            }))}
          />
          <SearchableSelect
            label="Objetivo impactado (Efeito)"
            placeholder="Selecionar objetivo..."
            value={relTarget}
            onChange={setRelTarget}
            options={objectives
              .filter((o) => String(o.id) !== relSource)
              .map((o) => ({
                value: String(o.id),
                label: o.name,
                group: BSC_PERSPECTIVES.find((p) => p.key === o.perspective)?.label,
              }))}
          />
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Hipótese de causa e efeito
            </label>
            <input
              type="text"
              value={relDesc}
              onChange={(e) => setRelDesc(e.target.value)}
              placeholder="Ex.: Melhor gestão de estoque reduz rupturas e eleva vendas"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
};
