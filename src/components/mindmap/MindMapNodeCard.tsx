import React, { memo, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  DollarSign,
  Edit3,
  Image as ImageIcon,
  Layers,
  Link2,
  Lock,
  Minus,
  MoreHorizontal,
  Package,
  Plus,
  Search,
  Sparkles,
  StickyNote,
  Target,
  TrendingUp,
  Unlock,
  Users,
} from 'lucide-react';
import type { CalcFormat, CompanyIndicatorSnapshot, ImagePinAnnotation, MindMapNode } from '../../types';
import type { EvaluatedCalcCard, EvaluatedCell } from '../../utils/calcEngine';
import type { ResolvedImageRef } from '../../utils/imageAnnotationEngine';
import {
  isWhiteboardNode,
  resolveNodeFontCss,
  resolveNodeFontSizePx,
} from '../../utils/whiteboardEngine';
import { SheetNodeView } from './SheetNodeView';
import { CalcCardNodeView } from './CalcCardNodeView';
import { ImageNodeView } from './ImageNodeView';

export interface MindMapFlowNodeData extends Record<string, unknown> {
  node: MindMapNode;
  isEditing: boolean;
  isFocused: boolean;
  isSearchMatch: boolean;
  isArrowSource: boolean;
  hiddenChildCount: number;
  childCount: number;
  growthDirection: 'right' | 'left' | 'down';
  sheetEval?: Record<string, EvaluatedCell>;
  calcEval?: EvaluatedCalcCard;
  indicatorSnapshots?: CompanyIndicatorSnapshot[];
  referencedImages?: ResolvedImageRef[];
  onCommitEdit: (id: string, newLabel: string, newDescription?: string) => void;
  onCancelEdit: (id: string) => void;
  onStartEdit: (id: string) => void;
  onFocusNode: (id: string) => void;
  onAddChild: (id: string) => void;
  onAddSibling: (id: string) => void;
  onAddSequenceNext: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onOpenInspector: (id: string) => void;
  onResizeNode: (id: string, width: number, height: number) => void;
  onUpdateNode?: (id: string, patch: Partial<MindMapNode>) => void;
  onCreateConnectedCalcCard?: (sourceId: string) => void;
  onSpawnCalcValueCard?: (
    sourceId: string,
    value: number,
    label: string,
    format: Exclude<CalcFormat, 'auto' | 'text'>
  ) => void;
  onCreateImageReferenceCard?: (imageNodeId: string, pin?: ImagePinAnnotation) => void;
  onToggleNodeLock?: (id: string) => void;
  onSendToBack?: (id: string) => void;
}

export type MindMapFlowNode = Node<MindMapFlowNodeData, 'mindMapNode'>;

const CLASSIFICATION_LABELS: Record<string, string> = {
  problema: 'Problema',
  causa: 'Causa',
  consequencia: 'Consequência',
  oportunidade: 'Oportunidade',
  ideia: 'Ideia',
  solucao: 'Solução',
  objetivo_estrategico: 'Objetivo',
  indicador: 'Indicador',
  meta: 'Meta',
  iniciativa: 'Iniciativa',
  acao: 'Ação',
  informacao_livre: 'Livre',
};

function renderIcon(iconName: string, className: string) {
  switch (iconName) {
    case 'compass':
      return <Compass className={className} />;
    case 'dollar-sign':
      return <DollarSign className={className} />;
    case 'users':
      return <Users className={className} />;
    case 'layers':
      return <Layers className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'alert-triangle':
      return <AlertTriangle className={className} />;
    case 'trending-up':
      return <TrendingUp className={className} />;
    case 'search':
      return <Search className={className} />;
    case 'package':
      return <Package className={className} />;
    case 'check-circle':
      return <CheckCircle2 className={className} />;
    case 'target':
      return <Target className={className} />;
    case 'sticky-note':
      return <StickyNote className={className} />;
    default:
      return null;
  }
}

export const MindMapNodeCard = memo(
  function MindMapNodeCard({ id, data, selected }: NodeProps<MindMapFlowNode>) {
    const {
      node,
      isEditing,
      isFocused,
      isSearchMatch,
      isArrowSource,
      hiddenChildCount,
      childCount,
      growthDirection,
      onCommitEdit,
      onCancelEdit,
      onStartEdit,
      onFocusNode,
      onAddChild,
      onAddSibling,
      onAddSequenceNext,
      onToggleCollapse,
      onOpenInspector,
      onResizeNode,
      sheetEval,
      calcEval,
      indicatorSnapshots,
      referencedImages,
      onUpdateNode,
      onCreateConnectedCalcCard,
      onSpawnCalcValueCard,
      onCreateImageReferenceCard,
      onToggleNodeLock,
      onSendToBack,
    } = data;

    const [draft, setDraft] = useState(node.label);
    const [descDraft, setDescDraft] = useState(node.description || '');
    const [imgBroken, setImgBroken] = useState(false);
    const inputRef = useRef<HTMLTextAreaElement | null>(null);
    const committedRef = useRef(false);

    useEffect(() => {
      setImgBroken(false);
    }, [node.imageUrl]);

    useEffect(() => {
      if (!isEditing) return;
      committedRef.current = false;
      setDraft(node.label);
      setDescDraft(node.description || '');

      let cancelled = false;
      let attempts = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const tryFocus = () => {
        if (cancelled || !inputRef.current) return;
        const el = inputRef.current;
        const style = window.getComputedStyle(el);
        if (style.visibility !== 'hidden') {
          el.focus({ preventScroll: true });
          el.select();
        }
        if (document.activeElement !== el && attempts < 12) {
          attempts += 1;
          timer = setTimeout(tryFocus, 35);
        }
      };

      const rafId = requestAnimationFrame(tryFocus);
      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
        if (timer) clearTimeout(timer);
      };
    }, [isEditing, node.label, node.description]);

    const isWhiteboard = isWhiteboardNode(node);
    const kind = node.elementKind || (node.isNote ? 'sticky' : 'mindmap');
    const isRoot = node.category === 'root';
    const isTextOnly = kind === 'text' || node.shape === 'text';
    const isFrame = Boolean(node.isGroup || kind === 'frame' || node.shape === 'frame');
    const isLocked = Boolean(node.locked);
    const isLockedFrame = isFrame && isLocked;
    const isImageCard = kind === 'image';
    const isSequenceStep = kind === 'sequence_step';
    const isGeometricShape = kind === 'shape';
    const isSheet = kind === 'sheet';
    const isCalcCard = kind === 'calc_card';
    const isNote = kind === 'sticky' || Boolean(node.isNote || node.shape === 'note');

    if (isSheet) {
      return (
        <div
          data-node-id={id}
          data-element-kind="sheet"
          data-node-focused={isFocused ? 'true' : 'false'}
          style={{
            width: `${node.width || 520}px`,
            minHeight: `${node.height || 290}px`,
          }}
          className={`group relative rounded-xl transition-shadow duration-150 ${
            isArrowSource
              ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950'
              : isSearchMatch
              ? 'ring-2 ring-amber-400'
              : ''
          }`}
        >
          <NodeResizer
            isVisible={Boolean(selected)}
            minWidth={380}
            minHeight={220}
            lineClassName="!border-[#C99D2E]"
            handleClassName="!w-2.5 !h-2.5 !bg-white dark:!bg-slate-900 !border-2 !border-[#C99D2E] !rounded-xs"
            onResizeEnd={(_ev, params) => {
              onResizeNode(id, Math.round(params.width), Math.round(params.height));
            }}
          />
          <Handle
            type="target"
            position={Position.Left}
            id="left-t"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="source"
            position={Position.Right}
            id="right-s"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="target"
            position={Position.Top}
            id="top-t"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="bottom-s"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle type="source" position={Position.Left} id="left-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="target" position={Position.Right} id="right-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="source" position={Position.Top} id="top-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="target" position={Position.Bottom} id="bottom-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />

          <SheetNodeView
            node={node}
            selected={Boolean(selected)}
            evaluatedCells={sheetEval || {}}
            indicatorSnapshots={indicatorSnapshots || []}
            onUpdateNode={(nodeId, patch) => onUpdateNode?.(nodeId, patch)}
          />
        </div>
      );
    }

    if (isCalcCard) {
      const fallbackEval: EvaluatedCalcCard = calcEval || {
        code: node.calcData?.code || 'V1',
        numericValue: typeof node.calcData?.value === 'number' ? node.calcData.value : 0,
        displayValue: '0',
        summary: '',
        inputCount: 0,
        inputSummaries: [],
      };
      const isScientific = node.calcData?.mode === 'scientific';
      return (
        <div
          data-node-id={id}
          data-element-kind="calc_card"
          data-calc-code={fallbackEval.code}
          data-node-focused={isFocused ? 'true' : 'false'}
          style={{
            width: `${node.width || (isScientific ? 340 : 250)}px`,
          }}
          className={`group relative rounded-xl transition-shadow duration-150 ${
            isArrowSource
              ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950'
              : isSearchMatch
              ? 'ring-2 ring-amber-400'
              : ''
          }`}
        >
          <NodeResizer
            isVisible={Boolean(selected)}
            minWidth={isScientific ? 320 : 220}
            minHeight={isScientific ? 360 : 120}
            lineClassName="!border-[#C99D2E]"
            handleClassName="!w-2.5 !h-2.5 !bg-white dark:!bg-slate-900 !border-2 !border-[#C99D2E] !rounded-xs"
            onResizeEnd={(_ev, params) => {
              onResizeNode(id, Math.round(params.width), Math.round(params.height));
            }}
          />
          <Handle
            type="target"
            position={Position.Left}
            id="left-t"
            className="!w-3 !h-3 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-70 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="source"
            position={Position.Right}
            id="right-s"
            className="!w-3 !h-3 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-70 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="target"
            position={Position.Top}
            id="top-t"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="bottom-s"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle type="source" position={Position.Left} id="left-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="target" position={Position.Right} id="right-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="source" position={Position.Top} id="top-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="target" position={Position.Bottom} id="bottom-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />

          <CalcCardNodeView
            node={node}
            selected={Boolean(selected)}
            evaluated={fallbackEval}
            indicatorSnapshots={indicatorSnapshots || []}
            onUpdateNode={(nodeId, patch) => onUpdateNode?.(nodeId, patch)}
            onCreateConnectedCalcCard={(srcId) => onCreateConnectedCalcCard?.(srcId)}
            onSpawnCalcValueCard={(srcId, val, lbl, fmt) =>
              onSpawnCalcValueCard?.(srcId, val, lbl, fmt)
            }
          />
        </div>
      );
    }

    if (isImageCard) {
      const isBgLocked = Boolean(node.imageData?.lockedAsBackground);
      return (
        <div
          data-node-id={id}
          data-element-kind="image"
          data-node-focused={isFocused ? 'true' : 'false'}
          style={{
            width: `${node.width || 360}px`,
            height: `${node.height || 260}px`,
          }}
          className={`group relative rounded-xl transition-shadow duration-150 ${
            isArrowSource
              ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950'
              : isSearchMatch
              ? 'ring-2 ring-amber-400'
              : ''
          }`}
        >
          <NodeResizer
            isVisible={Boolean(selected) && !isBgLocked}
            minWidth={240}
            minHeight={180}
            lineClassName="!border-[#C99D2E]"
            handleClassName="!w-2.5 !h-2.5 !bg-white dark:!bg-slate-900 !border-2 !border-[#C99D2E] !rounded-xs"
            onResizeEnd={(_ev, params) => {
              onResizeNode(id, Math.round(params.width), Math.round(params.height));
            }}
          />

          <Handle
            type="target"
            position={Position.Left}
            id="left-t"
            className="!w-3 !h-3 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-60 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="source"
            position={Position.Right}
            id="right-s"
            className="!w-3 !h-3 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-60 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="target"
            position={Position.Top}
            id="top-t"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="bottom-s"
            className="!w-2.5 !h-2.5 !bg-[#C99D2E] !border-2 !border-white dark:!border-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
          />
          <Handle type="source" position={Position.Left} id="left-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="target" position={Position.Right} id="right-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="source" position={Position.Top} id="top-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
          <Handle type="target" position={Position.Bottom} id="bottom-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />

          <ImageNodeView
            node={node}
            selected={Boolean(selected)}
            onUpdateNode={(nodeId, patch) => onUpdateNode?.(nodeId, patch)}
            onCreateReferenceCard={(imgId, pin) => onCreateImageReferenceCard?.(imgId, pin)}
            onOpenInspector={onOpenInspector}
          />
        </div>
      );
    }
    const showBody =
      !isGeometricShape &&
      (Boolean(node.showDescription) ||
        kind === 'card' ||
        isSequenceStep ||
        isNote ||
        isFrame);

    const commit = () => {
      if (committedRef.current) return;
      committedRef.current = true;
      const trimmed = draft.trim();
      onCommitEdit(
        id,
        isGeometricShape ? trimmed : trimmed || node.label || (isTextOnly ? 'Texto' : 'Novo card'),
        showBody && !isTextOnly ? descDraft : undefined
      );
    };

    const cancel = () => {
      if (committedRef.current) return;
      committedRef.current = true;
      setDraft(node.label);
      setDescDraft(node.description || '');
      onCancelEdit(id);
    };

    const accent = node.color || '#C99D2E';
    const shape = node.shape || (isNote ? 'note' : isRoot ? 'pill' : isTextOnly ? 'text' : isFrame ? 'frame' : 'rounded');
    const fontFamilyCss = resolveNodeFontCss(node.fontFamily);
    const fontSizePx = resolveNodeFontSizePx(node);
    const fontWeightCss =
      node.fontWeight === 'normal' ? 400 : node.fontWeight === 'bold' ? 700 : 600;
    const textAlignCss = node.textAlign || 'left';

    const shapeClass =
      shape === 'pill'
        ? 'rounded-full px-5 py-2.5'
        : shape === 'rect'
        ? 'rounded-sm px-4 py-3'
        : shape === 'diamond'
        ? 'rounded-xl px-4 py-3 ring-2 ring-offset-1'
        : shape === 'note'
        ? 'rounded-md px-4 py-3.5 shadow-md'
        : shape === 'text'
        ? 'rounded-lg px-2.5 py-1.5'
        : shape === 'frame'
        ? 'rounded-2xl px-4 py-3'
        : isImageCard
        ? 'rounded-xl p-2'
        : 'rounded-xl px-4 py-3';

    const linkedCount =
      (node.diagnosticId ? 1 : 0) +
      (node.objectiveIds?.length || 0) +
      (node.linkedIndicatorIds?.length || 0) +
      (node.linkedGoalIds?.length || 0) +
      (node.linkedActionIds?.length || 0);

    const customBg =
      node.bgColor !== undefined && node.bgColor !== ''
        ? node.bgColor
        : isTextOnly
        ? 'transparent'
        : isFrame
        ? 'rgba(212, 175, 55, 0.04)'
        : isRoot
        ? '#0F172A'
        : isNote
        ? '#FEF9C3'
        : undefined;

    const customText =
      node.textColor !== undefined && node.textColor !== ''
        ? node.textColor
        : isRoot
        ? '#FFFFFF'
        : isNote
        ? '#422006'
        : undefined;

    const borderStyleCss =
      node.borderStyle || (isTextOnly ? 'none' : isFrame ? 'dashed' : 'solid');
    const borderWidthCss =
      borderStyleCss === 'none'
        ? 0
        : typeof node.borderWidth === 'number'
        ? node.borderWidth
        : isRoot || isFrame
        ? 2
        : 1.5;

    const childBtnSideClass =
      growthDirection === 'left'
        ? '-left-8 top-1/2 -translate-y-1/2'
        : growthDirection === 'down'
        ? 'left-1/2 -translate-x-1/2 -bottom-8'
        : '-right-8 top-1/2 -translate-y-1/2';

    const siblingBtnSideClass =
      growthDirection === 'down'
        ? '-right-8 top-1/2 -translate-y-1/2'
        : 'left-1/2 -translate-x-1/2 -bottom-8';

    const geomType = node.geometricShape || 'rectangle';
    const svgDashArray =
      borderStyleCss === 'dashed'
        ? '8 5'
        : borderStyleCss === 'dotted'
        ? '2 4'
        : undefined;

    const boxStyle: React.CSSProperties = isGeometricShape
      ? {
          backgroundColor: 'transparent',
          color: customText,
          borderWidth: 0,
          borderStyle: 'none',
          fontFamily: fontFamilyCss,
          textAlign: node.textAlign || 'center',
          width: `${node.width || 160}px`,
          height: `${node.height || 160}px`,
        }
      : ({
          '--node-accent': accent,
          backgroundColor: customBg,
          color: customText,
          borderWidth: borderWidthCss,
          borderStyle: borderStyleCss === 'none' ? 'none' : borderStyleCss,
          borderColor: isNote ? '#EAB308' : accent,
          fontFamily: fontFamilyCss,
          textAlign: textAlignCss,
          width: node.width ? `${node.width}px` : undefined,
          minHeight: node.height ? `${node.height}px` : undefined,
          minWidth: node.width
            ? undefined
            : isTextOnly
            ? '140px'
            : isRoot
            ? '210px'
            : isWhiteboard
            ? '220px'
            : '170px',
          maxWidth: node.width ? undefined : isFrame ? '720px' : '360px',
        } as React.CSSProperties);

    const metaParts: string[] = [];
    if (node.perspective) metaParts.push(node.perspective);
    if (node.classification && node.classification !== 'informacao_livre') {
      metaParts.push(CLASSIFICATION_LABELS[node.classification] || node.classification);
    }
    if (node.priority) {
      metaParts.push(
        node.priority === 'critica'
          ? 'Crítica'
          : node.priority === 'alta'
          ? 'Alta'
          : node.priority === 'media'
          ? 'Média'
          : 'Baixa'
      );
    }
    if (linkedCount > 0) {
      metaParts.push(`${linkedCount} vínculo${linkedCount > 1 ? 's' : ''}`);
    }

    return (
      <div
        data-node-id={id}
        data-element-kind={kind}
        data-geometric-shape={isGeometricShape ? geomType : undefined}
        data-lock-aspect={isGeometricShape ? String(Boolean(node.lockAspectRatio)) : undefined}
        data-frame-locked={isFrame ? String(isLocked) : undefined}
        data-node-locked={String(isLocked)}
        data-layer-order={node.layerOrder || (isFrame ? 'back' : 'normal')}
        data-node-focused={isFocused ? 'true' : 'false'}
        onDoubleClick={(e) => {
          if (isEditing || isLockedFrame) return;
          e.stopPropagation();
          onStartEdit(id);
        }}
        className={`group relative h-full transition-shadow duration-150 ${
          isLockedFrame ? 'pointer-events-none select-none' : ''
        } ${
          isGeometricShape ? 'flex items-center justify-center' : shapeClass
        } ${!customBg && !isGeometricShape ? 'mindmap-node-surface' : ''} ${
          !customText ? 'text-slate-900 dark:text-slate-100' : ''
        } ${isTextOnly && !selected ? 'hover:ring-1 hover:ring-slate-400/50' : ''} ${
          isArrowSource
            ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-lg'
            : isFocused
            ? 'ring-2 ring-indigo-600 ring-offset-4 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-xl'
            : selected && !isGeometricShape && !isLockedFrame
            ? 'ring-2 ring-indigo-500 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-lg'
            : isSearchMatch
            ? 'ring-2 ring-amber-400 shadow-md'
            : isTextOnly || isFrame || isGeometricShape
            ? ''
            : 'shadow-xs hover:shadow-md'
        }`}
        style={boxStyle}
      >
        {/* Frame Corner Controls: Padlock (always clickable even when frame body is locked & click-through!) */}
        {isFrame && !isEditing && (
          <div
            className={`nodrag nopan pointer-events-auto absolute -top-7 right-0 z-30 flex items-center gap-1 transition-opacity ${
              isLocked
                ? 'opacity-95 hover:opacity-100'
                : selected
                ? 'opacity-100'
                : 'opacity-80 group-hover:opacity-100'
            }`}
          >
            {!isLocked && onSendToBack && (
              <button
                type="button"
                tabIndex={-1}
                data-frame-action="send-to-back"
                aria-label="Enviar seção para o fundo"
                title="Enviar seção para trás (fundo)"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSendToBack(id);
                }}
                className="px-1.5 py-1 rounded-md bg-white/90 dark:bg-[#14141A]/90 border border-slate-300/80 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:border-[#C99D2E] hover:text-[#9A7214] dark:hover:text-[#F0D078] text-[10px] font-semibold flex items-center gap-1 shadow-xs cursor-pointer transition-colors"
              >
                <Layers className="w-3 h-3" />
                <span className="hidden sm:inline">Fundo</span>
              </button>
            )}
            {onToggleNodeLock && (
              <button
                type="button"
                tabIndex={-1}
                data-frame-action="toggle-lock"
                aria-label={isLocked ? `Destrancar seção ${node.label}` : `Trancar seção ${node.label} no fundo`}
                title={
                  isLocked
                    ? 'Seção trancada no fundo — clique no cadeado para destrancar e editar'
                    : 'Trancar seção no fundo (cliques passam direto para os cards da frente)'
                }
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleNodeLock(id);
                }}
                className={`px-2 py-1 rounded-md border text-[10px] font-semibold flex items-center gap-1 shadow-xs cursor-pointer transition-colors ${
                  isLocked
                    ? 'bg-[#14141A]/95 border-[#C99D2E]/70 text-[#F0D078] hover:bg-[#C99D2E] hover:text-[#0D0D11]'
                    : 'bg-white/90 dark:bg-[#14141A]/90 border-slate-300/80 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:border-[#C99D2E] hover:text-[#9A7214] dark:hover:text-[#F0D078]'
                }`}
              >
                {isLocked ? (
                  <>
                    <Lock className="w-3 h-3" />
                    <span>Trancada</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-3 h-3" />
                    <span>Trancar</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
        {/* Crisp Vector SVG Layer for Geometric Shapes */}
        {isGeometricShape && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
          >
            {geomType === 'rectangle' && (
              <rect
                x="2"
                y="2"
                width="96"
                height="96"
                rx="4"
                ry="4"
                fill={customBg === 'transparent' ? 'none' : customBg || 'rgba(201, 157, 46, 0.10)'}
                stroke={borderStyleCss === 'none' ? 'none' : accent}
                strokeWidth={borderWidthCss}
                strokeDasharray={svgDashArray}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {geomType === 'ellipse' && (
              <ellipse
                cx="50"
                cy="50"
                rx="48"
                ry="48"
                fill={customBg === 'transparent' ? 'none' : customBg || 'rgba(201, 157, 46, 0.10)'}
                stroke={borderStyleCss === 'none' ? 'none' : accent}
                strokeWidth={borderWidthCss}
                strokeDasharray={svgDashArray}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {geomType === 'diamond' && (
              <polygon
                points="50,2 98,50 50,98 2,50"
                fill={customBg === 'transparent' ? 'none' : customBg || 'rgba(201, 157, 46, 0.10)'}
                stroke={borderStyleCss === 'none' ? 'none' : accent}
                strokeWidth={borderWidthCss}
                strokeDasharray={svgDashArray}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {geomType === 'triangle' && (
              <polygon
                points="50,3 97,96 3,96"
                fill={customBg === 'transparent' ? 'none' : customBg || 'rgba(201, 157, 46, 0.10)'}
                stroke={borderStyleCss === 'none' ? 'none' : accent}
                strokeWidth={borderWidthCss}
                strokeDasharray={svgDashArray}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
        )}

        {/* Interactive Resize Handles (hidden when locked; respects Equal-Sides 1:1 Lock!) */}
        <NodeResizer
          isVisible={Boolean(selected && !isEditing && !isLocked)}
          keepAspectRatio={Boolean(isGeometricShape && node.lockAspectRatio)}
          minWidth={isGeometricShape ? 40 : isTextOnly ? 120 : 160}
          minHeight={isGeometricShape ? 40 : isFrame ? 160 : isImageCard ? 120 : 48}
          lineClassName="!border-[#C99D2E]"
          handleClassName="!w-2.5 !h-2.5 !bg-white dark:!bg-slate-900 !border-2 !border-[#C99D2E] !rounded-xs"
          onResizeEnd={(_ev, params) => {
            onResizeNode(id, Math.round(params.width), Math.round(params.height));
          }}
        />

        {/* Connection Handles (4 sides for arrows & mind map links — hidden on locked frames so they never hijack drags) */}
        <Handle
          type="target"
          position={Position.Left}
          id="left-t"
          className={`!w-2.5 !h-2.5 !bg-indigo-500 !border-2 !border-white dark:!border-slate-900 opacity-0 transition-opacity ${
            isLockedFrame ? 'pointer-events-none' : 'group-hover:opacity-100'
          }`}
        />
        <Handle
          type="source"
          position={Position.Right}
          id="right-s"
          className={`!w-2.5 !h-2.5 !bg-indigo-500 !border-2 !border-white dark:!border-slate-900 opacity-0 transition-opacity ${
            isLockedFrame ? 'pointer-events-none' : 'group-hover:opacity-100'
          }`}
        />
        <Handle
          type="target"
          position={Position.Top}
          id="top-t"
          className={`!w-2.5 !h-2.5 !bg-indigo-500 !border-2 !border-white dark:!border-slate-900 opacity-0 transition-opacity ${
            isLockedFrame ? 'pointer-events-none' : 'group-hover:opacity-100'
          }`}
        />
        <Handle
          type="source"
          position={Position.Bottom}
          id="bottom-s"
          className={`!w-2.5 !h-2.5 !bg-indigo-500 !border-2 !border-white dark:!border-slate-900 opacity-0 transition-opacity ${
            isLockedFrame ? 'pointer-events-none' : 'group-hover:opacity-100'
          }`}
        />
        <Handle type="source" position={Position.Left} id="left-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
        <Handle type="target" position={Position.Right} id="right-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
        <Handle type="source" position={Position.Top} id="top-s" className="!w-2 !h-2 !opacity-0 pointer-events-none" />
        <Handle type="target" position={Position.Bottom} id="bottom-t" className="!w-2 !h-2 !opacity-0 pointer-events-none" />

        {/* Floating compact mini-bar on hover/selection (hidden when frame is locked) */}
        {!isEditing && !isLockedFrame && (
          <div
            className={`nodrag nopan absolute -top-9 left-1/2 -translate-x-1/2 flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-slate-900/95 text-white shadow-lg border border-slate-700/80 transition-opacity duration-150 z-30 ${
              selected
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
            }`}
          >
            <button
              type="button"
              tabIndex={-1}
              title="Editar texto (F2 ou duplo clique)"
              aria-label="Editar texto do elemento"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onStartEdit(id);
              }}
              className="p-1 rounded hover:bg-white/15 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
            {(isSequenceStep || kind === 'card') && (
              <button
                type="button"
                tabIndex={-1}
                title="Adicionar próxima etapa conectada por seta"
                aria-label="Adicionar próxima etapa na sequência"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onAddSequenceNext(id);
                }}
                className="p-1 rounded hover:bg-white/15 cursor-pointer text-amber-300"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {childCount > 0 && (
              <button
                type="button"
                tabIndex={-1}
                title={node.collapsed ? 'Expandir ramificação' : 'Recolher ramificação'}
                aria-label={node.collapsed ? 'Expandir ramificação' : 'Recolher ramificação'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCollapse(id);
                }}
                className="p-1 rounded hover:bg-white/15 cursor-pointer flex items-center gap-0.5 text-[10px] font-semibold"
              >
                {node.collapsed ? (
                  <>
                    <ChevronRight className="w-3.5 h-3.5" />
                    <span>{hiddenChildCount}</span>
                  </>
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              title="Editar estilo, fonte e propriedades"
              aria-label="Abrir painel lateral de edição"
              onClick={(e) => {
                e.stopPropagation();
                onOpenInspector(id);
              }}
              className="p-1 rounded hover:bg-white/15 cursor-pointer"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Mind Map quick "+" child/sibling triggers + visible collapse/minimize button */}
        {!isEditing && !isWhiteboard && (
          <button
            type="button"
            tabIndex={-1}
            title="Criar subtópico filho (Tab)"
            aria-label="Criar subtópico filho"
            data-action="add-child"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAddChild(id);
            }}
            className={`nodrag nopan absolute ${childBtnSideClass} w-6 h-6 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white shadow-md flex items-center justify-center transition-all cursor-pointer z-30 ${
              selected ? 'opacity-100 scale-100' : 'opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Direct Minimize / Expand toggle on Mind Map cards with children */}
        {!isEditing && !isWhiteboard && childCount > 0 && !node.collapsed && (
          <button
            type="button"
            tabIndex={-1}
            title="Minimizar / recolher cards filhos"
            aria-label="Minimizar cards filhos"
            data-action="toggle-collapse"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse(id);
            }}
            className={`nodrag nopan absolute ${
              growthDirection === 'left'
                ? '-left-2.5 -bottom-2.5'
                : '-right-2.5 -bottom-2.5'
            } w-5 h-5 rounded-full bg-slate-700 hover:bg-slate-900 dark:bg-slate-600 dark:hover:bg-slate-500 text-white border border-white dark:border-slate-900 shadow-sm flex items-center justify-center transition-all cursor-pointer z-30 ${
              selected ? 'opacity-100 scale-100' : 'opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100'
            }`}
          >
            <Minus className="w-3 h-3" />
          </button>
        )}

        {!isEditing && !isWhiteboard && !isRoot && (
          <button
            type="button"
            tabIndex={-1}
            title="Criar tópico irmão (Enter)"
            aria-label="Criar tópico irmão"
            data-action="add-sibling"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAddSibling(id);
            }}
            className={`nodrag nopan absolute ${siblingBtnSideClass} w-6 h-6 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-md flex items-center justify-center transition-all cursor-pointer z-30 ${
              selected ? 'opacity-100 scale-100' : 'opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Whiteboard Sequence Quick "+ Próxima etapa" & Minimize Buttons */}
        {!isEditing && isSequenceStep && (
          <button
            type="button"
            tabIndex={-1}
            title="Adicionar próxima etapa conectada"
            aria-label="Adicionar próxima etapa na sequência"
            data-action="add-sequence-next"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAddSequenceNext(id);
            }}
            className={`nodrag nopan absolute -right-8 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white shadow-md flex items-center justify-center transition-all cursor-pointer z-30 ${
              selected ? 'opacity-100 scale-100' : 'opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100'
            }`}
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}

        {!isEditing && isSequenceStep && childCount > 0 && !node.collapsed && (
          <button
            type="button"
            tabIndex={-1}
            title="Minimizar / recolher cards sequenciais a partir desta etapa"
            aria-label="Minimizar cards sequenciais"
            data-action="toggle-collapse"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse(id);
            }}
            className={`nodrag nopan absolute -right-2.5 -bottom-2.5 w-5 h-5 rounded-full bg-slate-700 hover:bg-slate-900 dark:bg-slate-600 dark:hover:bg-slate-500 text-white border border-white dark:border-slate-900 shadow-sm flex items-center justify-center transition-all cursor-pointer z-30 ${
              selected ? 'opacity-100 scale-100' : 'opacity-75 group-hover:opacity-100 group-hover:scale-100'
            }`}
          >
            <Minus className="w-3 h-3" />
          </button>
        )}

        {/* Sequence Step Number Header */}
        {isSequenceStep && typeof node.stepNumber === 'number' && (
          <div className="mb-1 flex items-center justify-between text-[11px] font-mono tabular-nums font-bold tracking-wide opacity-80">
            <span style={{ color: isNote ? '#A16207' : accent }}>
              ETAPA {String(node.stepNumber).padStart(2, '0')}
            </span>
          </div>
        )}

        {/* Photo / Image Slot (Full-height for image cards, banner for regular cards) */}
        {(node.imageUrl || isImageCard) && (
          <div
            className={`${
              isImageCard ? 'mb-2 rounded-lg overflow-hidden' : 'mb-2.5 -mx-1 -mt-0.5 rounded-lg overflow-hidden'
            } bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center`}
            style={{
              height: isImageCard
                ? `${Math.max(110, (node.height || 220) - 52)}px`
                : '112px',
            }}
          >
            {node.imageUrl && !imgBroken ? (
              <img
                src={node.imageUrl}
                alt={node.label || 'Imagem na lousa'}
                referrerPolicy="no-referrer"
                onError={() => setImgBroken(true)}
                className={`w-full h-full ${isImageCard ? 'object-contain' : 'object-cover'}`}
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 text-slate-400 p-4 text-center">
                <ImageIcon className="w-6 h-6 opacity-70" />
                <span className="text-[11px] font-sans">
                  {imgBroken ? 'Imagem indisponível' : 'Adicione uma foto pelo painel lateral'}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Main Title + Optional Body / Inline Editor */}
        <div
          className={`relative z-10 flex items-start gap-2 ${
            isGeometricShape
              ? `w-full justify-center px-5 ${geomType === 'triangle' ? 'pt-8 pb-2' : 'py-2'}`
              : textAlignCss === 'center'
              ? 'justify-center'
              : ''
          }`}
        >
          {!isTextOnly && !isImageCard && !isFrame && !isGeometricShape && (
            <>
              {node.emoji ? (
                <span className="text-base leading-none shrink-0 mt-0.5">{node.emoji}</span>
              ) : node.icon && node.icon !== 'none' ? (
                <span
                  className="mt-0.5 shrink-0"
                  style={{ color: isRoot ? '#F0D078' : isNote ? '#A16207' : accent }}
                >
                  {renderIcon(node.icon, 'w-4 h-4')}
                </span>
              ) : null}
            </>
          )}

          <div className="min-w-0 flex-1">
            {isEditing ? (
              <div className="space-y-1.5" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                <textarea
                  ref={inputRef}
                  autoFocus
                  value={draft}
                  rows={Math.max(1, draft.split('\n').length)}
                  data-inline-editor="true"
                  aria-label="Texto do elemento"
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={(e) => {
                    // Don't commit if focus moved to the description editor inside the same node
                    if (e.relatedTarget && e.currentTarget.parentElement?.contains(e.relatedTarget as HTMLElement)) {
                      return;
                    }
                    commit();
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      commit();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancel();
                    } else if (e.key === 'Tab' && !isWhiteboard) {
                      e.preventDefault();
                      commit();
                      setTimeout(() => onAddChild(id), 0);
                    }
                  }}
                  style={{
                    fontFamily: fontFamilyCss,
                    fontSize: `${fontSizePx}px`,
                    fontWeight: fontWeightCss,
                    textAlign: textAlignCss,
                  }}
                  className="nodrag nopan nowheel w-full bg-white/95 dark:bg-slate-950 text-slate-900 dark:text-white rounded-md px-2 py-1 border border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none leading-snug"
                />
                {showBody && !isTextOnly && !isImageCard && (
                  <textarea
                    value={descDraft}
                    rows={2}
                    placeholder="Detalhes ou anotações do card..."
                    aria-label="Descrição do card"
                    onChange={(e) => setDescDraft(e.target.value)}
                    onBlur={(e) => {
                      if (e.relatedTarget && e.currentTarget.parentElement?.contains(e.relatedTarget as HTMLElement)) {
                        return;
                      }
                      commit();
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        cancel();
                      }
                    }}
                    className="nodrag nopan nowheel w-full bg-white/90 dark:bg-slate-950/90 text-slate-700 dark:text-slate-200 text-xs font-sans rounded-md px-2 py-1 border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-y leading-relaxed"
                  />
                )}
              </div>
            ) : (
              <>
                <div
                  className="leading-snug whitespace-pre-wrap break-words"
                  style={{
                    fontSize: `${fontSizePx}px`,
                    fontWeight: fontWeightCss,
                  }}
                >
                  {node.label}
                </div>
                {showBody && node.description && !isTextOnly && !isImageCard && (
                  <div
                    className="mt-1.5 leading-relaxed whitespace-pre-wrap break-words opacity-80"
                    style={{
                      fontSize: `${Math.max(11, Math.min(18, Math.round(fontSizePx * 0.82)))}px`,
                    }}
                  >
                    {node.description}
                  </div>
                )}
              </>
            )}

            {/* Clean unboxed metadata row + clickable image references */}
            {!isEditing &&
              !isTextOnly &&
              !isFrame &&
              (metaParts.length > 0 || (referencedImages && referencedImages.length > 0)) && (
                <div className="mt-2 pt-1.5 border-t border-black/8 dark:border-white/10 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px] font-sans opacity-85">
                  {metaParts.map((part, idx) => (
                    <React.Fragment key={`${part}-${idx}`}>
                      {idx > 0 && <span aria-hidden="true">·</span>}
                      <span className="capitalize">{part}</span>
                    </React.Fragment>
                  ))}
                  {referencedImages && referencedImages.length > 0 && (
                    <>
                      {metaParts.length > 0 && <span aria-hidden="true">·</span>}
                      {referencedImages.map((ref) => (
                        <button
                          key={ref.id}
                          type="button"
                          data-image-ref-jump={ref.refCode}
                          title={`Ir para imagem ${ref.refCode} (${ref.label})`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onFocusNode(ref.id);
                          }}
                          className="nodrag nopan inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-[#C99D2E]/15 border border-[#C99D2E]/35 text-[#9A7214] dark:text-[#F0D078] font-mono font-bold hover:bg-[#C99D2E]/25 transition-colors cursor-pointer"
                        >
                          <Link2 className="w-2.5 h-2.5" />
                          <span>Ref: {ref.refCode}</span>
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
          </div>
        </div>

        {/* Collapsed indicator badge */}
        {node.collapsed && hiddenChildCount > 0 && (
          <button
            type="button"
            data-action="expand-collapsed"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse(id);
            }}
            className="nodrag nopan absolute -right-3 -bottom-2.5 px-2 py-0.5 rounded-full bg-[#C99D2E] hover:bg-[#b58a24] text-slate-950 text-[10px] font-bold shadow-md flex items-center gap-0.5 cursor-pointer z-30"
            title="Expandir cards minimizados"
          >
            <ChevronRight className="w-3 h-3" />
            <span>+{hiddenChildCount}</span>
          </button>
        )}
      </div>
    );
  },
  (prev, next) => {
    if (
      prev.id !== next.id ||
      prev.selected !== next.selected ||
      prev.dragging !== next.dragging ||
      prev.data.isEditing !== next.data.isEditing ||
      prev.data.isFocused !== next.data.isFocused ||
      prev.data.isSearchMatch !== next.data.isSearchMatch ||
      prev.data.isArrowSource !== next.data.isArrowSource ||
      prev.data.hiddenChildCount !== next.data.hiddenChildCount ||
      prev.data.childCount !== next.data.childCount ||
      prev.data.growthDirection !== next.data.growthDirection ||
      prev.data.sheetEval !== next.data.sheetEval ||
      prev.data.calcEval !== next.data.calcEval ||
      prev.data.indicatorSnapshots !== next.data.indicatorSnapshots ||
      prev.data.referencedImages !== next.data.referencedImages
    ) {
      return false;
    }
    const a = prev.data.node;
    const b = next.data.node;
    if (a === b) return true;
    return (
      a.label === b.label &&
      a.description === b.description &&
      a.showDescription === b.showDescription &&
      a.elementKind === b.elementKind &&
      a.stepNumber === b.stepNumber &&
      a.color === b.color &&
      a.shape === b.shape &&
      a.geometricShape === b.geometricShape &&
      a.lockAspectRatio === b.lockAspectRatio &&
      a.sheetData === b.sheetData &&
      a.calcData === b.calcData &&
      a.imageData === b.imageData &&
      a.referencedImageIds === b.referencedImageIds &&
      a.borderStyle === b.borderStyle &&
      a.borderWidth === b.borderWidth &&
      a.size === b.size &&
      a.fontFamily === b.fontFamily &&
      a.fontSize === b.fontSize &&
      a.fontWeight === b.fontWeight &&
      a.textAlign === b.textAlign &&
      a.width === b.width &&
      a.height === b.height &&
      a.bgColor === b.bgColor &&
      a.textColor === b.textColor &&
      a.icon === b.icon &&
      a.emoji === b.emoji &&
      a.category === b.category &&
      a.isNote === b.isNote &&
      a.locked === b.locked &&
      a.layerOrder === b.layerOrder &&
      a.collapsed === b.collapsed &&
      a.perspective === b.perspective &&
      a.classification === b.classification &&
      a.priority === b.priority &&
      a.imageUrl === b.imageUrl &&
      a.diagnosticId === b.diagnosticId &&
      a.objectiveIds === b.objectiveIds &&
      a.linkedIndicatorIds === b.linkedIndicatorIds &&
      a.linkedGoalIds === b.linkedGoalIds &&
      a.linkedActionIds === b.linkedActionIds &&
      a.tags === b.tags
    );
  }
);
