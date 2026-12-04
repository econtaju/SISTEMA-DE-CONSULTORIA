import React, { useCallback, useEffect, useState } from 'react';
import { Trash2, UserPlus, Users } from 'lucide-react';
import { apiFetch } from '../services/api';
import type { CompanyResponsible } from '../types';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

const COLORS = [
  '#F59E0B',
  '#10B981',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#EF4444',
  '#06B6D4',
  '#6366F1',
];

interface CompanyResponsiblesModalProps {
  open: boolean;
  companyId: number;
  companyName: string;
  onClose: () => void;
}

export const CompanyResponsiblesModal: React.FC<CompanyResponsiblesModalProps> = ({
  open,
  companyId,
  companyName,
  onClose,
}) => {
  const { notify } = useToast();
  const [items, setItems] = useState<CompanyResponsible[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    roleTitle: '',
    department: '',
    email: '',
    avatarColor: COLORS[0],
  });

  const load = useCallback(async () => {
    if (!open || !companyId) return;
    setLoading(true);
    try {
      const list = await apiFetch<CompanyResponsible[]>(
        `/api/companies/${companyId}/responsibles`
      );
      setItems(list);
    } catch {
      notify('Erro ao carregar responsáveis da empresa.', 'error');
    } finally {
      setLoading(false);
    }
  }, [open, companyId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.name.trim().length < 2) {
      notify('Informe o nome do responsável.', 'error');
      return;
    }
    setSaving(true);
    try {
      const created = await apiFetch<CompanyResponsible>(
        `/api/companies/${companyId}/responsibles`,
        {
          method: 'POST',
          body: JSON.stringify(form),
        }
      );
      setItems((prev) => [...prev, created]);
      setForm({ name: '', roleTitle: '', department: '', email: '', avatarColor: COLORS[0] });
      window.dispatchEvent(new CustomEvent('bph:responsibles-updated'));
      notify(`Responsável "${created.name}" adicionado!`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao cadastrar responsável.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: CompanyResponsible) => {
    try {
      await apiFetch(`/api/companies/${companyId}/responsibles/${item.id}`, {
        method: 'DELETE',
      });
      setItems((prev) => prev.filter((r) => r.id !== item.id));
      window.dispatchEvent(new CustomEvent('bph:responsibles-updated'));
      notify(`Responsável "${item.name}" removido.`);
    } catch {
      notify('Erro ao remover responsável.', 'error');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Responsáveis — ${companyName}`}
      size="lg"
    >
      <div className="space-y-5">
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3"
        >
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <UserPlus className="w-4 h-4 text-amber-500" />
            Cadastrar novo responsável para Objetivos, KRs e Atividades
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Nome completo *"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <input
              type="text"
              value={form.roleTitle}
              onChange={(e) => setForm((f) => ({ ...f, roleTitle: e.target.value }))}
              placeholder="Cargo / Função (ex.: Diretor Financeiro)"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <input
              type="text"
              value={form.department}
              onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}
              placeholder="Área / Departamento"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              placeholder="E-mail (opcional)"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, avatarColor: c }))}
                  className={`w-5 h-5 rounded-full transition-transform cursor-pointer ${
                    form.avatarColor === c ? 'scale-125 ring-2 ring-offset-1 ring-amber-500' : ''
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={`Cor ${c}`}
                />
              ))}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Adicionar responsável'}
            </button>
          </div>
        </form>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            Cadastrados ({items.length})
          </div>
          {loading ? (
            <div className="text-xs text-slate-400 py-4 text-center">Carregando...</div>
          ) : items.length === 0 ? (
            <div className="text-xs text-slate-400 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              Nenhum responsável cadastrado nesta empresa ainda.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {items.map((r) => (
                <div
                  key={r.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-slate-900"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-slate-950 shrink-0"
                      style={{ backgroundColor: r.avatarColor || '#F59E0B' }}
                    >
                      {r.name.charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {r.name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {[r.roleTitle, r.department, r.email].filter(Boolean).join(' · ') ||
                          'Sem detalhes adicionais'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(r)}
                    title="Remover responsável"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
