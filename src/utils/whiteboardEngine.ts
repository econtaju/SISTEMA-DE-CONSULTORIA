import type {
  CalcCardData,
  CalcCardOperation,
  CalcFormat,
  GeometricShapeType,
  ImageNodeData,
  MindMapEdge,
  MindMapEdgeStyle,
  MindMapFontFamily,
  MindMapLayerOrder,
  MindMapLayoutType,
  MindMapNode,
  SheetNodeData,
  WhiteboardElementKind,
} from '../types';
import { applyMindMapLayout } from './mindMapLayout';
import { createSheetTemplateData } from './calcEngine';
import { createDefaultImageData } from './imageAnnotationEngine';

export const WHITEBOARD_GRID_SIZE = 20;

export type CanvasGridStyle = 'lines' | 'dots' | 'none';

export type WhiteboardToolMode =
  | 'select'
  | 'pan'
  | 'card'
  | 'text'
  | 'sticky'
  | 'sequence'
  | 'arrow'
  | 'frame'
  | 'shape'
  | 'sheet'
  | 'calc_card'
  | 'laser';

export const GEOMETRIC_SHAPE_OPTIONS: { id: GeometricShapeType; label: string; shortLabel: string }[] = [
  { id: 'rectangle', label: 'Quadrado / Retângulo', shortLabel: 'Retângulo' },
  { id: 'ellipse', label: 'Círculo / Elipse', shortLabel: 'Círculo' },
  { id: 'diamond', label: 'Losango', shortLabel: 'Losango' },
  { id: 'triangle', label: 'Triângulo', shortLabel: 'Triângulo' },
];

export interface FontPreset {
  id: MindMapFontFamily;
  label: string;
  shortLabel: string;
  cssFamily: string;
}

export const WHITEBOARD_FONT_PRESETS: FontPreset[] = [
  {
    id: 'sans',
    label: 'Moderna (Sans)',
    shortLabel: 'Moderna',
    cssFamily: "var(--font-sans, 'Plus Jakarta Sans', system-ui, sans-serif)",
  },
  {
    id: 'hand',
    label: 'Lousa (Manuscrita)',
    shortLabel: 'Lousa',
    cssFamily: "var(--font-hand, 'Caveat', cursive)",
  },
  {
    id: 'display',
    label: 'Executiva (Display)',
    shortLabel: 'Executiva',
    cssFamily: "var(--font-display, 'Manrope', system-ui, sans-serif)",
  },
  {
    id: 'serif',
    label: 'Editorial (Serifada)',
    shortLabel: 'Editorial',
    cssFamily: "var(--font-serif, 'Fraunces', Georgia, serif)",
  },
  {
    id: 'mono',
    label: 'Técnica (Mono)',
    shortLabel: 'Mono',
    cssFamily: "var(--font-mono, 'JetBrains Mono', monospace)",
  },
];

export const WHITEBOARD_FONT_SIZES: { px: number; label: string }[] = [
  { px: 12, label: 'P' },
  { px: 14, label: 'M' },
  { px: 18, label: 'G' },
  { px: 24, label: 'XG' },
  { px: 32, label: 'Tít' },
];

export function snapPositionToGrid(
  pos: { x: number; y: number },
  gridSize: number = WHITEBOARD_GRID_SIZE,
  enabled: boolean = true
): { x: number; y: number } {
  if (!enabled || gridSize <= 1) {
    return { x: Math.round(pos.x), y: Math.round(pos.y) };
  }
  return {
    x: Math.round(pos.x / gridSize) * gridSize,
    y: Math.round(pos.y / gridSize) * gridSize,
  };
}

/**
 * Determines whether a node belongs to the free Whiteboard layer (cards, text, sticky notes,
 * photos, frames, sequences) vs. the hierarchical Mind Map tree.
 */
export function isWhiteboardNode(node: MindMapNode): boolean {
  if (node.elementKind && node.elementKind !== 'mindmap') return true;
  if (node.shape === 'text' || node.shape === 'frame') return true;
  if (node.isNote && !node.parentId) return true;
  if (node.manualPosition && !node.parentId && node.category !== 'root') return true;
  return false;
}

export function resolveNodeFontCss(fontFamily?: MindMapFontFamily): string {
  const found = WHITEBOARD_FONT_PRESETS.find((f) => f.id === fontFamily);
  return found ? found.cssFamily : WHITEBOARD_FONT_PRESETS[0].cssFamily;
}

export function resolveNodeFontSizePx(node: Pick<MindMapNode, 'fontSize' | 'size' | 'category' | 'elementKind' | 'fontFamily'>): number {
  let base = 14;
  if (typeof node.fontSize === 'number' && Number.isFinite(node.fontSize) && node.fontSize >= 10 && node.fontSize <= 64) {
    base = Math.round(node.fontSize);
  } else if (node.elementKind === 'text') {
    base = 20;
  } else if (node.elementKind === 'frame') {
    base = 15;
  } else if (node.size === 'lg' || node.category === 'root') {
    base = 16;
  } else if (node.size === 'sm') {
    base = 12;
  }
  // Optical compensation: handwriting font has smaller x-height
  if (node.fontFamily === 'hand') {
    return Math.min(64, Math.round(base * 1.28));
  }
  return base;
}

export interface CreateWhiteboardNodeOptions {
  id?: string;
  label?: string;
  description?: string;
  color?: string;
  bgColor?: string;
  textColor?: string;
  imageUrl?: string;
  fontFamily?: MindMapFontFamily;
  fontSize?: number;
  width?: number;
  height?: number;
  stepNumber?: number;
  geometricShape?: GeometricShapeType;
  lockAspectRatio?: boolean;
  borderWidth?: number;
  sheetTemplate?: 'blank' | 'dre' | 'meta' | 'pricing';
  sheetData?: SheetNodeData;
  calcCode?: string;
  calcMode?: 'card' | 'scientific';
  calcValue?: number | null;
  calcOperation?: CalcCardOperation;
  calcFormula?: string;
  calcFormat?: Exclude<CalcFormat, 'auto' | 'text'>;
  calcData?: CalcCardData;
  imageRefCode?: string;
  imageData?: ImageNodeData;
  referencedImageIds?: string[];
  snap?: boolean;
}

export function createWhiteboardNode(
  kind: Exclude<WhiteboardElementKind, 'mindmap'> | 'mindmap_root',
  rawPosition: { x: number; y: number },
  opts: CreateWhiteboardNodeOptions = {}
): MindMapNode {
  const pos = snapPositionToGrid(rawPosition, WHITEBOARD_GRID_SIZE, opts.snap !== false);
  const id = opts.id || `wb-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  if (kind === 'mindmap_root') {
    return {
      id,
      label: opts.label || 'Novo Mapa Mental',
      description: opts.description || 'Pressione Tab para ramificar',
      category: 'root',
      elementKind: 'mindmap',
      color: opts.color || '#C99D2E',
      bgColor: opts.bgColor || '#0F172A',
      textColor: opts.textColor || '#FFFFFF',
      shape: 'pill',
      size: 'lg',
      fontFamily: opts.fontFamily || 'display',
      fontSize: opts.fontSize || 16,
      fontWeight: 'bold',
      icon: 'compass',
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'text') {
    return {
      id,
      label: opts.label || 'Escreva seu texto aqui...',
      description: opts.description || '',
      category: 'custom',
      elementKind: 'text',
      color: opts.color || '#C99D2E',
      bgColor: 'transparent',
      borderStyle: 'none',
      borderWidth: 0,
      shape: 'text',
      fontFamily: opts.fontFamily || 'hand',
      fontSize: opts.fontSize || 22,
      fontWeight: 'semibold',
      textAlign: 'left',
      width: opts.width || 280,
      icon: 'none',
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'sticky') {
    return {
      id,
      label: opts.label || 'Anotação rápida',
      description: opts.description || '',
      category: 'custom',
      elementKind: 'sticky',
      color: opts.color || '#EAB308',
      bgColor: opts.bgColor || '#FEF9C3',
      textColor: opts.textColor || '#422006',
      shape: 'note',
      borderStyle: 'solid',
      borderWidth: 1.5,
      fontFamily: opts.fontFamily || 'hand',
      fontSize: opts.fontSize || 16,
      fontWeight: 'semibold',
      textAlign: 'left',
      width: opts.width || 220,
      showDescription: true,
      icon: 'none',
      isNote: true,
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'image') {
    const imgUrl = opts.imageUrl || '';
    return {
      id,
      label: opts.label || 'Foto / Referência',
      description: opts.description || '',
      category: 'custom',
      elementKind: 'image',
      color: opts.color || '#C99D2E',
      shape: 'rounded',
      borderStyle: 'solid',
      borderWidth: 1.5,
      fontFamily: opts.fontFamily || 'sans',
      fontSize: opts.fontSize || 13,
      fontWeight: 'semibold',
      textAlign: 'left',
      width: opts.width || 360,
      height: opts.height || 260,
      imageUrl: imgUrl,
      imageData: opts.imageData || createDefaultImageData(opts.imageRefCode || 'IMG-1', imgUrl || undefined),
      icon: 'none',
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'frame') {
    return {
      id,
      label: opts.label || 'Quadro / Seção',
      description: opts.description || 'Agrupe cards e ideias nesta área',
      category: 'custom',
      elementKind: 'frame',
      color: opts.color || '#C99D2E',
      bgColor: opts.bgColor || 'rgba(212, 175, 55, 0.04)',
      shape: 'frame',
      borderStyle: 'dashed',
      borderWidth: 2,
      fontFamily: opts.fontFamily || 'display',
      fontSize: opts.fontSize || 15,
      fontWeight: 'bold',
      textAlign: 'left',
      width: opts.width || 520,
      height: opts.height || 340,
      showDescription: true,
      icon: 'none',
      isGroup: true,
      locked: false,
      layerOrder: 'back',
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'sequence_step') {
    const stepNum = opts.stepNumber ?? 1;
    return {
      id,
      label: opts.label || `Etapa ${stepNum}`,
      description: opts.description || 'Descreva o que acontece nesta etapa.',
      category: 'custom',
      elementKind: 'sequence_step',
      stepNumber: stepNum,
      color: opts.color || '#C99D2E',
      shape: 'rounded',
      borderStyle: 'solid',
      borderWidth: 1.5,
      fontFamily: opts.fontFamily || 'sans',
      fontSize: opts.fontSize || 14,
      fontWeight: 'semibold',
      textAlign: 'left',
      width: opts.width || 240,
      showDescription: true,
      icon: 'none',
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'shape') {
    const geom = opts.geometricShape || 'rectangle';
    const lock = opts.lockAspectRatio !== undefined ? opts.lockAspectRatio : true;
    const defaultW = opts.width || 160;
    const defaultH = opts.height || (lock ? defaultW : 120);
    return {
      id,
      label: opts.label ?? '',
      description: opts.description || '',
      category: 'custom',
      elementKind: 'shape',
      geometricShape: geom,
      lockAspectRatio: lock,
      color: opts.color || '#C99D2E',
      bgColor: opts.bgColor ?? 'rgba(201, 157, 46, 0.10)',
      shape: geom === 'diamond' ? 'diamond' : 'rect',
      borderStyle: 'solid',
      borderWidth: opts.borderWidth ?? 2,
      fontFamily: opts.fontFamily || 'sans',
      fontSize: opts.fontSize || 15,
      fontWeight: 'semibold',
      textAlign: 'center',
      width: defaultW,
      height: defaultH,
      showDescription: false,
      icon: 'none',
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'sheet') {
    const tpl = createSheetTemplateData(opts.sheetTemplate || 'blank');
    return {
      id,
      label: opts.label || tpl.label,
      description: opts.description || '',
      category: 'custom',
      elementKind: 'sheet',
      sheetData: opts.sheetData || tpl.sheetData,
      color: opts.color || '#C99D2E',
      shape: 'rounded',
      borderStyle: 'solid',
      borderWidth: 1,
      fontFamily: opts.fontFamily || 'sans',
      fontSize: opts.fontSize || 13,
      fontWeight: 'semibold',
      textAlign: 'left',
      width: opts.width || tpl.width,
      height: opts.height || tpl.height,
      showDescription: false,
      icon: 'none',
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  if (kind === 'calc_card') {
    const code = (opts.calcCode || 'V1').toUpperCase();
    const isScientific = opts.calcMode === 'scientific' || opts.calcData?.mode === 'scientific';
    const calcData: CalcCardData = opts.calcData || {
      code,
      mode: isScientific ? 'scientific' : 'card',
      value: opts.calcValue !== undefined ? opts.calcValue : isScientific ? 0 : 10000,
      operation: opts.calcOperation || 'manual',
      formula: opts.calcFormula || '',
      expression: isScientific ? '' : undefined,
      angleMode: isScientific ? 'deg' : undefined,
      history: isScientific ? [] : undefined,
      format: opts.calcFormat || (isScientific ? 'number' : 'currency'),
      decimals:
        opts.calcFormat === 'percent'
          ? 1
          : opts.calcFormat === 'number' || isScientific
          ? 2
          : 2,
      stepPct: 10,
    };
    return {
      id,
      label:
        opts.label ||
        (isScientific
          ? `Calculadora Científica (${code})`
          : calcData.operation === 'manual'
          ? `Valor ${code}`
          : `Resultado ${code}`),
      description: opts.description || '',
      category: 'custom',
      elementKind: 'calc_card',
      calcData,
      color: opts.color || (calcData.operation === 'manual' ? '#C99D2E' : '#10B981'),
      shape: 'rounded',
      borderStyle: 'solid',
      borderWidth: 1.5,
      fontFamily: opts.fontFamily || 'sans',
      fontSize: opts.fontSize || 14,
      fontWeight: 'semibold',
      textAlign: 'left',
      width: opts.width || (isScientific ? 340 : 240),
      showDescription: false,
      icon: 'none',
      manualPosition: true,
      x: pos.x,
      y: pos.y,
      parentId: null,
    };
  }

  // Default: rich Excalidraw-style customizable Card
  return {
    id,
    label: opts.label || 'Novo Card',
    description: opts.description || 'Clique duas vezes para escrever ou personalize no painel lateral.',
    category: 'custom',
    elementKind: 'card',
    color: opts.color || '#C99D2E',
    shape: 'rounded',
    borderStyle: 'solid',
    borderWidth: 1.5,
    fontFamily: opts.fontFamily || 'sans',
    fontSize: opts.fontSize || 15,
    fontWeight: 'semibold',
    textAlign: 'left',
    width: opts.width || 260,
    showDescription: true,
    icon: 'none',
    manualPosition: true,
    x: pos.x,
    y: pos.y,
    parentId: null,
  };
}

export type SequenceTemplateId =
  | 'linear_3'
  | 'linear_5'
  | 'steps_substeps'
  | 'decision_flow'
  | 'pdca_cycle'
  | 'funnel_journey';

export interface SequenceTemplateOption {
  id: SequenceTemplateId;
  label: string;
  shortLabel: string;
  description: string;
  badge: string;
}

export const SEQUENCE_TEMPLATES: SequenceTemplateOption[] = [
  {
    id: 'linear_3',
    label: 'Sequência Linear (3 Etapas)',
    shortLabel: 'Linear 3',
    description: 'Diagnóstico → Plano & Prioridades → Execução & Revisão',
    badge: '3 etapas',
  },
  {
    id: 'linear_5',
    label: 'Projeto Completo (5 Etapas)',
    shortLabel: 'Linear 5',
    description: 'Descoberta → Diagnóstico → Estratégia → Execução → Monitoramento',
    badge: '5 etapas',
  },
  {
    id: 'steps_substeps',
    label: 'Etapas com Subetapas',
    shortLabel: 'Com Subetapas',
    description: '3 etapas principais em linha com seta para frente + 2 subetapas em cada',
    badge: '3 + 6 sub',
  },
  {
    id: 'decision_flow',
    label: 'Fluxo de Decisão (Sim / Não)',
    shortLabel: 'Decisão',
    description: 'Entrada → Análise → Decisão bifurcada em caminho Sim e Não',
    badge: 'Bifurcação',
  },
  {
    id: 'pdca_cycle',
    label: 'Ciclo PDCA (Contínuo)',
    shortLabel: 'PDCA',
    description: 'Plan → Do → Check → Act em ciclo fechado de melhoria contínua',
    badge: 'Ciclo 2×2',
  },
  {
    id: 'funnel_journey',
    label: 'Jornada / Funil (4 Etapas)',
    shortLabel: 'Funil',
    description: 'Atração → Qualificação → Proposta → Onboarding & Entrega',
    badge: '4 etapas',
  },
];

/**
 * Generates a ready-to-use sequence based on the chosen consulting template.
 */
export function createSequenceTemplate(
  templateId: SequenceTemplateId,
  startPos: { x: number; y: number },
  options: { snap?: boolean; accentColor?: string } = {}
): { nodes: MindMapNode[]; edges: MindMapEdge[] } {
  const snap = options.snap !== false;
  const accent = options.accentColor || '#C99D2E';
  const basePos = snapPositionToGrid(startPos, WHITEBOARD_GRID_SIZE, snap);
  const stamp = Date.now();

  if (templateId === 'linear_3') {
    return createSequenceChain(basePos, 3, { snap, accentColor: accent });
  }

  if (templateId === 'linear_5') {
    const steps = [
      { label: '1. Descoberta', desc: 'Entender contexto, escopo e expectativas.', color: '#0EA5E9' },
      { label: '2. Diagnóstico', desc: 'Levantar dados, gargalos e oportunidades.', color: '#C99D2E' },
      { label: '3. Estratégia', desc: 'Definir metas, KPIs e prioridades.', color: '#8B5CF6' },
      { label: '4. Implementação', desc: 'Executar planos de ação com responsáveis.', color: '#10B981' },
      { label: '5. Monitoramento', desc: 'Acompanhar indicadores e corrigir rota.', color: '#F59E0B' },
    ];
    const cardW = 220;
    const stride = cardW + 60;
    const nodes: MindMapNode[] = [];
    const edges: MindMapEdge[] = [];
    steps.forEach((st, i) => {
      const node = createWhiteboardNode(
        'sequence_step',
        { x: basePos.x + i * stride, y: basePos.y },
        {
          id: `seq5-${stamp}-${i + 1}`,
          label: st.label,
          description: st.desc,
          color: st.color,
          width: cardW,
          stepNumber: i + 1,
          snap,
        }
      );
      nodes.push(node);
      if (i > 0) {
        const prev = nodes[i - 1];
        edges.push({
          id: `e-seq5-${prev.id}-${node.id}`,
          source: prev.id,
          target: node.id,
          color: st.color,
          strokeWidth: 2,
          edgeStyle: 'straight',
          arrowEnd: true,
          isCrossLink: false,
        });
      }
    });
    return { nodes, edges };
  }

  if (templateId === 'steps_substeps') {
    const phases = [
      {
        label: '1. Diagnóstico',
        desc: 'Mapear cenário atual e indicadores.',
        color: '#C99D2E',
        subs: [
          { label: '1.1 Coleta de Dados', desc: 'DRE, vendas, processos e entrevistas.' },
          { label: '1.2 Matriz de Gargalos', desc: 'Priorizar problemas por impacto.' },
        ],
      },
      {
        label: '2. Planejamento',
        desc: 'Estruturar metas e plano de ação.',
        color: '#6366F1',
        subs: [
          { label: '2.1 Definição de Metas', desc: 'Alvos mensais e responsáveis.' },
          { label: '2.2 Cronograma', desc: 'Marcos semanais e entregáveis.' },
        ],
      },
      {
        label: '3. Execução & Controle',
        desc: 'Rodar rituais e medir resultados.',
        color: '#10B981',
        subs: [
          { label: '3.1 Rituais de Acompanhamento', desc: 'Reuniões de status e desbloqueios.' },
          { label: '3.2 Revisão de Resultados', desc: 'Comparar realizado vs. meta.' },
        ],
      },
    ];
    const cardW = 240;
    const strideX = cardW + 80;
    const subGapY = 150;
    const nodes: MindMapNode[] = [];
    const edges: MindMapEdge[] = [];
    const mainNodes: MindMapNode[] = [];

    phases.forEach((phase, i) => {
      const mainX = basePos.x + i * strideX;
      const mainNode = createWhiteboardNode(
        'sequence_step',
        { x: mainX, y: basePos.y },
        {
          id: `seqsub-m-${stamp}-${i + 1}`,
          label: phase.label,
          description: phase.desc,
          color: phase.color,
          width: cardW,
          stepNumber: i + 1,
          snap,
        }
      );
      mainNodes.push(mainNode);
      nodes.push(mainNode);

      if (i > 0) {
        const prevMain = mainNodes[i - 1];
        edges.push({
          id: `e-seqsub-main-${prevMain.id}-${mainNode.id}`,
          source: prevMain.id,
          target: mainNode.id,
          color: phase.color,
          strokeWidth: 2.5,
          edgeStyle: 'straight',
          arrowEnd: true,
          isCrossLink: false,
        });
      }

      let prevSubId = mainNode.id;
      phase.subs.forEach((sub, sIdx) => {
        const subNode = createWhiteboardNode(
          'sequence_step',
          { x: mainX + 10, y: basePos.y + (sIdx + 1) * subGapY },
          {
            id: `seqsub-s-${stamp}-${i + 1}-${sIdx + 1}`,
            label: sub.label,
            description: sub.desc,
            color: phase.color,
            width: cardW - 20,
            stepNumber: (i + 1) * 10 + (sIdx + 1),
            snap,
          }
        );
        subNode.parentId = mainNode.id;
        nodes.push(subNode);
        edges.push({
          id: `e-seqsub-sub-${prevSubId}-${subNode.id}`,
          source: prevSubId,
          target: subNode.id,
          color: phase.color,
          strokeWidth: 1.5,
          edgeStyle: 'step',
          arrowEnd: true,
          isCrossLink: false,
        });
        prevSubId = subNode.id;
      });
    });

    return { nodes, edges };
  }

  if (templateId === 'decision_flow') {
    const cardW = 220;
    const n1 = createWhiteboardNode('sequence_step', { x: basePos.x, y: basePos.y }, {
      id: `seqdec-${stamp}-1`,
      label: '1. Entrada / Demanda',
      description: 'Receber solicitação, oportunidade ou alerta.',
      color: '#0EA5E9',
      width: cardW,
      stepNumber: 1,
      snap,
    });
    const n2 = createWhiteboardNode('sequence_step', { x: basePos.x + 280, y: basePos.y }, {
      id: `seqdec-${stamp}-2`,
      label: '2. Análise & Critério',
      description: 'Validar viabilidade, retorno e recursos.',
      color: '#C99D2E',
      width: cardW,
      stepNumber: 2,
      snap,
    });
    const n3 = createWhiteboardNode('sequence_step', { x: basePos.x + 560, y: basePos.y - 90 }, {
      id: `seqdec-${stamp}-3a`,
      label: '3A. Aprovado (Sim)',
      description: 'Iniciar execução e alocar responsáveis.',
      color: '#10B981',
      width: cardW,
      stepNumber: 3,
      snap,
    });
    const n4 = createWhiteboardNode('sequence_step', { x: basePos.x + 560, y: basePos.y + 90 }, {
      id: `seqdec-${stamp}-3b`,
      label: '3B. Ajustar (Não)',
      description: 'Revisar escopo, renegociar ou arquivar.',
      color: '#F43F5E',
      width: cardW,
      stepNumber: 4,
      snap,
    });
    const edges: MindMapEdge[] = [
      {
        id: `e-seqdec-${n1.id}-${n2.id}`,
        source: n1.id,
        target: n2.id,
        color: '#C99D2E',
        strokeWidth: 2,
        edgeStyle: 'straight',
        arrowEnd: true,
        isCrossLink: false,
      },
      {
        id: `e-seqdec-${n2.id}-${n3.id}`,
        source: n2.id,
        target: n3.id,
        label: 'Sim',
        color: '#10B981',
        strokeWidth: 2,
        edgeStyle: 'bezier',
        arrowEnd: true,
        isCrossLink: false,
      },
      {
        id: `e-seqdec-${n2.id}-${n4.id}`,
        source: n2.id,
        target: n4.id,
        label: 'Não',
        color: '#F43F5E',
        strokeWidth: 2,
        edgeStyle: 'bezier',
        arrowEnd: true,
        isCrossLink: false,
      },
    ];
    return { nodes: [n1, n2, n3, n4], edges };
  }

  if (templateId === 'pdca_cycle') {
    const cardW = 230;
    const gapX = 320;
    const gapY = 180;
    const p = createWhiteboardNode('sequence_step', { x: basePos.x, y: basePos.y }, {
      id: `seqpdca-${stamp}-1`,
      label: 'P · Planejar (Plan)',
      description: 'Definir metas, hipóteses e plano de ação.',
      color: '#3B82F6',
      width: cardW,
      stepNumber: 1,
      snap,
    });
    const d = createWhiteboardNode('sequence_step', { x: basePos.x + gapX, y: basePos.y }, {
      id: `seqpdca-${stamp}-2`,
      label: 'D · Executar (Do)',
      description: 'Implementar ações e treinar a equipe.',
      color: '#10B981',
      width: cardW,
      stepNumber: 2,
      snap,
    });
    const c = createWhiteboardNode('sequence_step', { x: basePos.x + gapX, y: basePos.y + gapY }, {
      id: `seqpdca-${stamp}-3`,
      label: 'C · Verificar (Check)',
      description: 'Medir resultados e comparar com as metas.',
      color: '#F59E0B',
      width: cardW,
      stepNumber: 3,
      snap,
    });
    const a = createWhiteboardNode('sequence_step', { x: basePos.x, y: basePos.y + gapY }, {
      id: `seqpdca-${stamp}-4`,
      label: 'A · Agir (Act)',
      description: 'Padronizar ganhos e corrigir desvios.',
      color: '#8B5CF6',
      width: cardW,
      stepNumber: 4,
      snap,
    });
    const edges: MindMapEdge[] = [
      {
        id: `e-pdca-${p.id}-${d.id}`,
        source: p.id,
        target: d.id,
        color: '#3B82F6',
        strokeWidth: 2,
        edgeStyle: 'straight',
        arrowEnd: true,
        isCrossLink: false,
      },
      {
        id: `e-pdca-${d.id}-${c.id}`,
        source: d.id,
        target: c.id,
        color: '#10B981',
        strokeWidth: 2,
        edgeStyle: 'straight',
        arrowEnd: true,
        isCrossLink: false,
      },
      {
        id: `e-pdca-${c.id}-${a.id}`,
        source: c.id,
        target: a.id,
        color: '#F59E0B',
        strokeWidth: 2,
        edgeStyle: 'straight',
        arrowEnd: true,
        isCrossLink: false,
      },
      {
        id: `e-pdca-cycle-back-${a.id}-${p.id}`,
        source: a.id,
        target: p.id,
        label: 'Novo ciclo',
        color: '#8B5CF6',
        strokeWidth: 2,
        edgeStyle: 'bezier',
        dashed: true,
        arrowEnd: true,
        isCrossLink: true,
      },
    ];
    return { nodes: [p, d, c, a], edges };
  }

  // funnel_journey
  const funnelSteps = [
    { label: '1. Atração & Leads', desc: 'Canais de aquisição e geração de demanda.', color: '#0EA5E9' },
    { label: '2. Qualificação', desc: 'Diagnóstico comercial e fit do cliente.', color: '#C99D2E' },
    { label: '3. Proposta & Fechamento', desc: 'Apresentação de valor, negociação e contrato.', color: '#8B5CF6' },
    { label: '4. Onboarding & Entrega', desc: 'Ativação rápida, retenção e expansão.', color: '#10B981' },
  ];
  const cardW = 230;
  const stride = cardW + 70;
  const nodes: MindMapNode[] = [];
  const edges: MindMapEdge[] = [];
  funnelSteps.forEach((st, i) => {
    const node = createWhiteboardNode(
      'sequence_step',
      { x: basePos.x + i * stride, y: basePos.y },
      {
        id: `seqfun-${stamp}-${i + 1}`,
        label: st.label,
        description: st.desc,
        color: st.color,
        width: cardW,
        stepNumber: i + 1,
        snap,
      }
    );
    nodes.push(node);
    if (i > 0) {
      const prev = nodes[i - 1];
      edges.push({
        id: `e-seqfun-${prev.id}-${node.id}`,
        source: prev.id,
        target: node.id,
        color: st.color,
        strokeWidth: 2,
        edgeStyle: 'straight',
        arrowEnd: true,
        isCrossLink: false,
      });
    }
  });
  return { nodes, edges };
}

/**
 * Generates a ready-to-use horizontal sequence of connected cards (Etapa 1 -> Etapa 2 -> Etapa 3)
 * with crisp grid alignment and arrowheads.
 */
export function createSequenceChain(
  startPos: { x: number; y: number },
  stepCount: number = 3,
  options: { snap?: boolean; accentColor?: string; startIndex?: number } = {}
): { nodes: MindMapNode[]; edges: MindMapEdge[] } {
  const count = Math.max(2, Math.min(8, Math.round(stepCount)));
  const snap = options.snap !== false;
  const accent = options.accentColor || '#C99D2E';
  const startIndex = options.startIndex ?? 1;
  const basePos = snapPositionToGrid(startPos, WHITEBOARD_GRID_SIZE, snap);
  const cardWidth = 240;
  const gapX = 80;
  const stepStride = cardWidth + gapX; // 320px = 16 grid cells

  const defaultSteps = [
    { label: '1. Diagnóstico', desc: 'Levantar fatos, números e gargalos.' },
    { label: '2. Plano & Prioridades', desc: 'Definir responsáveis, metas e prazos.' },
    { label: '3. Execução & Revisão', desc: 'Acompanhar indicadores e ajustar rota.' },
  ];

  const createdNodes: MindMapNode[] = [];
  const createdEdges: MindMapEdge[] = [];
  const stamp = Date.now();

  for (let i = 0; i < count; i++) {
    const stepNumber = startIndex + i;
    const preset = defaultSteps[i];
    const node = createWhiteboardNode(
      'sequence_step',
      { x: basePos.x + i * stepStride, y: basePos.y },
      {
        id: `seq-${stamp}-${i + 1}`,
        label: preset ? preset.label : `Etapa ${stepNumber}`,
        description: preset ? preset.desc : 'Descreva o entregável desta etapa.',
        color: accent,
        width: cardWidth,
        stepNumber,
        snap,
      }
    );
    createdNodes.push(node);

    if (i > 0) {
      const prev = createdNodes[i - 1];
      createdEdges.push({
        id: `e-seq-${prev.id}-${node.id}`,
        source: prev.id,
        target: node.id,
        color: accent,
        strokeWidth: 2,
        edgeStyle: 'straight',
        arrowEnd: true,
        isCrossLink: false,
      });
    }
  }

  return { nodes: createdNodes, edges: createdEdges };
}

/**
 * Appends a new sequence step directly to the right of `sourceNode` and connects it with an arrow.
 */
export function createNextSequenceStep(
  sourceNode: MindMapNode,
  existingNodes: MindMapNode[],
  options: { snap?: boolean } = {}
): { node: MindMapNode; edge: MindMapEdge } {
  const snap = options.snap !== false;
  const srcWidth = sourceNode.width || 240;
  const nextStepNum = (sourceNode.stepNumber || 1) + 1;

  // Avoid landing directly on top of another existing card at the same coordinate
  let targetX = sourceNode.x + srcWidth + 80;
  let targetY = sourceNode.y;
  let safety = 0;
  while (
    safety < 12 &&
    existingNodes.some((n) => Math.abs(n.x - targetX) < 40 && Math.abs(n.y - targetY) < 40)
  ) {
    targetY += 140;
    safety += 1;
  }

  const nextNode = createWhiteboardNode(
    'sequence_step',
    { x: targetX, y: targetY },
    {
      label: `Etapa ${nextStepNum}`,
      description: 'Próximo passo conectado.',
      color: sourceNode.color || '#C99D2E',
      bgColor: sourceNode.bgColor,
      textColor: sourceNode.textColor,
      fontFamily: sourceNode.fontFamily || 'sans',
      fontSize: sourceNode.fontSize || 14,
      width: srcWidth,
      stepNumber: nextStepNum,
      snap,
    }
  );

  const edge: MindMapEdge = {
    id: `e-arrow-${sourceNode.id}-${nextNode.id}`,
    source: sourceNode.id,
    target: nextNode.id,
    color: sourceNode.color || '#C99D2E',
    strokeWidth: 2,
    edgeStyle: 'straight',
    arrowEnd: true,
    isCrossLink: false,
  };

  return { node: nextNode, edge };
}

const ALLOWED_IMAGE_DATA_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const MAX_IMAGE_DATA_CHARS = 2_200_000; // ~1.6MB binary cap for fast SQLite JSON persistence

export function validateImageSource(raw: string): { ok: boolean; url?: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Informe uma URL ou selecione um arquivo de imagem.' };
  }
  if (trimmed.startsWith('data:image/')) {
    if (trimmed.length > MAX_IMAGE_DATA_CHARS) {
      return {
        ok: false,
        error: 'A imagem é muito grande. Tente uma foto menor (até ~1,5 MB).',
      };
    }
    if (!ALLOWED_IMAGE_DATA_RE.test(trimmed)) {
      return {
        ok: false,
        error: 'Formato de imagem não suportado. Use PNG, JPG, WebP ou GIF.',
      };
    }
    return { ok: true, url: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return { ok: true, url: parsed.toString() };
    }
    return { ok: false, error: 'Apenas links http:// ou https:// são permitidos.' };
  } catch {
    return { ok: false, error: 'Endereço de imagem inválido.' };
  }
}

/**
 * Organizes ONLY the hierarchical Mind Map nodes using `applyMindMapLayout`
 * while preserving free Whiteboard elements (cards, text, photos, sticky notes, frames, sequences)
 * at their exact aligned canvas coordinates.
 */
export function applyHybridMindMapLayout(
  nodes: MindMapNode[],
  edges: MindMapEdge[],
  layoutType: MindMapLayoutType
): { nodes: MindMapNode[]; edges: MindMapEdge[] } {
  const mindMapNodes = nodes.filter((n) => !isWhiteboardNode(n));
  const whiteboardNodes = nodes.filter((n) => isWhiteboardNode(n));

  if (mindMapNodes.length === 0) {
    return { nodes, edges };
  }

  const mmIds = new Set(mindMapNodes.map((n) => n.id));
  const mmEdges = edges.filter((e) => mmIds.has(e.source) && mmIds.has(e.target));
  const otherEdges = edges.filter((e) => !mmIds.has(e.source) || !mmIds.has(e.target));

  const laidOut = applyMindMapLayout(mindMapNodes, mmEdges, layoutType);
  return {
    nodes: [...laidOut.nodes, ...whiteboardNodes],
    edges: [...laidOut.edges, ...otherEdges],
  };
}

/**
 * Computes the bounding rectangle of a geometric shape being drawn via pointer drag.
 * Supports all 4 drag quadrants, optional equal-sides (1:1) proportion lock, and 20px grid snapping.
 */
export function computeDrawnShapeRect(
  start: { x: number; y: number },
  current: { x: number; y: number },
  opts: { lockAspectRatio: boolean; snap: boolean; gridSize?: number; minSize?: number }
): { x: number; y: number; width: number; height: number } {
  const grid = opts.gridSize ?? WHITEBOARD_GRID_SIZE;
  const minSize = opts.minSize ?? 40;
  const s = snapPositionToGrid(start, grid, opts.snap);
  const c = snapPositionToGrid(current, grid, opts.snap);

  let dx = c.x - s.x;
  let dy = c.y - s.y;

  if (opts.lockAspectRatio) {
    const side = Math.max(minSize, Math.abs(dx), Math.abs(dy));
    const snappedSide = opts.snap ? Math.max(minSize, Math.round(side / grid) * grid) : Math.round(side);
    const x = dx < 0 ? s.x - snappedSide : s.x;
    const y = dy < 0 ? s.y - snappedSide : s.y;
    return { x, y, width: snappedSide, height: snappedSide };
  }

  const rawW = Math.max(minSize, Math.abs(dx));
  const rawH = Math.max(minSize, Math.abs(dy));
  const width = opts.snap ? Math.max(minSize, Math.round(rawW / grid) * grid) : Math.round(rawW);
  const height = opts.snap ? Math.max(minSize, Math.round(rawH / grid) * grid) : Math.round(rawH);
  const x = dx < 0 ? s.x - width : s.x;
  const y = dy < 0 ? s.y - height : s.y;
  return { x, y, width, height };
}

/**
 * Computes updated width/height from direct numeric editor inputs while respecting equal-sides lock.
 */
export function computeResizedDimensions(
  currentWidth: number,
  currentHeight: number,
  nextValue: number,
  axis: 'width' | 'height',
  lockAspectRatio: boolean
): { width: number; height: number } {
  const clamped = Math.max(40, Math.min(1600, Math.round(nextValue || 40)));
  if (lockAspectRatio) {
    return { width: clamped, height: clamped };
  }
  return axis === 'width'
    ? { width: clamped, height: Math.max(40, Math.round(currentHeight || 120)) }
    : { width: Math.max(40, Math.round(currentWidth || 160)), height: clamped };
}

export interface LaserTrailPoint {
  x: number;
  y: number;
  t: number;
}

/**
 * Drops expired laser trail samples older than `ttlMs`.
 */
export function pruneLaserPoints(
  points: LaserTrailPoint[],
  nowMs: number,
  ttlMs: number = 1400
): LaserTrailPoint[] {
  if (points.length === 0) return points;
  return points.filter((p) => nowMs - p.t <= ttlMs);
}

/**
 * Smooth ease-out opacity for a laser ribbon segment of age `ageMs`.
 */
export function computeLaserSegmentAlpha(ageMs: number, ttlMs: number = 1400): number {
  if (ageMs <= 0) return 1;
  if (ageMs >= ttlMs) return 0;
  const remaining = 1 - ageMs / ttlMs;
  return Number((remaining * remaining).toFixed(4));
}

export interface EdgeStyleOption {
  id: MindMapEdgeStyle;
  label: string;
  description: string;
}

export const EDGE_STYLE_OPTIONS: EdgeStyleOption[] = [
  { id: 'straight', label: 'Reta', description: 'Linha reta direta entre os elementos' },
  { id: 'bezier', label: 'Curva', description: 'Curva suave contínua' },
  { id: 'step', label: 'Ortogonal', description: 'Cantos arredondados em 90°' },
  { id: 'zigzag', label: 'Ziguezague', description: 'Degrau linear em ângulo reto de 90°' },
];

export function resolveEdgeFlowType(
  edgeStyle?: MindMapEdgeStyle
): 'straight' | 'default' | 'smoothstep' | 'step' {
  if (edgeStyle === 'straight') return 'straight';
  if (edgeStyle === 'step') return 'smoothstep';
  if (edgeStyle === 'zigzag') return 'step';
  return 'default';
}

/**
 * Picks facing source/target handles using true node centers so straight, curved,
 * orthogonal, and zigzag arrows run linearly without looping back around cards.
 */
export function resolveLinearEdgeHandles(
  src: Pick<MindMapNode, 'x' | 'y' | 'width' | 'height'>,
  tgt: Pick<MindMapNode, 'x' | 'y' | 'width' | 'height'>,
  srcMeasured?: { w: number; h: number },
  tgtMeasured?: { w: number; h: number }
): { sourceHandle: string; targetHandle: string } {
  const sw = srcMeasured?.w ?? src.width ?? 220;
  const sh = srcMeasured?.h ?? src.height ?? 72;
  const tw = tgtMeasured?.w ?? tgt.width ?? 220;
  const th = tgtMeasured?.h ?? tgt.height ?? 72;

  const srcCx = src.x + sw / 2;
  const srcCy = src.y + sh / 2;
  const tgtCx = tgt.x + tw / 2;
  const tgtCy = tgt.y + th / 2;

  const dx = tgtCx - srcCx;
  const dy = tgtCy - srcCy;

  // Prefer vertical handles when cards are stacked cleanly above/below each other
  const horizontalOverlap =
    Math.min(src.x + sw, tgt.x + tw) - Math.max(src.x, tgt.x) > 24;

  if (horizontalOverlap || Math.abs(dy) > Math.abs(dx) * 1.1) {
    if (dy < 0) {
      return { sourceHandle: 'top-s', targetHandle: 'bottom-t' };
    }
    return { sourceHandle: 'bottom-s', targetHandle: 'top-t' };
  }
  if (dx < 0) {
    return { sourceHandle: 'left-s', targetHandle: 'right-t' };
  }
  return { sourceHandle: 'right-s', targetHandle: 'left-t' };
}

export function isFrameNode(
  node: Pick<MindMapNode, 'isGroup' | 'elementKind' | 'shape'>
): boolean {
  return Boolean(node.isGroup || node.elementKind === 'frame' || node.shape === 'frame');
}

/**
 * Deterministic z-index layering so locked sections & background frames stay firmly
 * behind all foreground cards, text, shapes, and connectors.
 */
export function resolveNodeLayerZIndex(
  node: Pick<MindMapNode, 'isGroup' | 'elementKind' | 'shape' | 'locked' | 'layerOrder' | 'imageData'>
): number {
  if (isFrameNode(node)) {
    if (node.locked || node.layerOrder === 'back') return -10;
    if (node.layerOrder === 'front') return 0;
    return -2;
  }
  if (node.elementKind === 'image' && node.imageData?.lockedAsBackground) {
    return -5;
  }
  if (node.layerOrder === 'back') return 1;
  if (node.layerOrder === 'front') return 25;
  return 10;
}

/**
 * Toggling lock on a Frame automatically sends it to the back layer so foreground
 * cards remain freely clickable without accidentally activating the section.
 */
export function buildToggleLockPatch(
  node: Pick<MindMapNode, 'isGroup' | 'elementKind' | 'shape' | 'locked' | 'layerOrder'>
): { locked: boolean; layerOrder?: MindMapLayerOrder } {
  const nextLocked = !Boolean(node.locked);
  if (isFrameNode(node) && nextLocked) {
    return { locked: true, layerOrder: 'back' };
  }
  return { locked: nextLocked };
}

