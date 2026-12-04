import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Edit3,
  Eye,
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
  CompanyResponsible,
  Goal,
  GoalTrackingMode,
  Indicator,
  NavModule,
  ObjectiveRelation,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import { Modal } from '../components/ui/Modal';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { DatePickerCalendar, formatIsoDateBr } from '../components/ui/DatePickerCalendar';
import { ResponsibleSelect } from '../components/ui/ResponsibleSelect';
import { OkrCascadeMindMap } from '../components/OkrCascadeMindMap';
import {
  ParentItemDetailModal,
  type ParentItemTarget,
} from '../components/ParentItemDetailModal';
import { useToast } from '../components/ui/Toast';
import { BSC_PERSPECTIVES } from '../utils/predefinedLibrary';
import { computeObjectiveProgress } from '../utils/okrCascadeEngine';
import { inferDefaultTrackingMode } from '../utils/goalEvolution';
import {
  buildActionIntent,
  buildGoalIntent,
  type BscSubTab,
  type NavigationIntent,
} from '../utils/navigation';

interface BscModuleProps {
  company: Company;
  mode: 'strategy' | 'bsc';
  onCompanyUpdated: () => Promise<void>;
  onNavigateModule?: (mod: 'bsc' | 'goals' | 'actions') => void;
  focusObjectiveId?: number | null;
  onFocusObjectiveHandled?: () => void;
  onConsumeFocusObjective?: () => void;
  onDataChanged?: () => void;
  onNavigateToGoals?: (opts?: { objectiveId?: number; createForObjectiveId?: number }) => void;
  onNavigateToActions?: (opts?: {
    objectiveId?: number;
    goalId?: number;
    createForObjectiveId?: number;
    createForGoalId?: number;
  }) => void;
  onNavigateWithIntent?: (intent: NavigationIntent) => void;
  initialSubTab?: BscSubTab | null;
  onConsumeInitialSubTab?: () => void;
}

type QuickKrGoalType =
  | 'increase'
  | 'decrease'
  | 'task_indicator'
  | 'target_percent'
  | 'target_range';

const EMPTY_OBJ = {
  name: '',
  description: '',
  perspective: '' as BscPerspectiveKey | '',
  department: 'Diretoria',
  justification: '',
  ownerName: '',
  responsibleId: null as number | null,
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

function readSessionBscTab(): BscSubTab | null {
  try {
    const val = window.sessionStorage.getItem('bph_bsc_tab');
    if (val === 'planning' || val === 'map' || val === 'cascade') return val;
  } catch {
    // ignore storage errors
  }
  return null;
}

function clearSessionBscTab() {
  try {
    window.sessionStorage.removeItem('bph_bsc_tab');
  } catch {
    // ignore storage errors
  }
}

function normalizeBscTab(requested: BscSubTab, usarBsc: boolean): BscSubTab {
  if (requested === 'map' && !usarBsc) return 'planning';
  return requested;
}

export const BscModule: React.FC<BscModuleProps> = ({
  company,
  mode,
  onCompanyUpdated,
  onNavigateModule,
  focusObjectiveId,
  onFocusObjectiveHandled,
  onConsumeFocusObjective,
  onDataChanged,
  onNavigateToGoals,
  onNavigateToActions,
  onNavigateWithIntent,
  initialSubTab,
  onConsumeInitialSubTab,
}) => {
  const { notify } = useToast();

  const [activeTab, setActiveTab] = useState<BscSubTab>(() => {
    const defaultTab: BscSubTab = mode === 'strategy' || !company.usarBsc ? 'planning' : 'map';
    if (initialSubTab) return normalizeBscTab(initialSubTab, company.usarBsc);
    const pending = readSessionBscTab();
    if (pending) return normalizeBscTab(pending, company.usarBsc);
    return defaultTab;
  });

  const prevModeRef = useRef(mode);
  const prevUsarBscRef = useRef(company.usarBsc);

  const [objectives, setObjectives] = useState<StrategicObjective[]>([]);
  const [relations, setRelations] = useState<ObjectiveRelation[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [actions, setActions] = useState<ActionPlan[]>([]);
  const [responsibles, setResponsibles] = useState<CompanyResponsible[]>([]);
  const [dataLoaded, setDataLoaded] = useState(false);

  const [highlightedObjectiveId, setHighlightedObjectiveId] = useState<number | null>(null);
  const [inspectedItem, setInspectedItem] = useState<ParentItemTarget | null>(null);

  // Quick KR modal (supports all 5 goal types using BrNumericInput)
  const [quickKrModal, setQuickKrModal] = useState<{
    open: boolean;
    objectiveId: number | null;
    name: string;
    goalType: QuickKrGoalType;
    progressSource: 'metric' | 'activities';
    indicatorId: string;
    trackingMode: GoalTrackingMode;
    initialValue: number | null;
    targetValue: number | null;
    rangeMin: number | null;
    rangeMax: number | null;
    targetPercent: number | null;
    targetTaskCount: number | null;
    startDate: string;
    dueDate: string;
    ownerName: string;
    responsibleId: number | null;
  }>({
    open: false,
    objectiveId: null,
    name: '',
    goalType: 'task_indicator',
    progressSource: 'activities',
    indicatorId: '',
    trackingMode: 'snapshot',
    initialValue: 0,
    targetValue: null,
    rangeMin: null,
    rangeMax: null,
    targetPercent: 80,
    targetTaskCount: null,
    startDate: new Date().toISOString().slice(0, 10),
    dueDate: `${new Date().getFullYear()}-12-31`,
    ownerName: '',
    responsibleId: null,
  });

  // Quick Action modal (supports goal-linked or direct objective actions)
  const [quickActionModal, setQuickActionModal] = useState<{
    open: boolean;
    goalId: number | null;
    objectiveId: number | null;
    title: string;
    who: string;
    responsibleId: number | null;
    dueDate: string;
    priority: ActionPlan['priority'];
  }>({
    open: false,
    goalId: null,
    objectiveId: null,
    title: '',
    who: '',
    responsibleId: null,
    dueDate: new Date().toISOString().slice(0, 10),
    priority: 'alta',
  });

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

  const navigateIntent = useCallback(
    (intent: NavigationIntent) => {
      if (onNavigateWithIntent) {
        onNavigateWithIntent(intent);
        return;
      }
      if (intent.targetModule === 'goals' && onNavigateToGoals) {
        onNavigateToGoals({
          objectiveId: intent.createForObjectiveId,
          createForObjectiveId: intent.createForObjectiveId,
        });
        return;
      }
      if (intent.targetModule === 'actions' && onNavigateToActions) {
        onNavigateToActions({
          objectiveId: intent.createForObjectiveId,
          goalId: intent.createForGoalId,
          createForObjectiveId: intent.createForObjectiveId,
          createForGoalId: intent.createForGoalId,
        });
        return;
      }
      if (
        intent.targetModule === 'bsc' ||
        intent.targetModule === 'goals' ||
        intent.targetModule === 'actions'
      ) {
        onNavigateModule?.(intent.targetModule);
      } else if (intent.targetModule === 'strategy') {
        onNavigateModule?.('bsc');
      }
    },
    [onNavigateWithIntent, onNavigateToGoals, onNavigateToActions, onNavigateModule]
  );

  // Sync sub-tab from initialSubTab, sessionStorage ('bph_bsc_tab'), or mode/usarBsc transitions
  useEffect(() => {
    const modeChanged = prevModeRef.current !== mode;
    const usarBscChanged = prevUsarBscRef.current !== company.usarBsc;
    prevModeRef.current = mode;
    prevUsarBscRef.current = company.usarBsc;

    if (initialSubTab) {
      setActiveTab(normalizeBscTab(initialSubTab, company.usarBsc));
      clearSessionBscTab();
      onConsumeInitialSubTab?.();
      return;
    }

    const pending = readSessionBscTab();
    if (pending) {
      setActiveTab(normalizeBscTab(pending, company.usarBsc));
      clearSessionBscTab();
      return;
    }

    if (modeChanged || usarBscChanged) {
      setActiveTab(mode === 'strategy' || !company.usarBsc ? 'planning' : 'map');
    } else if (!company.usarBsc && activeTab === 'map') {
      setActiveTab('planning');
    }
  }, [mode, company.usarBsc, initialSubTab, onConsumeInitialSubTab, activeTab]);

  useEffect(() => {
    setMission(company.mission || '');
    setVision(company.vision || '');
    setValuesText(company.valuesText || '');
  }, [company]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<BscSubTab>).detail;
      if (detail === 'planning' || detail === 'map' || detail === 'cascade') {
        setActiveTab(normalizeBscTab(detail, company.usarBsc));
        clearSessionBscTab();
      }
    };
    window.addEventListener('bph:bsc-tab', handler);
    return () => window.removeEventListener('bph:bsc-tab', handler);
  }, [company.usarBsc]);

  const loadData = useCallback(async () => {
    try {
      const [bsc, inds, gRes, acts, resps] = await Promise.all([
        apiFetch<{ objectives: StrategicObjective[]; relations: ObjectiveRelation[] }>(
          `/api/companies/${company.id}/bsc`
        ),
        apiFetch<Indicator[]>(`/api/companies/${company.id}/indicators`),
        apiFetch<{ goals: Goal[] }>(`/api/companies/${company.id}/goals`),
        apiFetch<ActionPlan[]>(`/api/companies/${company.id}/action-plans`),
        apiFetch<CompanyResponsible[]>(`/api/companies/${company.id}/responsibles`),
      ]);
      setObjectives(bsc.objectives);
      setRelations(bsc.relations);
      setIndicators(inds);
      setGoals(gRes.goals);
      setActions(acts);
      setResponsibles(resps);
      setDataLoaded(true);
    } catch {
      notify('Erro ao carregar dados do Balanced Scorecard.', 'error');
    }
  }, [company.id, notify]);

  useEffect(() => {
    setDataLoaded(false);
    void loadData();
  }, [loadData]);

  // Smooth scroll & temporary highlight for focusObjectiveId
  const focusObjectiveInView = useCallback(
    (objectiveId: number) => {
      const targetTab: BscSubTab =
        activeTab === 'cascade'
          ? company.usarBsc && mode === 'bsc'
            ? 'map'
            : 'planning'
          : normalizeBscTab(activeTab, company.usarBsc);

      if (targetTab !== activeTab) {
        setActiveTab(targetTab);
      }
      clearSessionBscTab();
      window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: targetTab }));

      setHighlightedObjectiveId(objectiveId);
      window.setTimeout(() => {
        const el = document.querySelector(`[data-objective-id="${objectiveId}"]`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 90);
    },
    [activeTab, company.usarBsc, mode]
  );

  useEffect(() => {
    if (!focusObjectiveId || !dataLoaded) return;
    if (!objectives.some((o) => o.id === focusObjectiveId)) {
      onFocusObjectiveHandled?.();
      onConsumeFocusObjective?.();
      return;
    }
    focusObjectiveInView(focusObjectiveId);
    onFocusObjectiveHandled?.();
    onConsumeFocusObjective?.();
  }, [
    focusObjectiveId,
    dataLoaded,
    objectives,
    focusObjectiveInView,
    onFocusObjectiveHandled,
    onConsumeFocusObjective,
  ]);

  useEffect(() => {
    if (highlightedObjectiveId == null) return;
    const timer = window.setTimeout(() => {
      setHighlightedObjectiveId((curr) => (curr === highlightedObjectiveId ? null : curr));
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [highlightedObjectiveId]);

  const saveIdentity = async () => {
    try {
      await apiFetch(`/api/companies/${company.id}`, {
        method: 'PUT',
        body: JSON.stringify({ mission, vision, valuesText }),
      });
      await onCompanyUpdated();
      onDataChanged?.();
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
      responsibleId: o.responsibleId ?? null,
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
      responsibleId: form.responsibleId,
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
      onDataChanged?.();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar objetivo.', 'error');
    }
  };

  const handleDeleteObj = async (id: number) => {
    try {
      await apiFetch(`/api/companies/${company.id}/bsc/objectives/${id}`, { method: 'DELETE' });
      notify('Objetivo arquivado.');
      await loadData();
      onDataChanged?.();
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
      onDataChanged?.();
      notify('Relação de causa e efeito criada.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao conectar objetivos.', 'error');
    }
  };

  const handleDeleteRelation = async (id: number) => {
    try {
      await apiFetch(`/api/companies/${company.id}/bsc/relations/${id}`, { method: 'DELETE' });
      setRelations((prev) => prev.filter((r) => r.id !== id));
      onDataChanged?.();
    } catch {
      notify('Erro ao remover relação.', 'error');
    }
  };

  const objById = useMemo(() => new Map(objectives.map((o) => [o.id, o])), [objectives]);

  const getObjectiveProgress = (objId: number) => {
    const obj = objById.get(objId);
    if (!obj) return 0;
    return computeObjectiveProgress(obj, goals, actions).progressPercent;
  };

  const openQuickKr = (objectiveId: number | null = null) => {
    setQuickKrModal({
      open: true,
      objectiveId,
      name: '',
      goalType: 'task_indicator',
      progressSource: 'activities',
      indicatorId: '',
      trackingMode: 'snapshot',
      initialValue: 0,
      targetValue: null,
      rangeMin: null,
      rangeMax: null,
      targetPercent: 80,
      targetTaskCount: null,
      startDate: new Date().toISOString().slice(0, 10),
      dueDate: `${new Date().getFullYear()}-12-31`,
      ownerName: '',
      responsibleId: null,
    });
  };

  const openQuickAction = (goalId: number | null, objectiveId: number | null) => {
    setQuickActionModal({
      open: true,
      goalId,
      objectiveId,
      title: '',
      who: '',
      responsibleId: null,
      dueDate: new Date().toISOString().slice(0, 10),
      priority: 'alta',
    });
  };

  const selectedQuickKrIndicator = useMemo(
    () =>
      quickKrModal.indicatorId
        ? indicators.find((i) => String(i.id) === quickKrModal.indicatorId) ?? null
        : null,
    [quickKrModal.indicatorId, indicators]
  );

  const quickKrUnit = selectedQuickKrIndicator?.unit ?? 'decimal';
  const quickKrDecimals =
    selectedQuickKrIndicator?.decimals ?? (quickKrUnit === 'integer' ? 0 : 2);
  const quickKrCustomUnit = selectedQuickKrIndicator?.customUnit ?? '';

  const handleSaveQuickKr = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const pendingNumericInput = e.currentTarget.querySelector<HTMLInputElement>(
      'input[inputmode="decimal"]'
    );
    if (pendingNumericInput) {
      const fieldLabel = pendingNumericInput
        .getAttribute('aria-label')
        ?.replace(/\s*\*$/, '')
        .trim();
      notify(
        fieldLabel
          ? `Confirme (Enter ou ✓) ou cancele (Esc) o campo "${fieldLabel}" antes de salvar.`
          : 'Confirme (Enter ou ✓) ou cancele (Esc) os campos numéricos em edição antes de salvar.',
        'error'
      );
      pendingNumericInput.focus();
      return;
    }

    const cleanName = quickKrModal.name.trim();
    if (cleanName.length < 2) {
      notify('Informe um nome com pelo menos 2 caracteres para o Key Result.', 'error');
      return;
    }

    const isMetricMode =
      quickKrModal.goalType === 'increase' ||
      quickKrModal.goalType === 'decrease' ||
      quickKrModal.goalType === 'target_range' ||
      (quickKrModal.goalType === 'target_percent' &&
        quickKrModal.progressSource === 'metric' &&
        Boolean(quickKrModal.indicatorId));

    if (quickKrModal.goalType === 'increase' || quickKrModal.goalType === 'decrease') {
      if (quickKrModal.targetValue === null || !Number.isFinite(quickKrModal.targetValue)) {
        notify('Confirme o valor alvo (pressione Enter ou clique no botão confirmar) antes de salvar.', 'error');
        return;
      }
      if (
        quickKrModal.goalType === 'decrease' &&
        quickKrModal.initialValue !== null &&
        quickKrModal.targetValue >= quickKrModal.initialValue
      ) {
        notify(
          'Em metas de redução, o valor alvo deve ser menor que o valor inicial.',
          'error'
        );
        return;
      }
    }

    if (quickKrModal.goalType === 'target_range') {
      if (
        quickKrModal.rangeMin === null ||
        !Number.isFinite(quickKrModal.rangeMin) ||
        quickKrModal.rangeMax === null ||
        !Number.isFinite(quickKrModal.rangeMax)
      ) {
        notify('Informe e confirme os valores mínimo e máximo da faixa ideal.', 'error');
        return;
      }
      if (quickKrModal.rangeMin >= quickKrModal.rangeMax) {
        notify('O mínimo da faixa deve ser menor que o máximo da faixa.', 'error');
        return;
      }
    }

    if (quickKrModal.goalType === 'target_percent') {
      if (
        quickKrModal.targetPercent === null ||
        !Number.isFinite(quickKrModal.targetPercent) ||
        quickKrModal.targetPercent < 1 ||
        quickKrModal.targetPercent > 100
      ) {
        notify('Informe e confirme uma porcentagem alvo entre 1% e 100%.', 'error');
        return;
      }
    }

    if (
      quickKrModal.goalType === 'task_indicator' &&
      quickKrModal.targetTaskCount !== null &&
      quickKrModal.targetTaskCount < 1
    ) {
      notify('A quantidade alvo de tarefas deve ser pelo menos 1 (ou deixe vazio para média).', 'error');
      return;
    }

    const direction: Goal['direction'] =
      quickKrModal.goalType === 'decrease'
        ? 'lower_better'
        : quickKrModal.goalType === 'target_range'
          ? 'target_range'
          : 'higher_better';

    const clampedPercent =
      quickKrModal.goalType === 'target_percent'
        ? Math.max(1, Math.min(100, Number(quickKrModal.targetPercent ?? 100)))
        : null;

    const cleanTaskCount =
      quickKrModal.goalType === 'task_indicator' &&
      quickKrModal.targetTaskCount != null &&
      quickKrModal.targetTaskCount > 0
        ? Math.round(quickKrModal.targetTaskCount)
        : null;

    const targetValue =
      quickKrModal.goalType === 'target_percent'
        ? clampedPercent!
        : quickKrModal.goalType === 'task_indicator'
          ? (cleanTaskCount ?? 100)
          : quickKrModal.goalType === 'target_range'
            ? Number(quickKrModal.rangeMax)
            : Number(quickKrModal.targetValue);

    try {
      await apiFetch(`/api/companies/${company.id}/goals`, {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          objectiveId: quickKrModal.objectiveId,
          indicatorId:
            isMetricMode && quickKrModal.indicatorId ? Number(quickKrModal.indicatorId) : null,
          goalType: quickKrModal.goalType,
          progressSource: isMetricMode ? 'metric' : 'activities',
          direction,
          trackingMode: quickKrModal.trackingMode,
          initialValue: isMetricMode ? (quickKrModal.initialValue ?? 0) : 0,
          currentValue: isMetricMode ? null : 0,
          targetValue,
          rangeMin: quickKrModal.goalType === 'target_range' ? quickKrModal.rangeMin : null,
          rangeMax: quickKrModal.goalType === 'target_range' ? quickKrModal.rangeMax : null,
          targetPercent: clampedPercent,
          targetTaskCount: cleanTaskCount,
          targetActionId: null,
          startDate: quickKrModal.startDate,
          dueDate: quickKrModal.dueDate,
          ownerName: quickKrModal.ownerName,
          responsibleId: quickKrModal.responsibleId,
        }),
      });
      notify(
        quickKrModal.objectiveId
          ? 'Key Result criado e vinculado ao objetivo!'
          : 'Key Result criado com sucesso!'
      );
      setQuickKrModal((prev) => ({ ...prev, open: false }));
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar Key Result.', 'error');
    }
  };

  const handleSaveQuickAction = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = quickActionModal.title.trim();
    if (cleanTitle.length < 2) {
      notify('Informe um título com pelo menos 2 caracteres para a atividade.', 'error');
      return;
    }
    if (quickActionModal.goalId === null && quickActionModal.objectiveId === null) return;

    const todayIso = new Date().toISOString().slice(0, 10);
    try {
      await apiFetch(`/api/companies/${company.id}/action-plans`, {
        method: 'POST',
        body: JSON.stringify({
          title: cleanTitle,
          what: cleanTitle,
          goalId: quickActionModal.goalId,
          objectiveId: quickActionModal.objectiveId,
          who: quickActionModal.who,
          responsibleId: quickActionModal.responsibleId,
          startDate: todayIso,
          dueDate: quickActionModal.dueDate,
          whenDate: quickActionModal.dueDate,
          priority: quickActionModal.priority,
          status: 'todo',
        }),
      });
      notify(
        quickActionModal.goalId
          ? 'Atividade criada e vinculada ao Key Result!'
          : 'Ação direta criada e vinculada ao Objetivo!'
      );
      setQuickActionModal((prev) => ({ ...prev, open: false }));
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar atividade.', 'error');
    }
  };

  const handleTabSwitch = (nextTab: BscSubTab) => {
    const normalized = normalizeBscTab(nextTab, company.usarBsc);
    setActiveTab(normalized);
    clearSessionBscTab();
    window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: normalized }));
  };

  const handleModalNavigateToParentTab = (targetModule: NavModule, itemId: number) => {
    if (targetModule === 'bsc' || targetModule === 'strategy') {
      focusObjectiveInView(itemId);
      return;
    }
    if (targetModule === 'goals') {
      navigateIntent(buildGoalIntent({ focusGoalId: itemId }));
      return;
    }
    navigateIntent({ targetModule });
  };

  const knownPerspectives = useMemo(
    () => new Set<string>(BSC_PERSPECTIVES.map((p) => p.key)),
    []
  );
  const uncategorizedObjs = useMemo(
    () => objectives.filter((o) => !o.perspective || !knownPerspectives.has(o.perspective)),
    [objectives, knownPerspectives]
  );

  const subTabOptions: { key: BscSubTab; label: string }[] = company.usarBsc
    ? [
        { key: 'map', label: 'Mapa estratégico' },
        { key: 'planning', label: 'Identidade & Catálogo' },
        { key: 'cascade', label: 'Mapa de Cascata OKR' },
      ]
    : [
        { key: 'planning', label: 'Identidade & Objetivos' },
        { key: 'cascade', label: 'Mapa de Cascata OKR' },
      ];

  const renderObjectiveCard = (obj: StrategicObjective, accentColor: string) => {
    const objInds = indicators.filter((i) => i.objectiveId === obj.id);
    const objGoals = goals.filter((g) => g.objectiveId === obj.id);
    const objDirectActions = actions.filter(
      (a) => a.objectiveId === obj.id && (!a.goalId || !objGoals.some((g) => g.id === a.goalId))
    );
    const progress = getObjectiveProgress(obj.id);
    const outgoing = relations.filter((r) => r.sourceObjectiveId === obj.id);
    const isHighlighted = highlightedObjectiveId === obj.id;

    return (
      <div
        key={obj.id}
        data-objective-id={obj.id}
        className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-4 flex flex-col justify-between gap-3 transition-all ${
          isHighlighted ? 'ring-2 ring-amber-500 shadow-lg' : ''
        }`}
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => setInspectedItem({ type: 'objective', id: obj.id })}
              className="text-left text-sm font-bold text-slate-900 dark:text-white leading-snug hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
            >
              {obj.name}
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setInspectedItem({ type: 'objective', id: obj.id })}
                aria-label={`Detalhes de ${obj.name}`}
                title="Ver detalhes do objetivo"
                className="p-1 rounded text-slate-400 hover:text-indigo-600 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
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
                style={{ width: `${progress}%`, backgroundColor: accentColor }}
              />
            </div>
          </div>

          <div className="mt-3 text-[11px] text-slate-600 dark:text-slate-400 space-y-1.5">
            <div>
              <strong>Indicadores ({objInds.length}):</strong>{' '}
              {objInds.map((i) => i.name).join(', ') || 'Nenhum vinculado'}
            </div>
            <div>
              <strong>Metas / KRs ({objGoals.length}):</strong>{' '}
              {objGoals.length === 0 ? (
                <span>Nenhuma vinculada</span>
              ) : (
                <span className="inline-flex flex-wrap gap-1 align-middle">
                  {objGoals.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setInspectedItem({ type: 'goal', id: g.id })}
                      className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 font-medium cursor-pointer"
                    >
                      {g.name}
                    </button>
                  ))}
                </span>
              )}
            </div>
            {objDirectActions.length > 0 && (
              <div>
                <strong>Ações diretas ({objDirectActions.length}):</strong>{' '}
                {objDirectActions.map((a) => a.title).join(', ')}
              </div>
            )}

            <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => openQuickKr(obj.id)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px] transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Novo Key Result
              </button>
              <button
                type="button"
                onClick={() => openQuickAction(null, obj.id)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 font-semibold text-[11px] transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Nova Ação
              </button>
              {(onNavigateWithIntent || onNavigateToGoals || onNavigateModule) && (
                <button
                  type="button"
                  onClick={() =>
                    navigateIntent(buildGoalIntent({ createForObjectiveId: obj.id }))
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-200/70 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-[11px] transition-colors cursor-pointer"
                >
                  Gerenciar Metas
                </button>
              )}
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
  };

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {activeTab === 'cascade'
              ? 'Mapa de Cascata OKR'
              : mode === 'strategy' || !company.usarBsc
                ? 'Identidade & Objetivos'
                : 'Mapa BSC'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {activeTab === 'cascade'
              ? 'Visão hierárquica interativa de Objetivos, Metas (KRs) e Planos de Ação (5W2H).'
              : mode === 'strategy' || !company.usarBsc
                ? 'Defina Missão, Visão, Valores e os objetivos estratégicos que orientam metas e ações.'
                : 'Visão Balanced Scorecard dos objetivos estratégicos nas 4 perspectivas e relações de causa e efeito.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {subTabOptions.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => handleTabSwitch(t.key)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === t.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {company.usarBsc && activeTab === 'map' && (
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

      {/* TAB 1: STRATEGIC MAP (4 Horizontal BSC Layers + Uncategorized Objectives) */}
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
                      {layerObjs.map((obj) => renderObjectiveCard(obj, persp.color))}
                    </div>
                  )}
                </div>
              </section>
            );
          })}

          {uncategorizedObjs.length > 0 && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: '#64748B' }}
                  />
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      Objetivos sem perspectiva definida
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Objetivos estratégicos gerais ou criados sem vínculo com uma perspectiva BSC.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openCreateObj('')}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
                >
                  + Adicionar objetivo
                </button>
              </div>
              <div className="p-4">
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {uncategorizedObjs.map((obj) => renderObjectiveCard(obj, '#64748B'))}
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: INTERACTIVE OKR CASCADE MIND MAP */}
      {activeTab === 'cascade' && (
        <OkrCascadeMindMap
          objectives={objectives}
          goals={goals}
          actions={actions}
          responsibles={responsibles}
          indicators={indicators}
          companyId={company.id}
          usarBsc={company.usarBsc}
          onQuickCreateKr={openQuickKr}
          onQuickCreateAction={openQuickAction}
          onNavigateModule={onNavigateModule}
          onNavigateWithIntent={navigateIntent}
          onInspectObjective={(id) => setInspectedItem({ type: 'objective', id })}
          onInspectGoal={(id) => setInspectedItem({ type: 'goal', id })}
        />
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
                  <th className="py-3 px-4">Metas / Ações</th>
                  <th className="py-3 px-4">Progresso</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {objectives.map((o) => {
                  const objGoals = goals.filter((g) => g.objectiveId === o.id);
                  const objDirectActions = actions.filter(
                    (a) =>
                      a.objectiveId === o.id && (!a.goalId || !objGoals.some((g) => g.id === a.goalId))
                  );
                  const isHighlighted = highlightedObjectiveId === o.id;
                  return (
                    <tr
                      key={o.id}
                      data-objective-id={o.id}
                      className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors ${
                        isHighlighted ? 'bg-amber-50/80 dark:bg-amber-500/10 ring-2 ring-inset ring-amber-500' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => setInspectedItem({ type: 'objective', id: o.id })}
                          className="text-left font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                        >
                          {o.name}
                        </button>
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
                      <td className="py-3 px-4 font-mono">
                        {formatIsoDateBr(o.dueDate) || o.dueDate || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold">
                            {objGoals.length} KR(s)
                          </span>
                          {objDirectActions.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold">
                              {objDirectActions.length} ação(ões)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-indigo-600 dark:text-indigo-400">
                        {getObjectiveProgress(o.id)}%
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2.5">
                        <button
                          type="button"
                          onClick={() => setInspectedItem({ type: 'objective', id: o.id })}
                          className="text-slate-600 dark:text-slate-300 font-semibold hover:underline cursor-pointer"
                        >
                          Detalhes
                        </button>
                        <button
                          type="button"
                          onClick={() => openQuickKr(o.id)}
                          className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                        >
                          + KR
                        </button>
                        <button
                          type="button"
                          onClick={() => openQuickAction(null, o.id)}
                          className="text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                        >
                          + Ação
                        </button>
                        {(onNavigateWithIntent || onNavigateToActions || onNavigateModule) && (
                          <button
                            type="button"
                            onClick={() =>
                              navigateIntent(buildActionIntent({ createForObjectiveId: o.id }))
                            }
                            className="text-slate-500 dark:text-slate-400 font-semibold hover:underline cursor-pointer"
                          >
                            5W2H
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditObj(o)}
                          className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline cursor-pointer"
                        >
                          Editar
                        </button>
                      </td>
                    </tr>
                  );
                })}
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

            <ResponsibleSelect
              companyId={company.id}
              responsibleId={form.responsibleId}
              ownerName={form.ownerName}
              responsibles={responsibles}
              onResponsibleCreated={(r) => setResponsibles((prev) => [...prev, r])}
              onChange={({ responsibleId, ownerName }) =>
                setForm({ ...form, responsibleId, ownerName })
              }
            />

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

            <DatePickerCalendar
              label="Início"
              value={form.startDate}
              onChange={(val) => setForm({ ...form, startDate: val })}
              placeholder="Selecionar início..."
            />

            <DatePickerCalendar
              label="Prazo final"
              value={form.dueDate}
              onChange={(val) => setForm({ ...form, dueDate: val })}
              placeholder="Selecionar prazo..."
            />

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

      {/* Quick Create Key Result Modal (5 Goal Types + BrNumericInput) */}
      <Modal
        open={quickKrModal.open}
        onClose={() => setQuickKrModal((p) => ({ ...p, open: false }))}
        title={
          quickKrModal.objectiveId
            ? 'Novo Key Result vinculado ao Objetivo'
            : 'Novo Key Result (Meta)'
        }
        subtitle={
          quickKrModal.objectiveId
            ? `Objetivo: ${objById.get(quickKrModal.objectiveId)?.name ?? ''}`
            : 'Meta estratégica independente (sem objetivo pai)'
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setQuickKrModal((p) => ({ ...p, open: false }))}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="quick-kr-form"
              className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
            >
              Salvar Key Result
            </button>
          </>
        }
      >
        <form id="quick-kr-form" onSubmit={handleSaveQuickKr} className="space-y-4">
          <SearchableSelect
            label="Objetivo estratégico pai (opcional)"
            clearable={true}
            placeholder="Sem objetivo pai (meta independente)"
            value={quickKrModal.objectiveId ? String(quickKrModal.objectiveId) : ''}
            onChange={(val) =>
              setQuickKrModal((p) => ({
                ...p,
                objectiveId: val ? Number(val) : null,
              }))
            }
            options={objectives.map((o) => ({
              value: String(o.id),
              label: o.name,
              group: BSC_PERSPECTIVES.find((p) => p.key === o.perspective)?.label,
            }))}
          />

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Nome do Key Result *
            </label>
            <input
              type="text"
              required
              value={quickKrModal.name}
              onChange={(e) => setQuickKrModal((p) => ({ ...p, name: e.target.value }))}
              placeholder="Ex.: Elevar margem líquida para 18%"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <SearchableSelect
            label="Tipo de meta (KR)"
            clearable={false}
            value={quickKrModal.goalType}
            onChange={(v) => {
              const nextType = v as QuickKrGoalType;
              setQuickKrModal((p) => {
                if (
                  nextType === 'increase' ||
                  nextType === 'decrease' ||
                  nextType === 'target_range'
                ) {
                  return {
                    ...p,
                    goalType: nextType,
                    progressSource: 'metric',
                    targetPercent: null,
                    targetTaskCount: null,
                    initialValue: p.initialValue ?? 0,
                  };
                }
                if (nextType === 'task_indicator') {
                  return {
                    ...p,
                    goalType: nextType,
                    progressSource: 'activities',
                    indicatorId: '',
                    targetPercent: null,
                  };
                }
                return {
                  ...p,
                  goalType: 'target_percent',
                  progressSource: p.indicatorId ? p.progressSource : 'activities',
                  targetTaskCount: null,
                  targetPercent: p.targetPercent ?? 80,
                };
              });
            }}
            options={[
              {
                value: 'increase',
                label: 'Aumentar (adição)',
                description: 'Evoluir valor numérico até um alvo maior',
              },
              {
                value: 'decrease',
                label: 'Diminuir (redução)',
                description: 'Reduzir valor numérico até um patamar menor',
              },
              {
                value: 'task_indicator',
                label: 'Alcançar indicador de tarefa específico',
                description: 'Progresso calculado pelas tarefas 5W2H vinculadas',
              },
              {
                value: 'target_percent',
                label: 'Alcançar porcentagem específica (objetivo X%)',
                description: 'Atingir um percentual-alvo (ex.: 80%)',
              },
              {
                value: 'target_range',
                label: 'Faixa ideal',
                description: 'Manter o indicador entre um valor mínimo e máximo',
              },
            ]}
          />

          {(quickKrModal.goalType === 'increase' ||
            quickKrModal.goalType === 'decrease' ||
            quickKrModal.goalType === 'target_range') && (
            <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-950/40">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SearchableSelect
                  label="Indicador vinculado (opcional)"
                  clearable={true}
                  placeholder="Opcional (sem indicador)"
                  value={quickKrModal.indicatorId}
                  onChange={(val) => {
                    const ind = val ? indicators.find((i) => String(i.id) === val) : null;
                    setQuickKrModal((p) => ({
                      ...p,
                      indicatorId: val,
                      trackingMode: ind ? inferDefaultTrackingMode(ind) : p.trackingMode,
                    }));
                  }}
                  options={indicators.map((i) => ({
                    value: String(i.id),
                    label: i.name,
                    group: i.category,
                  }))}
                />
                <SearchableSelect
                  label="Modo de acompanhamento"
                  clearable={false}
                  value={quickKrModal.trackingMode}
                  onChange={(val) =>
                    setQuickKrModal((p) => ({ ...p, trackingMode: val as GoalTrackingMode }))
                  }
                  options={[
                    { value: 'snapshot', label: 'Evolução mensal (snapshot)' },
                    { value: 'cumulative', label: 'Soma acumulada' },
                    { value: 'average', label: 'Média do período' },
                  ]}
                />
              </div>

              {quickKrModal.goalType === 'target_range' ? (
                <div className="space-y-3">
                  <BrNumericInput
                    label="Valor inicial (linha de base)"
                    unit={quickKrUnit}
                    decimals={quickKrDecimals}
                    customUnit={quickKrCustomUnit}
                    value={quickKrModal.initialValue}
                    allowEmpty={false}
                    onConfirm={(v) => setQuickKrModal((p) => ({ ...p, initialValue: v ?? 0 }))}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <BrNumericInput
                      label="Mínimo da faixa *"
                      unit={quickKrUnit}
                      decimals={quickKrDecimals}
                      customUnit={quickKrCustomUnit}
                      value={quickKrModal.rangeMin}
                      allowEmpty={false}
                      placeholder="Clique e confirme com Enter"
                      onConfirm={(v) => setQuickKrModal((p) => ({ ...p, rangeMin: v }))}
                    />
                    <BrNumericInput
                      label="Máximo da faixa *"
                      unit={quickKrUnit}
                      decimals={quickKrDecimals}
                      customUnit={quickKrCustomUnit}
                      value={quickKrModal.rangeMax}
                      allowEmpty={false}
                      placeholder="Clique e confirme com Enter"
                      onConfirm={(v) => setQuickKrModal((p) => ({ ...p, rangeMax: v }))}
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <BrNumericInput
                    label="Valor inicial (linha de base)"
                    unit={quickKrUnit}
                    decimals={quickKrDecimals}
                    customUnit={quickKrCustomUnit}
                    value={quickKrModal.initialValue}
                    allowEmpty={false}
                    onConfirm={(v) => setQuickKrModal((p) => ({ ...p, initialValue: v ?? 0 }))}
                  />
                  <BrNumericInput
                    label={
                      quickKrModal.goalType === 'decrease'
                        ? 'Valor alvo reduzido *'
                        : 'Valor alvo desejado *'
                    }
                    unit={quickKrUnit}
                    decimals={quickKrDecimals}
                    customUnit={quickKrCustomUnit}
                    value={quickKrModal.targetValue}
                    allowEmpty={false}
                    placeholder="Clique e confirme com Enter"
                    onConfirm={(v) => setQuickKrModal((p) => ({ ...p, targetValue: v }))}
                  />
                </div>
              )}
            </div>
          )}

          {quickKrModal.goalType === 'task_indicator' && (
            <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-950/40">
              <BrNumericInput
                label="Quantidade alvo de tarefas concluídas (opcional)"
                unit="integer"
                value={quickKrModal.targetTaskCount}
                allowEmpty={true}
                placeholder="Vazio = média das tarefas"
                onConfirm={(v) => setQuickKrModal((p) => ({ ...p, targetTaskCount: v }))}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                O progresso será calculado automaticamente pelas tarefas 5W2H vinculadas (média de
                conclusão ou meta de N tarefas concluídas).
              </p>
            </div>
          )}

          {quickKrModal.goalType === 'target_percent' && (
            <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-950/40">
              <BrNumericInput
                label="Porcentagem alvo (X%) *"
                unit="percent"
                decimals={0}
                value={quickKrModal.targetPercent}
                allowEmpty={false}
                onConfirm={(v) => setQuickKrModal((p) => ({ ...p, targetPercent: v }))}
              />
              <SearchableSelect
                label="Indicador de percentual (opcional)"
                clearable={true}
                placeholder="Medir pelo avanço das tarefas 5W2H (padrão)"
                value={quickKrModal.indicatorId}
                onChange={(val) => {
                  const ind = val ? indicators.find((i) => String(i.id) === val) : null;
                  setQuickKrModal((p) => ({
                    ...p,
                    indicatorId: val,
                    progressSource: val ? 'metric' : 'activities',
                    trackingMode: ind ? inferDefaultTrackingMode(ind) : 'snapshot',
                  }));
                }}
                options={indicators.map((i) => ({
                  value: String(i.id),
                  label: i.name,
                  group: i.category,
                }))}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {quickKrModal.indicatorId && quickKrModal.progressSource === 'metric'
                  ? 'Com indicador vinculado (e sem tarefas vinculadas), o atingimento acompanha o indicador até X%.'
                  : 'As tarefas 5W2H vinculadas calculam automaticamente o avanço até alcançar X%.'}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePickerCalendar
              label="Início do KR"
              value={quickKrModal.startDate}
              onChange={(val) => setQuickKrModal((p) => ({ ...p, startDate: val }))}
            />
            <DatePickerCalendar
              label="Prazo do KR"
              value={quickKrModal.dueDate}
              onChange={(val) => setQuickKrModal((p) => ({ ...p, dueDate: val }))}
            />
          </div>

          <ResponsibleSelect
            companyId={company.id}
            responsibleId={quickKrModal.responsibleId}
            ownerName={quickKrModal.ownerName}
            responsibles={responsibles}
            onResponsibleCreated={(r) => setResponsibles((prev) => [...prev, r])}
            onChange={({ responsibleId, ownerName }) =>
              setQuickKrModal((p) => ({ ...p, responsibleId, ownerName }))
            }
          />
        </form>
      </Modal>

      {/* Quick Create Activity Modal (supports KR or direct Objective actions) */}
      <Modal
        open={quickActionModal.open}
        onClose={() => setQuickActionModal((p) => ({ ...p, open: false }))}
        title={
          quickActionModal.goalId
            ? 'Nova Atividade (5W2H) vinculada ao Key Result'
            : 'Nova Ação Direta (5W2H) vinculada ao Objetivo'
        }
        subtitle={
          quickActionModal.objectiveId
            ? `Objetivo: ${objById.get(quickActionModal.objectiveId)?.name ?? ''}`
            : quickActionModal.goalId
              ? `Meta / KR: ${goals.find((g) => g.id === quickActionModal.goalId)?.name ?? ''}`
              : undefined
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setQuickActionModal((p) => ({ ...p, open: false }))}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="quick-action-form"
              className="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold cursor-pointer"
            >
              Salvar Atividade
            </button>
          </>
        }
      >
        <form id="quick-action-form" onSubmit={handleSaveQuickAction} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Título da atividade *
            </label>
            <input
              type="text"
              required
              value={quickActionModal.title}
              onChange={(e) => setQuickActionModal((p) => ({ ...p, title: e.target.value }))}
              placeholder="Ex.: Renegociar contrato com fornecedor A"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ResponsibleSelect
              companyId={company.id}
              responsibleId={quickActionModal.responsibleId}
              ownerName={quickActionModal.who}
              responsibles={responsibles}
              onResponsibleCreated={(r) => setResponsibles((prev) => [...prev, r])}
              onChange={({ responsibleId, ownerName }) =>
                setQuickActionModal((p) => ({ ...p, responsibleId, who: ownerName }))
              }
            />
            <DatePickerCalendar
              label="Prazo da atividade"
              value={quickActionModal.dueDate}
              onChange={(val) => setQuickActionModal((p) => ({ ...p, dueDate: val }))}
            />
          </div>
          <SearchableSelect
            label="Prioridade"
            clearable={false}
            value={quickActionModal.priority}
            onChange={(val) =>
              setQuickActionModal((p) => ({
                ...p,
                priority: val as ActionPlan['priority'],
              }))
            }
            options={[
              { value: 'critica', label: 'Crítica' },
              { value: 'alta', label: 'Alta' },
              { value: 'media', label: 'Média' },
              { value: 'baixa', label: 'Baixa' },
            ]}
          />
        </form>
      </Modal>

      {/* Shared Parent Item Detail Modal (Objective & Goal/KR) */}
      <ParentItemDetailModal
        open={inspectedItem !== null}
        item={inspectedItem}
        companyId={company.id}
        usarBsc={company.usarBsc}
        objectives={objectives}
        goals={goals}
        actions={actions}
        responsibles={responsibles}
        indicators={indicators}
        onClose={() => setInspectedItem(null)}
        onNavigateToParentTab={handleModalNavigateToParentTab}
      />
    </div>
  );
};
