import React, { useEffect, useRef, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarClock,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileBarChart2,
  FileSpreadsheet,
  Gauge,
  GitBranch,
  Headphones,
  Layers,
  LogOut,
  MailCheck,
  Menu,
  Moon,
  ScanSearch,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Stethoscope,
  Sun,
  Target,
  User,
  X,
} from 'lucide-react';
import type {
  AdminNotificationsResponse,
  Company,
  GamificationOverviewPayload,
  NavModule,
  UserProfile,
} from '../types';
import { FEATURES } from '../config/features';
import {
  FOOTER_INTEGRATIONS_ITEM,
  FOOTER_SETTINGS_ITEM,
  buildActionIntent,
  buildObjectiveIntent,
  getSequentialCascadeItems,
  getVisibleNavItems,
  resolveNavigationIntent,
  resolveObjectivesModule,
  type BscSubTab,
  type DiagnosticsViewMode,
  type NavigationIntent,
} from '../utils/navigation';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { HudRadialGauge } from '../components/ui/HudRadialGauge';
import { computeLevelFromXp } from '../utils/gamificationEngine';
import { MONTHS_PT_SHORT } from '../utils/brNumber';
import { apiFetch } from '../services/api';

interface AppShellProps {
  user: UserProfile;
  companies: Company[];
  activeCompanyId: number | null;
  onChangeCompany: (companyId: number) => void;
  activeModule: NavModule;
  onChangeModule: (mod: NavModule) => void;
  onNavigateWithIntent?: (intent: NavigationIntent) => void;
  diagnosticsView?: DiagnosticsViewMode;
  year: number;
  month: number;
  onChangePeriod: (year: number, month: number) => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  refreshTick?: number;
  children: React.ReactNode;
}

const NAV_ICON_BY_KEY: Record<NavModule, React.ComponentType<{ className?: string }>> = {
  portfolio: Briefcase,
  companies: Building2,
  gamification: Award,
  operations: Headphones,
  initial_analysis: ScanSearch,
  diagnostics: Stethoscope,
  mindmap: GitBranch,
  dashboard: BarChart3,
  indicators: Gauge,
  entries: FileSpreadsheet,
  simulations: SlidersHorizontal,
  strategy: Compass,
  bsc: Layers,
  goals: Target,
  actions: CheckSquare,
  meetings: CalendarClock,
  reports: FileBarChart2,
  integrations: Sparkles,
  settings: Settings,
};

interface SearchResultPayload {
  companies: { id: number; name: string; segment: string }[];
  indicators: { id: number; name: string; category: string }[];
  objectives: { id: number; name: string; perspective: string }[];
  actions: { id: number; name: string; status: string }[];
  diagnostics: { id: number; name: string; priority: string }[];
}

export const AppShell: React.FC<AppShellProps> = ({
  user,
  companies,
  activeCompanyId,
  onChangeCompany,
  activeModule,
  onChangeModule,
  onNavigateWithIntent,
  diagnosticsView = 'gut',
  year,
  month,
  onChangePeriod,
  darkMode,
  onToggleTheme,
  onLogout,
  refreshTick = 0,
  children,
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('bph_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifData, setNotifData] = useState<AdminNotificationsResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultPayload | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [okrMenuOpen, setOkrMenuOpen] = useState(true);
  const [activeBscSubTab, setActiveBscSubTab] = useState<BscSubTab>('map');
  const prevModuleRef = useRef<NavModule>(activeModule);
  const prevCompanyIdRef = useRef<number | null>(activeCompanyId);
  const [hudXp, setHudXp] = useState<{
    leadXp: number;
    totalXp: number;
    activeChallenges: number;
  } | null>(null);

  const searchRef = useRef<HTMLDivElement | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('bph_sidebar_collapsed', collapsed ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setCollapsed((c) => !c);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!FEATURES.gamificacao || !activeCompanyId) {
      setHudXp(null);
      return;
    }
    let cancelled = false;
    apiFetch<GamificationOverviewPayload>(`/api/companies/${activeCompanyId}/gamification/overview`)
      .then((res) => {
        if (cancelled) return;
        const leadXp = res.members[0]?.xp ?? 0;
        const activeChallenges = res.challenges.filter((c) => c.status === 'ativo').length;
        setHudXp({ leadXp, totalXp: res.totalCompanyXp, activeChallenges });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, refreshTick]);

  const hudLevel = FEATURES.gamificacao && hudXp ? computeLevelFromXp(hudXp.leadXp) : null;

  const isMasterAdmin = user.role === 'ADMIN';

  useEffect(() => {
    if (!isMasterAdmin) {
      setNotifData(null);
      return;
    }
    const loadNotifs = () => {
      apiFetch<AdminNotificationsResponse>('/api/admin/notifications')
        .then((res) => setNotifData(res))
        .catch(() => {});
    };
    loadNotifs();
    const timer = window.setInterval(loadNotifs, 30_000);
    return () => window.clearInterval(timer);
  }, [isMasterAdmin, refreshTick]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ q });
      if (activeCompanyId) qs.set('companyId', String(activeCompanyId));
      apiFetch<SearchResultPayload>(`/api/search?${qs.toString()}`)
        .then((res) => {
          setSearchResults(res);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery, activeCompanyId]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<BscSubTab>).detail;
      if (detail) setActiveBscSubTab(detail);
    };
    window.addEventListener('bph:bsc-tab', handler);
    return () => window.removeEventListener('bph:bsc-tab', handler);
  }, []);

  const activeCompany = companies.find((c) => c.id === activeCompanyId) || null;
  const usarBsc = Boolean(activeCompany?.usarBsc);

  useEffect(() => {
    const prev = prevModuleRef.current;
    const prevCompanyId = prevCompanyIdRef.current;
    prevModuleRef.current = activeModule;
    prevCompanyIdRef.current = activeCompanyId;
    if (
      (prev !== activeModule || prevCompanyId !== activeCompanyId) &&
      (activeModule === 'bsc' || activeModule === 'strategy')
    ) {
      let pendingTab: string | null = null;
      try {
        pendingTab = window.sessionStorage.getItem('bph_bsc_tab');
      } catch {
        // ignore storage errors
      }
      if (pendingTab === 'map' || pendingTab === 'cascade' || pendingTab === 'planning') {
        setActiveBscSubTab(pendingTab === 'map' && !usarBsc ? 'planning' : pendingTab);
      } else {
        setActiveBscSubTab(activeModule === 'bsc' && usarBsc ? 'map' : 'planning');
      }
    } else if (!usarBsc && activeBscSubTab === 'map') {
      setActiveBscSubTab('planning');
    }
  }, [activeModule, activeCompanyId, usarBsc, activeBscSubTab]);

  const visibleNavItems = getVisibleNavItems(usarBsc);
  const years = [2024, 2025, 2026, 2027];

  const renderSidebarLinks = (isMobile = false) => {
    let lastSection = '';
    const cascadeKeys = new Set<NavModule>(['strategy', 'bsc', 'goals', 'actions']);
    let renderedCascadeGroup = false;
    const sequentialSteps = getSequentialCascadeItems(usarBsc);

    return (
      <nav aria-label="Menu principal" className="flex-1 overflow-y-auto py-3 px-2.5 space-y-0.5">
        {visibleNavItems.map((item) => {
          const Icon = NAV_ICON_BY_KEY[item.key] || Briefcase;
          const isActive = activeModule === item.key;

          if ((!collapsed || isMobile) && cascadeKeys.has(item.key)) {
            if (renderedCascadeGroup) return null;
            renderedCascadeGroup = true;
            const isGroupActive = cascadeKeys.has(activeModule);
            lastSection = 'ESTRATÉGIA';
            const cascadeLinks = sequentialSteps.map((step) => {
              const isObjectivesStep = step.id === 'okr-objectives';
              const isCascadeMapStep = step.id === 'okr-cascade-map';
              const active = isObjectivesStep
                ? (activeModule === 'strategy' || activeModule === 'bsc') &&
                  activeBscSubTab !== 'cascade'
                : isCascadeMapStep
                  ? (activeModule === 'strategy' || activeModule === 'bsc') &&
                    activeBscSubTab === 'cascade'
                  : activeModule === step.targetModule;

              return {
                id: step.id,
                label: step.label,
                badge: step.badge,
                active,
                onClick: () => {
                  if (step.subTab) {
                    setActiveBscSubTab(step.subTab);
                    try {
                      window.sessionStorage.setItem('bph_bsc_tab', step.subTab);
                    } catch {
                      // ignore storage errors
                    }
                    window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: step.subTab }));
                  }
                  if (onNavigateWithIntent) {
                    onNavigateWithIntent(
                      resolveNavigationIntent(
                        {
                          targetModule: step.targetModule,
                          ...(step.subTab ? { subTab: step.subTab } : {}),
                        },
                        usarBsc
                      ).intent
                    );
                  } else {
                    onChangeModule(step.targetModule);
                  }
                  setMobileMenuOpen(false);
                },
              };
            });

            return (
              <React.Fragment key="okr-cascade-group">
                <div className="px-3 pt-3.5 pb-1 text-[10px] font-bold tracking-wider uppercase text-slate-400 dark:text-slate-500">
                  ESTRATÉGIA & OKR
                </div>
                <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02] p-1">
                  <button
                    type="button"
                    onClick={() => setOkrMenuOpen((o) => !o)}
                    aria-expanded={okrMenuOpen}
                    aria-controls="okr-cascade-submenu"
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] transition-all cursor-pointer ${
                      isGroupActive
                        ? 'bg-gradient-to-r from-[#D4AF37]/20 via-[#D4AF37]/10 to-transparent text-[#75530B] dark:text-[#F0D078] font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.04] font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Compass className="w-4 h-4 shrink-0 text-[#B8922A] dark:text-[#D4AF37]" />
                      <span className="truncate">
                        {usarBsc ? 'Cascata OKR & BSC' : 'Cascata OKR & Estratégia'}
                      </span>
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                        okrMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {okrMenuOpen && (
                    <div
                      id="okr-cascade-submenu"
                      className="mt-1 ml-3.5 pl-2.5 border-l border-[#D4AF37]/30 space-y-0.5 pb-1"
                    >
                      {cascadeLinks.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={sub.onClick}
                          aria-current={sub.active ? 'page' : undefined}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-all cursor-pointer ${
                            sub.active
                              ? 'bg-[#D4AF37]/15 text-[#75530B] dark:text-[#F0D078] font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/70 dark:hover:bg-white/[0.04]'
                          }`}
                        >
                          <span className="truncate">{sub.label}</span>
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded font-semibold uppercase tracking-wide shrink-0 ${
                              sub.active
                                ? 'bg-[#D4AF37]/25 text-[#75530B] dark:text-[#F0D078]'
                                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {sub.badge}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          }

          if (collapsed && !isMobile && usarBsc && item.key === 'bsc') {
            return null;
          }

          const effectiveActive =
            collapsed && !isMobile && item.key === 'strategy'
              ? activeModule === 'strategy' || activeModule === 'bsc'
              : isActive;

          const showSection = (!collapsed || isMobile) && item.section !== lastSection;
          lastSection = item.section;
          return (
            <React.Fragment key={item.key}>
              {showSection && (
                <div className="px-3 pt-3.5 pb-1 text-[10px] font-bold tracking-wider uppercase text-slate-400 dark:text-slate-500">
                  {item.section}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  if (item.key === 'strategy' || item.key === 'bsc') {
                    const targetModule = resolveObjectivesModule(usarBsc);
                    const nextTab: BscSubTab = usarBsc ? 'map' : 'planning';
                    setActiveBscSubTab(nextTab);
                    try {
                      window.sessionStorage.setItem('bph_bsc_tab', nextTab);
                    } catch {
                      // ignore storage errors
                    }
                    window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: nextTab }));
                    if (onNavigateWithIntent) {
                      onNavigateWithIntent(
                        resolveNavigationIntent({ targetModule, subTab: nextTab }, usarBsc).intent
                      );
                    } else {
                      onChangeModule(targetModule);
                    }
                  } else if (
                    (item.key === 'goals' || item.key === 'actions') &&
                    onNavigateWithIntent
                  ) {
                    onNavigateWithIntent(
                      resolveNavigationIntent({ targetModule: item.key }, usarBsc).intent
                    );
                  } else {
                    onChangeModule(item.key);
                  }
                  setMobileMenuOpen(false);
                }}
                title={collapsed && !isMobile ? item.label : undefined}
                aria-current={effectiveActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] transition-all cursor-pointer ${
                  effectiveActive
                    ? 'bg-gradient-to-r from-[#D4AF37]/20 via-[#D4AF37]/8 to-transparent text-[#75530B] dark:text-[#F0D078] border border-[#D4AF37]/35 font-semibold'
                    : 'border border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100 font-medium'
                } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${effectiveActive ? 'text-[#B6881D] dark:text-[#E5C158]' : ''}`} />
                {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
              </button>
            </React.Fragment>
          );
        })}
      </nav>
    );
  };

  const renderFooterSettings = (isMobile = false) => {
    const isIntActive = activeModule === FOOTER_INTEGRATIONS_ITEM.key;
    const isActive = activeModule === FOOTER_SETTINGS_ITEM.key;
    return (
      <div className="p-2.5 border-t border-slate-200 dark:border-white/[0.07] space-y-1">
        <button
          type="button"
          onClick={() => {
            onChangeModule(FOOTER_INTEGRATIONS_ITEM.key);
            setMobileMenuOpen(false);
          }}
          title={collapsed && !isMobile ? FOOTER_INTEGRATIONS_ITEM.label : undefined}
          aria-current={isIntActive ? 'page' : undefined}
          className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] transition-all cursor-pointer ${
            isIntActive
              ? 'bg-gradient-to-r from-[#D4AF37]/20 via-[#D4AF37]/8 to-transparent text-[#75530B] dark:text-[#F0D078] border border-[#D4AF37]/35 font-semibold'
              : 'border border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100 font-medium'
          } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`}
        >
          <Sparkles className={`w-4 h-4 shrink-0 ${isIntActive ? 'text-[#B6881D] dark:text-[#E5C158]' : ''}`} />
          {(!collapsed || isMobile) && (
            <span className="truncate">{FOOTER_INTEGRATIONS_ITEM.label}</span>
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeModule(FOOTER_SETTINGS_ITEM.key);
            setMobileMenuOpen(false);
          }}
          title={collapsed && !isMobile ? FOOTER_SETTINGS_ITEM.label : undefined}
          aria-current={isActive ? 'page' : undefined}
          className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] transition-all cursor-pointer ${
            isActive
              ? 'bg-gradient-to-r from-[#D4AF37]/20 via-[#D4AF37]/8 to-transparent text-[#75530B] dark:text-[#F0D078] border border-[#D4AF37]/35 font-semibold'
              : 'border border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100 font-medium'
          } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`}
        >
          <Settings className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#B6881D] dark:text-[#E5C158]' : ''}`} />
          {(!collapsed || isMobile) && <span className="truncate">{FOOTER_SETTINGS_ITEM.label}</span>}
        </button>
      </div>
    );
  };

  const hasAnySearchHit =
    searchResults &&
    (searchResults.companies.length > 0 ||
      searchResults.indicators.length > 0 ||
      searchResults.objectives.length > 0 ||
      searchResults.actions.length > 0 ||
      searchResults.diagnostics.length > 0);

  return (
    <div className="min-h-screen flex bg-[#F7F6F2] dark:bg-[#060608] text-[#0C0C0F] dark:text-[#F5F5F7]">
      {/* Desktop Collapsible Sidebar (Viewport-locked so XP HUD stays anchored) */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-screen border-r border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#09090D] transition-[width] duration-200 no-print ${
          collapsed ? 'w-[68px]' : 'w-[248px]'
        }`}
      >
        <div className="h-14 px-3.5 border-b border-slate-200 dark:border-white/[0.07] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onChangeModule('portfolio')}
            className="flex items-center gap-2.5 min-w-0 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-lg btn-gold-primary flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4 text-[#09090C]" />
            </div>
            {!collapsed && (
              <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-[#F5F5F7] truncate">
                Performance Hub
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-[#E5C158] hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {renderSidebarLinks(false)}

        {/* Sidebar Tactical XP Telemetry Footer (only when gamification flag is enabled) */}
        {FEATURES.gamificacao && hudLevel && (
          <div className="p-2.5 border-t border-slate-200 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => onChangeModule('gamification')}
              title={`Central de Performance · Nível ${hudLevel.level} (${hudLevel.currentXp.toLocaleString('pt-BR')} XP)`}
              className={`w-full rounded-lg border border-slate-200/80 dark:border-sky-400/20 bg-slate-50/80 dark:bg-sky-400/[0.04] hover:border-[#D4AF37]/45 transition-colors cursor-pointer ${
                collapsed ? 'p-1.5 flex items-center justify-center' : 'p-2.5 text-left space-y-1.5'
              }`}
            >
              {collapsed ? (
                <HudRadialGauge
                  percent={hudLevel.progressPct}
                  size={40}
                  strokeWidth={3.5}
                  tone="cyan"
                  centerLabel={`N${hudLevel.level}`}
                />
              ) : (
                <>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-sky-700 dark:text-sky-400 truncate">
                      Nível {hudLevel.level} · {hudLevel.title}
                    </span>
                    <span className="font-mono tabular-nums font-bold text-[#8F6710] dark:text-[#E5C158] shrink-0">
                      {(hudXp?.totalXp ?? hudLevel.currentXp).toLocaleString('pt-BR')} XP
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full hud-progress-track overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#D4AF37] to-sky-400 transition-all duration-500"
                      style={{ width: `${hudLevel.progressPct}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                    <span>{hudXp?.activeChallenges ?? 0} desafio(s) ativo(s)</span>
                    <span className="font-mono">Ctrl+B</span>
                  </div>
                </>
              )}
            </button>
          </div>
        )}

        {renderFooterSettings(false)}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-black/75 backdrop-blur-xs flex no-print"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <aside className="w-72 max-w-[85vw] bg-white dark:bg-[#09090D] h-full flex flex-col border-r border-slate-200 dark:border-white/[0.08]">
            <div className="h-14 px-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg btn-gold-primary flex items-center justify-center">
                  <BarChart3 className="w-4 h-4 text-[#09090C]" />
                </div>
                <span className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  Performance Hub
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fechar menu"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderSidebarLinks(true)}
            {renderFooterSettings(true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="h-14 sticky top-0 z-30 bg-white/90 dark:bg-[#09090D]/90 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.07] px-4 lg:px-6 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu lateral"
              className="lg:hidden p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Global Company Selector */}
            <div className="w-52 sm:w-64 shrink-0">
              <SearchableSelect
                ariaLabel="Seletor global de empresa"
                placeholder="Selecionar empresa..."
                searchPlaceholder="Buscar empresa..."
                clearable={false}
                value={activeCompanyId ? String(activeCompanyId) : ''}
                onChange={(v) => {
                  if (v) onChangeCompany(Number(v));
                }}
                options={companies.map((c) => ({
                  value: String(c.id),
                  label: c.tradeName,
                  description: c.segment || c.city,
                  group: c.isDemo ? 'Ambientes Demonstrativos' : 'Empresas Clientes',
                  icon: <Building2 className="w-3.5 h-3.5 text-indigo-500" />,
                }))}
              />
            </div>

            {/* Period Selector (Month + Year) */}
            <div className="hidden md:flex items-center gap-1.5 shrink-0">
              <div className="w-28">
                <SearchableSelect
                  ariaLabel="Mês de referência"
                  clearable={false}
                  value={String(month)}
                  onChange={(v) => onChangePeriod(year, Number(v))}
                  options={MONTHS_PT_SHORT.map((m, i) => ({
                    value: String(i + 1),
                    label: m,
                  }))}
                />
              </div>
              <div className="w-24">
                <SearchableSelect
                  ariaLabel="Ano de referência"
                  clearable={false}
                  value={String(year)}
                  onChange={(v) => onChangePeriod(Number(v), month)}
                  options={years.map((y) => ({ value: String(y), label: String(y) }))}
                />
              </div>
            </div>

            {/* Global Search */}
            <div ref={searchRef} className="relative hidden xl:block flex-1 max-w-xs ml-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => {
                  if (searchResults) setSearchOpen(true);
                }}
                placeholder="Pesquisa global..."
                aria-label="Pesquisa global"
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />

              {searchOpen && searchResults && (
                <div className="absolute left-0 right-0 top-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2 z-50 max-h-96 overflow-y-auto">
                  {!hasAnySearchHit ? (
                    <div className="py-5 text-center text-xs text-slate-500">
                      Nenhum resultado encontrado para "{searchQuery}".
                    </div>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {searchResults.companies.length > 0 && (
                        <div>
                          <div className="px-2 py-1 font-semibold text-slate-400">Empresas</div>
                          {searchResults.companies.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                onChangeCompany(c.id);
                                onChangeModule('dashboard');
                                setSearchOpen(false);
                                setSearchQuery('');
                              }}
                              className="w-full px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
                            >
                              {c.name}
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.indicators.length > 0 && (
                        <div>
                          <div className="px-2 py-1 font-semibold text-slate-400">Indicadores</div>
                          {searchResults.indicators.map((i) => (
                            <button
                              key={i.id}
                              type="button"
                              onClick={() => {
                                onChangeModule('indicators');
                                setSearchOpen(false);
                                setSearchQuery('');
                              }}
                              className="w-full px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-slate-800 dark:text-slate-100 cursor-pointer"
                            >
                              {i.name} · <span className="text-slate-400">{i.category}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.objectives.length > 0 && (
                        <div>
                          <div className="px-2 py-1 font-semibold text-slate-400">Objetivos estratégicos</div>
                          {searchResults.objectives.map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => {
                                const targetSubTab: BscSubTab = usarBsc ? 'map' : 'planning';
                                setActiveBscSubTab(targetSubTab);
                                try {
                                  window.sessionStorage.setItem('bph_bsc_tab', targetSubTab);
                                } catch {
                                  // ignore storage errors
                                }
                                window.dispatchEvent(
                                  new CustomEvent('bph:bsc-tab', { detail: targetSubTab })
                                );
                                if (onNavigateWithIntent) {
                                  onNavigateWithIntent(buildObjectiveIntent(o.id, usarBsc, targetSubTab));
                                } else {
                                  onChangeModule(resolveObjectivesModule(usarBsc));
                                }
                                setSearchOpen(false);
                                setSearchQuery('');
                              }}
                              className="w-full px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-slate-800 dark:text-slate-100 cursor-pointer"
                            >
                              {o.name}
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.actions.length > 0 && (
                        <div>
                          <div className="px-2 py-1 font-semibold text-slate-400">Planos de ação</div>
                          {searchResults.actions.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => {
                                if (onNavigateWithIntent) {
                                  onNavigateWithIntent(buildActionIntent({ focusActionId: a.id }));
                                } else {
                                  onChangeModule('actions');
                                }
                                setSearchOpen(false);
                                setSearchQuery('');
                              }}
                              className="w-full px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-slate-800 dark:text-slate-100 cursor-pointer"
                            >
                              {a.name}
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.diagnostics.length > 0 && (
                        <div>
                          <div className="px-2 py-1 font-semibold text-slate-400">Diagnósticos</div>
                          {searchResults.diagnostics.map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => {
                                onChangeModule('diagnostics');
                                setSearchOpen(false);
                                setSearchQuery('');
                              }}
                              className="w-full px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-slate-800 dark:text-slate-100 cursor-pointer"
                            >
                              {d.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right actions: Theme toggle + User menu */}
          <div className="flex items-center gap-2 shrink-0">
            {FEATURES.gamificacao && hudLevel && (
              <button
                type="button"
                onClick={() => onChangeModule('gamification')}
                data-testid="topbar-xp-hud"
                title="Abrir Central de Performance"
                className="hidden md:inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-slate-200 dark:border-sky-400/25 bg-slate-50 dark:bg-sky-400/[0.06] hover:border-[#D4AF37]/50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Award className="w-3.5 h-3.5 text-[#B6881D] dark:text-[#E5C158]" />
                <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                  Nv.{hudLevel.level}
                </span>
                <span className="font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-[#F5E09B]">
                  {(hudXp?.totalXp ?? hudLevel.currentXp).toLocaleString('pt-BR')} XP
                </span>
              </button>
            )}

            {isMasterAdmin && (
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((o) => !o);
                  setUserMenuOpen(false);
                }}
                aria-label="Notificações e solicitações de acesso"
                title="Notificações de segurança e solicitações de acesso"
                className="relative p-2 rounded-lg border border-slate-200 dark:border-white/[0.09] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {(notifData?.unreadCount ?? 0) > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow-xs">
                    {notifData!.unreadCount > 99 ? '99+' : notifData!.unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 top-12 w-88 sm:w-96 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Alertas & Solicitações de Acesso
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {notifData?.unreadCount ?? 0} não lida(s) · {notifData?.pendingCount ?? 0} pendente(s)
                      </div>
                    </div>
                    {(notifData?.unreadCount ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          apiFetch('/api/admin/notifications/read-all', { method: 'POST' })
                            .then(() => apiFetch<AdminNotificationsResponse>('/api/admin/notifications'))
                            .then((res) => setNotifData(res))
                            .catch(() => {});
                        }}
                        className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Marcar lidas</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {!notifData || notifData.notifications.length === 0 ? (
                      <div className="py-8 px-4 text-center text-xs text-slate-500">
                        Nenhuma tentativa bloqueada ou solicitação de acesso registrada até o momento.
                      </div>
                    ) : (
                      notifData.notifications.slice(0, 10).map((item) => (
                        <div
                          key={item.id}
                          onClick={() => {
                            if (!item.isRead) {
                              apiFetch(`/api/admin/notifications/${item.id}/read`, { method: 'POST' })
                                .then(() => apiFetch<AdminNotificationsResponse>('/api/admin/notifications'))
                                .then((res) => setNotifData(res))
                                .catch(() => {});
                            }
                          }}
                          className={`px-4 py-3 text-xs transition-colors cursor-pointer ${
                            item.isRead
                              ? 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                              : 'bg-indigo-50/60 dark:bg-indigo-500/[0.08] text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <ShieldAlert
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                item.category.startsWith('blocked_')
                                  ? 'text-rose-500'
                                  : item.category === 'test_email'
                                  ? 'text-emerald-500'
                                  : 'text-indigo-500'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">
                                {item.title}
                              </div>
                              <div className="mt-0.5 text-[11px] leading-relaxed">
                                {item.message}
                              </div>
                              <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-400">
                                <span>
                                  {new Date(item.createdAt).toLocaleString('pt-BR', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                                {item.emailSent && (
                                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                    <MailCheck className="w-3 h-3" /> E-mail enviado
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setNotificationsOpen(false);
                        try {
                          window.sessionStorage.setItem('bph_settings_tab', 'security');
                        } catch {
                          // ignore
                        }
                        window.dispatchEvent(
                          new CustomEvent('bph:open-settings-tab', { detail: 'security' })
                        );
                        onChangeModule('settings');
                      }}
                      className="w-full py-1.5 text-center text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Gerenciar em Segurança & Acessos
                    </button>
                  </div>
                </div>
              )}
            </div>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Ativar modo claro' : 'Ativar modo escuro'}
              title={darkMode ? 'Modo claro' : 'Modo escuro (Obsidian Gold)'}
              className="p-2 rounded-lg border border-slate-200 dark:border-white/[0.09] text-slate-600 dark:text-[#E5C158] hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((o) => !o)}
                aria-label="Menu do usuário"
                className="flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-lg border border-slate-200 dark:border-white/[0.09] hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <div className="w-7 h-7 rounded-md btn-gold-primary text-[#09090C] text-xs font-bold flex items-center justify-center">
                  {user.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="hidden sm:block text-left leading-tight">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white max-w-[120px] truncate">
                    {user.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isMasterAdmin ? 'Administrador Master' : 'Consultor Aprovado'}
                  </div>
                </div>
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 top-12 w-56 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 z-50">
                  <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {user.name}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onChangeModule('settings');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>Perfil e configurações</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Encerrar sessão</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active company context banner when viewing a demo workspace */}
        {activeCompany && activeCompany.isDemo && activeModule !== 'portfolio' && activeModule !== 'companies' && (
          <div className="px-4 lg:px-6 py-1.5 bg-[#D4AF37]/10 dark:bg-[#D4AF37]/[0.07] border-b border-[#D4AF37]/25 text-xs text-[#75530B] dark:text-[#F0D078] flex items-center justify-between gap-2 no-print">
            <span>
              Ambiente demonstrativo ativo: <strong>{activeCompany.tradeName}</strong> · Dados ilustrativos isolados das suas empresas reais.
            </span>
          </div>
        )}

        <main
          className={
            activeModule === 'mindmap' ||
            (activeModule === 'diagnostics' && diagnosticsView === 'mindmap')
              ? 'flex-1 p-2 sm:p-3 w-full'
              : 'flex-1 p-4 sm:p-5 lg:p-6 max-w-[1600px] w-full mx-auto hud-grid-bg'
          }
        >
          {children}
        </main>
      </div>
    </div>
  );
};
