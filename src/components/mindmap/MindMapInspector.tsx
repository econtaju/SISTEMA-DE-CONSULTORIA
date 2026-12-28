import React, { useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowRight,
  Bold,
  Calculator,
  Database,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Focus,
  Frame,
  GitBranch,
  Grid3X3,
  ImagePlus,
  LayoutGrid,
  Link2,
  Lock,
  Magnet,
  Palette,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Shapes,
  Sliders,
  Sparkles,
  Table2,
  Trash2,
  Unlock,
  Upload,
  Workflow,
  X,
} from 'lucide-react';
import type {
  BscPerspectiveKey,
  CalcCardOperation,
  CalcFormat,
  CompanyIndicatorSnapshot,
  GeometricShapeType,
  MindMapEdge,
  MindMapEdgeStyle,
  MindMapLayerOrder,
  MindMapLayoutType,
  MindMapNode,
  MindMapNodeClassification,
  MindMapNodeShape,
} from '../../types';
import {
  EDGE_STYLE_OPTIONS,
  GEOMETRIC_SHAPE_OPTIONS,
  WHITEBOARD_FONT_PRESETS,
  WHITEBOARD_FONT_SIZES,
  computeResizedDimensions,
  isFrameNode,
  type CanvasGridStyle,
} from '../../utils/whiteboardEngine';
import {
  SHEET_TEMPLATES,
  createSheetTemplateData,
  formatCalcValue,
  indicatorUnitToCalcFormat,
  mutateSheetStructure,
} from '../../utils/calcEngine';
import {
  ensureImageData,
  removeAnnotation,
  resetImageAdjustments,
  rotateImageData,
} from '../../utils/imageAnnotationEngine';
import { processImageFileForCanvas } from '../../utils/imageUploadHelper';

interface MindMapInspectorProps {
  selectedNodes: MindMapNode[];
  selectedEdge: MindMapEdge | null;
  gridStyle: CanvasGridStyle;
  snapToGrid: boolean;
  layoutMode: 'auto' | 'free';
  layoutType: MindMapLayoutType;
  searchQuery: string;
  indicatorSnapshots?: CompanyIndicatorSnapshot[];
  allCalcCards?: { id: string; code: string; label: string }[];
  allImageNodes?: { id: string; refCode: string; label: string }[];
  lockedFrames?: { id: string; label: string }[];
  onChangeGridStyle: (style: CanvasGridStyle) => void;
  onToggleSnapToGrid: () => void;
  onToggleAutoLayout: () => void;
  onApplyLayout: (layout: MindMapLayoutType) => void;
  onSearchChange: (q: string) => void;
  onQuickInsert: (kind: 'sequence' | 'frame' | 'mindmap_root' | 'photo' | 'sheet' | 'calc_card') => void;
  onUpdateNode: (id: string, patch: Partial<MindMapNode>, applyToBranchColor?: boolean) => void;
  onToggleNodeLock?: (id: string) => void;
  onAddSequenceNext: (id: string) => void;
  onFocusNode?: (id: string) => void;
  onCreateImageReferenceCard?: (imageNodeId: string) => void;
  onConnectImageReference?: (nodeId: string, imageNodeId: string) => void;
  onUpdateEdge: (id: string, patch: Partial<MindMapEdge>) => void;
  onApplyEdgeStyleToAll?: (style: MindMapEdgeStyle) => void;
  onDeleteEdge: (id: string) => void;
  onOpenTransform: () => void;
  onClose: () => void;
}

const ACCENT_COLORS = [
  '#C99D2E',
  '#0F172A',
  '#6366F1',
  '#06B6D4',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#8B5CF6',
  '#64748B',
];

const BG_COLORS = [
  { value: '', label: 'Padrão do tema' },
  { value: 'transparent', label: 'Transparente' },
  { value: '#FFFFFF', label: 'Branco' },
  { value: '#F8F7F3', label: 'Papel quente' },
  { value: '#FEF9C3', label: 'Amarelo nota' },
  { value: '#EEF2FF', label: 'Azul suave' },
  { value: '#ECFDF5', label: 'Verde suave' },
  { value: '#FEF2F2', label: 'Vermelho suave' },
  { value: '#14141A', label: 'Obsidian escuro' },
  { value: '#1E1B4B', label: 'Índigo escuro' },
];

const TEXT_COLORS = [
  { value: '', label: 'Automático' },
  { value: '#0F172A', label: 'Preto' },
  { value: '#FFFFFF', label: 'Branco' },
  { value: '#F0D078', label: 'Ouro' },
  { value: '#422006', label: 'Marrom nota' },
  { value: '#DC2626', label: 'Vermelho' },
  { value: '#059669', label: 'Verde' },
];

const EMOJIS = ['', '🎯', '💡', '⚠️', '🚀', '📊', '💰', '⚙️', '👥', '✅', '🔥', '📌'];

const LAYOUT_OPTIONS: { id: MindMapLayoutType; label: string }[] = [
  { id: 'bilateral', label: 'Bilateral' },
  { id: 'right', label: 'Direita' },
  { id: 'left', label: 'Esquerda' },
  { id: 'radial', label: 'Radial' },
  { id: 'org', label: 'Organograma' },
  { id: 'tree', label: 'Árvore' },
  { id: 'free', label: 'Livre' },
];

const CLASSIFICATIONS: { value: MindMapNodeClassification | ''; label: string }[] = [
  { value: '', label: 'Sem classificação (Livre)' },
  { value: 'informacao_livre', label: 'Informação livre' },
  { value: 'ideia', label: 'Ideia / Brainstorming' },
  { value: 'problema', label: 'Problema' },
  { value: 'causa', label: 'Causa raiz' },
  { value: 'consequencia', label: 'Consequência' },
  { value: 'oportunidade', label: 'Oportunidade' },
  { value: 'solucao', label: 'Solução' },
  { value: 'objetivo_estrategico', label: 'Objetivo estratégico' },
  { value: 'indicador', label: 'Indicador' },
  { value: 'meta', label: 'Meta' },
  { value: 'iniciativa', label: 'Iniciativa' },
  { value: 'acao', label: 'Ação' },
];

export const MindMapInspector: React.FC<MindMapInspectorProps> = ({
  selectedNodes,
  selectedEdge,
  gridStyle,
  snapToGrid,
  layoutMode,
  layoutType,
  searchQuery,
  indicatorSnapshots = [],
  allCalcCards = [],
  allImageNodes = [],
  lockedFrames = [],
  onChangeGridStyle,
  onToggleSnapToGrid,
  onToggleAutoLayout,
  onApplyLayout,
  onSearchChange,
  onQuickInsert,
  onUpdateNode,
  onToggleNodeLock,
  onAddSequenceNext,
  onFocusNode,
  onCreateImageReferenceCard,
  onConnectImageReference,
  onUpdateEdge,
  onApplyEdgeStyleToAll,
  onDeleteEdge,
  onOpenTransform,
  onClose,
}) => {
  const [tab, setTab] = useState<'style' | 'details' | 'strategy'>('style');
  const [newTag, setNewTag] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [inheritBranch, setInheritBranch] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [indSearch, setIndSearch] = useState('');
  const cardPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const node = selectedNodes.length === 1 ? selectedNodes[0] : null;

  const handleCardPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !node) return;
    setPhotoError(null);
    try {
      const processed = await processImageFileForCanvas(file);
      onUpdateNode(node.id, { imageUrl: processed.dataUrl });
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Erro ao carregar foto.');
    }
  };

  return (
    <aside
      aria-label="Painel lateral de edição da lousa e mapa mental"
      data-testid="mindmap-side-panel"
      className="w-80 sm:w-[336px] shrink-0 h-full bg-white dark:bg-[#0D0D11] border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden z-20"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h3 className="text-xs font-bold text-slate-900 dark:text-white truncate">
            {selectedEdge
              ? 'Seta / Conexão'
              : selectedNodes.length > 1
              ? `${selectedNodes.length} elementos selecionados`
              : node
              ? 'Editar elemento'
              : 'Lousa & Mapa Mental'}
          </h3>
          {node && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {node.label}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar painel lateral"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* EDGE / ARROW INSPECTOR */}
      {selectedEdge && !node && (
        <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Rótulo da seta
            </label>
            <input
              type="text"
              value={selectedEdge.label || ''}
              onChange={(e) => onUpdateEdge(selectedEdge.id, { label: e.target.value })}
              placeholder="Ex.: Sim, Não, Gera, Impacta, Próximo passo..."
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {(
                [
                  { label: 'Sim', color: '#10B981' },
                  { label: 'Não', color: '#F43F5E' },
                  { label: 'Aprovado', color: '#10B981' },
                  { label: 'Revisar', color: '#F59E0B' },
                  { label: 'Próximo', color: '#C99D2E' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    onUpdateEdge(selectedEdge.id, {
                      label: preset.label,
                      color: preset.color,
                    })
                  }
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                    selectedEdge.label === preset.label
                      ? 'bg-[#C99D2E] text-slate-950 border-[#C99D2E]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#C99D2E]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              {selectedEdge.label && (
                <button
                  type="button"
                  onClick={() => onUpdateEdge(selectedEdge.id, { label: '' })}
                  className="px-2 py-0.5 rounded-md text-[11px] text-slate-500 hover:text-rose-500 cursor-pointer"
                >
                  Limpar
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Pontas de seta
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'end', label: 'Seta →', arrowStart: false, arrowEnd: true },
                  { id: 'both', label: 'Dupla ↔', arrowStart: true, arrowEnd: true },
                  { id: 'none', label: 'Linha —', arrowStart: false, arrowEnd: false },
                ] as const
              ).map((opt) => {
                const isActive =
                  Boolean(selectedEdge.arrowStart) === opt.arrowStart &&
                  (selectedEdge.arrowEnd ?? true) === opt.arrowEnd;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onUpdateEdge(selectedEdge.id, {
                        arrowStart: opt.arrowStart,
                        arrowEnd: opt.arrowEnd,
                      })
                    }
                    className={`py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                      isActive
                        ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Traçado linear da seta
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {EDGE_STYLE_OPTIONS.map((st) => {
                const isSelectedStyle = (selectedEdge.edgeStyle || 'bezier') === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    data-inspector-edge-style={st.id}
                    title={st.description}
                    onClick={() => onUpdateEdge(selectedEdge.id, { edgeStyle: st.id })}
                    className={`py-2 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                      isSelectedStyle
                        ? 'border-[#C99D2E] bg-[#C99D2E]/12 text-[#9A7214] dark:text-[#F0D078]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#C99D2E]/60'
                    }`}
                  >
                    <svg viewBox="0 0 28 14" className="w-6 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      {st.id === 'straight' && <path d="M2 11 L24 3" />}
                      {st.id === 'bezier' && <path d="M2 11 C 10 11, 16 3, 24 3" />}
                      {st.id === 'step' && <path d="M2 11 L10 11 Q13 11 13 8 L13 6 Q13 3 16 3 L24 3" />}
                      {st.id === 'zigzag' && <path d="M2 11 L13 11 L13 3 L24 3" />}
                      <path d="M21 1 L25 3 L22 6" strokeWidth="1.6" />
                    </svg>
                    <span>{st.label}</span>
                  </button>
                );
              })}
            </div>
            {onApplyEdgeStyleToAll && (
              <button
                type="button"
                data-testid="inspector-apply-edge-style-all"
                onClick={() => onApplyEdgeStyleToAll(selectedEdge.edgeStyle || 'bezier')}
                className="mt-2 w-full py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C99D2E] text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#9A7214] dark:hover:text-[#F0D078] cursor-pointer transition-colors"
              >
                Aplicar este traçado a todas as setas do mapa
              </button>
            )}
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Estilo do traço
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'solid', label: 'Contínua', dashed: false, dotted: false },
                  { id: 'dashed', label: 'Tracejada', dashed: true, dotted: false },
                  { id: 'dotted', label: 'Pontilhada', dashed: false, dotted: true },
                ] as const
              ).map((st) => {
                const active =
                  Boolean(selectedEdge.dashed) === st.dashed &&
                  Boolean(selectedEdge.dotted) === st.dotted;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() =>
                      onUpdateEdge(selectedEdge.id, { dashed: st.dashed, dotted: st.dotted })
                    }
                    className={`py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Cor da seta
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ACCENT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Cor ${c}`}
                  onClick={() => onUpdateEdge(selectedEdge.id, { color: c })}
                  className={`w-6 h-6 rounded-md border-2 cursor-pointer ${
                    selectedEdge.color === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Espessura ({selectedEdge.strokeWidth || 2}px)
            </label>
            <div className="flex gap-1.5">
              {[1.5, 2, 3, 4].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => onUpdateEdge(selectedEdge.id, { strokeWidth: w })}
                  className={`flex-1 py-1.5 rounded-lg border text-xs cursor-pointer ${
                    (selectedEdge.strokeWidth || 2) === w
                      ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 font-semibold text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {w}px
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onDeleteEdge(selectedEdge.id)}
            className="w-full py-2 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remover seta</span>
          </button>
        </div>
      )}

      {/* MULTI-SELECTION PANEL */}
      {selectedNodes.length > 1 && (
        <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            <strong>{selectedNodes.length} elementos</strong> selecionados. Aplique estilo em lote ou transforme em itens do planejamento.
          </p>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Cor da borda em lote
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ACCENT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Cor em lote ${c}`}
                  onClick={() => selectedNodes.forEach((n) => onUpdateNode(n.id, { color: c }))}
                  className="w-6 h-6 rounded-md cursor-pointer hover:scale-110 transition-transform"
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Modelo de fonte em lote
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {WHITEBOARD_FONT_PRESETS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => selectedNodes.forEach((n) => onUpdateNode(n.id, { fontFamily: f.id }))}
                  style={{ fontFamily: f.cssFamily }}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {f.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Perspectiva BSC em lote
            </label>
            <select
              defaultValue=""
              onChange={(e) => {
                const v = (e.target.value || null) as BscPerspectiveKey | null;
                selectedNodes.forEach((n) => onUpdateNode(n.id, { perspective: v }));
              }}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">Selecionar perspectiva...</option>
              <option value="financeira">Financeira</option>
              <option value="clientes">Clientes e Mercado</option>
              <option value="processos">Processos Internos</option>
              <option value="aprendizado">Aprendizado e Crescimento</option>
            </select>
          </div>

          <button
            type="button"
            onClick={onOpenTransform}
            className="w-full py-2.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Transformar {selectedNodes.length} itens em...</span>
          </button>
        </div>
      )}

      {/* CANVAS / WHITEBOARD STUDIO CONTROLS (WHEN NOTHING SELECTED) */}
      {selectedNodes.length === 0 && !selectedEdge && (
        <div className="p-4 space-y-5 overflow-y-auto flex-1 text-xs">
          {/* Quick Search */}
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Buscar na lousa ou mapa
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Filtrar cards, tópicos ou tags..."
                className="w-full h-9 pl-8 pr-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => onSearchChange('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Grid & Alignment */}
          <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Grid3X3 className="w-3.5 h-3.5 text-indigo-500" />
              <span>Grade & Alinhamento</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'lines', label: 'Grade' },
                  { id: 'dots', label: 'Pontos' },
                  { id: 'none', label: 'Liso' },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onChangeGridStyle(g.id)}
                  className={`py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                    gridStyle === g.id
                      ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onToggleSnapToGrid}
              className={`w-full px-3 py-2 rounded-lg border flex items-center justify-between cursor-pointer ${
                snapToGrid
                  ? 'border-indigo-500/80 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <Magnet className="w-3.5 h-3.5" />
                Alinhar à grade (20px)
              </span>
              <span className="font-bold">{snapToGrid ? 'Ativo' : 'Livre'}</span>
            </button>
          </div>

          {/* Quick Insert Blocks */}
          <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-700 dark:text-slate-200">
              Inserir blocos rápidos
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onQuickInsert('sheet')}
                className="p-2.5 rounded-lg border border-amber-300/70 dark:border-[#C99D2E]/40 bg-amber-50/40 dark:bg-[#C99D2E]/5 hover:border-[#C99D2E] text-left space-y-1 cursor-pointer transition-colors"
              >
                <Table2 className="w-4 h-4 text-[#C99D2E]" />
                <div className="font-semibold text-slate-800 dark:text-slate-100">Mini-planilha</div>
                <div className="text-[10px] text-slate-500">Tabela com fórmulas (T)</div>
              </button>
              <button
                type="button"
                onClick={() => onQuickInsert('calc_card')}
                className="p-2.5 rounded-lg border border-amber-300/70 dark:border-[#C99D2E]/40 bg-amber-50/40 dark:bg-[#C99D2E]/5 hover:border-[#C99D2E] text-left space-y-1 cursor-pointer transition-colors"
              >
                <Calculator className="w-4 h-4 text-[#C99D2E]" />
                <div className="font-semibold text-slate-800 dark:text-slate-100">Card de Cálculo</div>
                <div className="text-[10px] text-slate-500">Números com setas (C)</div>
              </button>
              <button
                type="button"
                onClick={() => onQuickInsert('sequence')}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-left space-y-1 cursor-pointer transition-colors"
              >
                <Workflow className="w-4 h-4 text-indigo-500" />
                <div className="font-semibold text-slate-800 dark:text-slate-100">Sequência</div>
                <div className="text-[10px] text-slate-500">3 etapas com setas</div>
              </button>
              <button
                type="button"
                onClick={() => onQuickInsert('frame')}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-left space-y-1 cursor-pointer transition-colors"
              >
                <Frame className="w-4 h-4 text-indigo-500" />
                <div className="font-semibold text-slate-800 dark:text-slate-100">Quadro / Seção</div>
                <div className="text-[10px] text-slate-500">Área para agrupar</div>
              </button>
              <button
                type="button"
                onClick={() => onQuickInsert('photo')}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-left space-y-1 cursor-pointer transition-colors"
              >
                <ImagePlus className="w-4 h-4 text-indigo-500" />
                <div className="font-semibold text-slate-800 dark:text-slate-100">Inserir foto</div>
                <div className="text-[10px] text-slate-500">Upload ou Ctrl+V</div>
              </button>
              <button
                type="button"
                onClick={() => onQuickInsert('mindmap_root')}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-left space-y-1 cursor-pointer transition-colors"
              >
                <GitBranch className="w-4 h-4 text-indigo-500" />
                <div className="font-semibold text-slate-800 dark:text-slate-100">Mapa Mental</div>
                <div className="text-[10px] text-slate-500">Novo núcleo ao lado</div>
              </button>
            </div>
          </div>

          {/* Locked Sections / Frames Manager (always unlockable from Inspector!) */}
          {lockedFrames.length > 0 && onToggleNodeLock && (
            <div
              data-testid="inspector-locked-frames"
              className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800"
            >
              <div className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#C99D2E]" />
                <span>Seções trancadas ({lockedFrames.length})</span>
              </div>
              <div className="space-y-1.5">
                {lockedFrames.map((fr) => (
                  <div
                    key={fr.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[#C99D2E]/35 bg-[#C99D2E]/8"
                  >
                    <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                      {fr.label}
                    </span>
                    <button
                      type="button"
                      data-inspector-unlock-frame={fr.id}
                      onClick={() => onToggleNodeLock(fr.id)}
                      className="shrink-0 px-2 py-0.5 rounded bg-[#C99D2E] hover:bg-[#b58b25] text-[#0D0D11] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Unlock className="w-3 h-3" />
                      <span>Destrancar</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Mind Map Layout Controls (Preserves Whiteboard Cards!) */}
          <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <LayoutGrid className="w-3.5 h-3.5 text-indigo-500" />
                Organizar Mapa Mental
              </span>
              <button
                type="button"
                onClick={onToggleAutoLayout}
                className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                  layoutMode === 'auto'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {layoutMode === 'auto' ? 'Auto' : 'Livre'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Reorganiza apenas as ramificações do Mapa Mental sem mover seus cards livres da lousa.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {LAYOUT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onApplyLayout(opt.id)}
                  className={`py-1.5 px-2.5 rounded-lg border text-left text-[11px] font-medium cursor-pointer ${
                    layoutType === opt.id
                      ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SINGLE ELEMENT EDITOR */}
      {node && (
        <>
          <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 px-2 pt-1.5 gap-1 shrink-0">
            {(
              [
                { id: 'style', label: 'Estilo', icon: Palette },
                { id: 'details', label: 'Conteúdo', icon: Sliders },
                { id: 'strategy', label: 'Estratégia', icon: Sparkles },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-inspector-tab={t.id}
                  onClick={() => setTab(t.id)}
                  className={`py-2 text-xs font-semibold border-b-2 flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    tab === t.id
                      ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {tab === 'style' && (
              <>
                {/* Frame / Section Lock & Background Layer Controls */}
                {isFrameNode(node) && (
                  <div
                    data-testid="inspector-frame-controls"
                    className="space-y-2.5 pb-3 border-b border-slate-200 dark:border-slate-800"
                  >
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Frame className="w-3.5 h-3.5 text-[#C99D2E]" />
                        <span>Seção / Quadro — Camada & Trava</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      data-testid="inspector-frame-lock"
                      onClick={() =>
                        onToggleNodeLock
                          ? onToggleNodeLock(node.id)
                          : onUpdateNode(node.id, {
                              locked: !node.locked,
                              ...(node.locked ? {} : { layerOrder: 'back' }),
                            })
                      }
                      className={`w-full py-2 px-3 rounded-lg border text-left flex items-center gap-2 cursor-pointer transition-colors ${
                        node.locked
                          ? 'border-[#C99D2E] bg-[#C99D2E]/12 text-[#9A7214] dark:text-[#F0D078]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#C99D2E]'
                      }`}
                    >
                      {node.locked ? (
                        <Unlock className="w-4 h-4 shrink-0" />
                      ) : (
                        <Lock className="w-4 h-4 shrink-0 text-[#C99D2E]" />
                      )}
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold">
                          {node.locked
                            ? 'Seção trancada (clique para destrancar)'
                            : 'Enviar para o fundo e trancar seção'}
                        </div>
                        <div className="text-[10px] opacity-75 leading-tight mt-0.5">
                          Cliques fora dos cards não ativam esta seção; use o cadeado para destrancar.
                        </div>
                      </div>
                    </button>

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                        Ordem da camada
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'back', label: 'Para trás' },
                            { id: 'normal', label: 'Padrão' },
                            { id: 'front', label: 'Frente' },
                          ] as { id: MindMapLayerOrder; label: string }[]
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            data-inspector-layer={opt.id}
                            onClick={() => onUpdateNode(node.id, { layerOrder: opt.id })}
                            className={`py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                              (node.layerOrder || 'back') === opt.id
                                ? 'border-[#C99D2E] bg-[#C99D2E]/12 text-[#9A7214] dark:text-[#F0D078]'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Image Studio: Edit, Annotate & Reference Controls */}
                {node.elementKind === 'image' && (() => {
                  const imgData = ensureImageData(node);
                  const textAndPinAnns = (imgData.annotations || []).filter(
                    (a) => a.kind === 'text' || a.kind === 'pin'
                  );
                  const strokeCount = (imgData.annotations || []).filter(
                    (a) => a.kind === 'stroke'
                  ).length;

                  return (
                    <div
                      data-testid="inspector-image-studio"
                      className="space-y-3 pb-3 border-b border-slate-200 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between">
                        <label className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                          <ImagePlus className="w-3.5 h-3.5 text-[#C99D2E]" />
                          <span>Estúdio da Imagem</span>
                        </label>
                        <span className="px-1.5 py-0.5 rounded bg-[#C99D2E]/15 text-[10px] font-mono font-bold text-[#9A7214] dark:text-[#F0D078]">
                          {imgData.refCode}
                        </span>
                      </div>

                      {/* Reference code & source note */}
                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                            Código ref.
                          </label>
                          <input
                            type="text"
                            data-testid="inspector-image-refcode"
                            value={imgData.refCode}
                            onChange={(e) =>
                              onUpdateNode(node.id, {
                                imageData: { ...imgData, refCode: e.target.value.toUpperCase().slice(0, 14) },
                              })
                            }
                            placeholder="IMG-1"
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] font-bold"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                            Fonte / legenda
                          </label>
                          <input
                            type="text"
                            data-testid="inspector-image-source"
                            value={imgData.sourceNote || ''}
                            onChange={(e) =>
                              onUpdateNode(node.id, {
                                imageData: { ...imgData, sourceNote: e.target.value },
                              })
                            }
                            placeholder="Ex.: Print DRE Out/2026"
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                          />
                        </div>
                      </div>

                      {/* Transform actions */}
                      <div className="grid grid-cols-4 gap-1">
                        <button
                          type="button"
                          data-inspector-image="rotate"
                          onClick={() =>
                            onUpdateNode(node.id, { imageData: rotateImageData(imgData, 90) })
                          }
                          title="Girar 90°"
                          className="py-1.5 px-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C99D2E] flex flex-col items-center gap-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                          <span>Girar</span>
                        </button>
                        <button
                          type="button"
                          data-inspector-image="flip-x"
                          onClick={() =>
                            onUpdateNode(node.id, {
                              imageData: { ...imgData, flipX: !imgData.flipX },
                            })
                          }
                          title="Espelhar horizontal"
                          className={`py-1.5 px-1.5 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                            imgData.flipX
                              ? 'border-[#C99D2E] bg-[#C99D2E]/10 text-[#9A7214] dark:text-[#F0D078]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#C99D2E]'
                          }`}
                        >
                          <FlipHorizontal2 className="w-3.5 h-3.5" />
                          <span>Esp. H</span>
                        </button>
                        <button
                          type="button"
                          data-inspector-image="flip-y"
                          onClick={() =>
                            onUpdateNode(node.id, {
                              imageData: { ...imgData, flipY: !imgData.flipY },
                            })
                          }
                          title="Espelhar vertical"
                          className={`py-1.5 px-1.5 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                            imgData.flipY
                              ? 'border-[#C99D2E] bg-[#C99D2E]/10 text-[#9A7214] dark:text-[#F0D078]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#C99D2E]'
                          }`}
                        >
                          <FlipVertical2 className="w-3.5 h-3.5" />
                          <span>Esp. V</span>
                        </button>
                        <button
                          type="button"
                          data-inspector-image="reset"
                          onClick={() =>
                            onUpdateNode(node.id, {
                              ...(imgData.originalImageUrl ? { imageUrl: imgData.originalImageUrl } : {}),
                              imageData: resetImageAdjustments(imgData),
                            })
                          }
                          title="Restaurar imagem original e ajustes"
                          className="py-1.5 px-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-amber-500 flex flex-col items-center gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reset</span>
                        </button>
                      </div>

                      {/* Framing (contain vs cover) */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateNode(node.id, {
                              imageData: { ...imgData, objectFit: 'contain' },
                            })
                          }
                          className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            imgData.objectFit !== 'cover'
                              ? 'border-[#C99D2E] bg-[#C99D2E]/10 text-[#9A7214] dark:text-[#F0D078]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Imagem inteira
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateNode(node.id, {
                              imageData: { ...imgData, objectFit: 'cover' },
                            })
                          }
                          className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            imgData.objectFit === 'cover'
                              ? 'border-[#C99D2E] bg-[#C99D2E]/10 text-[#9A7214] dark:text-[#F0D078]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Preencher quadro
                        </button>
                      </div>

                      {/* Sliders: Opacity, Brightness, Contrast */}
                      <div className="space-y-2">
                        <div>
                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                            <span>Opacidade</span>
                            <span className="font-mono tabular-nums">
                              {Math.round((imgData.opacity ?? 1) * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={20}
                            max={100}
                            step={5}
                            data-testid="inspector-image-opacity"
                            value={Math.round((imgData.opacity ?? 1) * 100)}
                            onChange={(e) =>
                              onUpdateNode(node.id, {
                                imageData: { ...imgData, opacity: Number(e.target.value) / 100 },
                              })
                            }
                            className="w-full accent-[#C99D2E] cursor-pointer"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-slate-500">
                              <span>Brilho</span>
                              <span className="font-mono tabular-nums">{imgData.brightness ?? 100}%</span>
                            </div>
                            <input
                              type="range"
                              min={60}
                              max={150}
                              step={5}
                              value={imgData.brightness ?? 100}
                              onChange={(e) =>
                                onUpdateNode(node.id, {
                                  imageData: { ...imgData, brightness: Number(e.target.value) },
                                })
                              }
                              className="w-full accent-[#C99D2E] cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-slate-500">
                              <span>Contraste</span>
                              <span className="font-mono tabular-nums">{imgData.contrast ?? 100}%</span>
                            </div>
                            <input
                              type="range"
                              min={60}
                              max={150}
                              step={5}
                              value={imgData.contrast ?? 100}
                              onChange={(e) =>
                                onUpdateNode(node.id, {
                                  imageData: { ...imgData, contrast: Number(e.target.value) },
                                })
                              }
                              className="w-full accent-[#C99D2E] cursor-pointer"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Lock as Background Toggle */}
                      <button
                        type="button"
                        data-testid="inspector-image-lock-bg"
                        onClick={() =>
                          onUpdateNode(node.id, {
                            imageData: {
                              ...imgData,
                              lockedAsBackground: !imgData.lockedAsBackground,
                            },
                          })
                        }
                        className={`w-full py-2 px-3 rounded-lg border text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          imgData.lockedAsBackground
                            ? 'border-[#C99D2E] bg-[#C99D2E]/12 text-[#9A7214] dark:text-[#F0D078]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#C99D2E]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {imgData.lockedAsBackground ? (
                            <Unlock className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold">
                              {imgData.lockedAsBackground
                                ? 'Travada como fundo (destravar)'
                                : 'Travar imagem como fundo'}
                            </div>
                            <div className="text-[10px] opacity-75 leading-tight">
                              Escreva e arraste cards/setas por cima sem movê-la
                            </div>
                          </div>
                        </div>
                      </button>

                      {/* Annotations Management */}
                      <div className="rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 p-2.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                            Anotações ({imgData.annotations.length})
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateNode(node.id, {
                                  imageData: {
                                    ...imgData,
                                    showAnnotations: !(imgData.showAnnotations !== false),
                                  },
                                })
                              }
                              title={imgData.showAnnotations !== false ? 'Ocultar anotações' : 'Exibir anotações'}
                              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-white/10 text-slate-500 cursor-pointer"
                            >
                              {imgData.showAnnotations !== false ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {imgData.annotations.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateNode(node.id, {
                                    imageData: { ...imgData, annotations: [] },
                                  })
                                }
                                title="Limpar todas as anotações da imagem"
                                className="px-1.5 py-0.5 rounded text-[10px] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              >
                                Limpar
                              </button>
                            )}
                          </div>
                        </div>

                        {textAndPinAnns.length > 0 ? (
                          <div className="space-y-1 max-h-28 overflow-y-auto">
                            {textAndPinAnns.map((ann) => (
                              <div
                                key={ann.id}
                                className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-white/10 text-[11px]"
                              >
                                <span className="truncate text-slate-700 dark:text-slate-200">
                                  {ann.kind === 'pin' ? `#${ann.number} ${ann.label}` : ann.text}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateNode(node.id, {
                                      imageData: removeAnnotation(imgData, ann.id),
                                    })
                                  }
                                  className="text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[10px] text-slate-500 leading-relaxed">
                            Use os botões no topo da imagem (Texto, Caneta, Marca-texto ou Pin #) para escrever diretamente sobre ela.
                          </p>
                        )}
                        {strokeCount > 0 && (
                          <div className="text-[10px] text-slate-500">
                            + {strokeCount} {strokeCount === 1 ? 'traço desenhado' : 'traços desenhados'}
                          </div>
                        )}
                      </div>

                      {/* 1-Click Reference Card */}
                      {onCreateImageReferenceCard && (
                        <button
                          type="button"
                          data-testid="inspector-image-create-ref"
                          onClick={() => onCreateImageReferenceCard(node.id)}
                          className="w-full py-2 px-3 rounded-lg bg-[#C99D2E] hover:bg-[#b58b25] text-[#0D0D11] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          <span>Criar card referenciando {imgData.refCode}</span>
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* Mini-Planilha (Visual Calculation Table) Controls */}
                {node.elementKind === 'sheet' && node.sheetData && (
                  <div className="space-y-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Table2 className="w-3.5 h-3.5 text-[#C99D2E]" />
                        <span>Mini-planilha ({node.sheetData.rows}×{node.sheetData.cols})</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateNode(node.id, {
                            sheetData: mutateSheetStructure(node.sheetData!, 'add_row'),
                          })
                        }
                        className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C99D2E] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        + Linha
                      </button>
                      <button
                        type="button"
                        disabled={node.sheetData.rows <= 2}
                        onClick={() =>
                          onUpdateNode(node.id, {
                            sheetData: mutateSheetStructure(node.sheetData!, 'remove_row'),
                          })
                        }
                        className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-rose-400 disabled:opacity-40 font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        − Linha
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateNode(node.id, {
                            sheetData: mutateSheetStructure(node.sheetData!, 'add_col'),
                          })
                        }
                        className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C99D2E] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        + Coluna
                      </button>
                      <button
                        type="button"
                        disabled={node.sheetData.cols <= 2}
                        onClick={() =>
                          onUpdateNode(node.id, {
                            sheetData: mutateSheetStructure(node.sheetData!, 'remove_col'),
                          })
                        }
                        className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-rose-400 disabled:opacity-40 font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        − Coluna
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                        Aplicar modelo pronto
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {SHEET_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            data-inspector-sheet-tpl={tpl.id}
                            onClick={() => {
                              const next = createSheetTemplateData(tpl.id);
                              onUpdateNode(node.id, {
                                label: next.label,
                                sheetData: next.sheetData,
                                width: next.width,
                                height: next.height,
                              });
                            }}
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#C99D2E] text-left cursor-pointer transition-colors"
                          >
                            <div className="font-semibold text-[11px] text-slate-800 dark:text-slate-100">
                              {tpl.label}
                            </div>
                            <div className="text-[10px] text-slate-500 leading-tight mt-0.5">
                              {tpl.description}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 p-2.5 space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Guia rápido de fórmulas
                      </div>
                      <div className="grid grid-cols-1 gap-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                        <span>=B2+B3 · =B2-B3 · =B2*B3 · =B2/B3</span>
                        <span>=B2+10% · =B2-15% · =B2*15%</span>
                        <span>=SOMA(B2:B5) · =MEDIA(B2:B5)</span>
                        <span>=VAR(B2;C2) · =MARGEM(B2;B3)</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Card de Cálculo Conectável Controls */}
                {node.elementKind === 'calc_card' && node.calcData && (
                  <div className="space-y-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Calculator className="w-3.5 h-3.5 text-[#C99D2E]" />
                        <span>Card de Cálculo</span>
                      </label>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-500">Código</span>
                        <input
                          type="text"
                          maxLength={8}
                          value={node.calcData.code}
                          onChange={(e) => {
                            const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '');
                            onUpdateNode(node.id, {
                              calcData: { ...node.calcData!, code: clean || 'V1' },
                            });
                          }}
                          className="w-16 h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono font-bold text-[11px] text-center text-amber-800 dark:text-[#F0D078]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                        Modo de cálculo
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: 'manual', label: 'Valor livre' },
                            { id: 'sum', label: 'Somar (+)' },
                            { id: 'subtract', label: 'Subtrair (−)' },
                            { id: 'multiply', label: 'Multiplicar (×)' },
                            { id: 'divide', label: 'Dividir (÷)' },
                            { id: 'percent_of', label: 'Percentual (%)' },
                            { id: 'percent_change', label: 'Variação %' },
                            { id: 'formula', label: 'Fórmula livre' },
                          ] as { id: CalcCardOperation; label: string }[]
                        ).map((op) => (
                          <button
                            key={op.id}
                            type="button"
                            onClick={() =>
                              onUpdateNode(node.id, {
                                calcData: {
                                  ...node.calcData!,
                                  operation: op.id,
                                  ...(op.id === 'percent_of' || op.id === 'percent_change'
                                    ? { format: 'percent' as const }
                                    : {}),
                                },
                              })
                            }
                            className={`py-1.5 px-2 rounded-lg border text-left text-[11px] font-medium cursor-pointer ${
                              node.calcData!.operation === op.id
                                ? 'border-[#C99D2E] bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078] font-semibold'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {op.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {node.calcData.operation === 'formula' && (
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Fórmula (ex.: =V1*15% ou =V3/V1)
                        </label>
                        <input
                          type="text"
                          value={node.calcData.formula || ''}
                          onChange={(e) =>
                            onUpdateNode(node.id, {
                              calcData: { ...node.calcData!, formula: e.target.value },
                            })
                          }
                          placeholder="=V1+V2"
                          className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                        />
                        {allCalcCards.filter((c) => c.id !== node.id).length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {allCalcCards
                              .filter((c) => c.id !== node.id)
                              .map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => {
                                    const curr = node.calcData!.formula || '=';
                                    const prefix = curr.startsWith('=') ? curr : `=${curr}`;
                                    onUpdateNode(node.id, {
                                      calcData: {
                                        ...node.calcData!,
                                        formula: `${prefix}${c.code}`,
                                      },
                                    });
                                  }}
                                  title={`Inserir ${c.code} (${c.label})`}
                                  className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-white/10 hover:border-[#C99D2E] font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  +{c.code}
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                          Formato
                        </label>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: 'currency', label: 'R$' },
                              { id: 'percent', label: '%' },
                              { id: 'number', label: '123' },
                            ] as const
                          ).map((fmt) => (
                            <button
                              key={fmt.id}
                              type="button"
                              onClick={() =>
                                onUpdateNode(node.id, {
                                  calcData: { ...node.calcData!, format: fmt.id },
                                })
                              }
                              className={`py-1 rounded-md border font-mono text-[11px] font-semibold cursor-pointer ${
                                node.calcData!.format === fmt.id
                                  ? 'border-[#C99D2E] bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078]'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {fmt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                          Casas decimais
                        </label>
                        <div className="grid grid-cols-3 gap-1">
                          {[0, 1, 2].map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() =>
                                onUpdateNode(node.id, {
                                  calcData: { ...node.calcData!, decimals: d },
                                })
                              }
                              className={`py-1 rounded-md border font-mono text-[11px] font-semibold cursor-pointer ${
                                (node.calcData!.decimals ?? (node.calcData!.format === 'percent' ? 1 : 2)) === d
                                  ? 'border-[#C99D2E] bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078]'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Optional Company Indicator Snapshot Pull */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1">
                          <Database className="w-3 h-3 text-[#C99D2E]" />
                          <span>Puxar indicador real (opcional)</span>
                        </label>
                        {node.calcData.sourceIndicatorId &&
                          typeof node.calcData.sourceValue === 'number' && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateNode(node.id, {
                                  calcData: {
                                    ...node.calcData!,
                                    operation: 'manual',
                                    value: node.calcData!.sourceValue!,
                                  },
                                })
                              }
                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 dark:text-[#F0D078] hover:underline cursor-pointer"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              <span>Restaurar</span>
                            </button>
                          )}
                      </div>
                      {indicatorSnapshots.length === 0 ? (
                        <p className="text-[11px] text-slate-400">
                          Nenhum indicador cadastrado nesta empresa.
                        </p>
                      ) : (
                        <>
                          <input
                            type="text"
                            value={indSearch}
                            onChange={(e) => setIndSearch(e.target.value)}
                            placeholder="Filtrar indicador da empresa..."
                            className="w-full h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                          />
                          <div className="max-h-32 overflow-y-auto space-y-1">
                            {indicatorSnapshots
                              .filter((s) => {
                                const q = indSearch.trim().toLowerCase();
                                return (
                                  !q ||
                                  s.name.toLowerCase().includes(q) ||
                                  s.code.toLowerCase().includes(q)
                                );
                              })
                              .slice(0, 8)
                              .map((snap) => {
                                const rawFmt = indicatorUnitToCalcFormat(snap.unit);
                                const fmt: 'currency' | 'percent' | 'number' =
                                  rawFmt === 'currency' || rawFmt === 'percent' ? rawFmt : 'number';
                                return (
                                  <button
                                    key={snap.id}
                                    type="button"
                                    onClick={() => {
                                      const val = snap.latestValue ?? 0;
                                      onUpdateNode(node.id, {
                                        label: snap.name,
                                        calcData: {
                                          ...node.calcData!,
                                          operation: 'manual',
                                          value: val,
                                          format: fmt,
                                          sourceIndicatorId: snap.id,
                                          sourceLabel: snap.name,
                                          sourcePeriod: snap.latestPeriod || undefined,
                                          sourceValue: snap.latestValue ?? undefined,
                                        },
                                      });
                                    }}
                                    className="w-full px-2 py-1.5 rounded-md border border-slate-200/80 dark:border-white/10 hover:border-[#C99D2E] text-left flex items-center justify-between gap-2 cursor-pointer"
                                  >
                                    <span className="truncate text-[11px] font-medium text-slate-700 dark:text-slate-200">
                                      {snap.name}
                                    </span>
                                    <span className="font-mono tabular-nums text-[10px] font-semibold text-amber-800 dark:text-[#F0D078] shrink-0">
                                      {snap.latestValue !== null
                                        ? formatCalcValue(snap.latestValue, fmt)
                                        : '—'}
                                    </span>
                                  </button>
                                );
                              })}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Geometric Shape & Equal-Sides / Custom Dimensions */}
                {node.elementKind === 'shape' && (
                  <div className="space-y-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <label className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                        <Shapes className="w-3.5 h-3.5 text-[#C99D2E]" />
                        <span>Forma geométrica</span>
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {GEOMETRIC_SHAPE_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            data-inspector-shape={opt.id}
                            onClick={() =>
                              onUpdateNode(node.id, {
                                geometricShape: opt.id as GeometricShapeType,
                              })
                            }
                            className={`py-1.5 px-2.5 rounded-lg border text-left text-xs font-medium cursor-pointer transition-colors ${
                              (node.geometricShape || 'rectangle') === opt.id
                                ? 'border-[#C99D2E] bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078] font-semibold'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            {opt.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Equal sides (1:1) vs Custom Size */}
                    <div className="space-y-2">
                      <label className="block font-semibold text-slate-700 dark:text-slate-300">
                        Proporção ao redimensionar
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          data-aspect-lock="true"
                          onClick={() => {
                            const side = Math.max(node.width || 160, node.height || 160);
                            onUpdateNode(node.id, {
                              lockAspectRatio: true,
                              width: side,
                              height: side,
                            });
                          }}
                          className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                            node.lockAspectRatio
                              ? 'border-[#C99D2E] bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Lock className="w-3 h-3" />
                          <span>Lados iguais</span>
                        </button>
                        <button
                          type="button"
                          data-aspect-lock="false"
                          onClick={() => onUpdateNode(node.id, { lockAspectRatio: false })}
                          className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                            !node.lockAspectRatio
                              ? 'border-[#C99D2E] bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Unlock className="w-3 h-3" />
                          <span>Personalizado</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 mb-1">
                            Largura (px)
                          </label>
                          <input
                            type="number"
                            min={40}
                            max={1600}
                            step={20}
                            data-shape-dim="width"
                            value={node.width || 160}
                            onChange={(e) => {
                              const dims = computeResizedDimensions(
                                node.width || 160,
                                node.height || 160,
                                Number(e.target.value),
                                'width',
                                Boolean(node.lockAspectRatio)
                              );
                              onUpdateNode(node.id, dims);
                            }}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 mb-1">
                            Altura (px)
                          </label>
                          <input
                            type="number"
                            min={40}
                            max={1600}
                            step={20}
                            data-shape-dim="height"
                            value={node.height || 160}
                            onChange={(e) => {
                              const dims = computeResizedDimensions(
                                node.width || 160,
                                node.height || 160,
                                Number(e.target.value),
                                'height',
                                Boolean(node.lockAspectRatio)
                              );
                              onUpdateNode(node.id, dims);
                            }}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-medium text-slate-500 mb-1">
                          Espessura da linha
                        </label>
                        <div className="grid grid-cols-4 gap-1">
                          {[1, 2, 3, 4].map((bw) => (
                            <button
                              key={bw}
                              type="button"
                              onClick={() => onUpdateNode(node.id, { borderWidth: bw })}
                              className={`py-1 rounded-lg border text-[11px] font-mono cursor-pointer ${
                                (node.borderWidth ?? 2) === bw
                                  ? 'border-[#C99D2E] bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078] font-bold'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {bw}px
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Font Family */}
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Modelo da fonte
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {WHITEBOARD_FONT_PRESETS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        data-font-family={f.id}
                        onClick={() => onUpdateNode(node.id, { fontFamily: f.id })}
                        style={{ fontFamily: f.cssFamily }}
                        className={`py-1.5 px-2.5 rounded-lg border text-left text-xs cursor-pointer transition-colors ${
                          (node.fontFamily || 'sans') === f.id
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <span className={f.id === 'hand' ? 'text-sm' : 'text-xs'}>{f.shortLabel}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Font Size + Weight + Alignment */}
                <div className="space-y-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">
                    Tamanho e alinhamento ({node.fontSize || 14}px)
                  </label>
                  <div className="grid grid-cols-5 gap-1">
                    {WHITEBOARD_FONT_SIZES.map((sz) => (
                      <button
                        key={sz.px}
                        type="button"
                        data-font-size={sz.px}
                        onClick={() => onUpdateNode(node.id, { fontSize: sz.px })}
                        className={`py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                          (node.fontSize || 14) === sz.px
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {sz.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Alinhar à esquerda"
                      onClick={() => onUpdateNode(node.id, { textAlign: 'left' })}
                      className={`flex-1 py-1.5 rounded-lg border flex items-center justify-center cursor-pointer ${
                        (node.textAlign || 'left') === 'left'
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <AlignLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Centralizar texto"
                      onClick={() => onUpdateNode(node.id, { textAlign: 'center' })}
                      className={`flex-1 py-1.5 rounded-lg border flex items-center justify-center cursor-pointer ${
                        node.textAlign === 'center'
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <AlignCenter className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Alinhar à direita"
                      onClick={() => onUpdateNode(node.id, { textAlign: 'right' })}
                      className={`flex-1 py-1.5 rounded-lg border flex items-center justify-center cursor-pointer ${
                        node.textAlign === 'right'
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <AlignRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Alternar negrito"
                      onClick={() =>
                        onUpdateNode(node.id, {
                          fontWeight: node.fontWeight === 'bold' ? 'normal' : 'bold',
                        })
                      }
                      className={`flex-1 py-1.5 rounded-lg border flex items-center justify-center cursor-pointer ${
                        node.fontWeight === 'bold'
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Bold className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Border / Accent Color */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-semibold text-slate-700 dark:text-slate-300">
                      Cor da borda / destaque
                    </label>
                    {!node.elementKind || node.elementKind === 'mindmap' ? (
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={inheritBranch}
                          onChange={(e) => setInheritBranch(e.target.checked)}
                          className="accent-indigo-600"
                        />
                        <span>Ramo todo</span>
                      </label>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ACCENT_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Cor de borda ${c}`}
                        onClick={() => onUpdateNode(node.id, { color: c }, inheritBranch)}
                        className={`w-6 h-6 rounded-md border-2 cursor-pointer ${
                          node.color === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>

                {/* Background Fill */}
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Fundo do card
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {BG_COLORS.map((bg) => (
                      <button
                        key={bg.label}
                        type="button"
                        title={bg.label}
                        aria-label={`Fundo ${bg.label}`}
                        onClick={() =>
                          onUpdateNode(node.id, {
                            bgColor: bg.value || undefined,
                            textColor:
                              bg.value === '#14141A' || bg.value === '#1E1B4B'
                                ? '#FFFFFF'
                                : bg.value === '#FEF9C3'
                                ? '#422006'
                                : bg.value && bg.value !== 'transparent'
                                ? '#0F172A'
                                : undefined,
                          })
                        }
                        className={`w-6 h-6 rounded-md border cursor-pointer ${
                          (node.bgColor || '') === bg.value
                            ? 'ring-2 ring-indigo-500 border-indigo-600'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                        style={{
                          backgroundColor:
                            bg.value && bg.value !== 'transparent' ? bg.value : 'transparent',
                          backgroundImage:
                            !bg.value || bg.value === 'transparent'
                              ? 'linear-gradient(45deg, #cbd5e1 25%, transparent 25%, transparent 75%, #cbd5e1 75%)'
                              : undefined,
                          backgroundSize: '8px 8px',
                        }}
                      />
                    ))}
                  </div>
                </div>

                {/* Text Color */}
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Cor do texto
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {TEXT_COLORS.map((tc) => (
                      <button
                        key={tc.label}
                        type="button"
                        title={tc.label}
                        aria-label={`Texto ${tc.label}`}
                        onClick={() => onUpdateNode(node.id, { textColor: tc.value || undefined })}
                        className={`w-6 h-6 rounded-md border cursor-pointer flex items-center justify-center text-[10px] font-bold ${
                          (node.textColor || '') === tc.value
                            ? 'ring-2 ring-indigo-500 border-indigo-600'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                        style={{
                          backgroundColor: tc.value || 'transparent',
                          color: tc.value === '#FFFFFF' ? '#0F172A' : '#64748B',
                        }}
                      >
                        {!tc.value ? 'A' : ''}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Border Style & Shape */}
                <div className="space-y-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">
                    Borda e formato
                  </label>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { id: 'solid', label: 'Sólida' },
                        { id: 'dashed', label: 'Tracej.' },
                        { id: 'dotted', label: 'Pont.' },
                        { id: 'none', label: 'Sem' },
                      ] as const
                    ).map((bs) => (
                      <button
                        key={bs.id}
                        type="button"
                        onClick={() =>
                          onUpdateNode(node.id, {
                            borderStyle: bs.id,
                            borderWidth: bs.id === 'none' ? 0 : node.borderWidth || 1.5,
                          })
                        }
                        className={`py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                          (node.borderStyle || 'solid') === bs.id
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {bs.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'rounded', label: 'Card' },
                        { id: 'rect', label: 'Reto' },
                        { id: 'pill', label: 'Pílula' },
                        { id: 'note', label: 'Nota' },
                        { id: 'text', label: 'Texto' },
                        { id: 'frame', label: 'Quadro' },
                      ] as { id: MindMapNodeShape; label: string }[]
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() =>
                          onUpdateNode(node.id, {
                            shape: s.id,
                            isNote: s.id === 'note',
                            borderStyle:
                              s.id === 'text' ? 'none' : s.id === 'frame' ? 'dashed' : 'solid',
                          })
                        }
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium cursor-pointer ${
                          (node.shape || 'rounded') === s.id
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Width Presets & Body Visibility */}
                <div className="space-y-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">
                    Largura do card (ou arraste os cantos)
                  </label>
                  <div className="grid grid-cols-4 gap-1">
                    {[
                      { w: 200, label: '200' },
                      { w: 260, label: '260' },
                      { w: 340, label: '340' },
                      { w: 460, label: '460' },
                    ].map((preset) => (
                      <button
                        key={preset.w}
                        type="button"
                        onClick={() => onUpdateNode(node.id, { width: preset.w })}
                        className={`py-1.5 rounded-lg border text-[11px] font-mono tabular-nums cursor-pointer ${
                          node.width === preset.w
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {preset.label}px
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={Boolean(
                        node.showDescription ||
                          node.elementKind === 'card' ||
                          node.elementKind === 'sequence_step' ||
                          node.elementKind === 'sticky'
                      )}
                      onChange={(e) => onUpdateNode(node.id, { showDescription: e.target.checked })}
                      className="accent-indigo-600"
                    />
                    <span>Exibir texto/descrição dentro do card</span>
                  </label>
                </div>

                {/* Photo / Image Upload */}
                <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">
                    Foto / Imagem no card
                  </label>
                  <input
                    ref={cardPhotoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleCardPhotoUpload}
                    className="hidden"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => cardPhotoInputRef.current?.click()}
                      className="flex-1 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-slate-700 dark:text-slate-200 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Enviar foto</span>
                    </button>
                    {node.imageUrl && (
                      <button
                        type="button"
                        onClick={() => onUpdateNode(node.id, { imageUrl: '' })}
                        className="py-2 px-2.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        title="Remover imagem"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {photoError && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">{photoError}</p>
                  )}
                  <input
                    type="url"
                    value={node.imageUrl?.startsWith('data:') ? '' : node.imageUrl || ''}
                    onChange={(e) => onUpdateNode(node.id, { imageUrl: e.target.value })}
                    placeholder="Ou cole a URL da imagem (https://...)"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                  />
                </div>

                {/* Quick Emoji */}
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Ícone rápido
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {EMOJIS.map((em, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => onUpdateNode(node.id, { emoji: em || undefined })}
                        className={`w-7 h-7 rounded-lg border text-sm flex items-center justify-center cursor-pointer ${
                          (node.emoji || '') === em
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {em || '—'}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {tab === 'details' && (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Título / Texto principal
                  </label>
                  <textarea
                    rows={2}
                    value={node.label}
                    onChange={(e) => onUpdateNode(node.id, { label: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white resize-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Corpo / Descrição do card
                  </label>
                  <textarea
                    rows={3}
                    value={node.description || ''}
                    onChange={(e) =>
                      onUpdateNode(node.id, { description: e.target.value, showDescription: true })
                    }
                    placeholder="Contexto, dados observados ou anotações..."
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white resize-y"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Classificação
                    </label>
                    <select
                      value={node.classification || ''}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          classification: (e.target.value || null) as MindMapNodeClassification | null,
                        })
                      }
                      className="w-full h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {CLASSIFICATIONS.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Perspectiva BSC
                    </label>
                    <select
                      value={node.perspective || ''}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          perspective: (e.target.value || null) as BscPerspectiveKey | null,
                        })
                      }
                      className="w-full h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="">Nenhuma (Livre)</option>
                      <option value="financeira">Financeira</option>
                      <option value="clientes">Clientes</option>
                      <option value="processos">Processos</option>
                      <option value="aprendizado">Aprendizado</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Prioridade
                    </label>
                    <select
                      value={node.priority || ''}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          priority: (e.target.value || null) as MindMapNode['priority'],
                        })
                      }
                      className="w-full h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="">Não definida</option>
                      <option value="critica">Crítica</option>
                      <option value="alta">Alta</option>
                      <option value="media">Média</option>
                      <option value="baixa">Baixa</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Status
                    </label>
                    <select
                      value={node.status || ''}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          status: (e.target.value || null) as MindMapNode['status'],
                        })
                      }
                      className="w-full h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="">Sem status</option>
                      <option value="rascunho">Rascunho</option>
                      <option value="em_analise">Em análise</option>
                      <option value="prioritario">Prioritário</option>
                      <option value="concluido">Concluído</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Responsável
                    </label>
                    <input
                      type="text"
                      value={node.ownerName || ''}
                      onChange={(e) => onUpdateNode(node.id, { ownerName: e.target.value })}
                      placeholder="Nome..."
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Prazo
                    </label>
                    <input
                      type="date"
                      value={node.dueDate || ''}
                      onChange={(e) => onUpdateNode(node.id, { dueDate: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>

                {/* Tags */}
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tags
                  </label>
                  <div className="flex gap-1.5 mb-1.5">
                    <input
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newTag.trim()) {
                          e.preventDefault();
                          const next = [...(node.tags || []), newTag.trim()];
                          onUpdateNode(node.id, { tags: Array.from(new Set(next)) });
                          setNewTag('');
                        }
                      }}
                      placeholder="Adicionar tag e Enter..."
                      className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newTag.trim()) return;
                        const next = [...(node.tags || []), newTag.trim()];
                        onUpdateNode(node.id, { tags: Array.from(new Set(next)) });
                        setNewTag('');
                      }}
                      className="px-2.5 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {node.tags && node.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {node.tags.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                        >
                          #{t}
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateNode(node.id, {
                                tags: (node.tags || []).filter((x) => x !== t),
                              })
                            }
                            className="hover:text-rose-500 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* External links */}
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Documentos e links
                  </label>
                  <div className="space-y-1.5">
                    {(node.links || []).map((lk) => (
                      <div
                        key={lk.id}
                        className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/70"
                      >
                        <a
                          href={lk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-indigo-600 dark:text-indigo-400 hover:underline truncate flex items-center gap-1"
                        >
                          <Link2 className="w-3 h-3 shrink-0" />
                          <span className="truncate">{lk.label || lk.url}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateNode(node.id, {
                              links: (node.links || []).filter((x) => x.id !== lk.id),
                            })
                          }
                          className="text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <div className="flex gap-1">
                      <input
                        type="text"
                        value={linkLabel}
                        onChange={(e) => setLinkLabel(e.target.value)}
                        placeholder="Título"
                        className="w-24 h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <input
                        type="url"
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                        placeholder="https://..."
                        className="flex-1 h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!linkUrl.trim()) return;
                          const safeUrl = /^https?:\/\//i.test(linkUrl.trim())
                            ? linkUrl.trim()
                            : `https://${linkUrl.trim()}`;
                          onUpdateNode(node.id, {
                            links: [
                              ...(node.links || []),
                              {
                                id: `lk-${Date.now()}`,
                                label: linkLabel.trim() || safeUrl,
                                url: safeUrl,
                              },
                            ],
                          });
                          setLinkLabel('');
                          setLinkUrl('');
                        }}
                        className="px-2 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Cross-reference images on the board */}
                {node.elementKind !== 'image' && allImageNodes.length > 0 && (
                  <div
                    data-testid="inspector-image-references"
                    className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <label className="block font-semibold text-slate-700 dark:text-slate-300">
                      Referenciar imagem do quadro
                    </label>
                    <div className="space-y-1.5">
                      {allImageNodes.map((img) => {
                        const isLinked = Boolean(node.referencedImageIds?.includes(img.id));
                        return (
                          <div
                            key={img.id}
                            className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] transition-colors ${
                              isLinked
                                ? 'border-[#C99D2E] bg-[#C99D2E]/10'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900'
                            }`}
                          >
                            <button
                              type="button"
                              data-inspector-ref-toggle={img.refCode}
                              onClick={() => {
                                const current = node.referencedImageIds || [];
                                const next = isLinked
                                  ? current.filter((x) => x !== img.id)
                                  : [...current, img.id];
                                onUpdateNode(node.id, { referencedImageIds: next });
                              }}
                              className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                            >
                              <span className="px-1.5 py-0.5 rounded bg-[#C99D2E]/15 text-[10px] font-mono font-bold text-[#9A7214] dark:text-[#F0D078] shrink-0">
                                {img.refCode}
                              </span>
                              <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                                {img.label}
                              </span>
                            </button>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onConnectImageReference && (
                                <button
                                  type="button"
                                  data-inspector-ref-connect={img.refCode}
                                  title={`Referenciar e conectar seta com ${img.refCode}`}
                                  onClick={() => onConnectImageReference(node.id, img.id)}
                                  className="p-1 rounded hover:bg-[#C99D2E]/20 text-[#9A7214] dark:text-[#F0D078] cursor-pointer"
                                >
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onFocusNode && (
                                <button
                                  type="button"
                                  title={`Ir até ${img.refCode}`}
                                  onClick={() => onFocusNode(img.id)}
                                  className="p-1 rounded hover:bg-slate-200 dark:hover:bg-white/10 text-slate-500 cursor-pointer"
                                >
                                  <Focus className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}

            {tab === 'strategy' && (
              <>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Continuar sequência / fluxo
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Cria um novo card alinhado ao lado e conectado por seta a partir deste elemento.
                  </p>
                  <button
                    type="button"
                    onClick={() => onAddSequenceNext(node.id)}
                    className="w-full py-2 px-3 rounded-lg border border-indigo-500/70 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Workflow className="w-3.5 h-3.5" />
                    <span>+ Próxima etapa com seta</span>
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-900/60 space-y-2">
                  <div className="font-semibold text-indigo-900 dark:text-indigo-200">
                    Integração com Planejamento
                  </div>
                  <p className="text-[11px] text-indigo-800/80 dark:text-indigo-300/80 leading-relaxed">
                    Transforme este elemento em Diagnóstico, Objetivo, Indicador, Meta ou Plano 5W2H mantendo vínculo com a lousa.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenTransform}
                    className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Transformar em...</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="font-semibold text-slate-700 dark:text-slate-300">
                    Vínculos ativos
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-slate-500">Diagnósticos</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                        {node.diagnosticId ? 1 : 0}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-slate-500">Objetivos</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                        {node.objectiveIds?.length || 0}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-slate-500">Indicadores</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                        {node.linkedIndicatorIds?.length || 0}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-slate-500">Metas / Ações</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                        {(node.linkedGoalIds?.length || 0) + (node.linkedActionIds?.length || 0)}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
};
