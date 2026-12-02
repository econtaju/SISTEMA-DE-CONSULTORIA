import React, { useState } from 'react';
import {
  AlertTriangle,
  History,
  Keyboard,
  Layers,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  BscPerspectiveKey,
  Indicator,
  MindMapNode,
  MindMapVersion,
  StrategicObjective,
} from '../../types';

/* 1. New Mind Map Modal */
export const NewMindMapModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    description: string;
    purpose: string;
    template: 'blank' | 'bsc';
  }) => Promise<void>;
}> = ({ open, onClose, onCreate }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [purpose, setPurpose] = useState('');
  const [template, setTemplate] = useState<'blank' | 'bsc'>('blank');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onCreate({ name: name.trim(), description, purpose, template });
      setName('');
      setDescription('');
      setPurpose('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
            Novo Mapa Mental
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Estrutura inicial
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setTemplate('blank')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                  template === 'blank'
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="font-semibold text-xs text-slate-900 dark:text-white">
                  Mapa Livre em Branco
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Comece do zero sem restrições para brainstorming ou diagnóstico livre.
                </div>
              </button>
              <button
                type="button"
                onClick={() => setTemplate('bsc')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                  template === 'bsc'
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5 text-indigo-500" />
                  Modelo BSC (4 Perspectivas)
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Pré-estruturado em Financeira, Clientes, Processos e Aprendizado.
                </div>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Nome do mapa *
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Reestruturação Comercial 2027"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Finalidade
            </label>
            <input
              type="text"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="Ex.: Diagnóstico de gargalos operacionais, Planejamento anual..."
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Descrição
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Contexto ou notas iniciais..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{submitting ? 'Criando...' : 'Criar mapa'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* 2. Delete Branch Confirmation Modal */
export const DeleteNodesModal: React.FC<{
  open: boolean;
  selectedCount: number;
  descendantCount: number;
  onClose: () => void;
  onConfirm: (strategy: 'branch' | 'keep_children') => void;
}> = ({ open, selectedCount, descendantCount, onClose, onConfirm }) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Excluir tópico com subtópicos
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
              Você selecionou {selectedCount} tópico(s) que possuem{' '}
              <strong>{descendantCount} subtópico(s)</strong> abaixo na hierarquia. Como deseja
              prosseguir?
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => onConfirm('keep_children')}
            className="w-full p-3 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 hover:bg-indigo-50 text-left cursor-pointer"
          >
            <div className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
              Preservar filhos e reconectar ao pai
            </div>
            <div className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80 mt-0.5">
              Remove apenas o tópico selecionado e sobe seus subtópicos um nível.
            </div>
          </button>

          <button
            type="button"
            onClick={() => onConfirm('branch')}
            className="w-full p-3 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/30 hover:bg-rose-50 text-left cursor-pointer"
          >
            <div className="text-xs font-bold text-rose-800 dark:text-rose-200">
              Excluir ramificação inteira
            </div>
            <div className="text-[11px] text-rose-700/80 dark:text-rose-300/80 mt-0.5">
              Remove o tópico selecionado e todos os {descendantCount} subtópico(s) vinculados.
            </div>
          </button>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            Cancelar (Esc)
          </button>
        </div>
      </div>
    </div>
  );
};

/* 3. Transform Topics into Strategic Items Modal */
export const TransformTopicsModal: React.FC<{
  open: boolean;
  nodes: MindMapNode[];
  objectives: StrategicObjective[];
  indicators: Indicator[];
  onClose: () => void;
  onTransform: (payload: {
    targetType: 'diagnostic' | 'objective' | 'indicator' | 'goal' | 'initiative' | 'action_plan';
    perspective: BscPerspectiveKey;
    objectiveId: number | null;
    indicatorId: number | null;
  }) => Promise<void>;
}> = ({ open, nodes, objectives, indicators, onClose, onTransform }) => {
  const [targetType, setTargetType] = useState<
    'diagnostic' | 'objective' | 'indicator' | 'goal' | 'initiative' | 'action_plan'
  >('objective');
  const [perspective, setPerspective] = useState<BscPerspectiveKey>(
    (nodes[0]?.perspective as BscPerspectiveKey) || 'financeira'
  );
  const [objectiveId, setObjectiveId] = useState<number | null>(objectives[0]?.id ?? null);
  const [indicatorId, setIndicatorId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open || nodes.length === 0) return null;

  const submit = async () => {
    setBusy(true);
    try {
      await onTransform({ targetType, perspective, objectiveId, indicatorId });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Transformar {nodes.length} tópico{nodes.length > 1 ? 's' : ''} em Estratégia
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 max-h-28 overflow-y-auto">
            <div className="font-semibold text-slate-500 mb-1">Tópicos selecionados:</div>
            <ul className="space-y-1 text-slate-800 dark:text-slate-200 font-medium">
              {nodes.map((n) => (
                <li key={n.id} className="truncate">
                  • {n.label}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Destino no sistema
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'diagnostic', label: 'Diagnóstico' },
                  { id: 'objective', label: 'Objetivo BSC' },
                  { id: 'indicator', label: 'Indicador' },
                  { id: 'goal', label: 'Meta' },
                  { id: 'initiative', label: 'Iniciativa' },
                  { id: 'action_plan', label: 'Plano de ação' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTargetType(opt.id)}
                  className={`py-2 px-3 rounded-lg border font-semibold text-center cursor-pointer transition-colors ${
                    targetType === opt.id
                      ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Perspectiva BSC
              </label>
              <select
                value={perspective}
                onChange={(e) => setPerspective(e.target.value as BscPerspectiveKey)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="financeira">Financeira</option>
                <option value="clientes">Clientes e Mercado</option>
                <option value="processos">Processos Internos</option>
                <option value="aprendizado">Aprendizado e Crescimento</option>
              </select>
            </div>

            {(targetType === 'goal' ||
              targetType === 'action_plan' ||
              targetType === 'initiative' ||
              targetType === 'indicator') && (
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Objetivo BSC vinculado
                </label>
                <select
                  value={objectiveId ?? ''}
                  onChange={(e) => setObjectiveId(e.target.value ? Number(e.target.value) : null)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Nenhum</option>
                  {objectives.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {(targetType === 'goal' || targetType === 'action_plan') && (
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Indicador vinculado (opcional)
              </label>
              <select
                value={indicatorId ?? ''}
                onChange={(e) => setIndicatorId(e.target.value ? Number(e.target.value) : null)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Nenhum</option>
                {indicators.map((ind) => (
                  <option key={ind.id} value={ind.id}>
                    {ind.name} ({ind.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <p className="text-[11px] text-slate-500">
            Os tópicos originais permanecem intactos no mapa mental com vínculo permanente de
            rastreabilidade.
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={submit}
              className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              {busy ? 'Transformando...' : 'Confirmar transformação'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* 4. Version History Modal */
export const VersionHistoryModal: React.FC<{
  open: boolean;
  versions: MindMapVersion[];
  onClose: () => void;
  onSaveSnapshot: (label: string) => Promise<void>;
  onRestore: (v: MindMapVersion) => void;
}> = ({ open, versions, onClose, onSaveSnapshot, onRestore }) => {
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Histórico de Versões
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="flex gap-2">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Nome do ponto de restauração (ex.: Pré-comitê)"
              className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSaveSnapshot(label.trim() || 'Versão manual');
                  setLabel('');
                } finally {
                  setSaving(false);
                }
              }}
              className="h-9 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shrink-0 cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Salvar versão'}
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto space-y-2">
            {versions.length === 0 ? (
              <div className="py-8 text-center text-slate-500">
                Nenhuma versão salva ainda. Crie um ponto de restauração acima antes de grandes
                mudanças.
              </div>
            ) : (
              versions.map((v) => (
                <div
                  key={v.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">
                      {v.label}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {v.nodes.length} tópicos · {v.createdAt}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onRestore(v);
                      onClose();
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-900 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurar</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/* 5. Keyboard Shortcuts Modal */
export const ShortcutsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  if (!open) return null;
  const items: [string, string][] = [
    ['1 / V', 'Ferramenta Selecionar e mover elementos'],
    ['2 / H', 'Ferramenta Mão (arrastar lousa livremente para os lados)'],
    ['3 / 4 / 5', 'Criar Card (3), Texto livre (4) ou Nota adesiva (5)'],
    ['6', 'Criar Sequência de etapas com setas (ou encadear próximo passo)'],
    ['7', 'Conectar dois cards com Seta'],
    ['8 ou Ctrl+V imagem', 'Inserir foto / print na lousa (também aceita arrastar arquivo)'],
    ['9', 'Mapa Mental: criar ramo filho ou nova raiz'],
    ['S', 'Formas geométricas (Retângulo, Círculo, Losango, Triângulo · lados iguais ou personalizado)'],
    ['T', 'Mini-planilha de cálculo (tabela com fórmulas, soma, divisão, multiplicação e %)'],
    ['C', 'Card de cálculo conectável por setas (simulações e cenários)'],
    ['L', 'Caneta Laser ao vivo (apontar, riscar e circular sem alterar a lousa)'],
    ['Tab', 'Criar tópico filho (Mapa Mental) ou próxima etapa com seta (Card)'],
    ['Enter (selecionado)', 'Criar irmão (Mapa Mental) ou editar Card da lousa'],
    ['F2 ou Duplo clique', 'Editar texto e descrição diretamente no card'],
    ['Delete / Backspace', 'Excluir elemento(s) ou seta selecionada'],
    ['Ctrl/Cmd + Z / Shift+Z', 'Desfazer / Refazer alteração'],
    ['Ctrl/Cmd + C / V / D', 'Copiar, colar ou duplicar elementos selecionados'],
    ['F', 'Alternar modo Tela Cheia'],
    ['Esc', 'Cancelar ferramenta ativa ou limpar seleção'],
  ];

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#14141A] border border-slate-200 dark:border-white/10 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#C99D2E]" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Atalhos da Lousa e Mapa Mental
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 grid grid-cols-1 gap-2 max-h-[70vh] overflow-y-auto text-xs">
          {items.map(([keys, desc]) => (
            <div
              key={keys}
              className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800/80 last:border-0"
            >
              <span className="text-slate-700 dark:text-slate-300">{desc}</span>
              <kbd className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                {keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
