import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ClientPortalPayload, UserProfile } from '../types';
import { apiFetch } from '../services/api';
import { ClientPortalView } from '../components/portal/ClientPortalView';

interface ClientPortalShellProps {
  user: UserProfile;
  onLogout: () => void;
}

export const ClientPortalShell: React.FC<ClientPortalShellProps> = ({
  user,
  onLogout,
}) => {
  const now = new Date();
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [payload, setPayload] = useState<ClientPortalPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadPortal = useCallback(async (targetYear: number, targetMonth: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<ClientPortalPayload>(
        `/api/portal/dashboard?year=${targetYear}&month=${targetMonth}`
      );
      setPayload(data);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar o seu painel de resultados.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPortal(year, month);
  }, [year, month, loadPortal]);

  if (!payload && loading) {
    return (
      <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center p-6">
        <div className="max-w-5xl w-full space-y-5">
          <div className="h-12 w-56 rounded-lg bg-slate-200/80 animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="h-36 rounded-xl bg-white border border-slate-200 animate-pulse" />
            <div className="h-36 rounded-xl bg-white border border-slate-200 animate-pulse" />
            <div className="h-36 rounded-xl bg-white border border-slate-200 animate-pulse" />
          </div>
          <div className="h-64 rounded-xl bg-white border border-slate-200 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!payload && error) {
    return (
      <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl bg-white border border-slate-200 p-7 text-center">
          <h1 className="font-display text-lg font-bold text-slate-900">
            Não foi possível abrir o painel
          </h1>
          <p className="mt-2 text-sm text-slate-600">{error}</p>
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadPortal(year, month)}
              className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tentar novamente</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="h-9 px-4 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              Sair
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!payload) return null;

  return (
    <ClientPortalView
      payload={payload}
      userName={user.name}
      loading={loading}
      onChangePeriod={(nextYear, nextMonth) => {
        setYear(nextYear);
        setMonth(nextMonth);
      }}
      onLogout={onLogout}
    />
  );
};
