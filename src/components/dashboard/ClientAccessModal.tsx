import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserX,
} from 'lucide-react';
import type { ClientPortalUser } from '../../types';
import { apiFetch } from '../../services/api';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';

interface ClientAccessModalProps {
  open: boolean;
  companyId: number;
  companyName: string;
  onClose: () => void;
}

function generateReadablePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export const ClientAccessModal: React.FC<ClientAccessModalProps> = ({
  open,
  companyId,
  companyName,
  onClose,
}) => {
  const { notify } = useToast();
  const [users, setUsers] = useState<ClientPortalUser[]>([]);
  const [loading, setLoading] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);

  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [savingUserId, setSavingUserId] = useState<number | null>(null);

  const [copiedLink, setCopiedLink] = useState(false);
  const [lastCreatedCreds, setLastCreatedCreds] = useState<{
    name: string;
    email: string;
    password: string;
  } | null>(null);

  const portalUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/portal` : '/portal';

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ users: ClientPortalUser[] }>(
        `/api/companies/${companyId}/client-users`
      );
      setUsers(res.users || []);
    } catch {
      notify('Não foi possível carregar os acessos do cliente.', 'error');
    } finally {
      setLoading(false);
    }
  }, [companyId, notify]);

  useEffect(() => {
    if (open) {
      setLastCreatedCreds(null);
      setResetUserId(null);
      void loadUsers();
    }
  }, [open, loadUsers]);

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(label, 'success');
    } catch {
      notify('Não foi possível copiar automaticamente.', 'error');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch<{ user: ClientPortalUser }>(
        `/api/companies/${companyId}/client-users`,
        {
          method: 'POST',
          body: JSON.stringify({ name, email, password }),
        }
      );
      setUsers((prev) => [res.user, ...prev]);
      setLastCreatedCreds({ name: res.user.name, email: res.user.email, password });
      setName('');
      setEmail('');
      setPassword('');
      notify('Acesso do cliente criado com sucesso.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao criar acesso do cliente.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (target: ClientPortalUser) => {
    setSavingUserId(target.id);
    try {
      const res = await apiFetch<{ user: ClientPortalUser }>(
        `/api/companies/${companyId}/client-users/${target.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ isActive: !target.isActive }),
        }
      );
      setUsers((prev) => prev.map((u) => (u.id === target.id ? res.user : u)));
      notify(
        res.user.isActive
          ? `Acesso de ${res.user.name} reativado.`
          : `Acesso de ${res.user.name} desativado.`,
        'success'
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar acesso.', 'error');
    } finally {
      setSavingUserId(null);
    }
  };

  const handleResetPassword = async (userId: number) => {
    if (resetPasswordValue.length < 6) {
      notify('A nova senha deve ter no mínimo 6 caracteres.', 'error');
      return;
    }
    setSavingUserId(userId);
    try {
      await apiFetch<{ user: ClientPortalUser }>(
        `/api/companies/${companyId}/client-users/${userId}`,
        {
          method: 'PUT',
          body: JSON.stringify({ newPassword: resetPasswordValue }),
        }
      );
      const target = users.find((u) => u.id === userId);
      if (target) {
        setLastCreatedCreds({
          name: target.name,
          email: target.email,
          password: resetPasswordValue,
        });
      }
      setResetUserId(null);
      setResetPasswordValue('');
      notify('Nova senha salva com sucesso.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao redefinir senha.', 'error');
    } finally {
      setSavingUserId(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Acesso ao Portal do Cliente — ${companyName}`}
      subtitle="Crie e controle os logins somente leitura vinculados exclusivamente a esta empresa."
      size="lg"
    >
      <div className="space-y-6">
        {/* Direct Portal Link */}
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.02] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-[#E5C158]" />
              <span>Link do Portal do Cliente</span>
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {portalUrl}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setCopiedLink(true);
              void handleCopyText(portalUrl, 'Link do portal copiado.');
              setTimeout(() => setCopiedLink(false), 2000);
            }}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Copiado' : 'Copiar link'}</span>
          </button>
        </div>

        {/* Last created / reset credentials helper */}
        {lastCreatedCreds && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                <span>Credenciais prontas para enviar a {lastCreatedCreds.name}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(
                    `Portal de Resultados — ${companyName}\nLink: ${portalUrl}\nE-mail: ${lastCreatedCreds.email}\nSenha: ${lastCreatedCreds.password}`,
                    'Mensagem com link e credenciais copiada.'
                  )
                }
                className="h-7 px-2.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Copy className="w-3 h-3" />
                <span>Copiar acesso</span>
              </button>
            </div>
            <div className="text-xs font-mono text-emerald-900 dark:text-emerald-200 space-y-0.5">
              <div>E-mail: {lastCreatedCreds.email}</div>
              <div>Senha: {lastCreatedCreds.password}</div>
            </div>
          </div>
        )}

        {/* Create new client account form */}
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-3"
        >
          <div className="text-xs font-semibold text-slate-800 dark:text-white flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-[#E5C158]" />
            <span>Novo acesso de cliente (somente leitura)</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nome do responsável *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Mariana Souza"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                E-mail de acesso *
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="cliente@empresa.com.br"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Senha inicial *
                </label>
                <button
                  type="button"
                  onClick={() => setPassword(generateReadablePassword())}
                  className="text-[11px] font-medium text-[#B6881D] dark:text-[#E5C158] hover:underline cursor-pointer"
                >
                  Gerar senha
                </button>
              </div>
              <input
                type="text"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mín. 6 caracteres"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Este usuário verá apenas o Dashboard do Cliente publicado para {companyName}.
            </span>
            <button
              type="submit"
              disabled={creating}
              className="h-9 px-4 rounded-lg btn-gold-primary disabled:opacity-60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{creating ? 'Criando...' : 'Criar acesso'}</span>
            </button>
          </div>
        </form>

        {/* Existing client accounts */}
        <div>
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2.5">
            Acessos cadastrados ({users.length})
          </div>

          {loading ? (
            <div className="py-6 text-center text-xs text-slate-500">Carregando acessos...</div>
          ) : users.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum cliente tem acesso ao portal desta empresa ainda.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {users.map((u) => (
                <div key={u.id} className="p-3.5 bg-white dark:bg-slate-900/60 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {u.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                        <span className="font-mono">{u.email}</span>
                        <span aria-hidden="true">·</span>
                        <span className={u.isActive ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-rose-500 font-medium'}>
                          {u.isActive ? 'Ativo' : 'Desativado'}
                        </span>
                        {u.lastLoginAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Último acesso: {u.lastLoginAt.slice(0, 10)}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (resetUserId === u.id) {
                            setResetUserId(null);
                          } else {
                            setResetUserId(u.id);
                            setResetPasswordValue(generateReadablePassword());
                          }
                        }}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Nova senha</span>
                      </button>

                      <button
                        type="button"
                        disabled={savingUserId === u.id}
                        onClick={() => void handleToggleActive(u)}
                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                          u.isActive
                            ? 'border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10'
                            : 'border-emerald-200 dark:border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                        }`}
                      >
                        {u.isActive ? (
                          <>
                            <UserX className="w-3.5 h-3.5" />
                            <span>Desativar</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Reativar</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {resetUserId === u.id && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={resetPasswordValue}
                        onChange={(e) => setResetPasswordValue(e.target.value)}
                        placeholder="Nova senha (mín. 6 caracteres)"
                        className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setResetPasswordValue(generateReadablePassword())}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Gerar</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingUserId === u.id}
                        onClick={() => void handleResetPassword(u.id)}
                        className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-[#E5C158] text-white dark:text-slate-950 text-xs font-semibold cursor-pointer"
                      >
                        Salvar senha
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
