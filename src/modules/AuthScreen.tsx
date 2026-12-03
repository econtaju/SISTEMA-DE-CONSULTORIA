import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Send,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { UserProfile } from '../types';
import { apiFetch, setAuthToken } from '../services/api';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile, token: string) => void;
  isPortalEntry?: boolean;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onAuthenticated,
  isPortalEntry = false,
}) => {
  const [mode, setMode] = useState<'loading' | 'setup' | 'login' | 'recover' | 'request'>('loading');
  const [returnMode, setReturnMode] = useState<'setup' | 'login'>('login');
  const [envPasscodeActive, setEnvPasscodeActive] = useState(false);
  const [singleUserMode, setSingleUserMode] = useState(true);
  const [restrictedEmailSetup, setRestrictedEmailSetup] = useState(false);

  const [name, setName] = useState('');
  const [title, setTitle] = useState('Consultor Empresarial Sênior');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryPhrase, setRecoveryPhrase] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [reqName, setReqName] = useState('');
  const [reqEmail, setReqEmail] = useState('');
  const [reqCompany, setReqCompany] = useState('');
  const [reqPassword, setReqPassword] = useState('');
  const [reqReason, setReqReason] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{
      initialized: boolean;
      envPasscodeActive: boolean;
      singleUserMode?: boolean;
      restrictedEmailSetup?: boolean;
    }>('/api/auth/status')
      .then((res) => {
        setEnvPasscodeActive(res.envPasscodeActive);
        setSingleUserMode(res.singleUserMode ?? true);
        setRestrictedEmailSetup(Boolean(res.restrictedEmailSetup));
        const nextMode = res.initialized ? 'login' : 'setup';
        setReturnMode(nextMode);
        setMode(nextMode);
      })
      .catch(() => {
        setReturnMode('login');
        setMode('login');
      });
  }, []);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, recoveryPhrase, title }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao configurar acesso.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Credenciais inválidas.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/recover', {
        method: 'POST',
        body: JSON.stringify({ email, recoveryPhrase, newPassword }),
      });
      setSuccessMsg(res.message);
      setPassword('');
      setNewPassword('');
      setMode('login');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha na recuperação.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/request-access', {
        method: 'POST',
        body: JSON.stringify({
          name: reqName,
          email: reqEmail,
          companyName: reqCompany,
          password: reqPassword,
          reason: reqReason,
        }),
      });
      setSuccessMsg(res.message);
      setReqName('');
      setReqEmail('');
      setReqCompany('');
      setReqPassword('');
      setReqReason('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar solicitação de acesso.');
    } finally {
      setSubmitting(false);
    }
  };

  if (isPortalEntry && (mode === 'login' || mode === 'request')) {
    return (
      <div
        data-testid="portal-login-screen"
        className="min-h-screen bg-[#F6F8FB] text-slate-900 flex items-center justify-center p-6"
      >
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-slate-900 text-white mb-4">
              <BarChart3 className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
              Portal do Cliente
            </h1>
            <p className="mt-1.5 text-sm text-slate-500">
              Acompanhe os resultados, metas e ações da sua empresa.
            </p>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200/90 p-7 sm:p-8 shadow-xs">
            {error && (
              <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {error}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="portal-login-email"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  E-mail
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="portal-login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seu@email.com.br"
                    className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="portal-login-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Senha
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="portal-login-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>{submitting ? 'Entrando...' : 'Acessar meu painel'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <p className="mt-5 text-center text-xs text-slate-400">
              Precisa redefinir sua senha? Fale diretamente com o seu consultor.
            </p>
            {singleUserMode && (
              <div className="mt-3 pt-3 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSuccessMsg(null);
                    setMode('request');
                  }}
                  className="text-xs font-medium text-indigo-600 hover:underline cursor-pointer"
                >
                  Não tem acesso? Solicitar autorização ao administrador
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#F7F6F2] dark:bg-[#060608]">
      {/* Left executive brand panel */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 bg-[#050507] text-white p-12 flex-col justify-between relative overflow-hidden border-r border-white/[0.06]">
        <div
          className="absolute inset-0 opacity-35 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 18% 18%, rgba(212, 175, 55, 0.28) 0%, transparent 46%), radial-gradient(circle at 82% 84%, rgba(168, 126, 30, 0.22) 0%, transparent 48%)',
          }}
        />
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl btn-gold-primary flex items-center justify-center">
            <BarChart3 className="w-5 h-5 text-[#09090C]" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-[#F5F5F7]">
            Business Performance Hub
          </span>
        </div>

        <div className="relative z-10 max-w-xl">
          <h1 className="font-display text-4xl font-extrabold tracking-tight leading-tight text-white">
            Inteligência financeira, Balanced Scorecard e execução em um único ambiente.
          </h1>
          <p className="mt-5 text-slate-300 text-base leading-relaxed">
            Gerencie múltiplas empresas com isolamento total de dados, construa indicadores e
            fórmulas sob medida, conecte diagnósticos ao mapa estratégico BSC e acompanhe metas e
            planos de ação 5W2H.
          </p>

          <div className="mt-10 grid grid-cols-3 gap-6 pt-8 border-t border-[#D4AF37]/20">
            <div>
              <div className="font-mono text-lg font-semibold text-[#E5C158]">DRE & KPIs</div>
              <div className="text-xs text-slate-400 mt-1">
                Fórmulas dinâmicas e lançamentos em padrão BRL
              </div>
            </div>
            <div>
              <div className="font-mono text-lg font-semibold text-[#F0D078]">BSC & Mapa</div>
              <div className="text-xs text-slate-400 mt-1">
                Diagnóstico, mapa mental e desdobramento em cascata
              </div>
            </div>
            <div>
              <div className="font-mono text-lg font-semibold text-emerald-400">5W2H & Atas</div>
              <div className="text-xs text-slate-400 mt-1">
                Kanban de execução, reuniões e relatórios executivos
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-400 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#E5C158]" />
          <span>Acesso exclusivo para consultor administrador com isolamento por empresa.</span>
        </div>
      </div>

      {/* Right authentication card */}
      <div className="lg:col-span-6 xl:col-span-5 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="flex lg:hidden items-center gap-2.5 mb-8">
            <div className="w-9 h-9 rounded-lg btn-gold-primary flex items-center justify-center">
              <BarChart3 className="w-5 h-5 text-[#09090C]" />
            </div>
            <span className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Business Performance Hub
            </span>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 shadow-sm">
            {mode === 'loading' && (
              <div className="py-12 text-center text-sm text-slate-500">
                Verificando configuração de acesso...
              </div>
            )}

            {mode === 'setup' && (
              <>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  Primeiro acesso do consultor
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  Configure a conta exclusiva do consultor administrador para proteger a plataforma.
                  O cadastro público permanece desativado após esta etapa.
                </p>

                {error && (
                  <div className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                    {error}
                  </div>
                )}

                <form onSubmit={handleSetup} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="setup-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Nome completo
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="setup-name"
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Ex.: Leonardo Arantes"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="setup-title"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Cargo / Especialidade
                    </label>
                    <input
                      id="setup-title"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="setup-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      E-mail corporativo
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="setup-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="consultor@empresa.com.br"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="setup-password"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Senha administrativa (mín. 6 caracteres)
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="setup-password"
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="setup-recovery"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Palavra ou frase de recuperação de senha
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="setup-recovery"
                        type="text"
                        required
                        minLength={4}
                        value={recoveryPhrase}
                        onChange={(e) => setRecoveryPhrase(e.target.value)}
                        placeholder="Usada caso precise redefinir sua senha"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-lg btn-gold-primary disabled:opacity-60 text-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>{submitting ? 'Configurando ambiente...' : 'Criar acesso administrativo'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                {restrictedEmailSetup && (
                  <p className="mt-3 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3 py-2">
                    Cadastro restrito ao e-mail configurado em <code>ADMIN_ALLOWED_EMAIL</code>.
                  </p>
                )}

                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Não é o administrador?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setSuccessMsg(null);
                      setReturnMode('setup');
                      setMode('request');
                    }}
                    className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Solicitar acesso
                  </button>
                </div>
              </>
            )}

            {mode === 'login' && (
              <>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  Acessar plataforma
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  Entre com suas credenciais de consultor administrador.
                </p>

                {successMsg && (
                  <div className="mt-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
                    {successMsg}
                  </div>
                )}

                {error && (
                  <div className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                    {error}
                  </div>
                )}

                <form onSubmit={handleLogin} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      E-mail
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="login-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="consultor@empresa.com.br"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Senha
                      </label>
                      {!envPasscodeActive && (
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setMode('recover');
                          }}
                          className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                        >
                          Recuperar senha
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="login-password"
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-lg btn-gold-primary disabled:opacity-60 text-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>{submitting ? 'Autenticando...' : 'Entrar no painel'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                {singleUserMode && (
                  <div className="mt-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>
                      <strong>Acesso protegido:</strong> tentativas não autorizadas e novos cadastros enviam alerta por e-mail ao usuário master com aprovação.
                    </span>
                  </div>
                )}

                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Precisa de acesso à plataforma?
                  </span>
                  <button
                    type="button"
                    data-testid="open-request-access-btn"
                    onClick={() => {
                      setError(null);
                      setSuccessMsg(null);
                      setReturnMode('login');
                      setMode('request');
                    }}
                    className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Solicitar acesso
                  </button>
                </div>
              </>
            )}

            {mode === 'recover' && (
              <>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  Recuperação de senha
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  Valide seu e-mail e sua frase de recuperação cadastrada para definir uma nova senha.
                </p>

                {error && (
                  <div className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                    {error}
                  </div>
                )}

                <form onSubmit={handleRecover} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="rec-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      E-mail cadastrado
                    </label>
                    <input
                      id="rec-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-phrase"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Frase de recuperação
                    </label>
                    <input
                      id="rec-phrase"
                      type="text"
                      required
                      value={recoveryPhrase}
                      onChange={(e) => setRecoveryPhrase(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-newpass"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Nova senha
                    </label>
                    <input
                      id="rec-newpass"
                      type="password"
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setMode('login');
                      }}
                      className="px-4 h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Voltar
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex-1 h-10 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
                    >
                      {submitting ? 'Redefinindo...' : 'Redefinir senha'}
                    </button>
                  </div>
                </form>
              </>
            )}

            {mode === 'request' && (
              <>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  Solicitar acesso
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  O acesso direto é restrito ao administrador. Preencha os dados abaixo para enviar uma notificação ao responsável.
                </p>

                {successMsg && (
                  <div className="mt-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{successMsg}</span>
                  </div>
                )}

                {error && (
                  <div className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                    {error}
                  </div>
                )}

                <form onSubmit={handleRequestAccess} className="mt-5 space-y-3.5">
                  <div>
                    <label
                      htmlFor="req-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Seu nome completo
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="req-name"
                        type="text"
                        required
                        minLength={2}
                        value={reqName}
                        onChange={(e) => setReqName(e.target.value)}
                        placeholder="Nome e sobrenome"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="req-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Seu e-mail
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="req-email"
                        type="email"
                        required
                        value={reqEmail}
                        onChange={(e) => setReqEmail(e.target.value)}
                        placeholder="voce@empresa.com.br"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="req-company"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Empresa (opcional)
                    </label>
                    <div className="relative">
                      <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="req-company"
                        type="text"
                        value={reqCompany}
                        onChange={(e) => setReqCompany(e.target.value)}
                        placeholder="Nome da empresa"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="req-password"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Senha desejada para acesso (mín. 6 caracteres)
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        id="req-password"
                        type="password"
                        required
                        minLength={6}
                        value={reqPassword}
                        onChange={(e) => setReqPassword(e.target.value)}
                        placeholder="Escolha uma senha para quando for aprovado"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="req-reason"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Motivo da solicitação
                    </label>
                    <textarea
                      id="req-reason"
                      rows={3}
                      required
                      minLength={4}
                      value={reqReason}
                      onChange={(e) => setReqReason(e.target.value)}
                      placeholder="Explique por que precisa acessar o painel ou qual empresa deseja acompanhar."
                      className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setSuccessMsg(null);
                        setMode(returnMode);
                      }}
                      className="px-4 h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Voltar
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex-1 h-10 rounded-lg btn-gold-primary disabled:opacity-60 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{submitting ? 'Enviando...' : 'Enviar solicitação'}</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
