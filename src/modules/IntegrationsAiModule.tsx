import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Code2,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../services/api';
import { useToast } from '../components/ui/Toast';
import type { Company } from '../types';

type SubTab = 'overview' | 'api' | 'mcp' | 'cli' | 'connections' | 'approvals' | 'webhooks' | 'audit';

interface ModulePerm {
  read: boolean;
  create: boolean;
  update: boolean;
  simulate: boolean;
  report: boolean;
  critical: boolean;
}

interface IntegrationItem {
  id: number;
  name: string;
  application: string;
  description: string;
  tokenPrefix: string;
  status: 'active' | 'disabled' | 'revoked';
  allowedCompanyIds: number[];
  allowAllCompanies: boolean;
  permissions: Record<string, ModulePerm>;
  rateLimitPerMin: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdByName: string;
  createdAt: string;
}

interface McpToolItem {
  name: string;
  description: string;
  module: string;
  accessType: 'read' | 'write' | 'simulate' | 'report';
}

interface AuditLogItem {
  id: number;
  integrationId: number | null;
  integrationName: string;
  actorName: string;
  channel: string;
  companyId: number | null;
  toolName: string;
  module: string;
  operation: string;
  recordRef: string;
  resultSummary: string;
  status: 'success' | 'error' | 'denied';
  errorMessage: string;
  durationMs: number;
  createdAt: string;
}

interface ApprovalItem {
  id: number;
  integrationName: string;
  companyId: number;
  companyName: string;
  module: string;
  actionType: string;
  title: string;
  rationale: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected' | 'failed';
  decisionNotes: string;
  decidedByName: string;
  decidedAt: string | null;
  createdAt: string;
}

interface WebhookItem {
  id: number;
  name: string;
  url: string;
  events: string[];
  companyId: number | null;
  companyName: string | null;
  isActive: boolean;
  lastTriggeredAt: string | null;
  lastStatusCode: number | null;
  createdAt: string;
}

interface WebhookDeliveryItem {
  id: number;
  webhookId: number;
  webhookName: string;
  eventName: string;
  responseStatus: number | null;
  success: boolean;
  errorMessage: string;
  durationMs: number;
  createdAt: string;
}

interface OverviewData {
  apiStatus: string;
  mcpStatus: string;
  apiVersion: string;
  cliVersion: string;
  activeIntegrationsCount: number;
  totalIntegrationsCount: number;
  totalOperationsCount: number;
  pendingApprovalsCount?: number;
  activeWebhooksCount?: number;
  recentErrorsCount: number;
  modules: { key: string; label: string }[];
  recentConnections: IntegrationItem[];
  recentOperations: AuditLogItem[];
  recentErrors: AuditLogItem[];
}

const DEFAULT_MODULES: { key: string; label: string }[] = [
  { key: 'companies', label: 'Empresas' },
  { key: 'entries', label: 'Lançamentos Mensais' },
  { key: 'indicators', label: 'Indicadores' },
  { key: 'raiox', label: 'Raio-X Empresarial' },
  { key: 'simulations', label: 'Simulações' },
  { key: 'okrs', label: 'OKRs & Metas' },
  { key: 'bsc', label: 'Balanced Scorecard (BSC)' },
  { key: 'diagnostics', label: 'Diagnósticos' },
  { key: 'followups', label: 'Acompanhamentos & Ações' },
  { key: 'reports', label: 'Relatórios' },
  { key: 'mindmaps', label: 'Mapas Mentais' },
];

function makeInitialPerms(readOnly = true): Record<string, ModulePerm> {
  const out: Record<string, ModulePerm> = {};
  for (const m of DEFAULT_MODULES) {
    out[m.key] = {
      read: true,
      create: !readOnly,
      update: !readOnly,
      simulate: true,
      report: true,
      critical: false,
    };
  }
  return out;
}

interface IntegrationsAiModuleProps {
  companies: Company[];
}

export const IntegrationsAiModule: React.FC<IntegrationsAiModuleProps> = ({ companies }) => {
  const toast = useToast();
  const [tab, setTab] = useState<SubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [mcpTools, setMcpTools] = useState<McpToolItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [webhookDeliveries, setWebhookDeliveries] = useState<WebhookDeliveryItem[]>([]);
  const [availableWebhookEvents, setAvailableWebhookEvents] = useState<{ id: string; label: string }[]>([]);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whCompanyId, setWhCompanyId] = useState('');
  const [whEvents, setWhEvents] = useState<string[]>([
    'indicator.out_of_target',
    'approval.requested',
  ]);
  const [createdWebhookSecret, setCreatedWebhookSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Create / Edit Integration Form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [formName, setFormName] = useState('');
  const [formApp, setFormApp] = useState('claude_code');
  const [formDesc, setFormDesc] = useState('');
  const [formAllowAll, setFormAllowAll] = useState(true);
  const [formCompanyIds, setFormCompanyIds] = useState<number[]>([]);
  const [formExpiresAt, setFormExpiresAt] = useState('');
  const [formPerms, setFormPerms] = useState<Record<string, ModulePerm>>(() =>
    makeInitialPerms(true)
  );
  const [createdTokenSecret, setCreatedTokenSecret] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Audit filters
  const [auditFilterModule, setAuditFilterModule] = useState('');
  const [auditFilterStatus, setAuditFilterStatus] = useState('');
  const [auditFilterCompany, setAuditFilterCompany] = useState('');
  const [toolSearch, setToolSearch] = useState('');

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://dominio-do-sistema';
  const apiBaseUrl = `${origin}/api/v1`;
  const mcpUrl = `${origin}/api/mcp`;

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    toast.success('Copiado para a área de transferência.');
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, ints, mcp, logs, appRes, whRes] = await Promise.all([
        apiFetch<OverviewData>('/api/integrations/overview'),
        apiFetch<{ integrations: IntegrationItem[] }>('/api/integrations'),
        apiFetch<{ tools: McpToolItem[] }>('/api/mcp/tools'),
        apiFetch<{ logs: AuditLogItem[] }>('/api/integrations/audit-logs?limit=100'),
        apiFetch<{ approvals: ApprovalItem[] }>('/api/integrations/approvals'),
        apiFetch<{
          availableEvents: { id: string; label: string }[];
          webhooks: WebhookItem[];
          deliveries: WebhookDeliveryItem[];
        }>('/api/integrations/webhooks'),
      ]);
      setOverview(ov);
      setIntegrations(ints.integrations || []);
      setMcpTools(mcp.tools || []);
      setAuditLogs(logs.logs || []);
      setApprovals(appRes.approvals || []);
      setWebhooks(whRes.webhooks || []);
      setWebhookDeliveries(whRes.deliveries || []);
      setAvailableWebhookEvents(whRes.availableEvents || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao carregar Central de Integrações.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const loadFilteredAudit = useCallback(async () => {
    const params = new URLSearchParams({ limit: '120' });
    if (auditFilterModule) params.set('module', auditFilterModule);
    if (auditFilterStatus) params.set('status', auditFilterStatus);
    if (auditFilterCompany) params.set('companyId', auditFilterCompany);
    try {
      const res = await apiFetch<{ logs: AuditLogItem[] }>(
        `/api/integrations/audit-logs?${params.toString()}`
      );
      setAuditLogs(res.logs || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao filtrar auditoria.');
    }
  }, [auditFilterCompany, auditFilterModule, auditFilterStatus, toast]);

  useEffect(() => {
    if (tab === 'audit') {
      loadFilteredAudit();
    }
  }, [tab, loadFilteredAudit]);

  const handleTestApi = async () => {
    setTestResult(null);
    try {
      const res = await apiFetch<{ status: string; apiVersion: string; timestamp: string }>(
        '/api/v1/health'
      );
      setTestResult({
        ok: true,
        text: `API v${res.apiVersion} online (${new Date(res.timestamp).toLocaleTimeString('pt-BR')}).`,
      });
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : 'Falha na conexão.' });
    }
  };

  const handleTestMcp = async () => {
    setTestResult(null);
    try {
      const res = await apiFetch<{
        status: string;
        protocolVersion: string;
        toolsCount: number;
      }>('/api/mcp');
      setTestResult({
        ok: true,
        text: `MCP Streamable HTTP pronto (protocolo ${res.protocolVersion} · ${res.toolsCount} ferramentas).`,
      });
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : 'Falha no MCP.' });
    }
  };

  const handleCreateIntegration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      toast.error('Informe um nome para a integração.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ integration: IntegrationItem; plainToken: string }>(
        '/api/integrations',
        {
          method: 'POST',
          body: JSON.stringify({
            name: formName.trim(),
            application: formApp,
            description: formDesc.trim(),
            allowAllCompanies: formAllowAll,
            allowedCompanyIds: formAllowAll ? [] : formCompanyIds,
            expiresAt: formExpiresAt || null,
            permissions: formPerms,
          }),
        }
      );
      setCreatedTokenSecret(res.plainToken);
      setShowCreateForm(false);
      setFormName('');
      setFormDesc('');
      toast.success(`Integração "${res.integration.name}" criada! Copie o token exibido agora.`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao criar integração.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (item: IntegrationItem) => {
    const nextStatus = item.status === 'active' ? 'disabled' : 'active';
    try {
      await apiFetch(`/api/integrations/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      toast.success(nextStatus === 'active' ? 'Integração ativada.' : 'Integração desativada.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao alterar status.');
    }
  };

  const handleRotateToken = async (item: IntegrationItem) => {
    try {
      const res = await apiFetch<{ plainToken: string }>(`/api/integrations/${item.id}/rotate`, {
        method: 'POST',
      });
      setCreatedTokenSecret(res.plainToken);
      toast.success('Token renovado! O token anterior foi invalidado.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao renovar token.');
    }
  };

  const handleRevoke = async (item: IntegrationItem) => {
    try {
      await apiFetch(`/api/integrations/${item.id}/revoke`, { method: 'POST' });
      toast.success(`Integração "${item.name}" revogada permanentemente.`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao revogar integração.');
    }
  };

  const handleApproveProposal = async (id: number) => {
    try {
      await apiFetch(`/api/integrations/approvals/${id}/approve`, { method: 'POST', body: JSON.stringify({}) });
      toast.success(`Proposta #${id} aprovada e executada com sucesso!`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao aprovar proposta.');
    }
  };

  const handleRejectProposal = async (id: number) => {
    try {
      await apiFetch(`/api/integrations/approvals/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ decisionNotes: 'Rejeitada na Central de Integrações' }),
      });
      toast.success(`Proposta #${id} rejeitada.`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao rejeitar proposta.');
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whUrl.trim() || whEvents.length === 0) {
      toast.error('Preencha nome, URL e ao menos um evento.');
      return;
    }
    try {
      const res = await apiFetch<{ secretKey: string }>('/api/integrations/webhooks', {
        method: 'POST',
        body: JSON.stringify({
          name: whName.trim(),
          url: whUrl.trim(),
          companyId: whCompanyId ? Number(whCompanyId) : null,
          events: whEvents,
        }),
      });
      setCreatedWebhookSecret(res.secretKey);
      setWhName('');
      setWhUrl('');
      toast.success('Webhook cadastrado! Copie o segredo HMAC exibido.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao cadastrar webhook.');
    }
  };

  const handleTestWebhook = async (id: number) => {
    try {
      const res = await apiFetch<{ success: boolean; responseStatus: number | null; errorMessage: string }>(
        `/api/integrations/webhooks/${id}/test`,
        { method: 'POST' }
      );
      if (res.success) {
        toast.success(`Webhook respondeu HTTP ${res.responseStatus}!`);
      } else {
        toast.error(`Entrega falhou: ${res.errorMessage || `HTTP ${res.responseStatus}`}`);
      }
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao testar webhook.');
    }
  };

  const handleDeleteWebhook = async (id: number) => {
    try {
      await apiFetch(`/api/integrations/webhooks/${id}`, { method: 'DELETE' });
      toast.success('Webhook removido.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover webhook.');
    }
  };

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return mcpTools;
    return mcpTools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.module.toLowerCase().includes(q)
    );
  }, [mcpTools, toolSearch]);

  const claudeCodeCmd = `claude mcp add --transport http bph-consultoria ${mcpUrl} --header "Authorization: Bearer SEU_TOKEN_BPH_INT"`;
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'bph-consultoria': {
          url: mcpUrl,
          transport: 'streamable-http',
          headers: {
            Authorization: 'Bearer SEU_TOKEN_BPH_INT',
          },
        },
      },
    },
    null,
    2
  );

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length;

  const tabs: { id: SubTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { id: 'overview', label: 'Visão Geral', icon: Activity },
    { id: 'api', label: 'API REST v1', icon: Code2 },
    { id: 'mcp', label: 'Servidor MCP', icon: Bot },
    { id: 'cli', label: 'CLI (consultoria)', icon: Terminal },
    { id: 'connections', label: 'Conexões & Permissões', icon: KeyRound },
    { id: 'approvals', label: 'Aprovações (HITL)', icon: ClipboardCheck, badge: pendingApprovalsCount },
    { id: 'webhooks', label: 'Webhooks', icon: Bell, badge: webhooks.filter((w) => w.isActive).length },
    { id: 'audit', label: 'Auditoria', icon: Shield },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#C99D2E]" />
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Central de Integrações e IA
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Conecte ChatGPT, Claude Code, CLI e automações externas com segurança, isolamento por empresa e auditoria completa.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadAll}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#C99D2E] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('connections');
              setShowCreateForm(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-[#C99D2E] hover:bg-[#b58a24] text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova Integração
          </button>
        </div>
      </div>

      {/* One-time Token Reveal Banner */}
      {createdTokenSecret && (
        <div className="rounded-xl border border-amber-400/60 bg-amber-50 dark:bg-[#C99D2E]/15 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900 dark:text-[#F0D078] font-bold text-xs">
              <KeyRound className="w-4 h-4" />
              Token de Integração Gerado — Copie agora (não será exibido novamente!)
            </div>
            <button
              type="button"
              onClick={() => setCreatedTokenSecret(null)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Fechar
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-[#0D0D11] border border-amber-300 dark:border-white/15 font-mono text-xs text-slate-900 dark:text-amber-200 break-all">
              {createdTokenSecret}
            </code>
            <button
              type="button"
              onClick={() => copyText('new-token', createdTokenSecret)}
              className="px-3 py-2 rounded-lg bg-[#C99D2E] text-slate-950 font-bold text-xs flex items-center gap-1 cursor-pointer shrink-0"
            >
              {copiedId === 'new-token' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              Copiar
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-white/10">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                active
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
              {t.badge && t.badge > 0 ? (
                <span
                  className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    active ? 'bg-slate-950/20 text-slate-950' : 'bg-[#C99D2E]/20 text-[#9A7214] dark:text-[#F0D078]'
                  }`}
                >
                  {t.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* TAB 1: VISÃO GERAL */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>API Operacional v1</span>
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                  <Wifi className="w-3.5 h-3.5" /> Online
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-white">
                v{overview?.apiVersion || '1.0.0'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 truncate">{apiBaseUrl}</div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Servidor MCP</span>
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Pronto
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-white">
                {mcpTools.length} ferramentas
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Streamable HTTP · /api/mcp</div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Integrações Ativas</span>
                <KeyRound className="w-3.5 h-3.5 text-[#C99D2E]" />
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-white">
                {overview?.activeIntegrationsCount ?? 0}
                <span className="text-xs font-normal text-slate-400 ml-1">
                  / {overview?.totalIntegrationsCount ?? 0}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">CLI v{overview?.cliVersion || '1.0.0'}</div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Operações Auditadas</span>
                <Shield className="w-3.5 h-3.5 text-[#C99D2E]" />
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-white">
                {overview?.totalOperationsCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {overview?.recentErrorsCount ?? 0} bloqueio(s)/erro(s) recente(s)
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                Últimas Operações Executadas
              </h3>
              {(overview?.recentOperations || []).length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  Nenhuma operação via API/MCP/CLI registrada ainda.
                </p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {overview!.recentOperations.map((op) => (
                    <div
                      key={op.id}
                      className="flex items-start justify-between gap-2 p-2 rounded-lg bg-slate-50 dark:bg-white/[0.03] text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {op.toolName || `${op.module}:${op.operation}`}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {op.integrationName} · {op.channel.toUpperCase()} · {op.resultSummary || op.errorMessage}
                        </div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                          op.status === 'success'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {op.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                Erros & Bloqueios Recentes
              </h3>
              {(overview?.recentErrors || []).length === 0 ? (
                <p className="text-xs text-emerald-600 dark:text-emerald-400 py-6 text-center">
                  Nenhum erro ou tentativa negada recente.
                </p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {overview!.recentErrors.map((err) => (
                    <div
                      key={err.id}
                      className="p-2 rounded-lg bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200/60 dark:border-rose-500/20 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold text-rose-700 dark:text-rose-300">
                        <span>{err.toolName || `${err.module}:${err.operation}`}</span>
                        <span className="text-[10px] font-mono">{err.createdAt}</span>
                      </div>
                      <div className="text-[11px] text-rose-600 dark:text-rose-200 mt-0.5">
                        {err.errorMessage}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: API REST v1 */}
      {tab === 'api' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  API Operacional REST v1 + OpenAPI 3.1
                </h2>
                <p className="text-xs text-slate-500">
                  Suporta Bearer Token (<code>bph_int_...</code>) ou header <code>X-API-Key</code>, paginação, filtros e <code>Idempotency-Key</code>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href="/api/v1/openapi.json"
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#C99D2E]"
                >
                  Abrir OpenAPI JSON
                </a>
                <button
                  type="button"
                  onClick={handleTestApi}
                  className="px-3 py-1.5 rounded-lg bg-[#C99D2E] text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Testar Conexão
                </button>
              </div>
            </div>

            {testResult && (
              <div
                className={`p-3 rounded-lg text-xs font-medium flex items-center gap-2 ${
                  testResult.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20'
                }`}
              >
                {testResult.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                {testResult.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D0D11] border border-slate-200 dark:border-white/10">
                <div className="text-[11px] font-semibold text-slate-500 mb-1">URL Base da API</div>
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-slate-900 dark:text-[#F0D078] truncate">{apiBaseUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText('api-url', apiBaseUrl)}
                    className="p-1 text-slate-400 hover:text-[#C99D2E] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D0D11] border border-slate-200 dark:border-white/10">
                <div className="text-[11px] font-semibold text-slate-500 mb-1">Especificação OpenAPI 3.1</div>
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-slate-900 dark:text-[#F0D078] truncate">
                    {apiBaseUrl}/openapi.json
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText('openapi-url', `${apiBaseUrl}/openapi.json`)}
                    className="p-1 text-slate-400 hover:text-[#C99D2E] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Exemplo de Requisição (Contexto Consolidado)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'curl-ex',
                      `curl -H "Authorization: Bearer SEU_TOKEN_BPH_INT" "${apiBaseUrl}/companies/1/context?detail=summary"`
                    )
                  }
                  className="text-[11px] text-[#C99D2E] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" /> Copiar cURL
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
{`curl -H "Authorization: Bearer SEU_TOKEN_BPH_INT" \\
  "${apiBaseUrl}/companies/1/context?detail=summary"`}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SERVIDOR MCP */}
      {tab === 'mcp' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Servidor MCP — Streamable HTTP
                </h2>
                <p className="text-xs text-slate-500">
                  Compatível com Claude Code, ChatGPT (MCP Connectors) e clientes MCP padrão.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestMcp}
                className="px-3 py-1.5 rounded-lg bg-[#C99D2E] text-slate-950 text-xs font-bold cursor-pointer"
              >
                Testar MCP
              </button>
            </div>

            {testResult && (
              <div
                className={`p-3 rounded-lg text-xs font-medium flex items-center gap-2 ${
                  testResult.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20'
                }`}
              >
                {testResult.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                {testResult.text}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Conectar no Claude Code</span>
                  <button
                    type="button"
                    onClick={() => copyText('claude-cmd', claudeCodeCmd)}
                    className="text-[11px] text-[#C99D2E] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> Copiar comando
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {claudeCodeCmd}
                </pre>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Configuração MCP (ChatGPT / Clientes compatíveis)</span>
                  <button
                    type="button"
                    onClick={() => copyText('mcp-json', mcpConfigJson)}
                    className="text-[11px] text-[#C99D2E] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> Copiar JSON
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                  {mcpConfigJson}
                </pre>
              </div>
            </div>

            <div className="pt-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Ferramentas MCP Disponibilizadas ({filteredTools.length})
                </h3>
                <input
                  type="text"
                  value={toolSearch}
                  onChange={(e) => setToolSearch(e.target.value)}
                  placeholder="Filtrar ferramenta..."
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11] text-xs outline-none focus:border-[#C99D2E]"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-96 overflow-y-auto">
                {filteredTools.map((tool) => (
                  <div
                    key={tool.name}
                    className="p-3 rounded-lg border border-slate-200/80 dark:border-white/10 bg-slate-50/70 dark:bg-[#0D0D11] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <code className="font-mono text-xs font-bold text-slate-900 dark:text-[#F0D078]">
                        {tool.name}
                      </code>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                          tool.accessType === 'write'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : tool.accessType === 'simulate'
                            ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {tool.accessType === 'write'
                          ? 'Escrita'
                          : tool.accessType === 'simulate'
                          ? 'Simulação'
                          : tool.accessType === 'report'
                          ? 'Relatório'
                          : 'Leitura'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {tool.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CLI */}
      {tab === 'cli' && (
        <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                CLI Oficial — <code>consultoria</code> (v{overview?.cliVersion || '1.0.0'})
              </h2>
              <p className="text-slate-500 mt-0.5">
                Suporta <code>--json</code> para agentes de IA, <code>--dry-run</code> para simular alterações e sessão local segura.
              </p>
            </div>
          </div>

          <pre className="p-3.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto leading-relaxed">
{`# 1. Gerar pacote standalone (sem precisar de tsx ou clonar o projeto)
npm run build:cli
cd cli && npm pack        # gera bph-consultoria-cli-1.0.0.tgz instalável com: npm i -g *.tgz

# Ou executar direto no repositório:
npm run cli -- status

# 2. Autenticar com token de integração
consultoria login --url "${origin}" --token "SEU_TOKEN_BPH_INT"
consultoria status

# 3. Consultar empresas e contexto consolidado (JSON para IA)
consultoria empresas listar --json
consultoria contexto --empresa 1 --detalhe full --json

# 4. Indicadores, Raio-X, Simulações, OKRs, BSC, Diagnósticos e Ações
consultoria indicadores consultar --empresa 1
consultoria raiox consultar --empresa 1
consultoria simulacoes executar --empresa 1 --codigo FAT_BRUTO --modo delta_pct --valor 15 --json
consultoria okrs riscos --empresa 1
consultoria acoes listar --empresa 1 --atrasadas
consultoria relatorios executivo --empresa 1

# 5. Operações de escrita com --dry-run antes de aplicar
consultoria acoes criar --empresa 1 --titulo "Revisar margem SKU A" --prazo 2026-12-31 --dry-run`}
          </pre>
        </div>
      )}

      {/* TAB 5: CONEXÕES & PERMISSÕES GRANULARES */}
      {tab === 'connections' && (
        <div className="space-y-4">
          {showCreateForm && (
            <form
              onSubmit={handleCreateIntegration}
              className="rounded-xl border border-[#C99D2E]/50 bg-white dark:bg-[#14141A] p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Cadastrar Nova Integração Externa
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Nome da Integração *</label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Ex: Claude Code Consultoria"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Aplicação</label>
                  <select
                    value={formApp}
                    onChange={(e) => setFormApp(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
                  >
                    <option value="claude_code">Claude Code (MCP)</option>
                    <option value="chatgpt">ChatGPT (MCP / Actions)</option>
                    <option value="cli">CLI (consultoria)</option>
                    <option value="automation">Automação / API REST</option>
                    <option value="custom">Outra aplicação</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Expiração (opcional)</label>
                  <input
                    type="date"
                    value={formExpiresAt}
                    onChange={(e) => setFormExpiresAt(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Escopo de Empresas Autorizadas</label>
                <div className="flex items-center gap-4 mb-2">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={formAllowAll}
                      onChange={() => setFormAllowAll(true)}
                    />
                    Todas as minhas empresas
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={!formAllowAll}
                      onChange={() => setFormAllowAll(false)}
                    />
                    Empresas específicas
                  </label>
                </div>
                {!formAllowAll && (
                  <div className="flex flex-wrap gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-[#0D0D11] border border-slate-200 dark:border-white/10">
                    {companies.map((c) => {
                      const checked = formCompanyIds.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className={`px-2.5 py-1 rounded-md border cursor-pointer flex items-center gap-1.5 ${
                            checked
                              ? 'border-[#C99D2E] bg-[#C99D2E]/15 text-slate-900 dark:text-[#F0D078]'
                              : 'border-slate-200 dark:border-white/10'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFormCompanyIds((prev) =>
                                prev.includes(c.id)
                                  ? prev.filter((id) => id !== c.id)
                                  : [...prev, c.id]
                              )
                            }
                          />
                          <span>{c.tradeName}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-semibold">
                    Permissões Granulares por Módulo (padrão seguro: somente leitura)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setFormPerms(makeInitialPerms(true))}
                      className="text-[11px] text-slate-500 hover:text-[#C99D2E] cursor-pointer"
                    >
                      Somente Leitura
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormPerms(makeInitialPerms(false))}
                      className="text-[11px] text-[#C99D2E] hover:underline cursor-pointer"
                    >
                      Liberar Leitura + Escrita
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto border border-slate-200 dark:border-white/10 rounded-lg">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 dark:bg-white/[0.04] text-[11px] text-slate-500">
                      <tr>
                        <th className="p-2">Módulo</th>
                        <th className="p-2 text-center">Leitura</th>
                        <th className="p-2 text-center">Criar</th>
                        <th className="p-2 text-center">Atualizar</th>
                        <th className="p-2 text-center">Simular</th>
                        <th className="p-2 text-center">Relatórios</th>
                        <th className="p-2 text-center">Críticas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {DEFAULT_MODULES.map((m) => {
                        const perm = formPerms[m.key];
                        return (
                          <tr key={m.key}>
                            <td className="p-2 font-medium">{m.label}</td>
                            {(['read', 'create', 'update', 'simulate', 'report', 'critical'] as const).map(
                              (act) => (
                                <td key={act} className="p-2 text-center">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(perm?.[act])}
                                    onChange={(ev) =>
                                      setFormPerms((prev) => ({
                                        ...prev,
                                        [m.key]: {
                                          ...prev[m.key],
                                          [act]: ev.target.checked,
                                        },
                                      }))
                                    }
                                  />
                                </td>
                              )
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#C99D2E] hover:bg-[#b58a24] text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Gerando...' : 'Criar Integração e Gerar Token'}
                </button>
              </div>
            </form>
          )}

          {/* Integrations List */}
          <div className="space-y-3">
            {integrations.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/15 p-8 text-center text-xs text-slate-500">
                Nenhuma integração cadastrada ainda. Clique em <strong>Nova Integração</strong> para gerar um token seguro para ChatGPT, Claude Code ou CLI.
              </div>
            ) : (
              integrations.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">
                        {item.name}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-white/10 font-mono text-[10px]">
                        {item.application}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          item.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : item.status === 'disabled'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {item.status === 'active'
                          ? 'Ativa'
                          : item.status === 'disabled'
                          ? 'Desativada'
                          : 'Revogada'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>Token: <code>{item.tokenPrefix}…</code></span>
                      <span>
                        Empresas:{' '}
                        {item.allowAllCompanies
                          ? 'Todas'
                          : `${item.allowedCompanyIds.length} selecionada(s)`}
                      </span>
                      <span>Último uso: {item.lastUsedAt || 'Nunca'}</span>
                      {item.expiresAt && <span>Expira em: {item.expiresAt}</span>}
                    </div>
                  </div>

                  {item.status !== 'revoked' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(item)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#C99D2E] font-semibold cursor-pointer"
                      >
                        {item.status === 'active' ? 'Desativar' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRotateToken(item)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#C99D2E] font-semibold cursor-pointer"
                      >
                        Renovar Token
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRevoke(item)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Revogar
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 6: APROVAÇÕES HUMAN-IN-THE-LOOP (HITL) */}
      {tab === 'approvals' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Fila de Aprovação Humana (Human-in-the-Loop)
            </h2>
            <p className="text-slate-500 mt-0.5">
              Propostas enviadas por agentes de IA via <code>POST /api/v1/companies/:id/proposals</code> ou ferramenta MCP <code>propor_operacao_critica</code>. Nada é gravado nos módulos reais até sua aprovação.
            </p>
          </div>

          {approvals.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/15 p-8 text-center text-slate-500">
              Nenhuma proposta de IA aguardando aprovação no momento.
            </div>
          ) : (
            approvals.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">
                        #{item.id} · {item.title}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-white/10 font-mono text-[10px]">
                        {item.actionType}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          item.status === 'pending'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : item.status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {item.status === 'pending'
                          ? 'Pendente'
                          : item.status === 'approved'
                          ? 'Aprovada'
                          : item.status === 'rejected'
                          ? 'Rejeitada'
                          : 'Falhou'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Empresa: <strong>{item.companyName}</strong> · Origem: {item.integrationName} · {item.createdAt}
                    </div>
                  </div>

                  {item.status === 'pending' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleApproveProposal(item.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        Aprovar e Executar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRejectProposal(item.id)}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-500/25 font-bold cursor-pointer"
                      >
                        Rejeitar
                      </button>
                    </div>
                  )}
                </div>

                {item.rationale && (
                  <p className="text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#0D0D11] p-2.5 rounded-lg">
                    <strong>Justificativa da IA:</strong> {item.rationale}
                  </p>
                )}

                <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-200 font-mono text-[11px] overflow-x-auto">
                  {JSON.stringify(item.payload, null, 2)}
                </pre>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 7: WEBHOOKS DE EVENTOS */}
      {tab === 'webhooks' && (
        <div className="space-y-4 text-xs">
          {createdWebhookSecret && (
            <div className="rounded-xl border border-amber-400/60 bg-amber-50 dark:bg-[#C99D2E]/15 p-3.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-amber-900 dark:text-[#F0D078]">
                  Segredo de Assinatura HMAC (Header X-BPH-Signature):
                </div>
                <code className="font-mono text-xs break-all">{createdWebhookSecret}</code>
              </div>
              <button
                type="button"
                onClick={() => copyText('wh-secret', createdWebhookSecret)}
                className="px-2.5 py-1.5 rounded-lg bg-[#C99D2E] text-slate-950 font-bold shrink-0 cursor-pointer"
              >
                Copiar
              </button>
            </div>
          )}

          <form
            onSubmit={handleCreateWebhook}
            className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4 space-y-3"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Novo Webhook de Eventos (n8n, Slack, WhatsApp, Agentes)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                placeholder="Nome (ex: Alerta Slack Diretoria)"
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
              />
              <input
                type="url"
                required
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://seu-endpoint.com/webhook"
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
              />
              <select
                value={whCompanyId}
                onChange={(e) => setWhCompanyId(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
              >
                <option value="">Todas as empresas</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.tradeName}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap gap-2">
              {availableWebhookEvents.map((ev) => {
                const checked = whEvents.includes(ev.id);
                return (
                  <label
                    key={ev.id}
                    className={`px-2.5 py-1 rounded-md border cursor-pointer flex items-center gap-1.5 ${
                      checked
                        ? 'border-[#C99D2E] bg-[#C99D2E]/15 text-slate-900 dark:text-[#F0D078]'
                        : 'border-slate-200 dark:border-white/10'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setWhEvents((prev) =>
                          prev.includes(ev.id)
                            ? prev.filter((x) => x !== ev.id)
                            : [...prev, ev.id]
                        )
                      }
                    />
                    <span>{ev.label}</span>
                  </label>
                );
              })}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#C99D2E] hover:bg-[#b58a24] text-slate-950 font-bold cursor-pointer"
              >
                Cadastrar Webhook
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {webhooks.map((wh) => (
              <div
                key={wh.id}
                className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <span>{wh.name}</span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px]">
                      {wh.isActive ? 'Ativo' : 'Pausado'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 truncate">{wh.url}</div>
                  <div className="text-[10px] text-slate-400">
                    Eventos: {wh.events.join(', ')} · Último envio: {wh.lastTriggeredAt || 'Nunca'}
                    {wh.lastStatusCode ? ` (HTTP ${wh.lastStatusCode})` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTestWebhook(wh.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#C99D2E] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Send className="w-3 h-3" /> Testar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteWebhook(wh.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 font-semibold cursor-pointer"
                  >
                    Excluir
                  </button>
                </div>
              </div>
            ))}
          </div>

          {webhookDeliveries.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4">
              <h4 className="font-bold text-slate-500 uppercase text-[11px] mb-2">
                Últimas Entregas de Webhooks
              </h4>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {webhookDeliveries.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 p-2 rounded bg-slate-50 dark:bg-white/[0.03] font-mono text-[11px]"
                  >
                    <span>
                      {d.webhookName} · <strong>{d.eventName}</strong>
                    </span>
                    <span className={d.success ? 'text-emerald-600' : 'text-rose-500'}>
                      {d.success ? `OK (${d.responseStatus})` : d.errorMessage || `HTTP ${d.responseStatus}`} · {d.durationMs}ms
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 8: AUDITORIA */}
      {tab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14141A] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={auditFilterCompany}
              onChange={(e) => setAuditFilterCompany(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
            >
              <option value="">Todas as empresas</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.tradeName}
                </option>
              ))}
            </select>
            <select
              value={auditFilterModule}
              onChange={(e) => setAuditFilterModule(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
            >
              <option value="">Todos os módulos</option>
              {DEFAULT_MODULES.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
            <select
              value={auditFilterStatus}
              onChange={(e) => setAuditFilterStatus(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0D0D11]"
            >
              <option value="">Todos os status</option>
              <option value="success">Sucesso</option>
              <option value="denied">Negado</option>
              <option value="error">Erro</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 dark:bg-white/[0.04] text-[11px] text-slate-500">
                <tr>
                  <th className="p-2">Data/Hora</th>
                  <th className="p-2">Integração / Canal</th>
                  <th className="p-2">Módulo / Ferramenta</th>
                  <th className="p-2">Operação</th>
                  <th className="p-2">Resumo</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-400">
                      Nenhum registro de auditoria encontrado para os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]">
                      <td className="p-2 font-mono text-[11px] whitespace-nowrap">{log.createdAt}</td>
                      <td className="p-2">
                        <div className="font-semibold">{log.integrationName}</div>
                        <div className="text-[10px] text-slate-400 uppercase">{log.channel}</div>
                      </td>
                      <td className="p-2 font-mono text-[11px]">
                        {log.toolName || log.module}
                        {log.companyId ? ` (#${log.companyId})` : ''}
                      </td>
                      <td className="p-2 uppercase text-[10px] font-bold">{log.operation}</td>
                      <td className="p-2 max-w-xs truncate" title={log.resultSummary || log.errorMessage}>
                        {log.resultSummary || log.errorMessage}
                      </td>
                      <td className="p-2">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            log.status === 'success'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : log.status === 'denied'
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                              : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {log.status === 'denied' && <ShieldAlert className="w-3 h-3" />}
                          {log.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
