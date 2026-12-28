import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2 } from 'lucide-react';
import type { Company, NavModule, UserProfile } from './types';
import { FEATURES } from './config/features';
import {
  buildActionIntent,
  buildGoalIntent,
  getCanonicalPath,
  resolveModuleNavigation,
  resolveNavigationIntent,
  resolveRoutePath,
  type BscSubTab,
  type DiagnosticsViewMode,
  type NavigationIntent,
} from './utils/navigation';
import { evaluatePortalRoleAccess } from './utils/clientPortalEngine';
import { apiFetch, setAuthToken, setOnUnauthorized } from './services/api';
import { ToastProvider } from './components/ui/Toast';
import { EmptyState } from './components/ui/EmptyState';
import { AuthScreen } from './modules/AuthScreen';
import { AppShell } from './modules/AppShell';
import { PortfolioOverview } from './modules/PortfolioOverview';
import { CompaniesModule, type CompanyModalIntent } from './modules/CompaniesModule';

const ClientPortalShell = lazy(() =>
  import('./modules/ClientPortalShell').then((m) => ({ default: m.ClientPortalShell }))
);
const InitialAnalysisModule = lazy(() =>
  import('./modules/InitialAnalysisModule').then((m) => ({ default: m.InitialAnalysisModule }))
);
const CompanyDashboardModule = lazy(() =>
  import('./modules/CompanyDashboardModule').then((m) => ({ default: m.CompanyDashboardModule }))
);
const IndicatorsModule = lazy(() =>
  import('./modules/IndicatorsModule').then((m) => ({ default: m.IndicatorsModule }))
);
const MonthlyEntriesModule = lazy(() =>
  import('./modules/MonthlyEntriesModule').then((m) => ({ default: m.MonthlyEntriesModule }))
);
const DiagnosticsModule = lazy(() =>
  import('./modules/DiagnosticsModule').then((m) => ({ default: m.DiagnosticsModule }))
);
const MindMapModule = lazy(() =>
  import('./modules/MindMapModule').then((m) => ({ default: m.MindMapModule }))
);
const SimulationsModule = lazy(() =>
  import('./modules/SimulationsModule').then((m) => ({ default: m.SimulationsModule }))
);
const BscModule = lazy(() =>
  import('./modules/BscModule').then((m) => ({ default: m.BscModule }))
);
const GoalsModule = lazy(() =>
  import('./modules/GoalsModule').then((m) => ({ default: m.GoalsModule }))
);
const ActionPlansModule = lazy(() =>
  import('./modules/ActionPlansModule').then((m) => ({ default: m.ActionPlansModule }))
);
const MeetingsModule = lazy(() =>
  import('./modules/MeetingsModule').then((m) => ({ default: m.MeetingsModule }))
);
const ReportsModule = lazy(() =>
  import('./modules/ReportsModule').then((m) => ({ default: m.ReportsModule }))
);
const SettingsModule = lazy(() =>
  import('./modules/SettingsModule').then((m) => ({ default: m.SettingsModule }))
);
const IntegrationsAiModule = lazy(() =>
  import('./modules/IntegrationsAiModule').then((m) => ({ default: m.IntegrationsAiModule }))
);
const GamificationHubModule = lazy(() =>
  import('./modules/GamificationHubModule').then((m) => ({ default: m.GamificationHubModule }))
);
const OperationsHubModule = lazy(() =>
  import('./modules/OperationsHubModule').then((m) => ({ default: m.OperationsHubModule }))
);

const ModuleLoadingFallback: React.FC = () => (
  <div className="space-y-4 py-6 animate-pulse">
    <div className="h-7 w-56 rounded-lg bg-slate-200 dark:bg-white/[0.06]" />
    <div className="grid sm:grid-cols-3 gap-4">
      <div className="h-28 rounded-xl bg-slate-200/80 dark:bg-white/[0.04]" />
      <div className="h-28 rounded-xl bg-slate-200/80 dark:bg-white/[0.04]" />
      <div className="h-28 rounded-xl bg-slate-200/80 dark:bg-white/[0.04]" />
    </div>
    <div className="h-64 rounded-xl bg-slate-200/70 dark:bg-white/[0.03]" />
  </div>
);

function MainApp() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<number | null>(null);

  const initialPathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const isPortalEntry =
    initialPathname.toLowerCase() === '/portal' ||
    initialPathname.toLowerCase().startsWith('/portal/');

  const initialRoute = useMemo(() => {
    if (isPortalEntry) {
      return { module: 'dashboard' as NavModule, canonicalPath: '/portal' };
    }
    return resolveRoutePath(initialPathname, true);
  }, [initialPathname, isPortalEntry]);

  const [activeModule, setActiveModule] = useState<NavModule>(initialRoute.module);
  const [diagnosticsView, setDiagnosticsView] = useState<DiagnosticsViewMode>(
    initialRoute.diagnosticsView ?? 'gut'
  );
  const [goalFocusIndicatorId, setGoalFocusIndicatorId] = useState<number | null>(null);
  const [dashboardInitialTab, setDashboardInitialTab] = useState<
    'executive' | 'goals' | 'client_portal' | null
  >(null);
  const [pendingReportId, setPendingReportId] = useState<number | null>(null);
  const [year, setYear] = useState<number>(2026);
  const [month, setMonth] = useState<number>(11);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('bph_theme') !== 'light';
    } catch {
      return true;
    }
  });
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [companyModalIntent, setCompanyModalIntent] = useState<CompanyModalIntent>(null);
  const [focusObjectiveId, setFocusObjectiveId] = useState<number | null>(null);
  const [bscInitialSubTab, setBscInitialSubTab] = useState<BscSubTab | null>(null);
  const [focusGoalId, setFocusGoalId] = useState<number | null>(null);
  const [goalCreateForObjectiveId, setGoalCreateForObjectiveId] = useState<number | null>(null);
  const [focusActionId, setFocusActionId] = useState<number | null>(null);
  const [actionCreateForGoalId, setActionCreateForGoalId] = useState<number | null>(null);
  const [actionCreateForObjectiveId, setActionCreateForObjectiveId] = useState<number | null>(null);
  const pendingBscTabSyncRef = useRef<BscSubTab | null>(null);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) || null,
    [companies, activeCompanyId]
  );

  const activeUsarBsc = Boolean(activeCompany?.usarBsc);

  const clearNavigationIntents = useCallback(() => {
    setFocusObjectiveId(null);
    setBscInitialSubTab(null);
    setFocusGoalId(null);
    setGoalCreateForObjectiveId(null);
    setFocusActionId(null);
    setActionCreateForGoalId(null);
    setActionCreateForObjectiveId(null);
    pendingBscTabSyncRef.current = null;
  }, []);

  const syncUrl = useCallback((path: string, replace = false) => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname === path) return;
    try {
      if (replace) {
        window.history.replaceState({}, '', path);
      } else {
        window.history.pushState({}, '', path);
      }
    } catch {
      // ignore history errors in sandboxed frames
    }
  }, []);

  const navigateTo = useCallback(
    (target: NavModule, opts?: { diagnosticsView?: DiagnosticsViewMode; replace?: boolean }) => {
      clearNavigationIntents();
      const resolved = resolveModuleNavigation(target, activeUsarBsc, opts?.diagnosticsView);
      setActiveModule(resolved.module);
      if (resolved.diagnosticsView) {
        setDiagnosticsView(resolved.diagnosticsView);
      } else if (resolved.module === 'diagnostics') {
        setDiagnosticsView(opts?.diagnosticsView ?? 'gut');
      }
      syncUrl(resolved.canonicalPath, Boolean(opts?.replace || resolved.redirectedFrom));
    },
    [activeUsarBsc, clearNavigationIntents, syncUrl]
  );

  const navigateWithIntent = useCallback(
    (intent: NavigationIntent) => {
      const resolved = resolveNavigationIntent(intent, activeUsarBsc);
      const nextModule = resolved.navigation.module;
      const rawSubTab = resolved.intent.subTab;
      const validSubTab: BscSubTab | null =
        rawSubTab === 'planning' || rawSubTab === 'map' || rawSubTab === 'cascade'
          ? rawSubTab
          : null;

      clearNavigationIntents();

      if (nextModule === 'bsc' || nextModule === 'strategy') {
        const effectiveTab: BscSubTab =
          validSubTab ?? (nextModule === 'bsc' && activeUsarBsc ? 'map' : 'planning');
        if (resolved.intent.focusObjectiveId != null) {
          setFocusObjectiveId(resolved.intent.focusObjectiveId);
        }
        setBscInitialSubTab(effectiveTab);
        pendingBscTabSyncRef.current = effectiveTab;
        try {
          window.sessionStorage.setItem('bph_bsc_tab', effectiveTab);
        } catch {
          // ignore storage errors
        }
      } else if (nextModule === 'goals') {
        if (resolved.intent.focusGoalId != null) {
          setFocusGoalId(resolved.intent.focusGoalId);
        }
        if (resolved.intent.createForObjectiveId != null) {
          setGoalCreateForObjectiveId(resolved.intent.createForObjectiveId);
        }
      } else if (nextModule === 'actions') {
        if (resolved.intent.focusActionId != null) {
          setFocusActionId(resolved.intent.focusActionId);
        }
        if (resolved.intent.createForGoalId != null) {
          setActionCreateForGoalId(resolved.intent.createForGoalId);
        }
        if (resolved.intent.createForObjectiveId != null) {
          setActionCreateForObjectiveId(resolved.intent.createForObjectiveId);
        }
      }

      setActiveModule(nextModule);
      if (resolved.navigation.diagnosticsView) {
        setDiagnosticsView(resolved.navigation.diagnosticsView);
      }
      syncUrl(
        resolved.navigation.canonicalPath,
        Boolean(resolved.navigation.redirectedFrom)
      );
    },
    [activeUsarBsc, clearNavigationIntents, syncUrl]
  );

  // Sync AppShell activeBscSubTab after BscModule consumes bph_bsc_tab (resolves Minor #1 of M2)
  useEffect(() => {
    if (activeModule !== 'bsc' && activeModule !== 'strategy') return;
    const targetTab = pendingBscTabSyncRef.current;
    if (!targetTab) return;
    pendingBscTabSyncRef.current = null;
    window.dispatchEvent(new CustomEvent<BscSubTab>('bph:bsc-tab', { detail: targetTab }));
  }, [activeModule, bscInitialSubTab]);

  // Normalize initial legacy URL (e.g. /mindmap, /gamification, /operations) on mount
  useEffect(() => {
    if (!isPortalEntry && 'redirectedFrom' in initialRoute && initialRoute.redirectedFrom) {
      syncUrl(initialRoute.canonicalPath, true);
    }
  }, [initialRoute, isPortalEntry, syncUrl]);

  // Listen to browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      clearNavigationIntents();
      if (user?.role === 'CLIENT') {
        syncUrl('/portal', true);
        return;
      }
      const resolved = resolveRoutePath(window.location.pathname, activeUsarBsc);
      if (resolved.module !== 'bsc' && resolved.module !== 'strategy') {
        try {
          window.sessionStorage.removeItem('bph_bsc_tab');
        } catch {
          // ignore storage errors
        }
      }
      setActiveModule(resolved.module);
      if (resolved.diagnosticsView) {
        setDiagnosticsView(resolved.diagnosticsView);
      }
      if (resolved.redirectedFrom) {
        syncUrl(resolved.canonicalPath, true);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [activeUsarBsc, clearNavigationIntents, syncUrl, user?.role]);

  // Guard BSC route whenever active company does not have usarBsc enabled
  useEffect(() => {
    if (activeCompany && activeModule === 'bsc' && !activeCompany.usarBsc) {
      setActiveModule('strategy');
      syncUrl(getCanonicalPath('strategy'), true);
    }
  }, [activeCompany, activeModule, syncUrl]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('bph_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage quota errors
    }
  }, [darkMode]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setCompanies([]);
      setActiveCompanyId(null);
      clearNavigationIntents();
    });
  }, [clearNavigationIntents]);

  const loadCompanies = useCallback(async (selectId?: number) => {
    const list = await apiFetch<Company[]>('/api/companies');
    setCompanies(list);
    setActiveCompanyId((prev) => {
      if (selectId && list.some((c) => c.id === selectId)) return selectId;
      if (prev && list.some((c) => c.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  const handleAuthenticated = useCallback(
    async (authedUser: UserProfile, token: string) => {
      setAuthToken(token);
      setUser(authedUser);
      const currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
      const access = evaluatePortalRoleAccess(authedUser.role, currentPath);

      if (access.mode === 'portal') {
        syncUrl('/portal', true);
        return;
      }

      if (access.canonicalPath) {
        setActiveModule('dashboard');
        syncUrl(access.canonicalPath, true);
      }

      try {
        await loadCompanies();
      } catch {
        // will be handled by empty state
      }
    },
    [loadCompanies, syncUrl]
  );

  const handleLogout = useCallback(async () => {
    const wasClient = user?.role === 'CLIENT';
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setUser(null);
    setCompanies([]);
    setActiveCompanyId(null);
    clearNavigationIntents();
    setActiveModule('portfolio');
    syncUrl(wasClient ? '/portal' : '/', true);
  }, [clearNavigationIntents, syncUrl, user?.role]);

  const handleSelectCompany = useCallback(
    (
      companyId: number,
      targetModule?: NavModule,
      opts?: { dashboardTab?: 'executive' | 'goals' | 'client_portal' }
    ) => {
      clearNavigationIntents();
      setActiveCompanyId(companyId);
      if (opts?.dashboardTab) {
        setDashboardInitialTab(opts.dashboardTab);
      }
      if (targetModule) {
        const nextComp = companies.find((c) => c.id === companyId);
        const resolved = resolveModuleNavigation(targetModule, Boolean(nextComp?.usarBsc));
        setActiveModule(resolved.module);
        if (resolved.diagnosticsView) setDiagnosticsView(resolved.diagnosticsView);
        syncUrl(resolved.canonicalPath, Boolean(resolved.redirectedFrom));
      }
    },
    [clearNavigationIntents, companies, syncUrl]
  );

  const handleEditGoalForIndicator = useCallback(
    (indicatorId: number) => {
      setGoalFocusIndicatorId(indicatorId);
      navigateTo('goals');
    },
    [navigateTo]
  );

  const handleDiagnosticsViewChange = useCallback(
    (view: DiagnosticsViewMode) => {
      if (view === 'mindmap') {
        navigateTo('mindmap');
        return;
      }
      setDiagnosticsView(view);
      syncUrl(getCanonicalPath('diagnostics', view));
    },
    [navigateTo, syncUrl]
  );

  const bumpRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={handleAuthenticated}
        isPortalEntry={isPortalEntry}
      />
    );
  }

  if (user.role === 'CLIENT') {
    return (
      <Suspense fallback={<ModuleLoadingFallback />}>
        <ClientPortalShell user={user} onLogout={handleLogout} />
      </Suspense>
    );
  }

  const renderMissingCompany = () => (
    <EmptyState
      icon={<Building2 className="w-6 h-6" />}
      title="Nenhuma empresa selecionada"
      description="Cadastre ou selecione uma empresa cliente para acessar este módulo com total isolamento de dados."
      action={
        <button
          type="button"
          onClick={() => navigateTo('companies')}
          className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
        >
          Ir para Empresas
        </button>
      }
    />
  );

  const renderModule = () => {
    if (activeModule === 'portfolio') {
      return (
        <PortfolioOverview
          year={year}
          month={month}
          companies={companies}
          onSelectCompany={handleSelectCompany}
          onNavigate={navigateTo}
          onCreateCompany={() => {
            setCompanyModalIntent({ mode: 'create' });
            navigateTo('companies');
          }}
          onEditCompany={(companyId) => {
            setCompanyModalIntent({ mode: 'edit', companyId });
            navigateTo('companies');
          }}
        />
      );
    }
    if (activeModule === 'companies') {
      return (
        <CompaniesModule
          companies={companies}
          activeCompanyId={activeCompanyId}
          onRefreshCompanies={loadCompanies}
          onSelectCompany={handleSelectCompany}
          initialIntent={companyModalIntent}
          onConsumeIntent={() => setCompanyModalIntent(null)}
        />
      );
    }
    if (activeModule === 'integrations') {
      return <IntegrationsAiModule companies={companies} />;
    }
    if (activeModule === 'settings') {
      return (
        <SettingsModule
          user={user}
          onUserUpdated={setUser}
          activeCompany={activeCompany}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onDataChanged={bumpRefresh}
        />
      );
    }

    if (!activeCompany) {
      return renderMissingCompany();
    }

    switch (activeModule) {
      case 'gamification':
        if (!FEATURES.gamificacao) return null;
        return (
          <GamificationHubModule
            key={`gam-${activeCompany.id}`}
            companyId={activeCompany.id}
            refreshTick={refreshTick}
            onDataChanged={bumpRefresh}
            onNavigate={navigateTo}
          />
        );
      case 'operations':
        if (!FEATURES.comercial) return null;
        return (
          <OperationsHubModule
            key={`ops-${activeCompany.id}`}
            companyId={activeCompany.id}
            refreshTick={refreshTick}
            onDataChanged={bumpRefresh}
            onNavigate={navigateTo}
          />
        );
      case 'initial_analysis':
        return (
          <InitialAnalysisModule
            key={`init-${activeCompany.id}`}
            company={activeCompany}
            year={year}
            month={month}
            refreshTick={refreshTick}
            onDataChanged={bumpRefresh}
            onCompanyUpdated={() => loadCompanies(activeCompany.id)}
            onNavigate={navigateTo}
          />
        );
      case 'dashboard':
        return (
          <CompanyDashboardModule
            key={`dash-${activeCompany.id}`}
            companyId={activeCompany.id}
            companies={companies}
            year={year}
            month={month}
            refreshTick={refreshTick}
            onNavigate={navigateTo}
            initialTab={dashboardInitialTab}
            onConsumeInitialTab={() => setDashboardInitialTab(null)}
          />
        );
      case 'indicators':
        return (
          <IndicatorsModule
            key={`ind-${activeCompany.id}`}
            companyId={activeCompany.id}
            year={year}
            month={month}
            onDataChanged={bumpRefresh}
          />
        );
      case 'entries':
        return (
          <MonthlyEntriesModule
            key={`ent-${activeCompany.id}`}
            companyId={activeCompany.id}
            year={year}
            month={month}
            onChangeYear={setYear}
            onDataChanged={bumpRefresh}
            onNavigate={navigateTo}
            onEditGoalForIndicator={handleEditGoalForIndicator}
          />
        );
      case 'diagnostics':
        return (
          <DiagnosticsModule
            key={`diag-${activeCompany.id}`}
            companyId={activeCompany.id}
            year={year}
            month={month}
            activeView={diagnosticsView}
            onChangeView={handleDiagnosticsViewChange}
            onNavigate={navigateTo}
          />
        );
      case 'mindmap':
        return (
          <MindMapModule
            key={`mm-${activeCompany.id}`}
            companyId={activeCompany.id}
            onNavigate={navigateTo}
          />
        );
      case 'simulations':
        return (
          <SimulationsModule
            key={`sim-${activeCompany.id}`}
            company={activeCompany}
            year={year}
            month={month}
            onDataChanged={bumpRefresh}
            onNavigate={navigateTo}
          />
        );
      case 'strategy':
        return (
          <BscModule
            key={`strat-${activeCompany.id}`}
            company={activeCompany}
            mode="strategy"
            onCompanyUpdated={() => loadCompanies(activeCompany.id)}
            onNavigateModule={(m) => navigateTo(m)}
            onNavigateWithIntent={navigateWithIntent}
            focusObjectiveId={focusObjectiveId}
            onConsumeFocusObjective={() => setFocusObjectiveId(null)}
            initialSubTab={bscInitialSubTab}
            onConsumeInitialSubTab={() => setBscInitialSubTab(null)}
            onDataChanged={bumpRefresh}
            onNavigateToGoals={(opts) =>
              navigateWithIntent(
                buildGoalIntent({
                  createForObjectiveId: opts?.createForObjectiveId ?? opts?.objectiveId,
                })
              )
            }
            onNavigateToActions={(opts) =>
              navigateWithIntent(
                buildActionIntent({
                  createForGoalId: opts?.createForGoalId ?? opts?.goalId,
                  createForObjectiveId: opts?.createForObjectiveId ?? opts?.objectiveId,
                })
              )
            }
          />
        );
      case 'bsc':
        return (
          <BscModule
            key={`bsc-${activeCompany.id}`}
            company={activeCompany}
            mode={activeCompany.usarBsc ? 'bsc' : 'strategy'}
            onCompanyUpdated={() => loadCompanies(activeCompany.id)}
            onNavigateModule={(m) => navigateTo(m)}
            onNavigateWithIntent={navigateWithIntent}
            focusObjectiveId={focusObjectiveId}
            onConsumeFocusObjective={() => setFocusObjectiveId(null)}
            initialSubTab={bscInitialSubTab}
            onConsumeInitialSubTab={() => setBscInitialSubTab(null)}
            onDataChanged={bumpRefresh}
            onNavigateToGoals={(opts) =>
              navigateWithIntent(
                buildGoalIntent({
                  createForObjectiveId: opts?.createForObjectiveId ?? opts?.objectiveId,
                })
              )
            }
            onNavigateToActions={(opts) =>
              navigateWithIntent(
                buildActionIntent({
                  createForGoalId: opts?.createForGoalId ?? opts?.goalId,
                  createForObjectiveId: opts?.createForObjectiveId ?? opts?.objectiveId,
                })
              )
            }
          />
        );
      case 'goals':
        return (
          <GoalsModule
            key={`goals-${activeCompany.id}`}
            companyId={activeCompany.id}
            year={year}
            month={month}
            usarBsc={activeUsarBsc}
            onChangePeriod={(y, m) => {
              setYear(y);
              setMonth(m);
            }}
            onDataChanged={bumpRefresh}
            onNavigate={navigateTo}
            onNavigateWithIntent={navigateWithIntent}
            focusIndicatorId={goalFocusIndicatorId}
            onConsumeFocusIndicator={() => setGoalFocusIndicatorId(null)}
            focusGoalId={focusGoalId}
            onConsumeFocusGoal={() => setFocusGoalId(null)}
            createForObjectiveId={goalCreateForObjectiveId}
            onConsumeCreateForObjective={() => setGoalCreateForObjectiveId(null)}
          />
        );
      case 'actions':
        return (
          <ActionPlansModule
            key={`act-${activeCompany.id}`}
            companyId={activeCompany.id}
            year={year}
            month={month}
            usarBsc={activeUsarBsc}
            onDataChanged={bumpRefresh}
            onNavigate={navigateTo}
            onNavigateWithIntent={navigateWithIntent}
            focusActionId={focusActionId}
            onConsumeFocusAction={() => setFocusActionId(null)}
            createForGoalId={actionCreateForGoalId}
            onConsumeCreateForGoal={() => setActionCreateForGoalId(null)}
            createForObjectiveId={actionCreateForObjectiveId}
            onConsumeCreateForObjective={() => setActionCreateForObjectiveId(null)}
          />
        );
      case 'meetings':
        return (
          <MeetingsModule
            key={`meet-${activeCompany.id}`}
            companyId={activeCompany.id}
            year={year}
            month={month}
            onNavigate={navigateTo}
            onOpenGeneratedReport={(reportId) => {
              setPendingReportId(reportId);
              navigateTo('reports');
            }}
          />
        );
      case 'reports':
        return (
          <ReportsModule
            key={`rep-${activeCompany.id}`}
            company={activeCompany}
            year={year}
            month={month}
            initialReportId={pendingReportId}
            onConsumeInitialReport={() => setPendingReportId(null)}
          />
        );
      default:
        return null;
    }
  };

  return (
    <AppShell
      user={user}
      companies={companies}
      activeCompanyId={activeCompanyId}
      onChangeCompany={(id) => {
        clearNavigationIntents();
        setActiveCompanyId(id);
      }}
      activeModule={activeModule}
      onChangeModule={navigateTo}
      onNavigateWithIntent={navigateWithIntent}
      diagnosticsView={diagnosticsView}
      year={year}
      month={month}
      onChangePeriod={(y, m) => {
        setYear(y);
        setMonth(m);
      }}
      darkMode={darkMode}
      onToggleTheme={() => setDarkMode((d) => !d)}
      onLogout={handleLogout}
      refreshTick={refreshTick}
    >
      <Suspense fallback={<ModuleLoadingFallback />}>{renderModule()}</Suspense>
    </AppShell>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <MainApp />
    </ToastProvider>
  );
}

