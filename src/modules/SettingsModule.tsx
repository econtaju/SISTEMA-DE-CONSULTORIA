import React, { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  Clock,
  CopyPlus,
  Database,
  Download,
  HardDrive,
  Layers,
  Moon,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  Tag,
  Trash2,
  User,
} from 'lucide-react';
import type {
  BackupStatusResponse,
  Company,
  Department,
  IndicatorCategory,
  ReusableTemplate,
  UserProfile,
} from '../types';
import { apiDownloadBlob, apiFetch } from '../services/api';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

function formatBytesBR(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace('.', ',')} KB`;
  return `${(kb / 1024).toFixed(2).replace('.', ',')} MB`;
}

function formatDateTimeBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface SettingsModuleProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  activeCompany: Company | null;
  darkMode: boolean;
  onToggleTheme: () => void;
  onDataChanged: () => void;
}

export const SettingsModule: React.FC<SettingsModuleProps> = ({
  user,
  onUserUpdated,
  activeCompany,
  darkMode,
  onToggleTheme,
  onDataChanged,
}) => {
  const { notify } = useToast();
  const [tab, setTab] = useState<'profile' | 'backup' | 'templates' | 'taxonomy' | 'consulting'>('profile');

  // Profile
  const [name, setName] = useState(user.name);
  const [title, setTitle] = useState(user.title || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Templates
  const [templates, setTemplates] = useState<ReusableTemplate[]>([]);
  const [createTplOpen, setCreateTplOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('Personalizado');
  const [tplDesc, setTplDesc] = useState('');

  // Company Taxonomy (Categories & Departments)
  const [categories, setCategories] = useState<IndicatorCategory[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('#6366F1');
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptManager, setNewDeptManager] = useState('');

  // Consulting Types
  const [consultingTypes, setConsultingTypes] = useState<{ id: number; name: string }[]>([]);
  const [newConsultingType, setNewConsultingType] = useState('');

  // Backups & Production Readiness (Phase 4)
  const [backupStatus, setBackupStatus] = useState<BackupStatusResponse | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);

  const loadBackupStatus = useCallback(async () => {
    setLoadingBackups(true);
    try {
      const data = await apiFetch<BackupStatusResponse>('/api/admin/backups');
      setBackupStatus(data);
    } catch {
      // handled silently on first mount
    } finally {
      setLoadingBackups(false);
    }
  }, []);

  const loadSettingsData = useCallback(async () => {
    try {
      const [tpls, ctypes] = await Promise.all([
        apiFetch<ReusableTemplate[]>('/api/templates'),
        apiFetch<{ id: number; name: string }[]>('/api/consulting-types'),
      ]);
      setTemplates(tpls);
      setConsultingTypes(ctypes);

      if (activeCompany) {
        const [cats, depts] = await Promise.all([
          apiFetch<IndicatorCategory[]>(`/api/companies/${activeCompany.id}/categories`),
          apiFetch<Department[]>(`/api/companies/${activeCompany.id}/departments`),
        ]);
        setCategories(cats);
        setDepartments(depts);
      }
    } catch {
      // handled silently on first mount
    }
  }, [activeCompany]);

  useEffect(() => {
    loadSettingsData();
    void loadBackupStatus();
  }, [loadSettingsData, loadBackupStatus]);

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  };

  const handleDownloadBackupNow = async () => {
    setDownloadingBackup(true);
    try {
      const { blob, filename } = await apiDownloadBlob(
        '/api/admin/backups/download',
        'bph-backup.sqlite'
      );
      triggerBlobDownload(blob, filename);
      notify(`Backup baixado: ${filename}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao baixar backup.', 'error');
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleDownloadExistingBackup = async (filename: string) => {
    setDownloadingFile(filename);
    try {
      const { blob, filename: resolved } = await apiDownloadBlob(
        `/api/admin/backups/download?file=${encodeURIComponent(filename)}`,
        filename
      );
      triggerBlobDownload(blob, resolved);
      notify(`Backup baixado: ${resolved}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao baixar arquivo de backup.', 'error');
    } finally {
      setDownloadingFile(null);
    }
  };

  const handleCreateServerSnapshot = async () => {
    setCreatingSnapshot(true);
    try {
      await apiFetch('/api/admin/backups/run', { method: 'POST' });
      await loadBackupStatus();
      notify('Snapshot salvo na pasta /backups do servidor.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar snapshot.', 'error');
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const payload: Record<string, string> = { name, title, phone };
      if (newPassword.trim()) {
        payload.currentPassword = currentPassword;
        payload.newPassword = newPassword.trim();
      }
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      notify('Perfil administrativo atualizado.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar perfil.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateTemplateFromCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !tplName.trim()) return;
    try {
      await apiFetch(`/api/templates/from-company/${activeCompany.id}`, {
        method: 'POST',
        body: JSON.stringify({
          name: tplName.trim(),
          category: tplCategory.trim() || 'Personalizado',
          description: tplDesc.trim(),
        }),
      });
      setCreateTplOpen(false);
      setTplName('');
      setTplDesc('');
      await loadSettingsData();
      notify('Template estrutural criado (apenas indicadores, fórmulas e objetivos, sem dados financeiros).');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar template.', 'error');
    }
  };

  const handleApplyTemplate = async (tpl: ReusableTemplate) => {
    if (!activeCompany) {
      notify('Selecione uma empresa no topo antes de aplicar um template.', 'error');
      return;
    }
    try {
      const res = await apiFetch<{ appliedCount: number }>(
        `/api/templates/${tpl.id}/apply/${activeCompany.id}`,
        { method: 'POST' }
      );
      onDataChanged();
      notify(
        `Template "${tpl.name}" aplicado em ${activeCompany.tradeName} (${res.appliedCount} estrutura(s) adicionada(s)).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao aplicar template.', 'error');
    }
  };

  const handleDeleteTemplate = async (tplId: number) => {
    try {
      await apiFetch(`/api/templates/${tplId}`, { method: 'DELETE' });
      setTemplates((prev) => prev.filter((t) => t.id !== tplId));
      notify('Template removido.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao excluir template.', 'error');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !newCatName.trim()) return;
    try {
      const rows = await apiFetch<IndicatorCategory[]>(
        `/api/companies/${activeCompany.id}/categories`,
        {
          method: 'POST',
          body: JSON.stringify({ name: newCatName.trim(), color: newCatColor }),
        }
      );
      setCategories(rows);
      setNewCatName('');
      notify('Categoria adicionada.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao adicionar categoria.', 'error');
    }
  };

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !newDeptName.trim()) return;
    try {
      const rows = await apiFetch<Department[]>(
        `/api/companies/${activeCompany.id}/departments`,
        {
          method: 'POST',
          body: JSON.stringify({ name: newDeptName.trim(), manager: newDeptManager.trim() }),
        }
      );
      setDepartments(rows);
      setNewDeptName('');
      setNewDeptManager('');
      notify('Departamento adicionado.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao adicionar departamento.', 'error');
    }
  };

  const handleAddConsultingType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newConsultingType.trim()) return;
    try {
      const rows = await apiFetch<{ id: number; name: string }[]>('/api/consulting-types', {
        method: 'POST',
        body: JSON.stringify({ name: newConsultingType.trim() }),
      });
      setConsultingTypes(rows);
      setNewConsultingType('');
      notify('Tipo de consultoria adicionado.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao adicionar tipo.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
          Configurações e Templates
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Gerencie seu perfil de consultor administrador, estruturas reutilizáveis e taxonomias da plataforma.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {(
          [
            { id: 'profile', label: 'Perfil e segurança', icon: User },
            { id: 'backup', label: 'Backup e produção', icon: Database },
            { id: 'templates', label: 'Templates reutilizáveis', icon: Layers },
            { id: 'taxonomy', label: 'Categorias e departamentos', icon: Tag },
            { id: 'consulting', label: 'Consultoria e aparência', icon: Briefcase },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'btn-gold-primary'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: PROFILE & SECURITY */}
      {tab === 'profile' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveProfile}
            className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
          >
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Dados do consultor administrador
            </h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Nome completo
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  E-mail (login)
                </label>
                <input
                  type="email"
                  disabled
                  value={user.email}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-500"
                />
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Cargo / Especialidade
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Telefone / WhatsApp
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="(11) 99999-9999"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Alterar senha (opcional)
              </h3>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Senha atual
                  </label>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nova senha (mín. 6 caracteres)
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={savingProfile}
                className="h-10 px-5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
              >
                {savingProfile ? 'Salvando...' : 'Salvar alterações'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-slate-900 dark:text-white">
              <Shield className="w-5 h-5 text-emerald-500" />
              <h2 className="font-display text-base font-bold">Governança e isolamento</h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Esta plataforma opera com acesso exclusivo de consultor administrador. O cadastro
              público permanece desabilitado e todos os registros são isolados por empresa cliente no
              banco relacional.
            </p>
            <div className="text-xs text-slate-500 space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>• Perfil ativo: Administrador</div>
              <div>• Token de sessão mantido exclusivamente em memória</div>
              <div>• Backup automático diário SQLite ativo (retenção de 30 dias)</div>
              <div>• Templates copiam apenas estruturas, nunca resultados financeiros</div>
            </div>
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackupNow()}
                className="h-9 px-3.5 rounded-lg btn-gold-primary text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloadingBackup ? 'Gerando...' : 'Baixar backup agora'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('backup')}
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                Ver histórico e produção
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BACKUP & PRODUCTION READINESS */}
      {tab === 'backup' && (
        <div className="space-y-6" data-backup-section="true">
          {/* Action header */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158]" />
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Backup do SQLite e prontidão para produção
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-2xl">
                O servidor gera automaticamente um snapshot consistente por dia e mantém os{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  últimos {backupStatus?.scheduler.retentionCount ?? 30} backups diários
                </strong>
                . Use o botão ao lado para baixar uma cópia íntegra no seu computador quando quiser.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackupNow()}
                className="h-10 px-4 rounded-lg btn-gold-primary text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{downloadingBackup ? 'Gerando snapshot...' : 'Baixar backup agora'}</span>
              </button>
              <button
                type="button"
                disabled={creatingSnapshot}
                onClick={() => void handleCreateServerSnapshot()}
                className="h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <HardDrive className="w-3.5 h-3.5 shrink-0" />
                <span>{creatingSnapshot ? 'Salvando...' : 'Salvar snapshot no servidor'}</span>
              </button>
            </div>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Banco de dados ativo</div>
              <div className="font-display text-lg font-bold text-slate-900 dark:text-white mt-1">
                {backupStatus?.engine.engineLabel || 'SQLite (WAL)'}
              </div>
              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1">
                Camada DAL organizada p/ Postgres
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Backups diários retidos</div>
              <div className="font-display text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {backupStatus?.dailyCount ?? 0} / {backupStatus?.scheduler.retentionCount ?? 30}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Rotina diária às {String(backupStatus?.scheduler.scheduledHour ?? 3).padStart(2, '0')}h00
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Tamanho atual da base</div>
              <div className="font-display text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {formatBytesBR(backupStatus?.databaseSizeBytes ?? 0)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Snapshot atômico (VACUUM INTO)
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Último backup diário</div>
              <div className="font-display text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
                {formatDateTimeBR(backupStatus?.scheduler.lastDailyRunAt)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                {backupStatus?.scheduler.lastDailyFilename || 'Aguardando primeira execução'}
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-12 gap-6">
            {/* Stored Backups Table */}
            <div className="lg:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Arquivos de backup no servidor ({backupStatus?.totalCount ?? 0})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Backups manuais e de pré-migração nunca são apagados pela rotação automática.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingBackups}
                  onClick={() => void loadBackupStatus()}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingBackups ? 'animate-spin' : ''}`} />
                  <span>Atualizar</span>
                </button>
              </div>

              {!backupStatus || backupStatus.backups.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Nenhum arquivo de backup encontrado ainda. Clique em "Baixar backup agora" ou "Salvar snapshot no servidor".
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-4 font-semibold">Arquivo</th>
                        <th className="py-2.5 px-3 font-semibold">Origem</th>
                        <th className="py-2.5 px-3 font-semibold">Data / Hora</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Tamanho</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {backupStatus.backups.map((bk) => {
                        const kindLabel =
                          bk.kind === 'daily'
                            ? 'Diário automático'
                            : bk.kind === 'migration'
                              ? 'Pré-migração'
                              : 'Manual';
                        const kindTone =
                          bk.kind === 'daily'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : bk.kind === 'migration'
                              ? 'text-[#B6881D] dark:text-[#E5C158]'
                              : 'text-slate-600 dark:text-slate-300';
                        return (
                          <tr
                            key={bk.filename}
                            className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                              {bk.filename}
                            </td>
                            <td className={`py-2.5 px-3 font-medium ${kindTone}`}>{kindLabel}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {formatDateTimeBR(bk.createdAt)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {formatBytesBR(bk.sizeBytes)}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                disabled={downloadingFile === bk.filename}
                                onClick={() => void handleDownloadExistingBackup(bk.filename)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#8F6710] dark:text-[#E5C158] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>
                                  {downloadingFile === bk.filename ? 'Baixando...' : 'Baixar'}
                                </span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Production Readiness Checklist */}
            <div className="lg:col-span-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-500 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Checklist de produção (HTTPS)
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Verificação rápida das variáveis de ambiente ativas no servidor (nenhum segredo é exibido aqui).
              </p>
              <div className="space-y-2.5 text-xs">
                {[
                  {
                    ok: Boolean(backupStatus?.scheduler.active),
                    label: `Backup automático diário (máx. ${backupStatus?.scheduler.retentionCount ?? 30})`,
                  },
                  {
                    ok: Boolean(backupStatus?.readiness.sessionSecretStrong),
                    label: 'SESSION_SECRET forte no servidor (32+ chars)',
                  },
                  {
                    ok: Boolean(backupStatus?.readiness.httpsAppUrlConfigured),
                    label: 'APP_URL configurada com HTTPS',
                  },
                  {
                    ok: Boolean(backupStatus?.readiness.trustProxyEnabled),
                    label: 'TRUST_PROXY ativo para proxy reverso HTTPS',
                  },
                  {
                    ok: Boolean(backupStatus?.readiness.forceHttpsEnabled),
                    label: 'Redirecionamento HTTP → HTTPS (FORCE_HTTPS)',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex items-start gap-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800/80 last:border-0"
                  >
                    {item.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="w-4 h-4 text-amber-500 dark:text-[#E5C158] shrink-0 mt-0.5" />
                    )}
                    <span className="text-slate-700 dark:text-slate-300 leading-snug">
                      {item.label}
                    </span>
                  </div>
                ))}
              </div>
              <div className="pt-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Consulte o arquivo <strong className="text-slate-700 dark:text-slate-200">README.md</strong> na raiz do projeto para o passo a passo completo de deploy com Caddy ou Nginx + Let's Encrypt e restauração de backup.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: REUSABLE TEMPLATES */}
      {tab === 'templates' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Aplique modelos de indicadores, fórmulas e objetivos BSC na empresa ativa (
              <strong className="text-slate-900 dark:text-white">
                {activeCompany?.tradeName || 'nenhuma selecionada'}
              </strong>
              ). Nenhum dado financeiro é copiado entre empresas.
            </div>
            {activeCompany && (
              <button
                type="button"
                onClick={() => setCreateTplOpen(true)}
                className="h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <CopyPlus className="w-3.5 h-3.5" />
                <span>Criar template da empresa atual</span>
              </button>
            )}
          </div>

          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {templates.map((tpl) => {
              const indCount = tpl.payload?.indicators?.length || 0;
              const objCount = tpl.payload?.objectives?.length || 0;
              return (
                <div
                  key={tpl.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>{tpl.category}</span>
                      <span>{tpl.isSystem ? 'Modelo padrão' : 'Personalizado'}</span>
                    </div>
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mt-1">
                      {tpl.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                      {tpl.description || 'Modelo estrutural reutilizável para novos clientes.'}
                    </p>
                    <div className="mt-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {indCount} indicador(es) · {objCount} objetivo(s) BSC
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => handleApplyTemplate(tpl)}
                      className="flex-1 h-9 rounded-lg border border-indigo-200 dark:border-indigo-500/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 text-xs font-semibold cursor-pointer"
                    >
                      Aplicar na empresa ativa
                    </button>
                    {!tpl.isSystem && (
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(tpl.id)}
                        aria-label="Excluir template"
                        className="h-9 px-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: CATEGORIES & DEPARTMENTS */}
      {tab === 'taxonomy' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Categorias de indicadores ({activeCompany?.tradeName || '—'})
            </h2>
            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="Nova categoria..."
                className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <input
                type="color"
                value={newCatColor}
                onChange={(e) => setNewCatColor(e.target.value)}
                aria-label="Cor da categoria"
                className="w-10 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-1 cursor-pointer"
              />
              <button
                type="submit"
                className="h-9 px-3.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar</span>
              </button>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {categories.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center gap-2.5 text-xs">
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: c.color }}
                  />
                  <span className="font-medium text-slate-800 dark:text-slate-200">{c.name}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Departamentos ({activeCompany?.tradeName || '—'})
            </h2>
            <form onSubmit={handleAddDepartment} className="grid sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                placeholder="Departamento..."
                className="sm:col-span-5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <input
                type="text"
                value={newDeptManager}
                onChange={(e) => setNewDeptManager(e.target.value)}
                placeholder="Gestor responsável"
                className="sm:col-span-4 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="submit"
                className="sm:col-span-3 h-9 px-3 rounded-lg bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
              >
                Adicionar
              </button>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {departments.map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800 dark:text-slate-200">{d.name}</span>
                  <span className="text-slate-500">{d.manager || '—'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CONSULTING TYPES & THEME */}
      {tab === 'consulting' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Tipos de consultoria personalizados
            </h2>
            <form onSubmit={handleAddConsultingType} className="flex gap-2">
              <input
                type="text"
                value={newConsultingType}
                onChange={(e) => setNewConsultingType(e.target.value)}
                placeholder="Ex.: Governança Familiar, M&A..."
                className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="submit"
                className="h-9 px-3.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
              >
                Adicionar
              </button>
            </form>
            <div className="grid sm:grid-cols-2 gap-2">
              {consultingTypes.map((ct) => (
                <div
                  key={ct.id}
                  className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200"
                >
                  {ct.name}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Tema visual da plataforma
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Alterne instantaneamente entre o modo claro executivo e o modo escuro de alto contraste.
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <span className="text-sm font-medium text-slate-800 dark:text-slate-100">
                {darkMode ? 'Modo Escuro ativo' : 'Modo Claro ativo'}
              </span>
              {darkMode ? (
                <Sun className="w-5 h-5 text-amber-400" />
              ) : (
                <Moon className="w-5 h-5 text-indigo-600" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Create Template Modal */}
      <Modal
        open={createTplOpen}
        onClose={() => setCreateTplOpen(false)}
        title="Criar Template Reutilizável"
        subtitle={`Origem: ${activeCompany?.tradeName || ''} (somente estruturas, sem dados financeiros)`}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCreateTplOpen(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="create-tpl-form"
              className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              Salvar template
            </button>
          </>
        }
      >
        <form id="create-tpl-form" onSubmit={handleCreateTemplateFromCompany} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Nome do template *
            </label>
            <input
              type="text"
              required
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="Ex.: Modelo Distribuidoras — DRE + Estoque"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Categoria
            </label>
            <input
              type="text"
              value={tplCategory}
              onChange={(e) => setTplCategory(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Descrição
            </label>
            <textarea
              rows={2}
              value={tplDesc}
              onChange={(e) => setTplDesc(e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
