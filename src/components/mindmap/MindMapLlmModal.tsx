import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Layers,
  Link2,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { MindMapData } from '../../types';
import { apiFetch } from '../../services/api';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';
import {
  generateMindMapLlmGuideMarkdown,
  parseAndNormalizeMindMapImport,
  type MindMapImportStats,
  type MindMapLlmContextPayload,
  type ValidPlanningIds,
} from '../../utils/mindMapLlmBridge';

interface MindMapLlmModalProps {
  open: boolean;
  initialTab?: 'export' | 'import';
  companyId: number;
  activeMap: MindMapData | null;
  onClose: () => void;
  onImported: (importedMap: MindMapData, mode: 'new' | 'replace', stats: MindMapImportStats) => void;
}

function slugifyFileName(value: string): string {
  return (value || 'empresa')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'empresa';
}

export const MindMapLlmModal: React.FC<MindMapLlmModalProps> = ({
  open,
  initialTab = 'export',
  companyId,
  activeMap,
  onClose,
  onImported,
}) => {
  const toast = useToast();
  const [tab, setTab] = useState<'export' | 'import'>(initialTab);
  const [loadingContext, setLoadingContext] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextData, setContextData] = useState<MindMapLlmContextPayload | null>(null);

  // Export tab options
  const [includePlanningData, setIncludePlanningData] = useState(true);
  const [includeCurrentMap, setIncludeCurrentMap] = useState(false);
  const [customBrief, setCustomBrief] = useState('');
  const [copied, setCopied] = useState(false);

  // Import tab state
  const [rawJsonInput, setRawJsonInput] = useState('');
  const [importMode, setImportMode] = useState<'new' | 'replace'>('new');
  const [autoLayout, setAutoLayout] = useState(true);
  const [customMapName, setCustomMapName] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setCopied(false);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingContext(true);
    setContextError(null);
    apiFetch<MindMapLlmContextPayload>(`/api/companies/${companyId}/mindmaps/llm-context`)
      .then((res) => {
        if (!cancelled) setContextData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setContextError(err instanceof Error ? err.message : 'Erro ao carregar contexto do planejamento.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingContext(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, companyId]);

  const validPlanningIds = useMemo<ValidPlanningIds | undefined>(() => {
    if (!contextData) return undefined;
    return {
      objectiveIds: new Set(contextData.objectives.map((o) => o.id)),
      indicatorIds: new Set(contextData.indicators.map((i) => i.id)),
      goalIds: new Set(contextData.goals.map((g) => g.id)),
      actionIds: new Set(contextData.actions.map((a) => a.id)),
      diagnosticIds: new Set(contextData.diagnostics.map((d) => d.id)),
    };
  }, [contextData]);

  const generatedDoc = useMemo(() => {
    if (!contextData) return '';
    return generateMindMapLlmGuideMarkdown(contextData, {
      includePlanningData,
      currentMap: includeCurrentMap && activeMap ? activeMap : null,
      customBrief: customBrief.trim() || undefined,
    });
  }, [contextData, includePlanningData, includeCurrentMap, activeMap, customBrief]);

  const parsedImport = useMemo(() => {
    if (!rawJsonInput.trim()) return null;
    return parseAndNormalizeMindMapImport(rawJsonInput, {
      validIds: validPlanningIds,
      autoLayout,
      fallbackName: customMapName.trim() || 'Mapa Mental Importado',
    });
  }, [rawJsonInput, validPlanningIds, autoLayout, customMapName]);

  const handleCopyDoc = async () => {
    if (!generatedDoc) return;
    try {
      await navigator.clipboard.writeText(generatedDoc);
      setCopied(true);
      toast.success('Guia copiado para a área de transferência.');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error('Não foi possível copiar automaticamente. Use o botão Baixar arquivo .md.');
    }
  };

  const handleDownloadDoc = () => {
    if (!generatedDoc || !contextData) return;
    const slug = slugifyFileName(contextData.company.tradeName || contextData.company.legalName);
    const blob = new Blob([generatedDoc], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `guia-mapa-mental-${slug}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Arquivo .md exportado com sucesso.');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setRawJsonInput(content);
      setCustomMapName('');
    };
    reader.onerror = () => {
      toast.error('Não foi possível ler o arquivo selecionado.');
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (!parsedImport || !parsedImport.ok) return;
    if (importMode === 'replace' && !activeMap) {
      toast.error('Selecione um mapa existente ou escolha criar um novo mapa.');
      return;
    }

    setImporting(true);
    try {
      const finalName = customMapName.trim() || parsedImport.map.name;
      const res = await apiFetch<{
        map: MindMapData;
        stats: MindMapImportStats;
        warnings: string[];
      }>(`/api/companies/${companyId}/mindmaps/import`, {
        method: 'POST',
        body: JSON.stringify({
          mode: importMode,
          targetMapId: importMode === 'replace' ? activeMap?.id : undefined,
          name: finalName,
          description: parsedImport.map.description,
          purpose: parsedImport.map.purpose,
          layoutType: parsedImport.map.layoutType,
          autoLayout,
          nodes: parsedImport.map.nodes,
          edges: parsedImport.map.edges,
        }),
      });

      toast.success(
        importMode === 'replace'
          ? `Mapa atualizado (${res.stats.nodeCount} tópicos). Cópia de segurança salva no histórico.`
          : `Novo mapa "${res.map.name}" importado (${res.stats.nodeCount} tópicos).`
      );
      setRawJsonInput('');
      setCustomMapName('');
      onImported(res.map, importMode, res.stats);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao importar mapa mental.');
    } finally {
      setImporting(false);
    }
  };

  const totalPlanningLinks = parsedImport?.ok
    ? parsedImport.stats.linkedObjectivesCount +
      parsedImport.stats.linkedIndicatorsCount +
      parsedImport.stats.linkedGoalsCount +
      parsedImport.stats.linkedDiagnosticsCount +
      parsedImport.stats.linkedActionsCount
    : 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title="Guia para LLM & Importação de Mapa Mental"
      subtitle="Exporte as regras do nosso Mapa Mental com os dados reais do planejamento da empresa para montar em qualquer LLM e importe o JSON de volta."
      footer={
        tab === 'export' ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={handleCopyDoc}
              disabled={!generatedDoc || loadingContext}
              className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copiado!' : 'Copiar doc completo'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadDoc}
              disabled={!generatedDoc || loadingContext}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar arquivo .md</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={!parsedImport || !parsedImport.ok || importing}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
            >
              {importing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>
                {importing
                  ? 'Importando...'
                  : importMode === 'replace'
                  ? 'Substituir mapa atual'
                  : 'Importar como novo mapa'}
              </span>
            </button>
          </>
        )
      }
    >
      {/* Tab Switcher */}
      <div className="flex items-center gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 mb-5">
        <button
          type="button"
          onClick={() => setTab('export')}
          data-tab="llm-export"
          className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            tab === 'export'
              ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>1. Exportar guia p/ LLM (.md)</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('import')}
          data-tab="llm-import"
          className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            tab === 'import'
              ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <FileCode2 className="w-4 h-4" />
          <span>2. Importar mapa (JSON)</span>
        </button>
      </div>

      {/* Loading / Error Context Banner */}
      {loadingContext && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 mb-4">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
          <span>Carregando dados e IDs reais do planejamento da empresa...</span>
        </div>
      )}

      {contextError && (
        <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 mb-4">
          <span>{contextError}</span>
          <button
            type="button"
            onClick={() => {
              setLoadingContext(true);
              setContextError(null);
              apiFetch<MindMapLlmContextPayload>(`/api/companies/${companyId}/mindmaps/llm-context`)
                .then(setContextData)
                .catch((err) => setContextError(err instanceof Error ? err.message : 'Erro ao recarregar.'))
                .finally(() => setLoadingContext(false));
            }}
            className="inline-flex items-center gap-1 font-semibold underline cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Tentar novamente
          </button>
        </div>
      )}

      {/* TAB 1: EXPORT GUIDE */}
      {tab === 'export' && contextData && (
        <div className="space-y-4">
          {/* Loaded Planning Context Summary */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Contexto carregado: {contextData.company.tradeName || contextData.company.legalName}
              </div>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                BSC: {contextData.company.usarBsc ? 'Ativo' : 'Desligado'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 text-center">
              <div className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {contextData.objectives.length}
                </div>
                <div className="text-[10px] text-slate-500">Objetivos</div>
              </div>
              <div className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {contextData.indicators.length}
                </div>
                <div className="text-[10px] text-slate-500">Indicadores</div>
              </div>
              <div className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {contextData.goals.length}
                </div>
                <div className="text-[10px] text-slate-500">Metas</div>
              </div>
              <div className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {contextData.diagnostics.length}
                </div>
                <div className="text-[10px] text-slate-500">Diagnósticos</div>
              </div>
              <div className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {contextData.actions.length}
                </div>
                <div className="text-[10px] text-slate-500">Planos 5W2H</div>
              </div>
              <div className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {contextData.initialAnalysis.hasData ? 'Sim' : 'Não'}
                </div>
                <div className="text-[10px] text-slate-500">Raio-X</div>
              </div>
            </div>
          </div>

          {/* Options */}
          <div className="space-y-2.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includePlanningData}
                onChange={(e) => setIncludePlanningData(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Incluir dados e IDs reais do planejamento da empresa
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Permite que a LLM conecte os tópicos do mapa diretamente aos Objetivos, KPIs, Metas, Diagnósticos e Planos 5W2H já cadastrados.
                </div>
              </div>
            </label>

            {activeMap && (
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCurrentMap}
                  onChange={(e) => setIncludeCurrentMap(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Incluir mapa mental atual como ponto de partida (“{activeMap.name}” — {activeMap.nodes.length} tópicos)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Útil quando você quer pedir para a LLM reorganizar, aprofundar ou complementar um mapa que você já começou.
                  </div>
                </div>
              </label>
            )}
          </div>

          {/* Optional Brief */}
          <div>
            <label
              htmlFor="llm-custom-brief"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
            >
              Pedido ou foco específico para a LLM (opcional)
            </label>
            <textarea
              id="llm-custom-brief"
              rows={2}
              value={customBrief}
              onChange={(e) => setCustomBrief(e.target.value)}
              placeholder="Ex.: Mapear causas da pressão no capital de giro e oportunidades comerciais para o próximo trimestre."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Preview */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Prévia do documento (.md) que será enviado à LLM
              </span>
              <span className="text-[11px] text-slate-400">
                {generatedDoc.length.toLocaleString('pt-BR')} caracteres
              </span>
            </div>
            <pre className="w-full max-h-64 overflow-auto p-3.5 rounded-xl bg-slate-950 text-slate-200 border border-slate-800 text-[11px] leading-relaxed font-mono whitespace-pre-wrap">
              {generatedDoc}
            </pre>
          </div>
        </div>
      )}

      {/* TAB 2: IMPORT JSON */}
      {tab === 'import' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Cole a resposta JSON da LLM ou carregue um arquivo .json
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Aceita JSON puro ou resposta completa da LLM com bloco <code>```json</code>. Coordenadas e ligações pai-filho são ajustadas automaticamente.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.txt,.md,application/json,text/plain"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Carregar arquivo .json</span>
              </button>
              {rawJsonInput && (
                <button
                  type="button"
                  onClick={() => {
                    setRawJsonInput('');
                    setCustomMapName('');
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Limpar
                </button>
              )}
            </div>
          </div>

          <textarea
            aria-label="JSON do mapa mental"
            data-testid="mindmap-llm-json-input"
            rows={8}
            value={rawJsonInput}
            onChange={(e) => setRawJsonInput(e.target.value)}
            placeholder={'{\n  "name": "Diagnóstico Estratégico",\n  "layoutType": "bilateral",\n  "nodes": [\n    { "id": "root", "label": "Empresa", "category": "root", "parentId": null }\n  ],\n  "edges": []\n}'}
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 text-slate-100 placeholder:text-slate-500 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />

          {/* Empty Helper */}
          {!rawJsonInput.trim() && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-800 dark:text-slate-100">Como funciona em 3 passos:</div>
              <div>1. Na aba <strong>Exportar guia p/ LLM</strong>, copie ou baixe o arquivo <code>.md</code> com os dados do planejamento.</div>
              <div>2. Envie o guia para sua LLM preferida (ChatGPT, Claude, Gemini etc.) e peça para gerar o mapa no formato JSON especificado.</div>
              <div>3. Cole o JSON aqui em cima para validar os tópicos, vínculos reais e importar direto para o canvas.</div>
            </div>
          )}

          {/* Validation Error */}
          {parsedImport && !parsedImport.ok && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Não foi possível validar o JSON</div>
                <div className="mt-0.5">{parsedImport.error}</div>
              </div>
            </div>
          )}

          {/* Validation Success Preview */}
          {parsedImport && parsedImport.ok && (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-bold text-xs">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>JSON válido e pronto para importar</span>
                  </div>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200">
                    Layout: {parsedImport.map.layoutType}
                  </span>
                </div>

                {/* Editable Map Name */}
                <div>
                  <label
                    htmlFor="import-map-name"
                    className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1"
                  >
                    Nome do mapa mental
                  </label>
                  <input
                    id="import-map-name"
                    type="text"
                    value={customMapName || parsedImport.map.name}
                    onChange={(e) => setCustomMapName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* Metrics Row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-emerald-200/70 dark:border-emerald-900/50">
                    <div className="text-[10px] text-slate-500 flex items-center gap-1">
                      <Layers className="w-3 h-3" /> Tópicos
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {parsedImport.stats.nodeCount}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-emerald-200/70 dark:border-emerald-900/50">
                    <div className="text-[10px] text-slate-500">Conexões</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {parsedImport.stats.edgeCount}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-emerald-200/70 dark:border-emerald-900/50">
                    <div className="text-[10px] text-slate-500">Ligações cruzadas</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {parsedImport.stats.crossLinkCount}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-emerald-200/70 dark:border-emerald-900/50">
                    <div className="text-[10px] text-slate-500 flex items-center gap-1">
                      <Link2 className="w-3 h-3" /> Vínculos reais
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {totalPlanningLinks}
                    </div>
                  </div>
                </div>

                {totalPlanningLinks > 0 && (
                  <div className="flex flex-wrap gap-2 text-[11px] text-emerald-800 dark:text-emerald-200">
                    {parsedImport.stats.linkedObjectivesCount > 0 && (
                      <span>• {parsedImport.stats.linkedObjectivesCount} objetivo(s)</span>
                    )}
                    {parsedImport.stats.linkedIndicatorsCount > 0 && (
                      <span>• {parsedImport.stats.linkedIndicatorsCount} indicador(es)</span>
                    )}
                    {parsedImport.stats.linkedGoalsCount > 0 && (
                      <span>• {parsedImport.stats.linkedGoalsCount} meta(s)</span>
                    )}
                    {parsedImport.stats.linkedDiagnosticsCount > 0 && (
                      <span>• {parsedImport.stats.linkedDiagnosticsCount} diagnóstico(s)</span>
                    )}
                    {parsedImport.stats.linkedActionsCount > 0 && (
                      <span>• {parsedImport.stats.linkedActionsCount} plano(s) 5W2H</span>
                    )}
                  </div>
                )}
              </div>

              {/* Warnings */}
              {parsedImport.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Ajustes automáticos aplicados ({parsedImport.warnings.length})</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                    {parsedImport.warnings.slice(0, 6).map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                    {parsedImport.warnings.length > 6 && (
                      <li>... e mais {parsedImport.warnings.length - 6} aviso(s).</li>
                    )}
                  </ul>
                </div>
              )}

              {/* Destination & Layout Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setImportMode('new')}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    importMode === 'new'
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Criar como novo mapa mental
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Mantém todos os seus mapas existentes intactos.
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!activeMap}
                  onClick={() => setImportMode('replace')}
                  className={`p-3 rounded-xl border text-left transition-colors disabled:opacity-40 cursor-pointer ${
                    importMode === 'replace'
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Substituir o mapa atual {activeMap ? `(${activeMap.name})` : ''}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Salva automaticamente uma cópia de segurança no histórico antes de sobrescrever.
                  </div>
                </button>
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoLayout}
                  onChange={(e) => setAutoLayout(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Organizar posições automaticamente sem sobreposição ao importar</span>
              </label>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
