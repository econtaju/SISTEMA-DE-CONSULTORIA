import { FEATURES } from '../config/features';
import type { NavModule } from '../types';

export type DiagnosticsViewMode = 'gut' | 'mindmap';

export interface NavItemSpec {
  key: NavModule;
  label: string;
  section: string;
  path: string;
}

export interface ResolvedNavigation {
  module: NavModule;
  diagnosticsView?: DiagnosticsViewMode;
  redirectedFrom?: string;
  canonicalPath: string;
}

export type BscSubTab = 'planning' | 'map' | 'cascade';

export interface NavigationIntent {
  targetModule: NavModule;
  focusObjectiveId?: number;
  focusGoalId?: number;
  createForObjectiveId?: number;
  focusActionId?: number;
  createForGoalId?: number;
  subTab?: BscSubTab | string;
}

export interface ResolvedNavigationIntent {
  navigation: ResolvedNavigation;
  intent: NavigationIntent;
}

export interface SequentialCascadeNavStep {
  id: 'okr-objectives' | 'metas-kr' | 'planos-5w2h' | 'okr-cascade-map';
  label: string;
  badge: string;
  targetModule: 'bsc' | 'strategy' | 'goals' | 'actions';
  subTab?: BscSubTab;
}

export function resolveObjectivesModule(usarBsc: boolean): 'bsc' | 'strategy' {
  return usarBsc ? 'bsc' : 'strategy';
}

export function getSequentialCascadeItems(usarBsc: boolean): SequentialCascadeNavStep[] {
  const objectivesModule = resolveObjectivesModule(usarBsc);
  return [
    {
      id: 'okr-objectives',
      label: 'Identidade & Objetivos',
      badge: usarBsc ? '1 · BSC' : '1 · Obj',
      targetModule: objectivesModule,
      subTab: usarBsc ? 'map' : 'planning',
    },
    {
      id: 'metas-kr',
      label: 'Metas (KRs)',
      badge: '2 · KR',
      targetModule: 'goals',
    },
    {
      id: 'planos-5w2h',
      label: 'Planos de Ação (5W2H)',
      badge: '3 · 5W2H',
      targetModule: 'actions',
    },
    {
      id: 'okr-cascade-map',
      label: 'Mapa de Cascata OKR',
      badge: 'Mapa',
      targetModule: objectivesModule,
      subTab: 'cascade',
    },
  ];
}

export function resolveNavigationIntent(
  intent: NavigationIntent,
  usarBsc: boolean
): ResolvedNavigationIntent {
  const navigation = resolveModuleNavigation(intent.targetModule, usarBsc);
  let normalizedSubTab = intent.subTab;
  if (navigation.module === 'strategy' && normalizedSubTab === 'map') {
    normalizedSubTab = 'planning';
  }
  const resolvedIntent: NavigationIntent = {
    ...intent,
    targetModule: navigation.module,
    ...(normalizedSubTab !== undefined ? { subTab: normalizedSubTab } : {}),
  };
  return {
    navigation,
    intent: resolvedIntent,
  };
}

export function buildObjectiveIntent(
  objectiveId: number,
  usarBsc: boolean,
  subTab?: BscSubTab
): NavigationIntent {
  return {
    targetModule: resolveObjectivesModule(usarBsc),
    focusObjectiveId: objectiveId,
    ...(subTab ? { subTab } : {}),
  };
}

export function buildGoalIntent(opts: {
  focusGoalId?: number;
  createForObjectiveId?: number;
}): NavigationIntent {
  return {
    targetModule: 'goals',
    ...opts,
  };
}

export function buildActionIntent(opts: {
  focusActionId?: number;
  createForGoalId?: number;
  createForObjectiveId?: number;
}): NavigationIntent {
  return {
    targetModule: 'actions',
    ...opts,
  };
}

export function resolveParentItemNavigationTarget(
  type: 'objective' | 'goal',
  itemId: number,
  usarBsc: boolean
): NavigationIntent {
  if (type === 'objective') {
    return buildObjectiveIntent(itemId, usarBsc);
  }
  return buildGoalIntent({ focusGoalId: itemId });
}

export const MODULE_PATHS: Record<NavModule, string> = {
  portfolio: '/',
  companies: '/empresas',
  initial_analysis: '/raio-x',
  entries: '/lancamentos',
  indicators: '/indicadores',
  dashboard: '/dashboard',
  simulations: '/simulacoes',
  strategy: '/estrategia',
  goals: '/metas',
  bsc: '/bsc',
  diagnostics: '/diagnostico',
  actions: '/planos-de-acao',
  meetings: '/acompanhamentos',
  reports: '/relatorios',
  integrations: '/integracoes-ia',
  settings: '/configuracoes',
  mindmap: '/mapa-mental',
  // Legacy modules preserved behind feature flags
  gamification: '/gamificacao',
  operations: '/comercial',
};

const CORE_NAV_ITEMS: NavItemSpec[] = [
  { key: 'portfolio', label: 'Visão geral', section: 'CARTEIRA', path: '/' },
  { key: 'companies', label: 'Empresas', section: 'CARTEIRA', path: '/empresas' },

  { key: 'initial_analysis', label: 'Raio-X', section: 'RAIO-X', path: '/raio-x' },
  { key: 'mindmap', label: 'Mapa mental', section: 'RAIO-X', path: '/mapa-mental' },

  { key: 'entries', label: 'Lançamentos', section: 'NÚMEROS', path: '/lancamentos' },
  { key: 'indicators', label: 'Indicadores', section: 'NÚMEROS', path: '/indicadores' },
  { key: 'dashboard', label: 'Dashboard', section: 'NÚMEROS', path: '/dashboard' },
  { key: 'simulations', label: 'Simulações', section: 'NÚMEROS', path: '/simulacoes' },

  { key: 'strategy', label: 'Identidade & Objetivos', section: 'ESTRATÉGIA', path: '/estrategia' },
  { key: 'goals', label: 'Metas', section: 'ESTRATÉGIA', path: '/metas' },
  { key: 'bsc', label: 'Mapa BSC', section: 'ESTRATÉGIA', path: '/bsc' },

  { key: 'diagnostics', label: 'Diagnóstico', section: 'EXECUÇÃO', path: '/diagnostico' },
  { key: 'actions', label: 'Planos de ação (5W2H)', section: 'EXECUÇÃO', path: '/planos-de-acao' },

  { key: 'meetings', label: 'Acompanhamentos', section: 'REUNIÕES', path: '/acompanhamentos' },
  { key: 'reports', label: 'Relatórios', section: 'REUNIÕES', path: '/relatorios' },
];

export const FOOTER_INTEGRATIONS_ITEM: NavItemSpec = {
  key: 'integrations',
  label: 'Integrações e IA',
  section: 'CONFIGURAÇÕES',
  path: '/integracoes-ia',
};

export const FOOTER_SETTINGS_ITEM: NavItemSpec = {
  key: 'settings',
  label: 'Configurações',
  section: 'CONFIGURAÇÕES',
  path: '/configuracoes',
};

export function getVisibleNavItems(usarBsc: boolean): NavItemSpec[] {
  const items = CORE_NAV_ITEMS.filter((item) => {
    if (item.key === 'bsc' && !usarBsc) return false;
    return true;
  });

  if (FEATURES.gamificacao) {
    items.splice(2, 0, {
      key: 'gamification',
      label: 'Central de Performance',
      section: 'OPERAÇÃO',
      path: '/gamificacao',
    });
  }
  if (FEATURES.comercial) {
    items.splice(FEATURES.gamificacao ? 3 : 2, 0, {
      key: 'operations',
      label: 'Comercial & Atendimento',
      section: 'OPERAÇÃO',
      path: '/comercial',
    });
  }

  return items;
}

export function getCanonicalPath(
  module: NavModule,
  diagnosticsView?: DiagnosticsViewMode
): string {
  if (module === 'diagnostics' && diagnosticsView === 'mindmap') {
    return '/mapa-mental';
  }
  return MODULE_PATHS[module] || '/';
}

/**
 * Resolves any programmatic navigation target (including legacy modules like
 * 'mindmap', 'gamification', 'operations', or 'bsc' when usarBsc is off)
 * into a valid active module + view + canonical URL path.
 */
export function resolveModuleNavigation(
  target: NavModule,
  usarBsc: boolean,
  requestedDiagnosticsView?: DiagnosticsViewMode
): ResolvedNavigation {
  if (target === 'gamification' && !FEATURES.gamificacao) {
    return {
      module: 'portfolio',
      redirectedFrom: 'gamification',
      canonicalPath: '/',
    };
  }
  if (target === 'operations' && !FEATURES.comercial) {
    return {
      module: 'portfolio',
      redirectedFrom: 'operations',
      canonicalPath: '/',
    };
  }
  if (target === 'mindmap') {
    return {
      module: 'mindmap',
      canonicalPath: '/mapa-mental',
    };
  }
  if (target === 'bsc' && !usarBsc) {
    return {
      module: 'strategy',
      redirectedFrom: 'bsc',
      canonicalPath: '/estrategia',
    };
  }
  if (target === 'diagnostics') {
    const view = requestedDiagnosticsView ?? 'gut';
    return {
      module: 'diagnostics',
      diagnosticsView: view,
      canonicalPath: getCanonicalPath('diagnostics', view),
    };
  }

  return {
    module: target,
    canonicalPath: getCanonicalPath(target),
  };
}

const PATH_TO_TARGET: Record<string, { module: NavModule; diagnosticsView?: DiagnosticsViewMode }> = {
  '/': { module: 'portfolio' },
  '/carteira': { module: 'portfolio' },
  '/portfolio': { module: 'portfolio' },
  '/visao-geral': { module: 'portfolio' },

  '/empresas': { module: 'companies' },
  '/companies': { module: 'companies' },

  '/raio-x': { module: 'initial_analysis' },
  '/analise-inicial': { module: 'initial_analysis' },
  '/initial-analysis': { module: 'initial_analysis' },
  '/initial_analysis': { module: 'initial_analysis' },

  '/lancamentos': { module: 'entries' },
  '/entries': { module: 'entries' },

  '/indicadores': { module: 'indicators' },
  '/indicators': { module: 'indicators' },

  '/dashboard': { module: 'dashboard' },
  '/dashboards': { module: 'dashboard' },

  '/simulacoes': { module: 'simulations' },
  '/simulations': { module: 'simulations' },

  '/estrategia': { module: 'strategy' },
  '/strategy': { module: 'strategy' },
  '/planejamento-estrategico': { module: 'strategy' },

  '/metas': { module: 'goals' },
  '/goals': { module: 'goals' },

  '/bsc': { module: 'bsc' },
  '/mapa-bsc': { module: 'bsc' },
  '/balanced-scorecard': { module: 'bsc' },

  '/diagnostico': { module: 'diagnostics', diagnosticsView: 'gut' },
  '/diagnostics': { module: 'diagnostics', diagnosticsView: 'gut' },
  '/diagnostico/mapa': { module: 'mindmap' },

  '/mapa-mental': { module: 'mindmap' },
  '/mindmap': { module: 'mindmap' },
  '/gamification': { module: 'gamification' },
  '/gamificacao': { module: 'gamification' },
  '/central-de-performance': { module: 'gamification' },
  '/operations': { module: 'operations' },
  '/comercial': { module: 'operations' },
  '/atendimento': { module: 'operations' },

  '/planos-de-acao': { module: 'actions' },
  '/actions': { module: 'actions' },

  '/acompanhamentos': { module: 'meetings' },
  '/reunioes': { module: 'meetings' },
  '/meetings': { module: 'meetings' },

  '/relatorios': { module: 'reports' },
  '/reports': { module: 'reports' },

  '/integracoes-ia': { module: 'integrations' },
  '/integracoes': { module: 'integrations' },
  '/integrations': { module: 'integrations' },

  '/configuracoes': { module: 'settings' },
  '/settings': { module: 'settings' },
};

export function resolveRoutePath(pathname: string, usarBsc: boolean): ResolvedNavigation {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  const match = PATH_TO_TARGET[normalized];
  if (!match) {
    return {
      module: 'portfolio',
      redirectedFrom: normalized !== '/' ? normalized : undefined,
      canonicalPath: '/',
    };
  }
  const resolved = resolveModuleNavigation(match.module, usarBsc, match.diagnosticsView);
  if (!resolved.redirectedFrom && normalized !== resolved.canonicalPath) {
    return { ...resolved, redirectedFrom: normalized };
  }
  return resolved;
}
