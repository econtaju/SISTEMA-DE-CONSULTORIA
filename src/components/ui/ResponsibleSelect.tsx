import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { apiFetch } from '../../services/api';
import type { CompanyResponsible } from '../../types';
import { SearchableSelect, type SelectOption } from './SearchableSelect';
import { Modal } from './Modal';
import { useToast } from './Toast';

const RESPONSIBLE_COLORS = [
  '#F59E0B',
  '#10B981',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#EF4444',
  '#06B6D4',
  '#6366F1',
];

interface ResponsibleSelectProps {
  companyId: number;
  responsibleId: number | null;
  ownerName: string;
  onChange: (next: { responsibleId: number | null; ownerName: string }) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  responsibles?: CompanyResponsible[];
  onResponsibleCreated?: (created: CompanyResponsible) => void;
}

export const ResponsibleSelect: React.FC<ResponsibleSelectProps> = ({
  companyId,
  responsibleId,
  ownerName,
  onChange,
  label = 'Responsável',
  placeholder = 'Selecionar responsável...',
  disabled = false,
  className = '',
  responsibles: externalResponsibles,
  onResponsibleCreated,
}) => {
  const { notify } = useToast();
  const [localResponsibles, setLocalResponsibles] = useState<CompanyResponsible[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    roleTitle: '',
    department: '',
    email: '',
    avatarColor: RESPONSIBLE_COLORS[0],
  });

  const loadResponsibles = useCallback(async () => {
    if (!companyId || externalResponsibles) return;
    try {
      const list = await apiFetch<CompanyResponsible[]>(
        `/api/companies/${companyId}/responsibles`
      );
      setLocalResponsibles(list);
    } catch {
      // silent fallback
    }
  }, [companyId, externalResponsibles]);

  useEffect(() => {
    loadResponsibles();
  }, [loadResponsibles]);

  useEffect(() => {
    const handler = () => {
      loadResponsibles();
    };
    window.addEventListener('bph:responsibles-updated', handler);
    return () => window.removeEventListener('bph:responsibles-updated', handler);
  }, [loadResponsibles]);

  const responsibles = externalResponsibles ?? localResponsibles;

  const options: SelectOption[] = useMemo(() => {
    const active = responsibles.filter((r) => r.isActive);
    const list = active.map((r) => ({
      value: String(r.id),
      label: r.name,
      description: [r.roleTitle, r.department].filter(Boolean).join(' · ') || undefined,
      icon: (
        <span
          className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold text-slate-950 shrink-0"
          style={{ backgroundColor: r.avatarColor || '#F59E0B' }}
        >
          {r.name.trim().charAt(0).toUpperCase()}
        </span>
      ),
    }));

    // Keep legacy ownerName visible if not linked to a registered responsible
    if (!responsibleId && ownerName.trim()) {
      const match = active.find(
        (r) => r.name.trim().toLowerCase() === ownerName.trim().toLowerCase()
      );
      if (!match) {
        list.unshift({
          value: `legacy:${ownerName.trim()}`,
          label: ownerName.trim(),
          description: 'Registro legado (sem vínculo)',
          icon: (
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-300 dark:bg-slate-700 text-[10px] font-bold text-slate-800 dark:text-slate-200 shrink-0">
              {ownerName.trim().charAt(0).toUpperCase()}
            </span>
          ),
        });
      }
    }

    return list;
  }, [responsibles, responsibleId, ownerName]);

  const currentValue = useMemo(() => {
    if (responsibleId) return String(responsibleId);
    if (ownerName.trim()) {
      const match = responsibles.find(
        (r) => r.isActive && r.name.trim().toLowerCase() === ownerName.trim().toLowerCase()
      );
      if (match) return String(match.id);
      return `legacy:${ownerName.trim()}`;
    }
    return '';
  }, [responsibleId, ownerName, responsibles]);

  const handleSelectChange = (val: string) => {
    if (!val) {
      onChange({ responsibleId: null, ownerName: '' });
      return;
    }
    if (val.startsWith('legacy:')) {
      onChange({ responsibleId: null, ownerName: val.slice('legacy:'.length) });
      return;
    }
    const found = responsibles.find((r) => String(r.id) === val);
    if (found) {
      onChange({ responsibleId: found.id, ownerName: found.name });
    }
  };

  const handleCreateResponsible = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.name.trim().length < 2) {
      notify('Informe o nome completo do responsável.', 'error');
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
      if (!externalResponsibles) {
        setLocalResponsibles((prev) => [...prev, created]);
      }
      onResponsibleCreated?.(created);
      window.dispatchEvent(new CustomEvent('bph:responsibles-updated'));
      onChange({ responsibleId: created.id, ownerName: created.name });
      setCreateOpen(false);
      setForm({
        name: '',
        roleTitle: '',
        department: '',
        email: '',
        avatarColor: RESPONSIBLE_COLORS[0],
      });
      notify(`Responsável "${created.name}" cadastrado e selecionado!`);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao cadastrar responsável.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={className}>
      <SearchableSelect
        multiple={false}
        label={label}
        value={currentValue}
        onChange={handleSelectChange}
        options={options}
        placeholder={placeholder}
        searchPlaceholder="Buscar responsável por nome ou área..."
        emptyText="Nenhum responsável cadastrado nesta empresa."
        clearable
        disabled={disabled}
        footerAction={{
          label: '+ Novo responsável nesta empresa',
          onClick: () => setCreateOpen(true),
        }}
      />

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Cadastrar responsável da empresa"
        size="md"
      >
        <form onSubmit={handleCreateResponsible} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nome completo *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Ex: Ana Paula Silva"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Cargo / Função
              </label>
              <input
                type="text"
                value={form.roleTitle}
                onChange={(e) => setForm((f) => ({ ...f, roleTitle: e.target.value }))}
                placeholder="Ex: Gerente Comercial"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Área / Departamento
              </label>
              <input
                type="text"
                value={form.department}
                onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}
                placeholder="Ex: Comercial"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                E-mail (opcional)
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="ana@empresa.com.br"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Cor de identificação
              </label>
              <div className="flex flex-wrap gap-2">
                {RESPONSIBLE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, avatarColor: c }))}
                    className={`w-7 h-7 rounded-full transition-transform ${
                      form.avatarColor === c ? 'scale-110 ring-2 ring-offset-2 ring-amber-500' : ''
                    }`}
                    style={{ backgroundColor: c }}
                    aria-label={`Cor ${c}`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <UserPlus className="w-4 h-4" />
              {saving ? 'Salvando...' : 'Salvar responsável'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
