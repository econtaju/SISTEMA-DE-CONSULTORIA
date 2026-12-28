import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  getNodesBounds,
  getViewportForBounds,
  useReactFlow,
  type Connection,
  type Edge,
  type OnEdgesChange,
  type OnNodeDrag,
  type OnNodesChange,
  type OnSelectionChangeParams,
  type Viewport,
} from '@xyflow/react';
import { toPng } from 'html-to-image';
import {
  AlertCircle,
  ArrowRight,
  Calculator,
  Check,
  Circle,
  Cloud,
  Copy,
  Diamond,
  Download,
  FileCode2,
  Focus,
  Frame,
  GitBranch,
  Grid3X3,
  Hand,
  History,
  ImagePlus,
  Keyboard,
  Loader2,
  Lock,
  Magnet,
  Maximize,
  Minimize,
  MoreHorizontal,
  MousePointer2,
  PanelRight,
  Plus,
  Redo2,
  Shapes,
  Sparkles,
  Square,
  StickyNote,
  Table2,
  Trash2,
  Triangle,
  Type,
  Undo2,
  Unlock,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  BscPerspectiveKey,
  CalcFormat,
  CompanyIndicatorSnapshot,
  GeometricShapeType,
  ImagePinAnnotation,
  Indicator,
  MindMapData,
  MindMapEdge,
  MindMapEdgeStyle,
  MindMapLayoutType,
  MindMapNode,
  MindMapVersion,
  MonthlyEntry,
  NavModule,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import { useToast } from '../components/ui/Toast';
import {
  MindMapNodeCard,
  type MindMapFlowNode,
} from '../components/mindmap/MindMapNodeCard';
import { MindMapInspector } from '../components/mindmap/MindMapInspector';
import { LaserPointerOverlay } from '../components/mindmap/LaserPointerOverlay';
import {
  DeleteNodesModal,
  NewMindMapModal,
  ShortcutsModal,
  TransformTopicsModal,
  VersionHistoryModal,
} from '../components/mindmap/MindMapModals';
import { MindMapLlmModal } from '../components/mindmap/MindMapLlmModal';
import {
  buildChildrenMap,
  buildInheritedNodeDefaults,
  computeSmartChildPosition,
  computeSmartSiblingPosition,
  deleteNodesWithStrategy,
  exportMindMapToMarkdown,
  getCollapsibleDescendantIds,
  getSubtreeIds,
  getVisibleNodeIds,
  promoteNodeHierarchy,
  resolveMindMapCollisions,
  wouldCreateCycle,
  type NodeSize,
} from '../utils/mindMapLayout';
import {
  EDGE_STYLE_OPTIONS,
  GEOMETRIC_SHAPE_OPTIONS,
  SEQUENCE_TEMPLATES,
  WHITEBOARD_GRID_SIZE,
  applyHybridMindMapLayout,
  buildToggleLockPatch,
  computeDrawnShapeRect,
  createNextSequenceStep,
  createSequenceTemplate,
  createWhiteboardNode,
  isFrameNode,
  isWhiteboardNode,
  resolveEdgeFlowType,
  resolveLinearEdgeHandles,
  resolveNodeLayerZIndex,
  snapPositionToGrid,
  validateImageSource,
  type CanvasGridStyle,
  type SequenceTemplateId,
  type WhiteboardToolMode,
} from '../utils/whiteboardEngine';
import {
  SHEET_TEMPLATES,
  evaluateCalcBoard,
  nextCalcCardCode,
} from '../utils/calcEngine';
import {
  buildImageReferenceCardDraft,
  nextImageRefCode,
  resolveNodeImageReferences,
} from '../utils/imageAnnotationEngine';
import { processImageFileForCanvas } from '../utils/imageUploadHelper';

type SheetTemplateId = 'blank' | 'dre' | 'meta' | 'pricing';

interface MindMapModuleProps {
  companyId: number;
  onNavigate?: (mod: NavModule) => void;
}

interface Snapshot {
  nodes: MindMapNode[];
  edges: MindMapEdge[];
}

const NODE_TYPES = { mindMapNode: MindMapNodeCard };

function isInputFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

const MindMapWorkspace: React.FC<MindMapModuleProps> = ({ companyId }) => {
  const toast = useToast();
  const rf = useReactFlow();
  const rootContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const edgeLabelInputRef = useRef<HTMLInputElement | null>(null);

  const [maps, setMaps] = useState<MindMapData[]>([]);
  const [activeMapId, setActiveMapId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const [nodes, setNodes] = useState<MindMapNode[]>([]);
  const [edges, setEdges] = useState<MindMapEdge[]>([]);
  const [layoutMode, setLayoutMode] = useState<'auto' | 'free'>('free');
  const [layoutType, setLayoutType] = useState<MindMapLayoutType>('radial');
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 0.85 });

  // Selection, focus & inline editing state (state-based, never timer-based!)
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);

  // Whiteboard & Mind Map Studio tool state
  const [activeTool, setActiveTool] = useState<WhiteboardToolMode>('select');
  const [arrowSourceId, setArrowSourceId] = useState<string | null>(null);
  const [defaultEdgeStyle, setDefaultEdgeStyle] = useState<MindMapEdgeStyle>('straight');
  const [activeGeometricShape, setActiveGeometricShape] = useState<GeometricShapeType>('rectangle');
  const [shapeLockRatio, setShapeLockRatio] = useState<boolean>(true);
  const [shapeDrawPreview, setShapeDrawPreview] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
    locked: boolean;
  } | null>(null);
  const shapeDrawStartRef = useRef<{
    flow: { x: number; y: number };
    client: { x: number; y: number };
  } | null>(null);
  const [laserColor, setLaserColor] = useState<string>('#FF2E43');
  const [laserFollowMouse, setLaserFollowMouse] = useState<boolean>(false);
  const [activeSheetTemplate, setActiveSheetTemplate] = useState<SheetTemplateId>('dre');
  const [activeSequenceTemplate, setActiveSequenceTemplate] =
    useState<SequenceTemplateId>('linear_3');
  const [activeCalcMode, setActiveCalcMode] = useState<'scientific' | 'card'>('scientific');
  const [gridStyle, setGridStyle] = useState<CanvasGridStyle>('lines');
  const [canvasBgPreset, setCanvasBgPreset] = useState<'executive' | 'neutral' | 'projection'>(() => {
    if (typeof window === 'undefined') return 'executive';
    const saved = window.localStorage.getItem('bph_mindmap_bg_preset');
    return saved === 'neutral' || saved === 'projection' ? saved : 'executive';
  });
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [isDarkTheme, setIsDarkTheme] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  const [immersive, setImmersive] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1200 : true
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [isDraggingPhotoOver, setIsDraggingPhotoOver] = useState(false);
  const [photoBarOpen, setPhotoBarOpen] = useState(false);
  const [photoUrlDraft, setPhotoUrlDraft] = useState('');

  // Modals
  const [newMapModalOpen, setNewMapModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const [transformModalOpen, setTransformModalOpen] = useState(false);
  const [llmModalOpen, setLlmModalOpen] = useState(false);
  const [llmModalTab, setLlmModalTab] = useState<'export' | 'import'>('export');
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [renamingMapId, setRenamingMapId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // History (Undo/Redo) & Clipboard
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
  const [redoStack, setRedoStack] = useState<Snapshot[]>([]);
  const clipboardRef = useRef<{ nodes: MindMapNode[]; edges: MindMapEdge[] } | null>(null);

  // Save state
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty' | 'error'>('saved');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedMapIdRef = useRef<number | null>(null);

  // Fluid drag, measured node sizes & smooth collision-glide state
  const [isDraggingNode, setIsDraggingNode] = useState(false);
  const [isSettling, setIsSettling] = useState(false);
  const [measuredVersion, setMeasuredVersion] = useState(0);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nodeSizesRef = useRef<Map<string, NodeSize>>(new Map());
  const draggingIdsRef = useRef<Set<string>>(new Set());
  const dragBaseNodesRef = useRef<MindMapNode[] | null>(null);
  const dragPendingPosRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const dragRafRef = useRef<number | null>(null);
  const dragAltKeyRef = useRef<boolean>(false);
  const dragSubtreeMapRef = useRef<Map<string, Set<string>>>(new Map());

  const triggerSettleTransition = useCallback(() => {
    setIsSettling(true);
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => {
      setIsSettling(false);
    }, 240);
  }, []);

  // Related company data for Transform, Versions & Optional Real Indicator Pull
  const [objectives, setObjectives] = useState<StrategicObjective[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [monthlyEntries, setMonthlyEntries] = useState<MonthlyEntry[]>([]);
  const [versions, setVersions] = useState<MindMapVersion[]>([]);

  // Refs to avoid stale closures in keyboard listeners
  const stateRef = useRef({
    nodes,
    edges,
    selectedNodeIds,
    selectedEdgeId,
    editingNodeId,
    layoutMode,
    layoutType,
    immersive,
    activeMapId,
    activeTool,
    arrowSourceId,
    snapToGrid,
  });
  stateRef.current = {
    nodes,
    edges,
    selectedNodeIds,
    selectedEdgeId,
    editingNodeId,
    layoutMode,
    layoutType,
    immersive,
    activeMapId,
    activeTool,
    arrowSourceId,
    snapToGrid,
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem('bph_mindmap_bg_preset', canvasBgPreset);
    } catch {
      // Ignore storage quota errors
    }
  }, [canvasBgPreset]);

  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const syncTheme = () =>
      setIsDarkTheme(document.documentElement.classList.contains('dark'));
    syncTheme();
    const obs = new MutationObserver(syncTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const rfRef = useRef(rf);
  rfRef.current = rf;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const activeMap = useMemo(
    () => maps.find((m) => m.id === activeMapId) || null,
    [maps, activeMapId]
  );

  const openLlmModal = useCallback((initialTab: 'export' | 'import') => {
    setMoreMenuOpen(false);
    setLlmModalTab(initialTab);
    setLlmModalOpen(true);
  }, []);

  const handleLlmImported = useCallback((importedMap: MindMapData, mode: 'new' | 'replace') => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setMaps((prev) =>
      mode === 'replace'
        ? prev.map((m) => (m.id === importedMap.id ? importedMap : m))
        : [...prev, importedMap]
    );
    setActiveMapId(importedMap.id);
    loadedMapIdRef.current = importedMap.id;
    setNodes(importedMap.nodes || []);
    setEdges(importedMap.edges || []);
    setLayoutMode(importedMap.layoutMode || 'free');
    setLayoutType(importedMap.layoutType || 'bilateral');
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    setEditingNodeId(null);
    setUndoStack([]);
    setRedoStack([]);
    setSaveState('saved');
    setTimeout(() => {
      rfRef.current.fitView({ padding: 0.2, duration: 280 });
    }, 120);
  }, []);

  // Load company maps, objectives & indicators
  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const currentYear = new Date().getFullYear();
      const [mapsRes, bscRes, indRes, entriesRes] = await Promise.all([
        apiFetch<MindMapData[]>(`/api/companies/${companyId}/mindmaps`),
        apiFetch<{ objectives: StrategicObjective[] }>(`/api/companies/${companyId}/bsc`),
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
        apiFetch<MonthlyEntry[]>(
          `/api/companies/${companyId}/entries?year=${currentYear}`
        ).catch(() => [] as MonthlyEntry[]),
      ]);
      setMaps(mapsRes);
      setObjectives(bscRes.objectives || []);
      setIndicators(indRes || []);
      setMonthlyEntries(entriesRes || []);
      if (mapsRes.length > 0) {
        const first = mapsRes[0];
        setActiveMapId(first.id);
        setNodes(first.nodes || []);
        setEdges(first.edges || []);
        setLayoutMode(first.layoutMode || 'free');
        setLayoutType(first.layoutType || 'radial');
        setViewport(first.viewport || { x: 0, y: 0, zoom: 0.85 });
        loadedMapIdRef.current = first.id;
        setUndoStack([]);
        setRedoStack([]);
        setSaveState('saved');
        setTimeout(() => {
          if (first.viewport && (first.viewport.x !== 0 || first.viewport.y !== 0)) {
            rfRef.current.setViewport(first.viewport, { duration: 200 });
          } else {
            rfRef.current.fitView({ padding: 0.22, duration: 250 });
          }
        }, 120);
      }
    } catch (err) {
      toastRef.current.error(err instanceof Error ? err.message : 'Erro ao carregar mapas mentais.');
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Persist current map
  const persistMap = useCallback(
    async (
      mapId: number,
      nextNodes: MindMapNode[],
      nextEdges: MindMapEdge[],
      nextLayoutMode: 'auto' | 'free',
      nextLayoutType: MindMapLayoutType,
      nextViewport?: Viewport
    ) => {
      setSaveState('saving');
      try {
        const vp = nextViewport || rfRef.current.getViewport();
        const updated = await apiFetch<MindMapData>(
          `/api/companies/${companyId}/mindmaps/${mapId}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              nodes: nextNodes,
              edges: nextEdges,
              layoutMode: nextLayoutMode,
              layoutType: nextLayoutType,
              viewport: vp,
            }),
          }
        );
        setMaps((prev) => prev.map((m) => (m.id === mapId ? updated : m)));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    },
    [companyId]
  );

  const scheduleAutoSave = useCallback(
    (
      nextNodes: MindMapNode[],
      nextEdges: MindMapEdge[],
      nextLayoutMode?: 'auto' | 'free',
      nextLayoutType?: MindMapLayoutType,
      nextViewport?: Viewport
    ) => {
      const mapId = stateRef.current.activeMapId;
      if (!mapId) return;
      setSaveState('dirty');
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        persistMap(
          mapId,
          nextNodes,
          nextEdges,
          nextLayoutMode ?? stateRef.current.layoutMode,
          nextLayoutType ?? stateRef.current.layoutType,
          nextViewport
        );
      }, 750);
    },
    [persistMap]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
    };
  }, []);

  // Fluid, inertia-smoothed mouse-wheel & trackpad-pinch zoom anchored at the pointer
  useEffect(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper) return;

    const MIN_ZOOM = 0.2;
    const MAX_ZOOM = 2.5;

    let rafId: number | null = null;
    let targetZoom: number | null = null;
    let anchorX = 0;
    let anchorY = 0;
    let lastFrameTs = 0;

    const stopZoomAnimation = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      targetZoom = null;
      lastFrameTs = 0;
    };

    const isInsideScrollableElement = (target: EventTarget | null, deltaY: number): boolean => {
      let el = target instanceof HTMLElement ? target : null;
      while (el && el !== wrapper) {
        const tag = el.tagName;
        if (tag === 'TEXTAREA' || tag === 'SELECT') {
          if (el.scrollHeight > el.clientHeight + 1) return true;
        }
        const style = window.getComputedStyle(el);
        const overflowY = style.overflowY;
        if (
          (overflowY === 'auto' || overflowY === 'scroll') &&
          el.scrollHeight > el.clientHeight + 2
        ) {
          const canScrollDown = deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
          const canScrollUp = deltaY < 0 && el.scrollTop > 1;
          if (canScrollDown || canScrollUp) return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const tick = (now: number) => {
      if (targetZoom === null) {
        rafId = null;
        return;
      }
      const cur = rfRef.current.getViewport();
      const dt = lastFrameTs > 0 ? Math.min(0.05, Math.max(0.001, (now - lastFrameTs) / 1000)) : 0.016;
      lastFrameTs = now;

      // Frame-rate independent exponential smoothing for silky wheel zoom
      const alpha = 1 - Math.exp(-18 * dt);
      const diff = targetZoom - cur.zoom;
      const done = Math.abs(diff) < 0.0007;
      const nextZoom = done ? targetZoom : cur.zoom + diff * alpha;
      const ratio = cur.zoom > 0 ? nextZoom / cur.zoom : 1;
      const nextX = anchorX - (anchorX - cur.x) * ratio;
      const nextY = anchorY - (anchorY - cur.y) * ratio;

      rfRef.current.setViewport({ x: nextX, y: nextY, zoom: nextZoom }, { duration: 0 });

      if (done) {
        const settled = { x: nextX, y: nextY, zoom: nextZoom };
        stopZoomAnimation();
        setViewport(settled);
        scheduleAutoSave(stateRef.current.nodes, stateRef.current.edges, undefined, undefined, settled);
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    const handleWheel = (e: WheelEvent) => {
      if (isInsideScrollableElement(e.target, e.deltaY)) return;
      e.preventDefault();
      e.stopPropagation();

      const rect = wrapper.getBoundingClientRect();
      anchorX = e.clientX - rect.left;
      anchorY = e.clientY - rect.top;

      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 28;
      else if (e.deltaMode === 2) dy *= 320;
      if (dy === 0) return;

      const curZoom = rfRef.current.getViewport().zoom;
      const baseZoom = targetZoom ?? curZoom;
      const clampedDy = Math.max(-180, Math.min(180, dy));
      const sensitivity = e.ctrlKey ? 0.0085 : 0.0022;
      const factor = Math.exp(-clampedDy * sensitivity);

      targetZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, baseZoom * factor));

      if (rafId === null) {
        lastFrameTs = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const handlePointerDown = () => {
      if (rafId !== null) stopZoomAnimation();
    };

    wrapper.addEventListener('wheel', handleWheel, { passive: false });
    wrapper.addEventListener('pointerdown', handlePointerDown, { passive: true });
    return () => {
      stopZoomAnimation();
      wrapper.removeEventListener('wheel', handleWheel);
      wrapper.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [scheduleAutoSave, loading, activeMapId]);

  // Switch active map tab cleanly (flushing pending edits first)
  const handleSelectMap = useCallback(
    async (targetMap: MindMapData) => {
      if (targetMap.id === activeMapId) return;
      if (saveTimerRef.current && activeMapId) {
        clearTimeout(saveTimerRef.current);
        await persistMap(activeMapId, nodes, edges, layoutMode, layoutType);
      }
      setActiveMapId(targetMap.id);
      setNodes(targetMap.nodes || []);
      setEdges(targetMap.edges || []);
      setLayoutMode(targetMap.layoutMode || 'free');
      setLayoutType(targetMap.layoutType || 'radial');
      setViewport(targetMap.viewport || { x: 0, y: 0, zoom: 0.85 });
      setSelectedNodeIds([]);
      setSelectedEdgeId(null);
      setEditingNodeId(null);
      setUndoStack([]);
      setRedoStack([]);
      setSaveState('saved');
      setTimeout(() => {
        rf.fitView({ padding: 0.22, duration: 220 });
      }, 60);
    },
    [activeMapId, edges, layoutMode, layoutType, nodes, persistMap, rf]
  );

  // History helper: commit a structural change onto undo stack
  const commitChange = useCallback(
    (
      nextNodes: MindMapNode[],
      nextEdges: MindMapEdge[],
      opts?: { skipAutoLayout?: boolean; overrideLayoutType?: MindMapLayoutType }
    ) => {
      const prevSnap: Snapshot = {
        nodes: stateRef.current.nodes,
        edges: stateRef.current.edges,
      };
      setUndoStack((s) => [...s.slice(-59), prevSnap]);
      setRedoStack([]);

      let finalNodes = nextNodes;
      let finalEdges = nextEdges;
      const effectiveLayout = opts?.overrideLayoutType ?? stateRef.current.layoutType;
      if (
        stateRef.current.layoutMode === 'auto' &&
        !opts?.skipAutoLayout &&
        effectiveLayout !== 'free'
      ) {
        const laid = applyHybridMindMapLayout(nextNodes, nextEdges, effectiveLayout);
        finalNodes = laid.nodes;
        finalEdges = laid.edges;
      }

      setNodes(finalNodes);
      setEdges(finalEdges);
      scheduleAutoSave(finalNodes, finalEdges, undefined, effectiveLayout);
    },
    [scheduleAutoSave]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const last = stack[stack.length - 1];
      setRedoStack((r) => [
        ...r,
        { nodes: stateRef.current.nodes, edges: stateRef.current.edges },
      ]);
      setNodes(last.nodes);
      setEdges(last.edges);
      scheduleAutoSave(last.nodes, last.edges);
      return stack.slice(0, -1);
    });
  }, [scheduleAutoSave]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1];
      setUndoStack((u) => [
        ...u,
        { nodes: stateRef.current.nodes, edges: stateRef.current.edges },
      ]);
      setNodes(next.nodes);
      setEdges(next.edges);
      scheduleAutoSave(next.nodes, next.edges);
      return stack.slice(0, -1);
    });
  }, [scheduleAutoSave]);

  // Create child node (Tab or "+ ahead") inheriting parent cell ("célula mãe") visual & spatial pattern
  const handleAddChild = useCallback(
    (parentId: string) => {
      const currNodes = stateRef.current.nodes;
      const currEdges = stateRef.current.edges;
      const parent = currNodes.find((n) => n.id === parentId);
      if (!parent) return;

      const existingChildrenCount = currNodes.filter((n) => n.parentId === parentId).length;
      const parentEdge = currEdges.find((e) => e.target === parentId && !e.isCrossLink);
      const inherited = buildInheritedNodeDefaults(
        parent,
        stateRef.current.layoutType,
        parentEdge,
        existingChildrenCount
      );

      const newId = `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const pos = computeSmartChildPosition(
        currNodes,
        parentId,
        stateRef.current.layoutType,
        nodeSizesRef.current
      );
      const newNode: MindMapNode = {
        id: newId,
        label: 'Novo tópico',
        description: '',
        category: 'custom',
        perspective: inherited.perspective,
        classification: inherited.classification,
        color: inherited.color,
        shape: inherited.shape,
        size: inherited.size,
        fontFamily: inherited.fontFamily,
        bgColor: inherited.bgColor,
        textColor: inherited.textColor,
        icon: inherited.icon,
        x: pos.x,
        y: pos.y,
        parentId,
      };
      const newEdge: MindMapEdge = {
        id: `e-${parentId}-${newId}`,
        source: parentId,
        target: newId,
        edgeStyle: inherited.edgeStyle,
        color: inherited.edgeColor,
        dashed: inherited.edgeDashed,
        strokeWidth: inherited.edgeStrokeWidth,
      };

      // Expand parent if collapsed, then adjust neighbors if needed so nothing overlaps
      const expandedNodes = currNodes
        .map((n) => (n.id === parentId ? { ...n, collapsed: false } : n))
        .concat(newNode);
      const nextNodes =
        stateRef.current.layoutMode === 'auto' && stateRef.current.layoutType !== 'free'
          ? expandedNodes
          : resolveMindMapCollisions(
              expandedNodes,
              new Set([parentId, newId]),
              nodeSizesRef.current,
              { paddingX: 24, paddingY: 20, roundCoords: true }
            );
      const nextEdges = currEdges.concat(newEdge);

      triggerSettleTransition();
      commitChange(nextNodes, nextEdges);
      setSelectedNodeIds([newId]);
      setSelectedEdgeId(null);
      setEditingNodeId(newId);
    },
    [commitChange, triggerSettleTransition]
  );

  // Create sibling node (Enter when selected & not editing, or "+ below") keeping parent branch pattern
  const handleAddSibling = useCallback(
    (referenceId: string) => {
      const currNodes = stateRef.current.nodes;
      const currEdges = stateRef.current.edges;
      const refNode = currNodes.find((n) => n.id === referenceId);
      if (!refNode) return;

      // If root node is selected, Enter creates a child so keyboard-only flow stays effortless
      if (!refNode.parentId || refNode.category === 'root') {
        handleAddChild(refNode.id);
        return;
      }

      const parentId = refNode.parentId;
      const refEdge = currEdges.find((e) => e.target === referenceId && !e.isCrossLink);
      const inherited = buildInheritedNodeDefaults(refNode, stateRef.current.layoutType, refEdge);

      const newId = `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const pos = computeSmartSiblingPosition(
        currNodes,
        referenceId,
        stateRef.current.layoutType,
        nodeSizesRef.current
      );
      const newNode: MindMapNode = {
        id: newId,
        label: 'Novo tópico',
        description: '',
        category: 'custom',
        perspective: inherited.perspective,
        classification: inherited.classification,
        color: inherited.color,
        shape: inherited.shape,
        size: inherited.size,
        fontFamily: inherited.fontFamily,
        bgColor: inherited.bgColor,
        textColor: inherited.textColor,
        icon: inherited.icon,
        x: pos.x,
        y: pos.y,
        parentId,
      };
      const newEdge: MindMapEdge = {
        id: `e-${parentId}-${newId}`,
        source: parentId,
        target: newId,
        edgeStyle: inherited.edgeStyle,
        color: inherited.edgeColor,
        dashed: inherited.edgeDashed,
        strokeWidth: inherited.edgeStrokeWidth,
      };

      // Insert right after refNode so auto-layout places sibling immediately below refNode
      const refIdx = currNodes.findIndex((n) => n.id === referenceId);
      const inserted = [...currNodes];
      inserted.splice(refIdx + 1, 0, newNode);
      const nextNodes =
        stateRef.current.layoutMode === 'auto' && stateRef.current.layoutType !== 'free'
          ? inserted
          : resolveMindMapCollisions(
              inserted,
              new Set([parentId, referenceId, newId]),
              nodeSizesRef.current,
              { paddingX: 24, paddingY: 20, roundCoords: true }
            );
      const nextEdges = currEdges.concat(newEdge);

      triggerSettleTransition();
      commitChange(nextNodes, nextEdges);
      setSelectedNodeIds([newId]);
      setSelectedEdgeId(null);
      setEditingNodeId(newId);
    },
    [commitChange, handleAddChild, triggerSettleTransition]
  );

  // Compute current visible viewport center in React Flow coordinates (cascades cleanly if occupied)
  const getViewportCenterPos = useCallback(
    (offsetX = -110, offsetY = -50, options?: { allowOverlap?: boolean }) => {
      const bounds = canvasWrapperRef.current?.getBoundingClientRect();
      let baseX: number;
      let baseY: number;
      if (bounds) {
        const flowPt = rfRef.current.screenToFlowPosition({
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2,
        });
        baseX = flowPt.x + offsetX;
        baseY = flowPt.y + offsetY;
      } else {
        const vp = rfRef.current.getViewport();
        baseX = (480 - vp.x) / vp.zoom + offsetX;
        baseY = (300 - vp.y) / vp.zoom + offsetY;
      }

      let candidate = snapPositionToGrid(
        { x: baseX, y: baseY },
        WHITEBOARD_GRID_SIZE,
        stateRef.current.snapToGrid
      );

      if (options?.allowOverlap) {
        return candidate;
      }

      // Avoid overlapping existing non-frame nodes (respecting real widths/heights of sheets and cards)
      const existing = stateRef.current.nodes.filter(
        (n) => !(n.isGroup || n.elementKind === 'frame' || n.shape === 'frame')
      );
      const newW = Math.max(180, Math.abs(offsetX) * 2);
      const newH = Math.max(110, Math.abs(offsetY) * 2);
      const overlapsAny = (pt: { x: number; y: number }) =>
        existing.some((n) => {
          const nw =
            n.width ??
            (n.elementKind === 'sheet' ? 520 : n.elementKind === 'calc_card' ? 250 : 220);
          const nh =
            n.height ??
            (n.elementKind === 'sheet' ? 300 : n.elementKind === 'calc_card' ? 160 : 100);
          return (
            pt.x < n.x + nw + 20 &&
            pt.x + newW + 20 > n.x &&
            pt.y < n.y + nh + 20 &&
            pt.y + newH + 20 > n.y
          );
        });

      if (overlapsAny(candidate)) {
        const offsets = [
          { dx: 0, dy: newH + 40 },
          { dx: newW + 60, dy: 0 },
          { dx: -(newW + 60), dy: 0 },
          { dx: newW + 60, dy: newH + 40 },
          { dx: -(newW + 60), dy: newH + 40 },
          { dx: 0, dy: (newH + 40) * 2 },
          { dx: (newW + 60) * 2, dy: 0 },
        ];
        for (const off of offsets) {
          const trial = snapPositionToGrid(
            { x: candidate.x + off.dx, y: candidate.y + off.dy },
            WHITEBOARD_GRID_SIZE,
            stateRef.current.snapToGrid
          );
          if (!overlapsAny(trial)) {
            candidate = trial;
            break;
          }
        }
      }

      return candidate;
    },
    []
  );

  // Place a whiteboard element (card, free text, sticky note, frame, mindmap root) at a specific canvas coordinate
  const handlePlaceWhiteboardElement = useCallback(
    (
      kind: 'card' | 'text' | 'sticky' | 'frame' | 'mindmap_root',
      rawPos?: { x: number; y: number }
    ) => {
      const basePos =
        rawPos ??
        getViewportCenterPos(
          kind === 'frame' ? -240 : kind === 'text' ? -80 : -110,
          kind === 'frame' ? -160 : -45,
          kind === 'frame' ? { allowOverlap: true } : undefined
        );
      const pos = snapPositionToGrid(
        basePos,
        WHITEBOARD_GRID_SIZE,
        stateRef.current.snapToGrid
      );
      const newNode = createWhiteboardNode(kind, pos);
      commitChange([...stateRef.current.nodes, newNode], stateRef.current.edges, {
        skipAutoLayout: true,
      });
      setSelectedNodeIds([newNode.id]);
      setSelectedEdgeId(null);
      setActiveTool('select');
      setArrowSourceId(null);
      setEditingNodeId(newNode.id);
    },
    [commitChange, getViewportCenterPos]
  );

  // Drop a sequence from the chosen template, or chain next step if requested
  const handleCreateSequence = useCallback(
    (templateId?: SequenceTemplateId, rawPos?: { x: number; y: number }) => {
      const tpl = templateId ?? activeSequenceTemplate;
      const startPos = rawPos ?? getViewportCenterPos(-360, -50);
      const chain = createSequenceTemplate(tpl, startPos, {
        snap: stateRef.current.snapToGrid,
      });
      commitChange(
        [...stateRef.current.nodes, ...chain.nodes],
        [...stateRef.current.edges, ...chain.edges],
        { skipAutoLayout: true }
      );
      setSelectedNodeIds([chain.nodes[0].id]);
      setSelectedEdgeId(null);
      setActiveTool('select');
      const tplMeta = SEQUENCE_TEMPLATES.find((t) => t.id === tpl);
      toastRef.current.success(
        `${tplMeta?.label || 'Sequência'} inserida. Use − para minimizar ou → para encadear novas etapas.`
      );
    },
    [activeSequenceTemplate, commitChange, getViewportCenterPos]
  );

  // Chain a next connected step directly from any card's quick "→" action
  const handleAddSequenceNext = useCallback(
    (sourceId: string) => {
      const src = stateRef.current.nodes.find((n) => n.id === sourceId);
      if (!src) return;
      const { node: nextStep, edge: nextEdge } = createNextSequenceStep(
        src,
        stateRef.current.nodes,
        { snap: stateRef.current.snapToGrid }
      );
      const updatedNodes = stateRef.current.nodes.map((n) =>
        n.id === sourceId && n.collapsed ? { ...n, collapsed: false } : n
      );
      commitChange(
        [...updatedNodes, nextStep],
        [...stateRef.current.edges, nextEdge],
        { skipAutoLayout: true }
      );
      setSelectedNodeIds([nextStep.id]);
      setSelectedEdgeId(null);
      setEditingNodeId(nextStep.id);
    },
    [commitChange]
  );

  // Upload/insert a photo card directly onto the whiteboard canvas (file picker, drag-drop, or Ctrl+V)
  const handleInsertPhotoFile = useCallback(
    async (file: File, rawPos?: { x: number; y: number }) => {
      try {
        const processed = await processImageFileForCanvas(file);
        const pos = snapPositionToGrid(
          rawPos ?? getViewportCenterPos(-Math.round(processed.width / 2), -Math.round(processed.height / 2)),
          WHITEBOARD_GRID_SIZE,
          stateRef.current.snapToGrid
        );
        const refCode = nextImageRefCode(stateRef.current.nodes);
        const imgNode = createWhiteboardNode('image', pos, {
          label: processed.name,
          imageUrl: processed.dataUrl,
          imageRefCode: refCode,
          width: processed.width,
          height: processed.height,
        });
        commitChange([...stateRef.current.nodes, imgNode], stateRef.current.edges, {
          skipAutoLayout: true,
        });
        setSelectedNodeIds([imgNode.id]);
        setSelectedEdgeId(null);
        setActiveTool('select');
        setPhotoBarOpen(false);
        setTimeout(() => {
          rfRef.current.setCenter(
            imgNode.x + (imgNode.width || 360) / 2,
            imgNode.y + (imgNode.height || 260) / 2,
            { zoom: Math.max(0.85, rfRef.current.getZoom()), duration: 260 }
          );
        }, 40);
        toastRef.current.success(`Imagem ${refCode} adicionada à lousa.`);
      } catch (err) {
        toastRef.current.error(
          err instanceof Error ? err.message : 'Não foi possível carregar esta imagem.'
        );
      }
    },
    [commitChange, getViewportCenterPos]
  );

  // Insert an image onto the whiteboard from an external URL
  const handleInsertPhotoUrl = useCallback(
    (rawUrl: string) => {
      const validated = validateImageSource(rawUrl);
      if (!validated.ok || !validated.url) {
        toastRef.current.error(validated.error || 'Informe uma URL de imagem válida (https://...).');
        return;
      }
      const pos = snapPositionToGrid(
        getViewportCenterPos(-180, -130),
        WHITEBOARD_GRID_SIZE,
        stateRef.current.snapToGrid
      );
      const refCode = nextImageRefCode(stateRef.current.nodes);
      const imgNode = createWhiteboardNode('image', pos, {
        label: `Imagem ${refCode}`,
        imageUrl: validated.url,
        imageRefCode: refCode,
        width: 360,
        height: 260,
      });
      commitChange([...stateRef.current.nodes, imgNode], stateRef.current.edges, {
        skipAutoLayout: true,
      });
      setSelectedNodeIds([imgNode.id]);
      setSelectedEdgeId(null);
      setActiveTool('select');
      setPhotoBarOpen(false);
      setPhotoUrlDraft('');
      setTimeout(() => {
        rfRef.current.setCenter(
          imgNode.x + (imgNode.width || 360) / 2,
          imgNode.y + (imgNode.height || 260) / 2,
          { zoom: Math.max(0.85, rfRef.current.getZoom()), duration: 260 }
        );
      }, 40);
      toastRef.current.success(`Imagem ${refCode} anexada via URL.`);
    },
    [commitChange, getViewportCenterPos]
  );

  // Spawn a connected card referencing an image (or specific numbered Pin on that image)
  const handleCreateImageReferenceCard = useCallback(
    (imageNodeId: string, pin?: ImagePinAnnotation) => {
      const currentNodes = stateRef.current.nodes;
      const currentEdges = stateRef.current.edges;
      const imgNode = currentNodes.find((n) => n.id === imageNodeId);
      if (!imgNode) return;

      const draft = buildImageReferenceCardDraft(imgNode, pin);
      const imgW = imgNode.width || 360;
      const existingRefsCount = currentNodes.filter((n) =>
        n.referencedImageIds?.includes(imageNodeId)
      ).length;
      const pos = snapPositionToGrid(
        {
          x: imgNode.x + imgW + 90,
          y: imgNode.y + existingRefsCount * 115,
        },
        WHITEBOARD_GRID_SIZE,
        stateRef.current.snapToGrid
      );

      const refCard: MindMapNode = {
        ...createWhiteboardNode('card', pos, {
          label: draft.label,
          description: draft.description,
          color: '#C99D2E',
          snap: stateRef.current.snapToGrid,
        }),
        referencedImageIds: draft.referencedImageIds,
      };

      const newEdge: MindMapEdge = {
        id: `edge-imgref-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        source: imgNode.id,
        target: refCard.id,
        label: draft.edgeLabel,
        dashed: true,
        isCrossLink: true,
        color: '#C99D2E',
        arrowEnd: true,
      };

      commitChange([...currentNodes, refCard], [...currentEdges, newEdge], {
        skipAutoLayout: true,
      });
      setSelectedNodeIds([refCard.id]);
      setSelectedEdgeId(null);
      toastRef.current.success(`Card conectado a ${imgNode.imageData?.refCode || 'IMG'}.`);
    },
    [commitChange]
  );

  // Link any existing card to an image + connect with a dashed gold reference arrow
  const handleConnectImageReference = useCallback(
    (nodeId: string, imageNodeId: string) => {
      const currentNodes = stateRef.current.nodes;
      const currentEdges = stateRef.current.edges;
      const imgNode = currentNodes.find((n) => n.id === imageNodeId);
      if (!imgNode) return;

      const refCode = imgNode.imageData?.refCode || 'IMG';
      const nextNodes = currentNodes.map((n) => {
        if (n.id !== nodeId) return n;
        const existing = n.referencedImageIds || [];
        if (existing.includes(imageNodeId)) return n;
        return { ...n, referencedImageIds: [...existing, imageNodeId] };
      });

      const alreadyConnected = currentEdges.some(
        (e) =>
          (e.source === imageNodeId && e.target === nodeId) ||
          (e.source === nodeId && e.target === imageNodeId)
      );
      const nextEdges: MindMapEdge[] = alreadyConnected
        ? currentEdges
        : [
            ...currentEdges,
            {
              id: `edge-imgref-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              source: imageNodeId,
              target: nodeId,
              label: `Ref ${refCode}`,
              dashed: true,
              isCrossLink: true,
              color: '#C99D2E',
              arrowEnd: true,
            },
          ];

      commitChange(nextNodes, nextEdges, { skipAutoLayout: true });
      toastRef.current.success(`Referência ${refCode} vinculada ao card.`);
    },
    [commitChange]
  );

  // Place a geometric shape (from click, drag-to-draw, or quick center insert)
  const handlePlaceGeometricShape = useCallback(
    (
      rawPos?: { x: number; y: number },
      opts?: { width?: number; height?: number; lockAspectRatio?: boolean; shape?: GeometricShapeType }
    ) => {
      const shape = opts?.shape ?? activeGeometricShape;
      const locked = opts?.lockAspectRatio ?? shapeLockRatio;
      const w = opts?.width ?? (locked ? 160 : 200);
      const h = opts?.height ?? (locked ? 160 : 120);
      const pos = rawPos
        ? snapPositionToGrid(rawPos, WHITEBOARD_GRID_SIZE, stateRef.current.snapToGrid)
        : getViewportCenterPos(-Math.round(w / 2), -Math.round(h / 2));

      const newNode = createWhiteboardNode('shape', pos, {
        geometricShape: shape,
        lockAspectRatio: locked,
        width: w,
        height: h,
        snap: stateRef.current.snapToGrid,
      });
      commitChange([...stateRef.current.nodes, newNode], stateRef.current.edges, {
        skipAutoLayout: true,
      });
      setSelectedNodeIds([newNode.id]);
      setSelectedEdgeId(null);
      setActiveTool('select');
      setArrowSourceId(null);
      setShapeDrawPreview(null);
      shapeDrawStartRef.current = null;
    },
    [activeGeometricShape, commitChange, getViewportCenterPos, shapeLockRatio]
  );

  // Place a Mini-planilha (Visual Calculation Table) onto the whiteboard
  const handlePlaceSheet = useCallback(
    (template?: SheetTemplateId, rawPos?: { x: number; y: number }) => {
      const tpl = template ?? activeSheetTemplate;
      const pos = rawPos
        ? snapPositionToGrid(rawPos, WHITEBOARD_GRID_SIZE, stateRef.current.snapToGrid)
        : getViewportCenterPos(-260, -145);
      const newNode = createWhiteboardNode('sheet', pos, {
        sheetTemplate: tpl,
        snap: stateRef.current.snapToGrid,
      });
      commitChange([...stateRef.current.nodes, newNode], stateRef.current.edges, {
        skipAutoLayout: true,
      });
      setSelectedNodeIds([newNode.id]);
      setSelectedEdgeId(null);
      setActiveTool('select');
      setArrowSourceId(null);
    },
    [activeSheetTemplate, commitChange, getViewportCenterPos]
  );

  // Place a Connectable Calc Card or Scientific Calculator onto the whiteboard
  const handlePlaceCalcCard = useCallback(
    (rawPos?: { x: number; y: number }, modeOverride?: 'scientific' | 'card') => {
      const mode = modeOverride ?? activeCalcMode;
      const pos = rawPos
        ? snapPositionToGrid(rawPos, WHITEBOARD_GRID_SIZE, stateRef.current.snapToGrid)
        : getViewportCenterPos(mode === 'scientific' ? -170 : -125, mode === 'scientific' ? -210 : -75);
      const code = nextCalcCardCode(stateRef.current.nodes);
      const newNode = createWhiteboardNode('calc_card', pos, {
        calcCode: code,
        calcMode: mode,
        label: mode === 'scientific' ? `Calculadora Científica (${code})` : `Valor ${code}`,
        snap: stateRef.current.snapToGrid,
      });
      commitChange([...stateRef.current.nodes, newNode], stateRef.current.edges, {
        skipAutoLayout: true,
      });
      setSelectedNodeIds([newNode.id]);
      setSelectedEdgeId(null);
      setActiveTool('select');
      setArrowSourceId(null);
    },
    [activeCalcMode, commitChange, getViewportCenterPos]
  );

  // Convert a scientific calculator's computed result into a standalone connectable Calc Card
  const handleSpawnCalcValueCard = useCallback(
    (
      sourceId: string,
      value: number,
      label: string,
      format: Exclude<CalcFormat, 'auto' | 'text'>
    ) => {
      const src = stateRef.current.nodes.find((n) => n.id === sourceId);
      if (!src) return;
      const code = nextCalcCardCode(stateRef.current.nodes);
      let targetX = src.x + (src.width || 340) + 60;
      let targetY = src.y;
      let safety = 0;
      while (
        safety < 10 &&
        stateRef.current.nodes.some(
          (n) => Math.abs(n.x - targetX) < 40 && Math.abs(n.y - targetY) < 40
        )
      ) {
        targetY += 150;
        safety += 1;
      }
      const pos = snapPositionToGrid(
        { x: targetX, y: targetY },
        WHITEBOARD_GRID_SIZE,
        stateRef.current.snapToGrid
      );
      const newNode = createWhiteboardNode('calc_card', pos, {
        calcCode: code,
        calcMode: 'card',
        calcOperation: 'manual',
        calcValue: value,
        calcFormat: format,
        label: label || `Valor ${code}`,
        snap: stateRef.current.snapToGrid,
      });
      commitChange([...stateRef.current.nodes, newNode], stateRef.current.edges, {
        skipAutoLayout: true,
      });
      setSelectedNodeIds([newNode.id]);
      setSelectedEdgeId(null);
      toastRef.current.success(`Card "${newNode.label}" (${code}) criado e pronto para conectar.`);
    },
    [commitChange]
  );

  // Spawn a connected Result Calc Card to the right of a source Calc Card
  const handleCreateConnectedCalcCard = useCallback(
    (sourceId: string) => {
      const src = stateRef.current.nodes.find((n) => n.id === sourceId);
      if (!src) return;
      const code = nextCalcCardCode(stateRef.current.nodes);
      const pos = snapPositionToGrid(
        { x: src.x + (src.width || 250) + 70, y: src.y },
        WHITEBOARD_GRID_SIZE,
        stateRef.current.snapToGrid
      );
      const newNode = createWhiteboardNode('calc_card', pos, {
        calcCode: code,
        calcOperation: 'sum',
        label: `Resultado ${code}`,
        snap: stateRef.current.snapToGrid,
      });
      const newEdge: MindMapEdge = {
        id: `e-calc-${sourceId}-${newNode.id}-${Date.now()}`,
        source: sourceId,
        target: newNode.id,
        edgeStyle: 'bezier',
        color: '#C99D2E',
        strokeWidth: 2,
        arrowEnd: true,
      };
      commitChange(
        [...stateRef.current.nodes, newNode],
        [...stateRef.current.edges, newEdge],
        { skipAutoLayout: true }
      );
      setSelectedNodeIds([newNode.id]);
      setSelectedEdgeId(null);
    },
    [commitChange]
  );

  // Resize whiteboard card/frame/image/shape/sheet/calc_card directly via corner handles
  const handleResizeNode = useCallback(
    (id: string, width: number, height: number) => {
      const snap = stateRef.current.snapToGrid;
      const target = stateRef.current.nodes.find((n) => n.id === id);
      const isShape = target?.elementKind === 'shape';
      const isSheet = target?.elementKind === 'sheet';
      const isCalcCard = target?.elementKind === 'calc_card';
      const minW = isShape ? 40 : isSheet ? 380 : isCalcCard ? 220 : 120;
      const minH = isShape ? 40 : isSheet ? 220 : isCalcCard ? 120 : 48;

      let nextW = snap
        ? Math.max(minW, Math.round(width / WHITEBOARD_GRID_SIZE) * WHITEBOARD_GRID_SIZE)
        : Math.max(minW, Math.round(width));
      let nextH = snap
        ? Math.max(minH, Math.round(height / WHITEBOARD_GRID_SIZE) * WHITEBOARD_GRID_SIZE)
        : Math.max(minH, Math.round(height));

      if (isShape && target?.lockAspectRatio) {
        const side = Math.max(40, nextW, nextH);
        nextW = side;
        nextH = side;
      }

      const nextNodes = stateRef.current.nodes.map((n) =>
        n.id === id ? { ...n, width: nextW, height: nextH } : n
      );
      commitChange(nextNodes, stateRef.current.edges, { skipAutoLayout: true });
    },
    [commitChange]
  );

  // Inline edit commit / cancel (supports both title and optional card description)
  const handleCommitEdit = useCallback(
    (id: string, newLabel: string, newDescription?: string) => {
      setEditingNodeId((prev) => (prev === id ? null : prev));
      const existing = stateRef.current.nodes.find((n) => n.id === id);
      if (!existing) return;
      const descChanged =
        newDescription !== undefined && (existing.description || '') !== newDescription;
      if (existing.label === newLabel && !descChanged) return;

      const updated = stateRef.current.nodes.map((n) =>
        n.id === id
          ? {
              ...n,
              label: newLabel,
              ...(newDescription !== undefined ? { description: newDescription } : {}),
            }
          : n
      );

      // Whiteboard items keep exact user coordinates; Mind Map tree nodes check collisions
      if (isWhiteboardNode(existing)) {
        commitChange(updated, stateRef.current.edges, { skipAutoLayout: true });
        return;
      }

      const tempSizes = new Map(nodeSizesRef.current);
      tempSizes.delete(id);
      const wbPinned = new Set(updated.filter(isWhiteboardNode).map((n) => n.id));
      wbPinned.add(id);
      const resolved = resolveMindMapCollisions(updated, wbPinned, tempSizes, {
        paddingX: 24,
        paddingY: 20,
        roundCoords: true,
      });
      triggerSettleTransition();
      commitChange(resolved, stateRef.current.edges, { skipAutoLayout: true });
    },
    [commitChange, triggerSettleTransition]
  );

  const handleCancelEdit = useCallback((id: string) => {
    setEditingNodeId((prev) => (prev === id ? null : prev));
  }, []);

  const handleStartEdit = useCallback((id: string) => {
    setSelectedNodeIds([id]);
    setEditingNodeId(id);
  }, []);

  const handleOpenInspector = useCallback((id: string) => {
    setSelectedNodeIds([id]);
    setSelectedEdgeId(null);
    setInspectorOpen(true);
  }, []);

  const focusNode = useCallback((id: string, opts?: { zoom?: number; duration?: number }) => {
    const n = stateRef.current.nodes.find((x) => x.id === id);
    if (!n) return;
    const measured = nodeSizesRef.current.get(id);
    const w = measured?.w ?? 210;
    const h = measured?.h ?? 68;
    const targetZoom = opts?.zoom ?? 1.38;
    const duration = opts?.duration ?? 420;
    setSelectedNodeIds([id]);
    setSelectedEdgeId(null);
    setFocusedNodeId(id);
    rfRef.current.setCenter(n.x + w / 2, n.y + h / 2, { zoom: targetZoom, duration });
  }, []);

  const handleExitFocus = useCallback(() => {
    setFocusedNodeId(null);
    rfRef.current.fitView({ padding: 0.2, duration: 360 });
  }, []);

  const handleToggleCollapse = useCallback(
    (id: string) => {
      const nextNodes = stateRef.current.nodes.map((n) =>
        n.id === id ? { ...n, collapsed: !n.collapsed } : n
      );
      commitChange(nextNodes, stateRef.current.edges);
    },
    [commitChange]
  );

  const handleUpdateNode = useCallback(
    (id: string, patch: Partial<MindMapNode>, applyBranchColor = false) => {
      const currNodes = stateRef.current.nodes;
      let targetSet = new Set([id]);
      if (applyBranchColor && patch.color) {
        targetSet = getSubtreeIds(currNodes, id);
      }
      const nextNodes = currNodes.map((n) => {
        if (n.id === id) return { ...n, ...patch };
        if (applyBranchColor && patch.color && targetSet.has(n.id)) {
          return { ...n, color: patch.color };
        }
        return n;
      });
      commitChange(nextNodes, stateRef.current.edges, { skipAutoLayout: true });
    },
    [commitChange]
  );

  const handleUpdateEdge = useCallback(
    (id: string, patch: Partial<MindMapEdge>) => {
      const nextEdges = stateRef.current.edges.map((e) =>
        e.id === id ? { ...e, ...patch } : e
      );
      commitChange(stateRef.current.nodes, nextEdges, { skipAutoLayout: true });
    },
    [commitChange]
  );

  const handleApplyEdgeStyleToAll = useCallback(
    (style: MindMapEdgeStyle) => {
      setDefaultEdgeStyle(style);
      const nextEdges = stateRef.current.edges.map((e) => ({
        ...e,
        edgeStyle: style,
      }));
      commitChange(stateRef.current.nodes, nextEdges, { skipAutoLayout: true });
      const label = EDGE_STYLE_OPTIONS.find((o) => o.id === style)?.label || style;
      toastRef.current.success(`Todas as setas atualizadas para: ${label}.`);
    },
    [commitChange]
  );

  const handleToggleNodeLock = useCallback(
    (id: string) => {
      const target = stateRef.current.nodes.find((n) => n.id === id);
      if (!target) return;
      const patch = buildToggleLockPatch(target);
      const nextNodes = stateRef.current.nodes.map((n) =>
        n.id === id ? { ...n, ...patch } : n
      );
      commitChange(nextNodes, stateRef.current.edges, { skipAutoLayout: true });
      if (isFrameNode(target)) {
        if (patch.locked) {
          setSelectedNodeIds((prev) => prev.filter((x) => x !== id));
          toastRef.current.success('Seção trancada no fundo. Clique no cadeado para destrancar.');
        } else {
          setSelectedNodeIds([id]);
          toastRef.current.success('Seção destrancada para edição.');
        }
      }
    },
    [commitChange]
  );

  const handleSendNodeToBack = useCallback(
    (id: string) => {
      const nextNodes = stateRef.current.nodes.map((n) =>
        n.id === id ? { ...n, layerOrder: 'back' as const } : n
      );
      commitChange(nextNodes, stateRef.current.edges, { skipAutoLayout: true });
      toastRef.current.success('Seção enviada para o fundo.');
    },
    [commitChange]
  );

  const handleDeleteEdge = useCallback(
    (id: string) => {
      const nextEdges = stateRef.current.edges.filter((e) => e.id !== id);
      setSelectedEdgeId(null);
      commitChange(stateRef.current.nodes, nextEdges, { skipAutoLayout: true });
    },
    [commitChange]
  );

  // Request delete (opens modal if any selected node has children)
  const requestDeleteNodes = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const currNodes = stateRef.current.nodes;
      const childrenMap = buildChildrenMap(currNodes);
      const hasChildren = ids.some((id) => (childrenMap.get(id)?.length || 0) > 0);
      if (hasChildren) {
        setPendingDeleteIds(ids);
      } else {
        const res = deleteNodesWithStrategy(
          currNodes,
          stateRef.current.edges,
          ids,
          'branch'
        );
        setSelectedNodeIds([]);
        commitChange(res.nodes, res.edges);
      }
    },
    [commitChange]
  );

  const confirmDeleteWithStrategy = useCallback(
    (strategy: 'branch' | 'keep_children') => {
      if (!pendingDeleteIds) return;
      const res = deleteNodesWithStrategy(
        stateRef.current.nodes,
        stateRef.current.edges,
        pendingDeleteIds,
        strategy
      );
      setPendingDeleteIds(null);
      setSelectedNodeIds([]);
      commitChange(res.nodes, res.edges);
    },
    [commitChange, pendingDeleteIds]
  );

  // Apply chosen layout structure (ONLY reorganizes Mind Map nodes, preserving free Whiteboard elements!)
  const handleApplyLayout = useCallback(
    (nextLayout: MindMapLayoutType) => {
      setLayoutType(nextLayout);
      if (nextLayout === 'free') {
        setLayoutMode('free');
        scheduleAutoSave(stateRef.current.nodes, stateRef.current.edges, 'free', 'free');
        return;
      }
      const res = applyHybridMindMapLayout(
        stateRef.current.nodes,
        stateRef.current.edges,
        nextLayout
      );
      triggerSettleTransition();
      commitChange(res.nodes, res.edges, {
        skipAutoLayout: true,
        overrideLayoutType: nextLayout,
      });
      setTimeout(() => rf.fitView({ padding: 0.2, duration: 280 }), 60);
    },
    [commitChange, rf, scheduleAutoSave, triggerSettleTransition]
  );

  const handleToggleAutoLayout = useCallback(() => {
    const next = stateRef.current.layoutMode === 'auto' ? 'free' : 'auto';
    setLayoutMode(next);
    if (next === 'auto' && stateRef.current.layoutType !== 'free') {
      const res = applyHybridMindMapLayout(
        stateRef.current.nodes,
        stateRef.current.edges,
        stateRef.current.layoutType
      );
      triggerSettleTransition();
      commitChange(res.nodes, res.edges, { skipAutoLayout: true });
    } else {
      scheduleAutoSave(
        stateRef.current.nodes,
        stateRef.current.edges,
        next,
        stateRef.current.layoutType
      );
    }
  }, [commitChange, scheduleAutoSave, triggerSettleTransition]);

  const handleQuickInsert = useCallback(
    (kind: 'sequence' | 'frame' | 'mindmap_root' | 'photo' | 'sheet' | 'calc_card') => {
      if (kind === 'photo') {
        canvasPhotoInputRef.current?.click();
        return;
      }
      if (kind === 'sequence') {
        handleCreateSequence();
        return;
      }
      if (kind === 'sheet') {
        handlePlaceSheet();
        return;
      }
      if (kind === 'calc_card') {
        handlePlaceCalcCard();
        return;
      }
      handlePlaceWhiteboardElement(kind);
    },
    [handleCreateSequence, handlePlaceCalcCard, handlePlaceSheet, handlePlaceWhiteboardElement]
  );

  // Toggle Fullscreen / Immersive mode (Browser Fullscreen API + CSS overlay fallback)
  const toggleImmersive = useCallback(async () => {
    const next = !stateRef.current.immersive;
    setImmersive(next);
    try {
      if (next && rootContainerRef.current && document.fullscreenEnabled && !document.fullscreenElement) {
        await rootContainerRef.current.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Browser fullscreen denied in iframe — CSS immersive overlay still works cleanly!
    }
    setTimeout(() => rf.fitView({ padding: 0.2, duration: 220 }), 120);
  }, [rf]);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && stateRef.current.immersive) {
        // Keep immersive overlay exit synced if user pressed browser Escape in native fullscreen
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Copy / Paste / Duplicate helpers
  const handleCopySelected = useCallback(() => {
    const ids = new Set(stateRef.current.selectedNodeIds);
    if (ids.size === 0) return;
    const copiedNodes = stateRef.current.nodes.filter((n) => ids.has(n.id));
    const copiedEdges = stateRef.current.edges.filter(
      (e) => ids.has(e.source) && ids.has(e.target)
    );
    clipboardRef.current = { nodes: copiedNodes, edges: copiedEdges };
    toast.info(`${copiedNodes.length} tópico(s) copiado(s).`);
  }, [toast]);

  const handlePasteClipboard = useCallback(() => {
    const clip = clipboardRef.current;
    if (!clip || clip.nodes.length === 0) return;
    const idMap = new Map<string, string>();
    const ts = Date.now();
    clip.nodes.forEach((n, idx) => {
      idMap.set(n.id, `node-${ts}-${idx}`);
    });
    const pastedNodes: MindMapNode[] = clip.nodes.map((n) => ({
      ...n,
      id: idMap.get(n.id)!,
      parentId: n.parentId && idMap.has(n.parentId) ? idMap.get(n.parentId)! : n.parentId,
      x: n.x + 48,
      y: n.y + 48,
      manualPosition: true,
    }));
    const pastedEdges: MindMapEdge[] = clip.edges.map((e, idx) => ({
      ...e,
      id: `e-${ts}-${idx}`,
      source: idMap.get(e.source)!,
      target: idMap.get(e.target)!,
    }));
    // Also connect top-level pasted nodes to parent if parent existed outside clip
    pastedNodes.forEach((pn) => {
      if (pn.parentId && !idMap.has(pn.parentId)) {
        pastedEdges.push({
          id: `e-${pn.parentId}-${pn.id}`,
          source: pn.parentId,
          target: pn.id,
        });
      }
    });
    commitChange(
      [...stateRef.current.nodes, ...pastedNodes],
      [...stateRef.current.edges, ...pastedEdges],
      { skipAutoLayout: true }
    );
    setSelectedNodeIds(pastedNodes.map((n) => n.id));
  }, [commitChange]);

  const handleDuplicateSelected = useCallback(() => {
    const ids = stateRef.current.selectedNodeIds;
    if (ids.length === 0) return;
    const allIds = new Set<string>();
    ids.forEach((id) => getSubtreeIds(stateRef.current.nodes, id).forEach((s) => allIds.add(s)));
    const subsetNodes = stateRef.current.nodes.filter((n) => allIds.has(n.id));
    const subsetEdges = stateRef.current.edges.filter(
      (e) => allIds.has(e.source) && allIds.has(e.target)
    );
    clipboardRef.current = { nodes: subsetNodes, edges: subsetEdges };
    handlePasteClipboard();
  }, [handlePasteClipboard]);

  // Spatial arrow-key navigation between visible nodes
  const navigateByArrow = useCallback((dir: 'up' | 'down' | 'left' | 'right') => {
    const currIds = stateRef.current.selectedNodeIds;
    const currNodes = stateRef.current.nodes;
    const visibleIds = getVisibleNodeIds(currNodes);
    const visible = currNodes.filter((n) => visibleIds.has(n.id));
    if (visible.length === 0) return;

    const current = currIds.length > 0 ? visible.find((n) => n.id === currIds[0]) : null;
    if (!current) {
      setSelectedNodeIds([visible[0].id]);
      return;
    }

    let best: MindMapNode | null = null;
    let bestScore = Infinity;

    for (const cand of visible) {
      if (cand.id === current.id) continue;
      const dx = cand.x - current.x;
      const dy = cand.y - current.y;
      const validDir =
        (dir === 'right' && dx > 20) ||
        (dir === 'left' && dx < -20) ||
        (dir === 'down' && dy > 20) ||
        (dir === 'up' && dy < -20);
      if (!validDir) continue;
      const primary = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
      const cross = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
      const score = primary + cross * 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (best) {
      setSelectedNodeIds([best.id]);
      setSelectedEdgeId(null);
    }
  }, []);

  // Global Focus-Aware Keyboard Shortcut Engine + Excalidraw 1–9 tools + Clipboard image paste
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (stateRef.current.editingNodeId !== null || isInputFocused(e.target)) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleInsertPhotoFile(file);
            return;
          }
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // Never intercept when editing a node inline or typing inside any form/inspector/modal input!
      if (stateRef.current.editingNodeId !== null || isInputFocused(e.target)) {
        return;
      }
      // Don't intercept if any confirmation modal is open (except Esc)
      if (newMapModalOpen || transformModalOpen || versionsModalOpen || llmModalOpen || pendingDeleteIds) {
        if (e.key === 'Escape') {
          setNewMapModalOpen(false);
          setTransformModalOpen(false);
          setVersionsModalOpen(false);
          setLlmModalOpen(false);
          setPendingDeleteIds(null);
        }
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const selected = stateRef.current.selectedNodeIds;
      const primaryId = selected[0] || null;

      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (mod && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        if (selected.length > 0) {
          e.preventDefault();
          handleCopySelected();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        if (clipboardRef.current) {
          e.preventDefault();
          handlePasteClipboard();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        if (selected.length > 0) {
          e.preventDefault();
          handleDuplicateSelected();
        }
        return;
      }

      // Excalidraw-inspired single-key tool shortcuts (1–9, V, H)
      if (!mod && !e.altKey && !e.shiftKey) {
        if (e.key === '1' || e.key.toLowerCase() === 'v') {
          setActiveTool('select');
          setArrowSourceId(null);
          return;
        }
        if (e.key === '2' || e.key.toLowerCase() === 'h') {
          setActiveTool('pan');
          setArrowSourceId(null);
          return;
        }
        if (e.key === '3') {
          setActiveTool('card');
          setArrowSourceId(null);
          return;
        }
        if (e.key === '4') {
          setActiveTool('text');
          setArrowSourceId(null);
          return;
        }
        if (e.key === '5') {
          setActiveTool('sticky');
          setArrowSourceId(null);
          return;
        }
        if (e.key === '6') {
          setActiveTool((curr) => (curr === 'sequence' ? 'select' : 'sequence'));
          setArrowSourceId(null);
          return;
        }
        if (e.key === '7') {
          setActiveTool('arrow');
          setArrowSourceId(null);
          return;
        }
        if (e.key === '8') {
          canvasPhotoInputRef.current?.click();
          return;
        }
        if (e.key === '9') {
          if (primaryId) {
            handleAddChild(primaryId);
          } else {
            handlePlaceWhiteboardElement('mindmap_root');
          }
          return;
        }
        if (e.key.toLowerCase() === 's') {
          setActiveTool((curr) => (curr === 'shape' ? 'select' : 'shape'));
          setArrowSourceId(null);
          setShapeDrawPreview(null);
          return;
        }
        if (e.key.toLowerCase() === 'l') {
          setActiveTool((curr) => (curr === 'laser' ? 'select' : 'laser'));
          setArrowSourceId(null);
          setShapeDrawPreview(null);
          return;
        }
        if (e.key.toLowerCase() === 't') {
          setActiveTool((curr) => (curr === 'sheet' ? 'select' : 'sheet'));
          setArrowSourceId(null);
          setShapeDrawPreview(null);
          return;
        }
        if (e.key.toLowerCase() === 'c') {
          setActiveTool((curr) => (curr === 'calc_card' ? 'select' : 'calc_card'));
          setArrowSourceId(null);
          setShapeDrawPreview(null);
          return;
        }
      }

      if (e.key === 'Tab' && !e.shiftKey && primaryId) {
        e.preventDefault();
        const node = stateRef.current.nodes.find((n) => n.id === primaryId);
        if (node?.elementKind === 'calc_card') {
          handleCreateConnectedCalcCard(primaryId);
        } else if (node && isWhiteboardNode(node)) {
          handleAddSequenceNext(primaryId);
        } else {
          handleAddChild(primaryId);
        }
        return;
      }
      if (e.key === 'Tab' && e.shiftKey && primaryId) {
        e.preventDefault();
        const promoted = promoteNodeHierarchy(
          stateRef.current.nodes,
          stateRef.current.edges,
          primaryId
        );
        if (promoted) {
          commitChange(promoted.nodes, promoted.edges);
        } else {
          toast.info('Este tópico já está no nível mais alto da hierarquia.');
        }
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && primaryId) {
        e.preventDefault();
        const node = stateRef.current.nodes.find((n) => n.id === primaryId);
        if (node?.elementKind === 'sheet' || node?.elementKind === 'calc_card') {
          return;
        }
        if (node && isWhiteboardNode(node)) {
          setEditingNodeId(primaryId);
        } else {
          handleAddSibling(primaryId);
        }
        return;
      }
      if (e.key === 'F2' && primaryId) {
        e.preventDefault();
        const node = stateRef.current.nodes.find((n) => n.id === primaryId);
        if (node?.elementKind !== 'sheet' && node?.elementKind !== 'calc_card') {
          setEditingNodeId(primaryId);
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && (selected.length > 0 || stateRef.current.selectedEdgeId)) {
        e.preventDefault();
        if (selected.length > 0) {
          requestDeleteNodes(selected);
        } else if (stateRef.current.selectedEdgeId) {
          handleDeleteEdge(stateRef.current.selectedEdgeId);
        }
        return;
      }
      if (e.key.toLowerCase() === 'f' && !mod && !e.altKey) {
        e.preventDefault();
        toggleImmersive();
        return;
      }
      if (e.key === 'Escape') {
        if (shortcutsModalOpen) {
          setShortcutsModalOpen(false);
        } else if (moreMenuOpen) {
          setMoreMenuOpen(false);
        } else if (stateRef.current.activeTool !== 'select' || stateRef.current.arrowSourceId) {
          setActiveTool('select');
          setArrowSourceId(null);
        } else if (focusedNodeId) {
          setFocusedNodeId(null);
        } else if (selected.length > 0 || stateRef.current.selectedEdgeId) {
          setSelectedNodeIds([]);
          setSelectedEdgeId(null);
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        navigateByArrow('right');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        navigateByArrow('left');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        navigateByArrow('down');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        navigateByArrow('up');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    commitChange,
    focusedNodeId,
    handleAddChild,
    handleAddSequenceNext,
    handleAddSibling,
    handleCopySelected,
    handleCreateConnectedCalcCard,
    handleCreateSequence,
    handleDeleteEdge,
    handleDuplicateSelected,
    handleInsertPhotoFile,
    handlePasteClipboard,
    handlePlaceWhiteboardElement,
    handleRedo,
    handleUndo,
    llmModalOpen,
    moreMenuOpen,
    navigateByArrow,
    newMapModalOpen,
    pendingDeleteIds,
    requestDeleteNodes,
    shortcutsModalOpen,
    toast,
    toggleImmersive,
    transformModalOpen,
    versionsModalOpen,
  ]);

  // Convert internal MindMapNode[] -> React Flow nodes & edges
  const visibleNodeIds = useMemo(() => getVisibleNodeIds(nodes, edges), [nodes, edges]);
  const childrenMap = useMemo(() => buildChildrenMap(nodes), [nodes]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const searchLower = searchQuery.trim().toLowerCase();
  const searchMatches = useMemo(() => {
    if (!searchLower) return new Set<string>();
    return new Set(
      nodes
        .filter(
          (n) =>
            n.label.toLowerCase().includes(searchLower) ||
            (n.description || '').toLowerCase().includes(searchLower) ||
            (n.tags || []).some((t) => t.toLowerCase().includes(searchLower))
        )
        .map((n) => n.id)
    );
  }, [nodes, searchLower]);

  // Real company indicator snapshots (latest available monthly entry per indicator, read-only)
  const indicatorSnapshots: CompanyIndicatorSnapshot[] = useMemo(() => {
    const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const latestByInd = new Map<number, MonthlyEntry>();
    for (const entry of monthlyEntries) {
      if (entry.value === null || entry.value === undefined) continue;
      const prev = latestByInd.get(entry.indicatorId);
      if (
        !prev ||
        entry.year > prev.year ||
        (entry.year === prev.year && entry.month > prev.month)
      ) {
        latestByInd.set(entry.indicatorId, entry);
      }
    }
    return indicators.map((ind) => {
      const latest = latestByInd.get(ind.id);
      return {
        id: ind.id,
        code: ind.code,
        name: ind.name,
        unit: ind.unit,
        latestValue: latest && latest.value !== null ? latest.value : null,
        latestPeriod: latest
          ? `${MONTHS_PT[(latest.month - 1) % 12]}/${latest.year}`
          : '',
        decimals: ind.decimals ?? 2,
      };
    });
  }, [indicators, monthlyEntries]);

  // Live reactive evaluation for all Mini-planilhas (sheet) and Connected Calc Cards (calc_card)
  const calcBoard = useMemo(() => evaluateCalcBoard(nodes, edges), [nodes, edges]);
  const allCalcCards = useMemo(
    () =>
      nodes
        .filter((n) => n.elementKind === 'calc_card')
        .map((n) => ({
          id: n.id,
          code: n.calcData?.code || 'V1',
          label: n.label,
        })),
    [nodes]
  );

  const allImageNodes = useMemo(
    () =>
      nodes
        .filter((n) => n.elementKind === 'image')
        .map((n) => ({
          id: n.id,
          refCode: n.imageData?.refCode || 'IMG',
          label: n.label || 'Imagem',
        })),
    [nodes]
  );

  const lockedFrames = useMemo(
    () =>
      nodes
        .filter((n) => isFrameNode(n) && Boolean(n.locked))
        .map((n) => ({ id: n.id, label: n.label || 'Quadro / Seção' })),
    [nodes]
  );

  const flowNodes: MindMapFlowNode[] = useMemo(() => {
    return nodes
      .filter((n) => visibleNodeIds.has(n.id))
      .map((n) => {
        const directKids = childrenMap.get(n.id) || [];
        const collapsibleDescendants =
          n.elementKind === 'sequence_step'
            ? getCollapsibleDescendantIds(nodes, edges, n.id)
            : null;
        const effectiveChildCount =
          n.elementKind === 'sequence_step'
            ? collapsibleDescendants?.size || 0
            : directKids.length;
        const hiddenCount = n.collapsed
          ? n.elementKind === 'sequence_step'
            ? collapsibleDescendants?.size || 0
            : Math.max(0, getSubtreeIds(nodes, n.id).size - 1)
          : 0;
        const parent = n.parentId ? byId.get(n.parentId) : null;
        let growthDirection: 'right' | 'left' | 'down' = 'right';
        if (layoutType === 'vertical' || layoutType === 'org') {
          growthDirection = 'down';
        } else if (layoutType === 'left' || (parent && n.x < parent.x - 20)) {
          growthDirection = 'left';
        }

        const measured = nodeSizesRef.current.get(n.id);
        const isFrame = isFrameNode(n);
        const isLockedFrame = isFrame && Boolean(n.locked);
        const isLockedBgImage = n.elementKind === 'image' && Boolean(n.imageData?.lockedAsBackground);
        const isLocked = Boolean(n.locked) || isLockedBgImage;
        const referencedImages =
          n.referencedImageIds && n.referencedImageIds.length > 0
            ? resolveNodeImageReferences(n, nodes)
            : undefined;

        return {
          id: n.id,
          type: 'mindMapNode',
          position: { x: n.x, y: n.y },
          selected: !isLockedFrame && selectedNodeIds.includes(n.id),
          dragging: draggingIdsRef.current.has(n.id),
          draggable: !isLocked,
          selectable: !isLockedFrame,
          focusable: !isLockedFrame,
          zIndex: resolveNodeLayerZIndex(n),
          ...(isLockedFrame ? { style: { pointerEvents: 'none' as const } } : {}),
          ...(measured ? { measured: { width: measured.w, height: measured.h } } : {}),
          data: {
            node: n,
            isEditing: editingNodeId === n.id,
            isFocused: focusedNodeId === n.id,
            isSearchMatch: searchMatches.has(n.id),
            isArrowSource: arrowSourceId === n.id,
            hiddenChildCount: hiddenCount,
            childCount: effectiveChildCount,
            growthDirection,
            sheetEval: n.elementKind === 'sheet' ? calcBoard.sheets[n.id] : undefined,
            calcEval: n.elementKind === 'calc_card' ? calcBoard.calcCards[n.id] : undefined,
            indicatorSnapshots:
              n.elementKind === 'sheet' || n.elementKind === 'calc_card'
                ? indicatorSnapshots
                : undefined,
            referencedImages,
            onCommitEdit: handleCommitEdit,
            onCancelEdit: handleCancelEdit,
            onStartEdit: handleStartEdit,
            onFocusNode: focusNode,
            onAddChild: handleAddChild,
            onAddSibling: handleAddSibling,
            onAddSequenceNext: handleAddSequenceNext,
            onToggleCollapse: handleToggleCollapse,
            onOpenInspector: handleOpenInspector,
            onResizeNode: handleResizeNode,
            onUpdateNode: handleUpdateNode,
            onCreateConnectedCalcCard: handleCreateConnectedCalcCard,
            onSpawnCalcValueCard: handleSpawnCalcValueCard,
            onCreateImageReferenceCard: handleCreateImageReferenceCard,
            onToggleNodeLock: handleToggleNodeLock,
            onSendToBack: handleSendNodeToBack,
          },
        };
      });
  }, [
    arrowSourceId,
    byId,
    calcBoard,
    childrenMap,
    editingNodeId,
    focusNode,
    focusedNodeId,
    handleAddChild,
    handleAddSequenceNext,
    handleAddSibling,
    handleCancelEdit,
    handleCommitEdit,
    handleCreateConnectedCalcCard,
    handleSpawnCalcValueCard,
    handleCreateImageReferenceCard,
    handleOpenInspector,
    handleResizeNode,
    handleSendNodeToBack,
    handleStartEdit,
    handleToggleCollapse,
    handleToggleNodeLock,
    handleUpdateNode,
    indicatorSnapshots,
    layoutType,
    measuredVersion,
    nodes,
    edges,
    searchMatches,
    selectedNodeIds,
    visibleNodeIds,
  ]);

  const flowEdges: Edge[] = useMemo(() => {
    return edges
      .filter((e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target))
      .map((e) => {
        const src = byId.get(e.source);
        const tgt = byId.get(e.target);
        let sourceHandle = 'right-s';
        let targetHandle = 'left-t';
        if (src && tgt) {
          const resolved = resolveLinearEdgeHandles(
            src,
            tgt,
            nodeSizesRef.current.get(src.id),
            nodeSizesRef.current.get(tgt.id)
          );
          sourceHandle = resolved.sourceHandle;
          targetHandle = resolved.targetHandle;
        }
        const edgeType = resolveEdgeFlowType(e.edgeStyle);
        const strokeColor = e.color || tgt?.color || '#C99D2E';
        const showArrowEnd =
          e.arrowEnd !== undefined ? e.arrowEnd : Boolean(e.isCrossLink);
        const showArrowStart = Boolean(e.arrowStart);
        const dashArray = e.dotted
          ? '2 5'
          : e.dashed || e.isCrossLink
          ? '6 4'
          : undefined;

        return {
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle,
          targetHandle,
          label: e.label,
          type: edgeType,
          selected: selectedEdgeId === e.id,
          animated: Boolean(e.isCrossLink),
          style: {
            stroke: strokeColor,
            strokeWidth: e.strokeWidth || (e.isCrossLink ? 2 : 2.2),
            strokeDasharray: dashArray,
          },
          labelStyle: {
            fontSize: 11,
            fontWeight: 600,
            fill: isDarkTheme ? '#E2E8F0' : '#334155',
          },
          labelBgStyle: {
            fill: isDarkTheme ? '#14141A' : '#FFFFFF',
            fillOpacity: 0.94,
          },
          markerEnd: showArrowEnd
            ? { type: MarkerType.ArrowClosed, color: strokeColor, width: 18, height: 18 }
            : undefined,
          markerStart: showArrowStart
            ? { type: MarkerType.ArrowClosed, color: strokeColor, width: 18, height: 18 }
            : undefined,
        };
      });
  }, [byId, edges, isDarkTheme, measuredVersion, selectedEdgeId, visibleNodeIds]);

  // Fluid 60fps node dragging (Whiteboard elements snap freely on grid; Mind Map tree nodes keep clean non-overlapping repulsion)
  const dragStartPosRef = useRef<Map<string, { x: number; y: number }>>(new Map());

  const applyDraggedPositionsWithRepulsion = useCallback(
    (
      baseNodes: MindMapNode[],
      posUpdates: Map<string, { x: number; y: number }>,
      roundCoords: boolean
    ): MindMapNode[] => {
      const pinnedIds = new Set<string>();
      const deltaMap = new Map<string, { dx: number; dy: number }>();
      let draggingWhiteboard = false;

      posUpdates.forEach((pos, id) => {
        pinnedIds.add(id);
        const node = baseNodes.find((n) => n.id === id);
        if (node && isWhiteboardNode(node)) {
          draggingWhiteboard = true;
        }
        const start = dragStartPosRef.current.get(id);
        if (start) {
          deltaMap.set(id, { dx: pos.x - start.x, dy: pos.y - start.y });
        }
      });

      // If Alt is held, move each dragged node's entire branch smoothly together
      const subtreeShift = new Map<string, { dx: number; dy: number }>();
      if (dragAltKeyRef.current) {
        posUpdates.forEach((_pos, id) => {
          const delta = deltaMap.get(id);
          const sub = dragSubtreeMapRef.current.get(id);
          if (!delta || !sub) return;
          sub.forEach((sid) => {
            if (sid === id || posUpdates.has(sid)) return;
            pinnedIds.add(sid);
            subtreeShift.set(sid, delta);
          });
        });
      }

      const shouldSnap = roundCoords && stateRef.current.snapToGrid;
      const candidate = baseNodes.map((n) => {
        const direct = posUpdates.get(n.id);
        if (direct) {
          const snapped = isWhiteboardNode(n) && shouldSnap
            ? snapPositionToGrid(direct, WHITEBOARD_GRID_SIZE, true)
            : { x: roundCoords ? Math.round(direct.x) : direct.x, y: roundCoords ? Math.round(direct.y) : direct.y };
          return { ...n, x: snapped.x, y: snapped.y, manualPosition: true };
        }
        const shift = subtreeShift.get(n.id);
        if (shift) {
          const nx = roundCoords ? Math.round(n.x + shift.dx) : n.x + shift.dx;
          const ny = roundCoords ? Math.round(n.y + shift.dy) : n.y + shift.dy;
          return { ...n, x: nx, y: ny, manualPosition: true };
        }
        return n;
      });

      // Free Whiteboard items NEVER push neighbors away (allows placing cards inside Frames and tight grid alignment!)
      if (draggingWhiteboard) {
        return candidate;
      }

      // Pin all whiteboard elements so Mind Map repulsion never shoves user's whiteboard cards/frames
      for (const n of candidate) {
        if (isWhiteboardNode(n)) pinnedIds.add(n.id);
      }

      return resolveMindMapCollisions(candidate, pinnedIds, nodeSizesRef.current, {
        paddingX: 24,
        paddingY: 20,
        roundCoords,
      });
    },
    []
  );

  const flushDragFrame = useCallback(() => {
    dragRafRef.current = null;
    if (dragPendingPosRef.current.size === 0) return;
    const base = dragBaseNodesRef.current ?? stateRef.current.nodes;
    const resolved = applyDraggedPositionsWithRepulsion(base, dragPendingPosRef.current, false);
    setNodes(resolved);
  }, [applyDraggedPositionsWithRepulsion]);

  const handleNodesChange: OnNodesChange<MindMapFlowNode> = useCallback(
    (changes) => {
      let hasPositionMove = false;
      let hasMeasuredChange = false;
      const selUpdates: { id: string; selected: boolean }[] = [];

      for (const ch of changes) {
        if (ch.type === 'dimensions' && ch.dimensions) {
          if (ch.dimensions.width > 10 && ch.dimensions.height > 10) {
            const w = Math.round(ch.dimensions.width);
            const h = Math.round(ch.dimensions.height);
            const prev = nodeSizesRef.current.get(ch.id);
            if (!prev || Math.abs(prev.w - w) >= 1 || Math.abs(prev.h - h) >= 1) {
              nodeSizesRef.current.set(ch.id, { w, h });
              hasMeasuredChange = true;
            }
          }
        } else if (ch.type === 'position') {
          if (ch.dragging === true) {
            draggingIdsRef.current.add(ch.id);
          } else if (ch.dragging === false) {
            draggingIdsRef.current.delete(ch.id);
          }
          if (ch.position) {
            dragPendingPosRef.current.set(ch.id, {
              x: ch.position.x,
              y: ch.position.y,
            });
            hasPositionMove = true;
          }
        } else if (ch.type === 'select') {
          selUpdates.push({ id: ch.id, selected: ch.selected });
        }
      }

      if (hasMeasuredChange) {
        setMeasuredVersion((v) => v + 1);
      }

      if (selUpdates.length > 0 && stateRef.current.activeTool !== 'arrow') {
        const currentNodesById = new Map(stateRef.current.nodes.map((n) => [n.id, n]));
        setSelectedNodeIds((prev) => {
          const next = new Set(prev);
          for (const su of selUpdates) {
            if (su.selected) {
              const target = currentNodesById.get(su.id);
              if (target && isFrameNode(target) && target.locked) {
                continue;
              }
              next.add(su.id);
            } else {
              next.delete(su.id);
            }
          }
          return Array.from(next);
        });
      }

      if (hasPositionMove && dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(flushDragFrame);
      }
    },
    [flushDragFrame]
  );

  const handleNodeDragStart: OnNodeDrag<MindMapFlowNode> = useCallback((e, dragged, draggedNodes) => {
    const base = stateRef.current.nodes;
    dragBaseNodesRef.current = base;
    dragPendingPosRef.current.clear();
    dragStartPosRef.current.clear();
    dragSubtreeMapRef.current.clear();
    draggingIdsRef.current.clear();

    const active = draggedNodes && draggedNodes.length > 0 ? draggedNodes : [dragged];
    dragAltKeyRef.current = 'altKey' in e && Boolean(e.altKey);

    for (const item of active) {
      draggingIdsRef.current.add(item.id);
      dragStartPosRef.current.set(item.id, {
        x: item.position.x,
        y: item.position.y,
      });
      if (dragAltKeyRef.current) {
        dragSubtreeMapRef.current.set(item.id, getSubtreeIds(base, item.id));
      }
    }

    setIsDraggingNode(true);
  }, []);

  const handleNodeDragStop: OnNodeDrag<MindMapFlowNode> = useCallback(
    (e, dragged, draggedNodes) => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }

      const baseNodes = dragBaseNodesRef.current ?? stateRef.current.nodes;
      const active = draggedNodes && draggedNodes.length > 0 ? draggedNodes : [dragged];
      const finalPositions = new Map<string, { x: number; y: number }>(dragPendingPosRef.current);
      for (const item of active) {
        finalPositions.set(item.id, { x: item.position.x, y: item.position.y });
      }

      dragBaseNodesRef.current = null;
      dragPendingPosRef.current.clear();
      draggingIdsRef.current.clear();
      setIsDraggingNode(false);

      const movedNode = baseNodes.find((n) => n.id === dragged.id);
      if (!movedNode) return;

      const start = dragStartPosRef.current.get(dragged.id);
      const movedMeaningfully =
        Boolean(start) &&
        (Math.abs((start?.x ?? 0) - dragged.position.x) > 2 ||
          Math.abs((start?.y ?? 0) - dragged.position.y) > 2);

      // Intentional Shift+Drag reparenting (never steals normal drags!)
      const shiftHeld = 'shiftKey' in e && Boolean(e.shiftKey);
      if (shiftHeld && movedNode.category !== 'root') {
        const dropTarget = baseNodes.find((n) => {
          if (n.id === movedNode.id || !visibleNodeIds.has(n.id)) return false;
          const sz = nodeSizesRef.current.get(n.id) ?? { w: 200, h: 66 };
          return (
            dragged.position.x >= n.x - 40 &&
            dragged.position.x <= n.x + sz.w + 40 &&
            dragged.position.y >= n.y - 30 &&
            dragged.position.y <= n.y + sz.h + 30
          );
        });
        if (dropTarget && dropTarget.id !== movedNode.parentId) {
          if (wouldCreateCycle(baseNodes, movedNode.id, dropTarget.id)) {
            toast.warning(
              'Hierarquia circular bloqueada: um tópico não pode ser filho de seu próprio descendente.'
            );
          } else {
            const parentEdge = stateRef.current.edges.find(
              (ed) => ed.target === dropTarget.id && !ed.isCrossLink
            );
            const inherited = buildInheritedNodeDefaults(
              dropTarget,
              stateRef.current.layoutType,
              parentEdge
            );
            const newPos = computeSmartChildPosition(
              baseNodes,
              dropTarget.id,
              stateRef.current.layoutType,
              nodeSizesRef.current
            );
            const reparented = baseNodes.map((n) =>
              n.id === movedNode.id
                ? {
                    ...n,
                    parentId: dropTarget.id,
                    color: inherited.color,
                    perspective: inherited.perspective,
                    x: newPos.x,
                    y: newPos.y,
                  }
                : n
            );
            const resolved = resolveMindMapCollisions(
              reparented,
              new Set([dropTarget.id, movedNode.id]),
              nodeSizesRef.current,
              { paddingX: 24, paddingY: 20, roundCoords: true }
            );
            const nextEdges = stateRef.current.edges
              .filter((ed) => !(ed.target === movedNode.id && !ed.isCrossLink))
              .concat({
                id: `e-${dropTarget.id}-${movedNode.id}-${Date.now()}`,
                source: dropTarget.id,
                target: movedNode.id,
                edgeStyle: inherited.edgeStyle,
              });
            triggerSettleTransition();
            commitChange(resolved, nextEdges);
            toast.success(`"${movedNode.label}" reconectado sob "${dropTarget.label}".`);
            return;
          }
        }
      }

      // Final settled non-overlapping coordinates for dragged node(s) and any displaced neighbors
      const finalResolved = applyDraggedPositionsWithRepulsion(baseNodes, finalPositions, true);
      if (movedMeaningfully) {
        setUndoStack((s) => [...s.slice(-59), { nodes: baseNodes, edges: stateRef.current.edges }]);
        setRedoStack([]);
      }
      triggerSettleTransition();
      setNodes(finalResolved);
      scheduleAutoSave(finalResolved, stateRef.current.edges);
    },
    [
      applyDraggedPositionsWithRepulsion,
      commitChange,
      scheduleAutoSave,
      toast,
      triggerSettleTransition,
      visibleNodeIds,
    ]
  );

  // Free manual connection (Whiteboard arrow or Mind Map cross-link / hierarchy link)
  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      const already = stateRef.current.edges.some(
        (e) => e.source === conn.source && e.target === conn.target
      );
      if (already) return;
      const sourceNode = stateRef.current.nodes.find((n) => n.id === conn.source);
      const targetNode = stateRef.current.nodes.find((n) => n.id === conn.target);

      const isWbConnection =
        (sourceNode && isWhiteboardNode(sourceNode)) ||
        (targetNode && isWhiteboardNode(targetNode));

      if (isWbConnection) {
        const isCalcFlow =
          sourceNode?.elementKind === 'calc_card' && targetNode?.elementKind === 'calc_card';
        const newEdge: MindMapEdge = {
          id: `e-wb-${conn.source}-${conn.target}-${Date.now()}`,
          source: conn.source,
          target: conn.target,
          edgeStyle: isCalcFlow ? 'bezier' : defaultEdgeStyle,
          color: isCalcFlow ? '#C99D2E' : sourceNode?.color || '#C99D2E',
          strokeWidth: 2,
          arrowEnd: true,
        };
        let nextNodes = stateRef.current.nodes;
        if (isCalcFlow && targetNode?.calcData?.operation === 'manual') {
          nextNodes = nextNodes.map((n) =>
            n.id === targetNode.id && n.calcData
              ? { ...n, calcData: { ...n.calcData, operation: 'sum' } }
              : n
          );
        }
        commitChange(nextNodes, [...stateRef.current.edges, newEdge], {
          skipAutoLayout: true,
        });
        setSelectedEdgeId(newEdge.id);
        return;
      }

      const isCrossLink = Boolean(targetNode?.parentId);
      const newEdge: MindMapEdge = {
        id: `e-${conn.source}-${conn.target}-${Date.now()}`,
        source: conn.source,
        target: conn.target,
        isCrossLink,
        dashed: isCrossLink,
        arrowEnd: isCrossLink,
        edgeStyle: isCrossLink ? defaultEdgeStyle : 'bezier',
      };
      let nextNodes = stateRef.current.nodes;
      if (!isCrossLink && targetNode && !wouldCreateCycle(nextNodes, targetNode.id, conn.source)) {
        nextNodes = nextNodes.map((n) =>
          n.id === targetNode.id ? { ...n, parentId: conn.source } : n
        );
      }
      commitChange(nextNodes, [...stateRef.current.edges, newEdge], { skipAutoLayout: true });
    },
    [commitChange, defaultEdgeStyle]
  );

  const handleEdgesChange: OnEdgesChange = useCallback((changes) => {
    for (const ch of changes) {
      if (ch.type === 'select') {
        if (ch.selected) {
          setSelectedEdgeId(ch.id);
          setSelectedNodeIds([]);
          setInspectorOpen(true);
        } else {
          setSelectedEdgeId((prev) => (prev === ch.id ? null : prev));
        }
      }
    }
  }, []);

  const handleSelectionChange = useCallback((params: OnSelectionChangeParams) => {
    if (stateRef.current.activeTool === 'arrow') return;
    const lockedFrameIds = new Set(
      stateRef.current.nodes
        .filter((n) => isFrameNode(n) && Boolean(n.locked))
        .map((n) => n.id)
    );
    const nIds = params.nodes.map((n) => n.id).filter((id) => !lockedFrameIds.has(id));
    const eId = params.edges[0]?.id ?? null;
    if (nIds.length > 0) {
      setSelectedNodeIds(nIds);
      setSelectedEdgeId(null);
    } else if (eId) {
      setSelectedNodeIds([]);
      setSelectedEdgeId(eId);
    }
  }, []);

  // Multi-map CRUD actions
  const handleCreateMap = async (payload: {
    name: string;
    description: string;
    purpose: string;
    template: 'blank' | 'bsc';
  }) => {
    const created = await apiFetch<MindMapData>(`/api/companies/${companyId}/mindmaps`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMaps((prev) => [...prev, created]);
    await handleSelectMap(created);
    toast.success(`Mapa "${created.name}" criado.`);
  };

  const handleDuplicateMap = async () => {
    if (!activeMapId) return;
    const copy = await apiFetch<MindMapData>(
      `/api/companies/${companyId}/mindmaps/${activeMapId}/duplicate`,
      { method: 'POST' }
    );
    setMaps((prev) => [...prev, copy]);
    await handleSelectMap(copy);
    toast.success(`Mapa duplicado como "${copy.name}".`);
  };

  const handleArchiveMap = async (mapId: number) => {
    if (maps.length <= 1) {
      toast.warning('É necessário manter ao menos um mapa ativo na empresa.');
      return;
    }
    await apiFetch(`/api/companies/${companyId}/mindmaps/${mapId}`, { method: 'DELETE' });
    const remaining = maps.filter((m) => m.id !== mapId);
    setMaps(remaining);
    if (activeMapId === mapId && remaining[0]) {
      await handleSelectMap(remaining[0]);
    }
    toast.success('Mapa arquivado.');
  };

  const handleRenameMap = async (mapId: number) => {
    const clean = renameDraft.trim();
    setRenamingMapId(null);
    if (!clean) return;
    const updated = await apiFetch<MindMapData>(
      `/api/companies/${companyId}/mindmaps/${mapId}`,
      {
        method: 'PUT',
        body: JSON.stringify({ name: clean }),
      }
    );
    setMaps((prev) => prev.map((m) => (m.id === mapId ? updated : m)));
  };

  // Versions
  const openVersionsModal = async () => {
    if (!activeMapId) return;
    setVersionsModalOpen(true);
    try {
      const list = await apiFetch<MindMapVersion[]>(
        `/api/companies/${companyId}/mindmaps/${activeMapId}/versions`
      );
      setVersions(list);
    } catch {
      setVersions([]);
    }
  };

  const handleSaveSnapshot = async (label: string) => {
    if (!activeMapId) return;
    const created = await apiFetch<MindMapVersion>(
      `/api/companies/${companyId}/mindmaps/${activeMapId}/versions`,
      {
        method: 'POST',
        body: JSON.stringify({ label, nodes, edges, viewport: rf.getViewport() }),
      }
    );
    setVersions((prev) => [created, ...prev]);
    toast.success(`Versão "${created.label}" salva.`);
  };

  const handleRestoreVersion = (v: MindMapVersion) => {
    commitChange(v.nodes, v.edges, { skipAutoLayout: true });
    toast.success(`Versão "${v.label}" restaurada.`);
  };

  // Transform topics into BSC / Diagnostics / Goals / Actions
  const handleTransformTopics = async (payload: {
    targetType: 'diagnostic' | 'objective' | 'indicator' | 'goal' | 'initiative' | 'action_plan';
    perspective: BscPerspectiveKey;
    objectiveId: number | null;
    indicatorId: number | null;
  }) => {
    if (!activeMapId) return;
    const targets = nodes.filter((n) => selectedNodeIds.includes(n.id));
    if (targets.length === 0) return;

    // Ensure latest nodes are saved first so server links accurately
    await persistMap(activeMapId, nodes, edges, layoutMode, layoutType);

    const res = await apiFetch<{
      created: { nodeId: string; entityId: number; targetType: string }[];
      mindMap: MindMapData;
    }>(`/api/companies/${companyId}/mindmaps/${activeMapId}/transform`, {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        items: targets.map((n) => ({
          nodeId: n.id,
          title: n.label,
          description: n.description || n.notes || '',
          perspective: n.perspective || payload.perspective,
          priority: n.priority || 'alta',
          ownerName: n.ownerName || '',
          dueDate: n.dueDate || '',
        })),
      }),
    });

    setNodes(res.mindMap.nodes);
    setMaps((prev) => prev.map((m) => (m.id === activeMapId ? res.mindMap : m)));
    toast.success(`${res.created.length} tópico(s) transformado(s) e vinculado(s) com sucesso!`);
  };

  // Exports: PNG (visible or full map), PDF (clean print), Markdown outline, JSON
  const triggerDownload = (href: string, filename: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleExportPng = async (fullMap: boolean) => {
    setMoreMenuOpen(false);
    const viewportEl = canvasWrapperRef.current?.querySelector(
      '.react-flow__viewport'
    ) as HTMLElement | null;
    if (!viewportEl) return;

    try {
      const slug = (activeMap?.name || 'mapa-mental').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const isDarkNow = document.documentElement.classList.contains('dark');
      const bgColor =
        canvasBgPreset === 'projection'
          ? isDarkNow
            ? '#020305'
            : '#FFFFFF'
          : canvasBgPreset === 'neutral'
            ? isDarkNow
              ? '#0B0C10'
              : '#F8FAFC'
            : isDarkNow
              ? '#08090D'
              : '#F6F4EE';
      if (!fullMap) {
        const dataUrl = await toPng(canvasWrapperRef.current!, {
          backgroundColor: bgColor,
          pixelRatio: 2,
          skipFonts: true,
          fontEmbedCSS: '',
          filter: (node) => !(node instanceof HTMLElement && node.dataset.exportIgnore === 'true'),
        });
        triggerDownload(dataUrl, `${slug}-visivel.png`);
      } else {
        const rfNodes = rfRef.current.getNodes();
        const bounds = getNodesBounds(rfNodes);
        const width = Math.max(1200, Math.round(bounds.width + 240));
        const height = Math.max(780, Math.round(bounds.height + 240));
        const vp = getViewportForBounds(bounds, width, height, 0.25, 1.5, 0.12);
        const dataUrl = await toPng(viewportEl, {
          backgroundColor: bgColor,
          pixelRatio: 2,
          skipFonts: true,
          fontEmbedCSS: '',
          width,
          height,
          style: {
            width: `${width}px`,
            height: `${height}px`,
            transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
          },
        });
        triggerDownload(dataUrl, `${slug}-completo.png`);
      }
      toast.success('Imagem PNG exportada com sucesso.');
    } catch {
      toast.error('Não foi possível gerar o PNG. Tente novamente.');
    }
  };

  const handleExportMarkdown = () => {
    setMoreMenuOpen(false);
    const md = exportMindMapToMarkdown({
      name: activeMap?.name || 'Mapa Mental',
      description: activeMap?.description,
      nodes,
      edges,
    });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `${(activeMap?.name || 'mapa-mental').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`);
    URL.revokeObjectURL(url);
    toast.success('Estrutura Markdown exportada.');
  };

  const handleExportJson = () => {
    setMoreMenuOpen(false);
    const blob = new Blob(
      [JSON.stringify({ name: activeMap?.name, nodes, edges }, null, 2)],
      { type: 'application/json;charset=utf-8' }
    );
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `${(activeMap?.name || 'mapa-mental').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`);
    URL.revokeObjectURL(url);
    toast.success('Estrutura JSON exportada.');
  };

  const handleExportPdf = () => {
    setMoreMenuOpen(false);
    rf.fitView({ padding: 0.15, duration: 0 });
    setTimeout(() => window.print(), 120);
  };

  const selectedNodes = useMemo(
    () => nodes.filter((n) => selectedNodeIds.includes(n.id)),
    [nodes, selectedNodeIds]
  );
  const selectedEdge = useMemo(
    () => edges.find((e) => e.id === selectedEdgeId) || null,
    [edges, selectedEdgeId]
  );

  const pendingDescendantCount = useMemo(() => {
    if (!pendingDeleteIds) return 0;
    const all = new Set<string>();
    pendingDeleteIds.forEach((id) => {
      getSubtreeIds(nodes, id).forEach((s) => {
        if (!pendingDeleteIds.includes(s)) all.add(s);
      });
    });
    return all.size;
  }, [nodes, pendingDeleteIds]);

  const focusedNode = useMemo(
    () => (focusedNodeId ? nodes.find((n) => n.id === focusedNodeId) || null : null),
    [focusedNodeId, nodes]
  );

  if (loading) {
    return (
      <div className="h-[72vh] flex items-center justify-center text-slate-500 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
        <span>Carregando mapas mentais...</span>
      </div>
    );
  }

  const isPlacementTool =
    activeTool === 'card' ||
    activeTool === 'text' ||
    activeTool === 'sticky' ||
    activeTool === 'frame';

  const placementLabel: Record<string, string> = {
    card: 'Card',
    text: 'Texto livre',
    sticky: 'Nota adesiva',
    frame: 'Quadro / Seção',
  };

  const cycleGridStyle = () => {
    setGridStyle((prev) => (prev === 'lines' ? 'dots' : prev === 'dots' ? 'none' : 'lines'));
  };

  return (
    <div
      ref={rootContainerRef}
      data-mindmap-immersive={immersive ? 'true' : 'false'}
      className={
        immersive
          ? 'fixed inset-0 z-50 flex flex-col bg-[#F8FAFC] dark:bg-[#08090D] overflow-hidden'
          : 'flex flex-col h-[calc(100vh-116px)] min-h-[620px] rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0D11] shadow-xs overflow-hidden'
      }
    >
      {/* Hidden input for uploading photos directly onto the whiteboard canvas */}
      <input
        ref={canvasPhotoInputRef}
        type="file"
        accept="image/*"
        data-testid="whiteboard-photo-input"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleInsertPhotoFile(file);
          e.target.value = '';
        }}
      />

      {/* Slim, Uncluttered Top Bar: Map Tabs + Quiet Controls */}
      <div
        data-export-ignore="true"
        className="h-11 px-3 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0D11] flex items-center justify-between gap-2 shrink-0 no-print"
      >
        <div className="flex items-center gap-1 overflow-x-auto min-w-0 py-1">
          {maps.map((m) => {
            const isActive = m.id === activeMapId;
            return (
              <div
                key={m.id}
                className={`group flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                  isActive
                    ? 'bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-800 dark:text-[#F0D078] border border-amber-300/80 dark:border-[#C99D2E]/40'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer'
                }`}
                onClick={() => handleSelectMap(m)}
                onDoubleClick={() => {
                  setRenamingMapId(m.id);
                  setRenameDraft(m.name);
                }}
              >
                {renamingMapId === m.id ? (
                  <input
                    type="text"
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => handleRenameMap(m.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRenameMap(m.id);
                      if (e.key === 'Escape') setRenamingMapId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-40 px-1.5 py-0.5 rounded bg-white dark:bg-[#14141A] border border-[#C99D2E] text-xs text-slate-900 dark:text-white"
                  />
                ) : (
                  <span className="max-w-[190px] truncate">{m.name}</span>
                )}
                {maps.length > 1 && isActive && (
                  <button
                    type="button"
                    title="Arquivar quadro"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleArchiveMap(m.id);
                    }}
                    className="opacity-60 hover:opacity-100 hover:text-rose-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => setNewMapModalOpen(true)}
            title="Criar novo quadro / mapa mental"
            className="px-2.5 py-1 rounded-lg text-xs font-semibold text-amber-700 dark:text-[#F0D078] hover:bg-amber-50 dark:hover:bg-[#C99D2E]/10 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Novo</span>
          </button>
        </div>

        {/* Right essential controls */}
        <div className="flex items-center gap-1.5 shrink-0 text-xs">
          {/* Quiet save status */}
          {saveState === 'saving' && (
            <span className="inline-flex items-center gap-1 text-slate-500 mr-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="hidden xl:inline">Salvando</span>
            </span>
          )}
          {saveState === 'saved' && (
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 mr-1">
              <Check className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Salvo</span>
            </span>
          )}
          {saveState === 'dirty' && (
            <span className="inline-flex items-center gap-1 text-amber-600 mr-1">
              <Cloud className="w-3.5 h-3.5" />
            </span>
          )}
          {saveState === 'error' && (
            <button
              type="button"
              onClick={() =>
                activeMapId && persistMap(activeMapId, nodes, edges, layoutMode, layoutType)
              }
              className="inline-flex items-center gap-1 text-rose-600 font-semibold hover:underline cursor-pointer mr-1"
            >
              <AlertCircle className="w-3.5 h-3.5" />
              <span>Tentar salvar</span>
            </button>
          )}

          {/* Quick Grid & Snap toggles */}
          <button
            type="button"
            onClick={cycleGridStyle}
            title={`Grade do fundo: ${gridStyle === 'lines' ? 'Linhas' : gridStyle === 'dots' ? 'Pontos' : 'Liso'} (clique para alternar)`}
            data-action="toggle-grid-style"
            className={`px-2 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              gridStyle !== 'none'
                ? 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-700 dark:text-slate-200'
                : 'border-transparent text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <Grid3X3 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">
              {gridStyle === 'lines' ? 'Grade' : gridStyle === 'dots' ? 'Pontos' : 'Liso'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSnapToGrid((s) => !s)}
            title={snapToGrid ? 'Alinhamento magnético ativo (20px)' : 'Alinhamento livre (desligado)'}
            data-action="toggle-snap"
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              snapToGrid
                ? 'border-amber-300/80 dark:border-[#C99D2E]/40 bg-amber-50/80 dark:bg-[#C99D2E]/15 text-amber-800 dark:text-[#F0D078]'
                : 'border-slate-200 dark:border-white/10 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => openLlmModal('export')}
            title="Exportar guia com dados do planejamento para LLM ou importar mapa JSON"
            data-action="open-llm-bridge"
            className="px-2.5 py-1 rounded-lg border border-amber-300/80 dark:border-[#C99D2E]/40 bg-amber-50/70 dark:bg-[#C99D2E]/10 text-amber-800 dark:text-[#F0D078] hover:bg-amber-100/80 dark:hover:bg-[#C99D2E]/20 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">Guia LLM</span>
          </button>

          {/* Compact "Mais" Menu for secondary actions (Duplicate, History, Export, Shortcuts) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((o) => !o)}
              title="Mais opções (Exportar, Histórico, Duplicar, Atalhos)"
              data-action="open-more-menu"
              className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                moreMenuOpen
                  ? 'border-slate-300 dark:border-white/20 bg-slate-100 dark:bg-white/10 text-slate-900 dark:text-white'
                  : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {moreMenuOpen && (
              <div className="absolute right-0 top-10 w-56 rounded-xl bg-white dark:bg-[#14141A] border border-slate-200 dark:border-white/10 shadow-xl p-1.5 z-50 text-xs text-slate-700 dark:text-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    handleDuplicateMap();
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-400" />
                  <span>Duplicar quadro atual</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    openVersionsModal();
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5 text-slate-400" />
                  <span>Histórico de versões</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setShortcutsModalOpen(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <Keyboard className="w-3.5 h-3.5 text-slate-400" />
                  <span>Atalhos de teclado</span>
                </button>
                <div className="my-1 border-t border-slate-200 dark:border-white/10" />
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Exportar / Importar
                </div>
                <button
                  type="button"
                  onClick={() => handleExportPng(false)}
                  className="w-full px-3 py-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>PNG (área visível)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPng(true)}
                  className="w-full px-3 py-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>PNG (lousa completa)</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="w-full px-3 py-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>PDF (impressão limpa)</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  className="w-full px-3 py-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>Markdown (.md)</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="w-full px-3 py-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>JSON (.json)</span>
                </button>
                <div className="my-1 border-t border-slate-200 dark:border-white/10" />
                <button
                  type="button"
                  onClick={() => openLlmModal('import')}
                  className="w-full px-3 py-1.5 rounded-lg text-left font-semibold text-amber-700 dark:text-[#F0D078] hover:bg-amber-50 dark:hover:bg-[#C99D2E]/10 cursor-pointer"
                >
                  Importar mapa via JSON
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setInspectorOpen((o) => !o)}
            title="Alternar painel lateral de edição"
            data-action="toggle-inspector"
            className={`px-2.5 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              inspectorOpen
                ? 'border-amber-400/80 dark:border-[#C99D2E]/50 bg-amber-50 dark:bg-[#C99D2E]/15 text-amber-900 dark:text-[#F0D078]'
                : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Editar</span>
          </button>

          <button
            type="button"
            onClick={toggleImmersive}
            title={immersive ? 'Sair da tela cheia (F)' : 'Tela cheia (F)'}
            aria-label={immersive ? 'Sair da tela cheia' : 'Ativar tela cheia'}
            data-action="toggle-fullscreen"
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              immersive
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                : 'bg-[#C99D2E] hover:bg-[#b58a24] text-slate-950'
            }`}
          >
            {immersive ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{immersive ? 'Sair' : 'Tela cheia'}</span>
          </button>
        </div>
      </div>

      {/* Main Infinite Whiteboard + Mind Map Canvas + Lateral Editing Panel */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <div
          ref={canvasWrapperRef}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setIsDraggingPhotoOver(true);
            }
          }}
          onDragLeave={() => setIsDraggingPhotoOver(false)}
          onDrop={(e) => {
            setIsDraggingPhotoOver(false);
            const file = Array.from(e.dataTransfer.files).find((f) =>
              f.type.startsWith('image/')
            );
            if (file) {
              e.preventDefault();
              const flowPt = rfRef.current.screenToFlowPosition({
                x: e.clientX,
                y: e.clientY,
              });
              handleInsertPhotoFile(file, flowPt);
            }
          }}
          className={`mindmap-canvas flex-1 relative h-full w-full ${
            canvasBgPreset === 'neutral'
              ? 'mindmap-bg-neutral'
              : canvasBgPreset === 'projection'
                ? 'mindmap-bg-projection'
                : ''
          } ${
            isDraggingNode ? 'is-dragging-node' : ''
          } ${isSettling ? 'is-settling' : ''} ${
            isPlacementTool || activeTool === 'arrow' ? 'cursor-crosshair' : ''
          }`}
        >
          {/* Drop-zone visual hint when dragging an image file onto the whiteboard */}
          {isDraggingPhotoOver && (
            <div className="absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-[#C99D2E] bg-[#C99D2E]/10 backdrop-blur-[2px] pointer-events-none flex items-center justify-center">
              <div className="px-5 py-3 rounded-xl bg-white dark:bg-[#14141A] border border-[#C99D2E]/50 shadow-xl flex items-center gap-2.5 text-sm font-semibold text-slate-900 dark:text-white">
                <ImagePlus className="w-5 h-5 text-[#C99D2E]" />
                <span>Solte a imagem para inserir na lousa</span>
              </div>
            </div>
          )}

          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onNodeClick={(e, node) => {
              const clickedDomain = stateRef.current.nodes.find((n) => n.id === node.id);
              // Locked frames stay strictly in the background and never capture clicks
              if (clickedDomain && isFrameNode(clickedDomain) && clickedDomain.locked) {
                return;
              }
              // Arrow connection tool: click source -> click target
              if (activeTool === 'arrow') {
                e.stopPropagation();
                if (!arrowSourceId) {
                  setArrowSourceId(node.id);
                  setSelectedNodeIds([node.id]);
                  return;
                }
                if (arrowSourceId === node.id) {
                  setArrowSourceId(null);
                  return;
                }
                const existingEdge = stateRef.current.edges.find(
                  (ed) => ed.source === arrowSourceId && ed.target === node.id
                );
                if (existingEdge) {
                  const updatedEdges = stateRef.current.edges.map((ed) =>
                    ed.id === existingEdge.id
                      ? { ...ed, edgeStyle: defaultEdgeStyle, arrowEnd: true }
                      : ed
                  );
                  commitChange(stateRef.current.nodes, updatedEdges, { skipAutoLayout: true });
                  setSelectedEdgeId(existingEdge.id);
                  setSelectedNodeIds([]);
                  setInspectorOpen(true);
                } else {
                  const srcNode = stateRef.current.nodes.find((n) => n.id === arrowSourceId);
                  const tgtNode = stateRef.current.nodes.find((n) => n.id === node.id);
                  const isCalcFlow =
                    srcNode?.elementKind === 'calc_card' && tgtNode?.elementKind === 'calc_card';
                  const newEdge: MindMapEdge = {
                    id: `e-arrow-${arrowSourceId}-${node.id}-${Date.now()}`,
                    source: arrowSourceId,
                    target: node.id,
                    edgeStyle: defaultEdgeStyle,
                    color: isCalcFlow ? '#C99D2E' : srcNode?.color || '#C99D2E',
                    strokeWidth: 2,
                    arrowEnd: true,
                  };
                  let nextNodes = stateRef.current.nodes;
                  if (isCalcFlow && tgtNode?.calcData?.operation === 'manual') {
                    nextNodes = nextNodes.map((n) =>
                      n.id === tgtNode.id && n.calcData
                        ? { ...n, calcData: { ...n.calcData, operation: 'sum' } }
                        : n
                    );
                  }
                  commitChange(nextNodes, [...stateRef.current.edges, newEdge], {
                    skipAutoLayout: true,
                  });
                  setSelectedEdgeId(newEdge.id);
                  setSelectedNodeIds([]);
                  setInspectorOpen(true);
                }
                setArrowSourceId(null);
                setActiveTool('select');
                return;
              }

              if (e.shiftKey || e.metaKey || e.ctrlKey) {
                setSelectedNodeIds((prev) =>
                  prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id]
                );
              } else {
                setSelectedNodeIds([node.id]);
              }
              setSelectedEdgeId(null);
            }}
            onEdgeClick={(_e, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeIds([]);
              setInspectorOpen(true);
            }}
            onEdgeDoubleClick={(_e, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeIds([]);
              requestAnimationFrame(() => {
                edgeLabelInputRef.current?.focus();
                edgeLabelInputRef.current?.select();
              });
            }}
            onNodeDragStart={handleNodeDragStart}
            onNodeDragStop={handleNodeDragStop}
            onConnect={handleConnect}
            onSelectionChange={handleSelectionChange}
            onMoveEnd={(_e, vp) => {
              setViewport(vp);
              scheduleAutoSave(stateRef.current.nodes, stateRef.current.edges, undefined, undefined, vp);
            }}
            onPaneClick={(e) => {
              setMoreMenuOpen(false);
              if (activeTool === 'sheet') {
                const flowPt = rfRef.current.screenToFlowPosition({
                  x: e.clientX,
                  y: e.clientY,
                });
                handlePlaceSheet(activeSheetTemplate, {
                  x: flowPt.x - 260,
                  y: flowPt.y - 145,
                });
                return;
              }
              if (activeTool === 'sequence') {
                const flowPt = rfRef.current.screenToFlowPosition({
                  x: e.clientX,
                  y: e.clientY,
                });
                handleCreateSequence(activeSequenceTemplate, {
                  x: flowPt.x - 120,
                  y: flowPt.y - 50,
                });
                return;
              }
              if (activeTool === 'calc_card') {
                const flowPt = rfRef.current.screenToFlowPosition({
                  x: e.clientX,
                  y: e.clientY,
                });
                handlePlaceCalcCard({
                  x: flowPt.x - (activeCalcMode === 'scientific' ? 170 : 125),
                  y: flowPt.y - (activeCalcMode === 'scientific' ? 210 : 75),
                });
                return;
              }
              if (isPlacementTool) {
                const flowPt = rfRef.current.screenToFlowPosition({
                  x: e.clientX,
                  y: e.clientY,
                });
                const offset =
                  activeTool === 'frame'
                    ? { x: flowPt.x - 240, y: flowPt.y - 160 }
                    : activeTool === 'text'
                    ? { x: flowPt.x - 80, y: flowPt.y - 20 }
                    : { x: flowPt.x - 110, y: flowPt.y - 45 };
                handlePlaceWhiteboardElement(
                  activeTool as 'card' | 'text' | 'sticky' | 'frame',
                  offset
                );
                return;
              }
              if (activeTool === 'arrow') {
                setArrowSourceId(null);
                return;
              }
              setEditingNodeId(null);
              setFocusedNodeId(null);
              setSelectedNodeIds([]);
              setSelectedEdgeId(null);
            }}
            defaultViewport={viewport}
            className={isDarkTheme ? 'dark' : 'light'}
            minZoom={0.2}
            maxZoom={2.5}
            snapToGrid={snapToGrid}
            snapGrid={[WHITEBOARD_GRID_SIZE, WHITEBOARD_GRID_SIZE]}
            panOnDrag={activeTool === 'pan' ? true : [1, 2]}
            selectionOnDrag={activeTool === 'select'}
            selectionMode={SelectionMode.Partial}
            panOnScroll={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            deleteKeyCode={null}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            proOptions={{ hideAttribution: true }}
          >
            {gridStyle === 'lines' && (
              <Background
                variant={BackgroundVariant.Lines}
                gap={WHITEBOARD_GRID_SIZE}
                lineWidth={0.7}
                color={isDarkTheme ? 'rgba(255, 255, 255, 0.055)' : 'rgba(15, 23, 42, 0.06)'}
              />
            )}
            {gridStyle === 'dots' && (
              <Background
                variant={BackgroundVariant.Dots}
                gap={WHITEBOARD_GRID_SIZE}
                size={1.25}
                color={isDarkTheme ? 'rgba(255, 255, 255, 0.16)' : 'rgba(100, 116, 139, 0.28)'}
              />
            )}
            <MiniMap
              position="bottom-left"
              pannable
              zoomable
              nodeColor={(n) => ((n.data as MindMapFlowNode['data'])?.node?.color || '#C99D2E')}
              className="!rounded-xl !border !border-slate-200 dark:!border-white/10 !shadow-md !bg-white/95 dark:!bg-[#14141A]/95 no-print"
            />
          </ReactFlow>

          {/* Live Drag-to-Draw Geometric Shape Overlay (supports 1:1 equal sides & custom freeform sizing) */}
          {activeTool === 'shape' && (
            <div
              data-testid="shape-draw-overlay"
              data-export-ignore="true"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                const flow = rfRef.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
                shapeDrawStartRef.current = { flow, client: { x: e.clientX, y: e.clientY } };
                const locked = shapeLockRatio || e.shiftKey;
                const initial = computeDrawnShapeRect(flow, flow, {
                  lockAspectRatio: locked,
                  snap: stateRef.current.snapToGrid,
                });
                setShapeDrawPreview({ ...initial, locked });
              }}
              onPointerMove={(e) => {
                const start = shapeDrawStartRef.current;
                if (!start) return;
                const currentFlow = rfRef.current.screenToFlowPosition({
                  x: e.clientX,
                  y: e.clientY,
                });
                const locked = shapeLockRatio || e.shiftKey;
                const rect = computeDrawnShapeRect(start.flow, currentFlow, {
                  lockAspectRatio: locked,
                  snap: stateRef.current.snapToGrid,
                });
                setShapeDrawPreview({ ...rect, locked });
              }}
              onPointerUp={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                const start = shapeDrawStartRef.current;
                if (!start) return;
                shapeDrawStartRef.current = null;
                const dist = Math.hypot(
                  e.clientX - start.client.x,
                  e.clientY - start.client.y
                );
                const locked = shapeLockRatio || e.shiftKey;
                if (dist < 10) {
                  const defaultW = locked ? 160 : 200;
                  const defaultH = locked ? 160 : 120;
                  handlePlaceGeometricShape(
                    {
                      x: start.flow.x - defaultW / 2,
                      y: start.flow.y - defaultH / 2,
                    },
                    {
                      width: defaultW,
                      height: defaultH,
                      lockAspectRatio: locked,
                    }
                  );
                } else {
                  const currentFlow = rfRef.current.screenToFlowPosition({
                    x: e.clientX,
                    y: e.clientY,
                  });
                  const rect = computeDrawnShapeRect(start.flow, currentFlow, {
                    lockAspectRatio: locked,
                    snap: stateRef.current.snapToGrid,
                  });
                  handlePlaceGeometricShape(
                    { x: rect.x, y: rect.y },
                    {
                      width: rect.width,
                      height: rect.height,
                      lockAspectRatio: locked,
                    }
                  );
                }
              }}
              onPointerCancel={() => {
                shapeDrawStartRef.current = null;
                setShapeDrawPreview(null);
              }}
              className="absolute inset-0 z-20 cursor-crosshair touch-none no-print"
            >
              {shapeDrawPreview && (() => {
                const vp = rfRef.current.getViewport();
                const sx = shapeDrawPreview.x * vp.zoom + vp.x;
                const sy = shapeDrawPreview.y * vp.zoom + vp.y;
                const sw = Math.max(8, shapeDrawPreview.width * vp.zoom);
                const sh = Math.max(8, shapeDrawPreview.height * vp.zoom);
                return (
                  <div
                    className="pointer-events-none absolute"
                    style={{ left: sx, top: sy, width: sw, height: sh }}
                  >
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="w-full h-full overflow-visible"
                    >
                      {activeGeometricShape === 'rectangle' && (
                        <rect
                          x="1.5"
                          y="1.5"
                          width="97"
                          height="97"
                          rx="4"
                          fill="rgba(201, 157, 46, 0.14)"
                          stroke="#C99D2E"
                          strokeWidth="2"
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                      {activeGeometricShape === 'ellipse' && (
                        <ellipse
                          cx="50"
                          cy="50"
                          rx="48.5"
                          ry="48.5"
                          fill="rgba(201, 157, 46, 0.14)"
                          stroke="#C99D2E"
                          strokeWidth="2"
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                      {activeGeometricShape === 'diamond' && (
                        <polygon
                          points="50,2 98,50 50,98 2,50"
                          fill="rgba(201, 157, 46, 0.14)"
                          stroke="#C99D2E"
                          strokeWidth="2"
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                      {activeGeometricShape === 'triangle' && (
                        <polygon
                          points="50,3 97,97 3,97"
                          fill="rgba(201, 157, 46, 0.14)"
                          stroke="#C99D2E"
                          strokeWidth="2"
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                    </svg>
                    <div className="absolute left-1/2 -bottom-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-slate-900/95 text-[#F0D078] border border-[#C99D2E]/40 text-[10px] font-mono font-semibold whitespace-nowrap shadow-md">
                      {shapeDrawPreview.width} × {shapeDrawPreview.height}px
                      {shapeDrawPreview.locked ? ' · 1:1' : ''}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Ephemeral 60fps Laser Pointer Presentation Overlay */}
          <LaserPointerOverlay
            active={activeTool === 'laser'}
            color={laserColor}
            followMouse={laserFollowMouse}
          />

          {/* Excalidraw-Inspired Centered Floating Creation Dock */}
          <div
            data-export-ignore="true"
            data-testid="whiteboard-dock"
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-0.5 px-2 py-1.5 rounded-xl bg-white/95 dark:bg-[#14141A]/95 backdrop-blur-md border border-slate-200 dark:border-white/10 shadow-lg max-w-[96%] no-print"
          >
            {/* 1: Select */}
            <button
              type="button"
              data-tool="select"
              onClick={() => {
                setActiveTool('select');
                setArrowSourceId(null);
              }}
              title="Selecionar e mover (1)"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'select'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <MousePointer2 className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                1
              </span>
            </button>

            {/* 2: Hand / Pan */}
            <button
              type="button"
              data-tool="pan"
              onClick={() => {
                setActiveTool('pan');
                setArrowSourceId(null);
              }}
              title="Arrastar lousa / Mover tela (2)"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'pan'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <Hand className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                2
              </span>
            </button>

            <div className="w-px h-5 bg-slate-200 dark:bg-white/10 mx-1" />

            {/* 3: Card */}
            <button
              type="button"
              data-tool="card"
              onClick={() => {
                setActiveTool(activeTool === 'card' ? 'select' : 'card');
                setArrowSourceId(null);
              }}
              onDoubleClick={() => handlePlaceWhiteboardElement('card')}
              title="Criar Card personalizável (3) — clique na lousa ou duplo clique aqui"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'card'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <Square className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                3
              </span>
            </button>

            {/* 4: Free Text */}
            <button
              type="button"
              data-tool="text"
              onClick={() => {
                setActiveTool(activeTool === 'text' ? 'select' : 'text');
                setArrowSourceId(null);
              }}
              onDoubleClick={() => handlePlaceWhiteboardElement('text')}
              title="Texto livre na lousa (4) — clique na lousa ou duplo clique aqui"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'text'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <Type className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                4
              </span>
            </button>

            {/* 5: Sticky Note */}
            <button
              type="button"
              data-tool="sticky"
              onClick={() => {
                setActiveTool(activeTool === 'sticky' ? 'select' : 'sticky');
                setArrowSourceId(null);
              }}
              onDoubleClick={() => handlePlaceWhiteboardElement('sticky')}
              title="Nota adesiva (5) — clique na lousa ou duplo clique aqui"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'sticky'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10'
              }`}
            >
              <StickyNote className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                5
              </span>
            </button>

            {/* Frame / Section */}
            <button
              type="button"
              data-tool="frame"
              onClick={() => {
                setActiveTool(activeTool === 'frame' ? 'select' : 'frame');
                setArrowSourceId(null);
              }}
              onDoubleClick={() => handlePlaceWhiteboardElement('frame')}
              title="Quadro / Seção para agrupar cards — clique na lousa ou duplo clique aqui"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'frame'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <Frame className="w-4 h-4" />
            </button>

            {/* S: Geometric Shapes (equal sides or custom dimensions) */}
            <button
              type="button"
              data-tool="shape"
              onClick={() => {
                setActiveTool(activeTool === 'shape' ? 'select' : 'shape');
                setArrowSourceId(null);
                setShapeDrawPreview(null);
              }}
              title="Formas geométricas (S) — lados iguais ou tamanho personalizado"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'shape'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <Shapes className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                S
              </span>
            </button>

            <div className="w-px h-5 bg-slate-200 dark:bg-white/10 mx-1" />

            {/* 6: Sequence (Opens template picker sub-bar) */}
            <button
              type="button"
              data-tool="sequence"
              onClick={() => {
                setActiveTool(activeTool === 'sequence' ? 'select' : 'sequence');
                setArrowSourceId(null);
                setShapeDrawPreview(null);
              }}
              onDoubleClick={() => handleCreateSequence(activeSequenceTemplate)}
              title="Modelos de Sequência com setas (6) — escolha entre Linear, Subetapas, Decisão, PDCA ou Funil"
              className={`relative p-2 2xl:px-2.5 2xl:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                activeTool === 'sequence'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <Workflow
                className={`w-4 h-4 ${
                  activeTool === 'sequence' ? 'text-slate-950' : 'text-[#C99D2E]'
                }`}
              />
              <span className="hidden 2xl:inline">Sequência</span>
              <span className="absolute bottom-0.5 right-1 2xl:static text-[9px] font-mono opacity-60 leading-none">
                6
              </span>
            </button>

            {/* 7: Arrow Connect */}
            <button
              type="button"
              data-tool="arrow"
              onClick={() => {
                setActiveTool(activeTool === 'arrow' ? 'select' : 'arrow');
                setArrowSourceId(null);
              }}
              title="Conectar dois cards com Seta (7)"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'arrow'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <ArrowRight className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                7
              </span>
            </button>

            {/* 8: Photo / Image (Attach, Annotate, Edit & Reference) */}
            <button
              type="button"
              data-tool="photo"
              onClick={() => setPhotoBarOpen((o) => !o)}
              title="Anexar imagem para editar, escrever por cima ou referenciar (8) — também aceita Ctrl+V e arrastar"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                photoBarOpen
                  ? 'bg-[#C99D2E]/20 text-[#9A7214] dark:text-[#F0D078]'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <ImagePlus className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                8
              </span>
            </button>

            {/* 9: Mind Map branch / new root */}
            <button
              type="button"
              data-tool="mindmap"
              onClick={() => {
                if (selectedNodeIds[0]) {
                  handleAddChild(selectedNodeIds[0]);
                } else {
                  handlePlaceWhiteboardElement('mindmap_root');
                }
              }}
              title="Mapa Mental: adicionar ramo filho no nó selecionado ou criar nova raiz (9)"
              className="relative p-2 2xl:px-2.5 2xl:py-1.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <GitBranch className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <span className="hidden 2xl:inline">Mapa</span>
              <span className="absolute bottom-0.5 right-1 2xl:static text-[9px] font-mono opacity-60 leading-none">
                9
              </span>
            </button>

            {/* T: Mini-planilha (Visual Calculation Table) */}
            <button
              type="button"
              data-tool="sheet"
              onClick={() => {
                setActiveTool(activeTool === 'sheet' ? 'select' : 'sheet');
                setArrowSourceId(null);
                setShapeDrawPreview(null);
              }}
              onDoubleClick={() => handlePlaceSheet()}
              title="Mini-planilha de cálculo (T) — fórmulas, soma, divisão, multiplicação e porcentagem"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'sheet'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-amber-700 dark:text-[#F0D078] hover:bg-amber-50 dark:hover:bg-[#C99D2E]/15'
              }`}
            >
              <Table2 className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                T
              </span>
            </button>

            {/* C: Scientific Calculator & Connectable Calc Card */}
            <button
              type="button"
              data-tool="calc_card"
              onClick={() => {
                setActiveTool(activeTool === 'calc_card' ? 'select' : 'calc_card');
                setArrowSourceId(null);
                setShapeDrawPreview(null);
              }}
              onDoubleClick={() => handlePlaceCalcCard()}
              title="Calculadora Científica & Card de Cálculo (C) — calcule e transforme em card conectável"
              className={`relative p-2 rounded-lg cursor-pointer transition-colors ${
                activeTool === 'calc_card'
                  ? 'bg-[#C99D2E] text-slate-950 shadow-xs'
                  : 'text-amber-700 dark:text-[#F0D078] hover:bg-amber-50 dark:hover:bg-[#C99D2E]/15'
              }`}
            >
              <Calculator className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-65 leading-none">
                C
              </span>
            </button>

            {/* L: Ephemeral Presentation Laser Pointer */}
            <button
              type="button"
              data-tool="laser"
              onClick={() => {
                setActiveTool(activeTool === 'laser' ? 'select' : 'laser');
                setArrowSourceId(null);
                setShapeDrawPreview(null);
              }}
              title="Caneta Laser (L) — apontar, riscar e circular ao vivo na tela"
              className={`relative p-2 2xl:px-2.5 2xl:py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                activeTool === 'laser'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-rose-50 dark:hover:bg-rose-500/10'
              }`}
            >
              <span
                className={`w-3 h-3 rounded-full shrink-0 ${
                  activeTool === 'laser'
                    ? 'bg-white shadow-[0_0_8px_#fff]'
                    : 'bg-[#FF2E43] shadow-[0_0_8px_#FF2E43]'
                }`}
              />
              <span className="hidden 2xl:inline">Laser</span>
              <span className="absolute bottom-0.5 right-1 2xl:static text-[9px] font-mono opacity-65 leading-none">
                L
              </span>
            </button>

            <div className="w-px h-5 bg-slate-200 dark:bg-white/10 mx-0.5" />

            {/* Undo / Redo */}
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Desfazer (Ctrl+Z)"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 disabled:opacity-30 cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Refazer (Ctrl+Shift+Z)"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 disabled:opacity-30 cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
            </button>

            {/* Contextual selection actions (only visible when something is selected) */}
            {(selectedNodeIds.length > 0 || selectedEdgeId) && (
              <>
                <div className="w-px h-5 bg-slate-200 dark:bg-white/10 mx-0.5" />
                {selectedNodeIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTransformModalOpen(true)}
                    title="Transformar selecionado(s) em Diagnóstico, Objetivo, Indicador, Meta ou Ação"
                    className="p-2 2xl:px-2.5 2xl:py-1.5 rounded-lg text-xs font-semibold text-amber-800 dark:text-[#F0D078] bg-amber-50 dark:bg-[#C99D2E]/15 hover:bg-amber-100 dark:hover:bg-[#C99D2E]/25 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden 2xl:inline">Transformar</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (selectedNodeIds.length > 0) requestDeleteNodes(selectedNodeIds);
                    else if (selectedEdgeId) handleDeleteEdge(selectedEdgeId);
                  }}
                  title="Excluir selecionado(s) (Delete)"
                  className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          {/* Interactive Tool Placement / Arrow Mode Guidance Banner */}
          {(isPlacementTool || activeTool === 'arrow') && (
            <div
              data-export-ignore="true"
              data-testid="tool-mode-banner"
              className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-[#C99D2E]/40 shadow-lg text-xs no-print"
            >
              {isPlacementTool ? (
                <>
                  <span>
                    Clique na lousa para criar <strong>{placementLabel[activeTool]}</strong>
                  </span>
                  <button
                    type="button"
                    data-tool-insert-center
                    onClick={() => {
                      handlePlaceWhiteboardElement(
                        activeTool as 'card' | 'text' | 'sticky' | 'frame'
                      );
                    }}
                    className="px-2 py-0.5 rounded-md bg-[#C99D2E] text-slate-950 font-semibold hover:bg-[#b58a24] whitespace-nowrap cursor-pointer"
                  >
                    Inserir no centro
                  </button>
                </>
              ) : (
                <div
                  data-testid="arrow-mode-bar"
                  className="flex items-center gap-2 whitespace-nowrap"
                >
                  <div className="flex items-center gap-1">
                    {EDGE_STYLE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-arrow-style={opt.id}
                        title={opt.description}
                        onClick={() => setDefaultEdgeStyle(opt.id)}
                        className={`px-2 py-1 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                          defaultEdgeStyle === opt.id
                            ? 'bg-[#C99D2E] text-slate-950'
                            : 'text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        <svg viewBox="0 0 24 12" className="w-5 h-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          {opt.id === 'straight' && <path d="M1 9 L21 3" />}
                          {opt.id === 'bezier' && <path d="M1 9 C 8 9, 14 3, 21 3" />}
                          {opt.id === 'step' && <path d="M1 9 L8 9 Q11 9 11 6 L11 5 Q11 3 14 3 L21 3" />}
                          {opt.id === 'zigzag' && <path d="M1 9 L11 9 L11 3 L21 3" />}
                        </svg>
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="w-px h-4 bg-white/15 shrink-0" />
                  <span className="text-slate-300">
                    {arrowSourceId
                      ? 'Clique no destino'
                      : 'Clique na origem'}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveTool('select');
                  setArrowSourceId(null);
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
                title="Cancelar (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Selected Edge Quick Label & Sim/Não Bar */}
          {selectedEdge &&
            !isPlacementTool &&
            activeTool === 'select' &&
            !photoBarOpen && (
              <div
                data-export-ignore="true"
                data-testid="edge-quick-edit-bar"
                className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-[#C99D2E]/45 shadow-xl text-xs whitespace-nowrap no-print max-w-[95vw] overflow-x-auto"
              >
                <span className="text-[11px] font-semibold text-[#F0D078] shrink-0">
                  Seta:
                </span>
                <input
                  ref={edgeLabelInputRef}
                  type="text"
                  data-edge-quick-label
                  value={selectedEdge.label || ''}
                  onChange={(e) => handleUpdateEdge(selectedEdge.id, { label: e.target.value })}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter' || e.key === 'Escape') {
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  placeholder="Rótulo da seta (ex: Sim, Não...)"
                  className="w-40 h-6 px-2 rounded-md bg-white/10 border border-white/15 focus:border-[#C99D2E] text-xs text-white placeholder:text-slate-400 outline-none"
                />
                {(
                  [
                    { label: 'Sim', color: '#10B981' },
                    { label: 'Não', color: '#F43F5E' },
                    { label: 'Aprovado', color: '#10B981' },
                    { label: 'Revisar', color: '#F59E0B' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    data-edge-preset={preset.label}
                    onClick={() =>
                      handleUpdateEdge(selectedEdge.id, {
                        label: preset.label,
                        color: preset.color,
                      })
                    }
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                      selectedEdge.label === preset.label
                        ? 'bg-[#C99D2E] text-slate-950'
                        : 'bg-white/10 hover:bg-white/20 text-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                {selectedEdge.label && (
                  <button
                    type="button"
                    onClick={() => handleUpdateEdge(selectedEdge.id, { label: '' })}
                    className="px-1.5 py-0.5 rounded-md bg-white/5 hover:bg-white/15 text-[11px] text-slate-300 cursor-pointer"
                    title="Limpar rótulo da seta"
                  >
                    Limpar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedEdgeId(null)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
                  title="Fechar barra da seta"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

          {/* Sequence Models Template Sub-Bar */}
          {activeTool === 'sequence' && (
            <div
              data-export-ignore="true"
              data-testid="sequence-mode-bar"
              className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-[#C99D2E]/40 shadow-xl text-xs whitespace-nowrap no-print max-w-[95vw] overflow-x-auto"
            >
              <span className="text-[11px] font-semibold text-[#F0D078] hidden sm:inline">
                Sequência:
              </span>
              {SEQUENCE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  data-sequence-template={tpl.id}
                  onClick={() => setActiveSequenceTemplate(tpl.id)}
                  onDoubleClick={() => handleCreateSequence(tpl.id)}
                  title={`${tpl.label} — ${tpl.description}`}
                  className={`px-2 py-1 rounded-lg font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    activeSequenceTemplate === tpl.id
                      ? 'bg-[#C99D2E] text-slate-950'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {tpl.shortLabel}
                </button>
              ))}
              <div className="w-px h-4 bg-white/15 shrink-0" />
              <button
                type="button"
                data-sequence-insert-center
                onClick={() => handleCreateSequence(activeSequenceTemplate)}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                title="Inserir modelo de sequência selecionado no centro da lousa (ou clique na lousa)"
              >
                Inserir
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('select')}
                className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
                title="Sair (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Calculator Mode Sub-Bar (Scientific Calculator vs Connectable Calc Card) */}
          {activeTool === 'calc_card' && (
            <div
              data-export-ignore="true"
              data-testid="calc-mode-bar"
              className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-[#C99D2E]/40 shadow-xl text-xs whitespace-nowrap no-print"
            >
              <span className="text-[11px] font-semibold text-[#F0D078] hidden sm:inline">
                Calculadora:
              </span>
              <button
                type="button"
                data-calc-mode="scientific"
                onClick={() => setActiveCalcMode('scientific')}
                title="Calculadora científica completa (aritmética, média, soma, trigonometria, potências) com conversão em card"
                className={`px-2.5 py-1 rounded-lg font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  activeCalcMode === 'scientific'
                    ? 'bg-[#C99D2E] text-slate-950'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                Calculadora Científica
              </button>
              <button
                type="button"
                data-calc-mode="card"
                onClick={() => setActiveCalcMode('card')}
                title="Card numérico compacto conectável por setas (V1, V2...)"
                className={`px-2.5 py-1 rounded-lg font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  activeCalcMode === 'card'
                    ? 'bg-[#C99D2E] text-slate-950'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                Card de Valor Conectável
              </button>
              <div className="w-px h-4 bg-white/15 shrink-0" />
              <button
                type="button"
                data-calc-insert-center
                onClick={() => handlePlaceCalcCard(undefined, activeCalcMode)}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                title="Inserir no centro da lousa (ou clique onde desejar na lousa)"
              >
                Inserir
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('select')}
                className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
                title="Sair (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Mini-planilha Template Sub-Bar */}
          {activeTool === 'sheet' && (
            <div
              data-export-ignore="true"
              data-testid="sheet-mode-bar"
              className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-[#C99D2E]/40 shadow-xl text-xs whitespace-nowrap no-print"
            >
              <span className="text-[11px] font-semibold text-[#F0D078] hidden sm:inline">
                Planilha:
              </span>
              {SHEET_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  data-sheet-template={tpl.id}
                  onClick={() => setActiveSheetTemplate(tpl.id)}
                  title={tpl.description}
                  className={`px-2 py-1 rounded-lg font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    activeSheetTemplate === tpl.id
                      ? 'bg-[#C99D2E] text-slate-950'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {tpl.label}
                </button>
              ))}
              <div className="w-px h-4 bg-white/15 shrink-0" />
              <button
                type="button"
                data-sheet-insert-center
                onClick={() => handlePlaceSheet(activeSheetTemplate)}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                title="Inserir mini-planilha no centro da lousa"
              >
                Inserir
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('select')}
                className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
                title="Sair (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Photo / Image Attachment Sub-Bar */}
          {photoBarOpen && (
            <div
              data-export-ignore="true"
              data-testid="photo-mode-bar"
              className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-[#C99D2E]/45 shadow-xl text-xs whitespace-nowrap no-print"
            >
              <button
                type="button"
                data-testid="photo-bar-upload"
                onClick={() => canvasPhotoInputRef.current?.click()}
                className="px-2.5 py-1 rounded-lg bg-[#C99D2E] hover:bg-[#b58b25] text-[#0D0D11] font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Anexar arquivo</span>
              </button>
              <div className="w-px h-4 bg-white/15 shrink-0" />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleInsertPhotoUrl(photoUrlDraft);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="url"
                  data-testid="photo-bar-url-input"
                  value={photoUrlDraft}
                  onChange={(e) => setPhotoUrlDraft(e.target.value)}
                  placeholder="Ou cole a URL da imagem (https://...)"
                  className="w-52 h-7 px-2 rounded-lg bg-white/10 border border-white/15 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-[#F0D078]"
                />
                <button
                  type="submit"
                  data-testid="photo-bar-url-submit"
                  disabled={!photoUrlDraft.trim()}
                  className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-40 text-white font-semibold cursor-pointer"
                >
                  Inserir
                </button>
              </form>
              <span className="hidden lg:inline text-[10px] text-slate-400">
                ou Ctrl+V / arraste na lousa
              </span>
              <button
                type="button"
                onClick={() => setPhotoBarOpen(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
                title="Fechar"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Geometric Shapes Sub-Bar (Shape Picker + Equal Sides / Custom Toggle) */}
          {activeTool === 'shape' && (
            <div
              data-export-ignore="true"
              data-testid="shape-mode-bar"
              className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-[#C99D2E]/40 shadow-xl text-xs whitespace-nowrap no-print"
            >
              <div className="flex items-center gap-0.5">
                {GEOMETRIC_SHAPE_OPTIONS.map((opt) => {
                  const isPicked = activeGeometricShape === opt.id;
                  const ShapeIcon =
                    opt.id === 'rectangle'
                      ? Square
                      : opt.id === 'ellipse'
                      ? Circle
                      : opt.id === 'diamond'
                      ? Diamond
                      : Triangle;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-shape-pick={opt.id}
                      onClick={() => setActiveGeometricShape(opt.id)}
                      title={opt.label}
                      className={`px-2 py-1 rounded-lg flex items-center gap-1.5 font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                        isPicked
                          ? 'bg-[#C99D2E] text-slate-950'
                          : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <ShapeIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden md:inline">{opt.shortLabel}</span>
                    </button>
                  );
                })}
              </div>

              <div className="w-px h-4 bg-white/15 shrink-0" />

              <button
                type="button"
                data-shape-ratio-toggle
                data-locked={shapeLockRatio ? 'true' : 'false'}
                onClick={() => setShapeLockRatio((v) => !v)}
                title={
                  shapeLockRatio
                    ? 'Lados iguais (1:1) — clique para alternar para tamanho personalizado'
                    : 'Tamanho personalizado — clique para travar lados iguais (1:1)'
                }
                className={`px-2 py-1 rounded-lg border flex items-center gap-1.5 font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  shapeLockRatio
                    ? 'border-[#C99D2E]/60 bg-[#C99D2E]/20 text-[#F0D078]'
                    : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                }`}
              >
                {shapeLockRatio ? (
                  <>
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>Lados iguais</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-3 h-3 shrink-0" />
                    <span>Personalizado</span>
                  </>
                )}
              </button>

              <button
                type="button"
                data-shape-insert-center
                onClick={() => handlePlaceGeometricShape()}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                title="Inserir forma pronta no centro da tela"
              >
                Inserir
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTool('select');
                  setShapeDrawPreview(null);
                }}
                className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
                title="Sair (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Laser Pointer Controls Sub-Bar */}
          {activeTool === 'laser' && (
            <div
              data-export-ignore="true"
              data-testid="laser-mode-bar"
              className="absolute top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-[#14141A]/95 text-white border border-rose-500/45 shadow-xl text-xs whitespace-nowrap no-print"
            >
              <span className="flex items-center gap-1.5 font-semibold whitespace-nowrap shrink-0">
                <span
                  className="w-2.5 h-2.5 rounded-full animate-pulse"
                  style={{
                    backgroundColor: laserColor,
                    boxShadow: `0 0 8px ${laserColor}`,
                  }}
                />
                <span>Laser</span>
              </span>

              <div className="w-px h-4 bg-white/15 shrink-0" />

              <div className="flex items-center rounded-lg bg-white/5 p-0.5 border border-white/10 shrink-0">
                <button
                  type="button"
                  data-laser-mode="drag"
                  onClick={() => setLaserFollowMouse(false)}
                  className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer transition-colors ${
                    !laserFollowMouse
                      ? 'bg-white text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Arrastar
                </button>
                <button
                  type="button"
                  data-laser-mode="follow"
                  data-laser-follow-toggle
                  onClick={() => setLaserFollowMouse(true)}
                  className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer transition-colors ${
                    laserFollowMouse
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Seguir mouse
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {[
                  { hex: '#FF2E43', label: 'Vermelho laser' },
                  { hex: '#F0D078', label: 'Dourado laser' },
                  { hex: '#06B6D4', label: 'Ciano laser' },
                ].map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    data-laser-color={c.hex}
                    title={c.label}
                    onClick={() => setLaserColor(c.hex)}
                    className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                      laserColor === c.hex
                        ? 'ring-2 ring-white ring-offset-2 ring-offset-slate-900 scale-110'
                        : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{
                      backgroundColor: c.hex,
                      boxShadow: `0 0 8px ${c.hex}`,
                    }}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={() => setActiveTool('select')}
                className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sair
              </button>
            </div>
          )}

          {/* Active Focus Mode Indicator Bar */}
          {focusedNode && (
            <div
              data-export-ignore="true"
              data-focus-banner="true"
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-slate-900/95 text-white border border-white/10 shadow-lg text-xs no-print"
            >
              <Focus className="w-3.5 h-3.5 text-[#F0D078] shrink-0" />
              <span className="max-w-[260px] truncate font-medium">
                Foco: {focusedNode.label}
              </span>
              <button
                type="button"
                onClick={handleExitFocus}
                className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Visão geral
              </button>
            </div>
          )}

          {/* Discreet Bottom-Right Canvas Background Preset, Zoom & Fit Controls */}
          <div
            data-export-ignore="true"
            className="absolute bottom-4 right-4 z-30 flex items-center gap-1 px-2 py-1 rounded-xl bg-white/95 dark:bg-[#14141A]/95 border border-slate-200 dark:border-white/10 shadow-md text-xs no-print"
          >
            <div
              role="group"
              aria-label="Estilo de fundo do mapa mental"
              className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/5 border border-slate-200/80 dark:border-white/10"
            >
              {(
                [
                  { id: 'executive', label: 'Degradê', title: 'Degradê Executivo (adapta ao tema claro/escuro)' },
                  { id: 'neutral', label: 'Neutro', title: 'Fundo Neutro minimalista' },
                  { id: 'projection', label: 'Projeção', title: 'Alto Contraste para projetor ou TV' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setCanvasBgPreset(preset.id)}
                  aria-pressed={canvasBgPreset === preset.id}
                  title={preset.title}
                  data-testid={`mindmap-bg-${preset.id}`}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors cursor-pointer ${
                    canvasBgPreset === preset.id
                      ? 'bg-white dark:bg-[#C99D2E] text-slate-900 dark:text-slate-950 shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="hidden sm:block w-px h-4 bg-slate-200 dark:bg-white/10 mx-0.5" />
            <button
              type="button"
              onClick={() => rf.zoomOut({ duration: 180 })}
              title="Diminuir zoom"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 w-11 text-center">
              {Math.round(viewport.zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => rf.zoomIn({ duration: 180 })}
              title="Aumentar zoom"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-slate-200 dark:bg-white/10 mx-0.5" />
            <button
              type="button"
              onClick={() => {
                setFocusedNodeId(null);
                rf.fitView({ padding: 0.2, duration: 280 });
              }}
              title="Ajustar tudo à tela"
              className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer"
            >
              Ajustar
            </button>
            {selectedNodeIds[0] && (
              <button
                type="button"
                onClick={() => focusNode(selectedNodeIds[0])}
                title="Centralizar no elemento selecionado"
                className="p-1.5 rounded-lg text-[#C99D2E] hover:bg-amber-50 dark:hover:bg-[#C99D2E]/10 cursor-pointer"
              >
                <Focus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Lateral Editing & Whiteboard Studio Panel */}
        {inspectorOpen && (
          <MindMapInspector
            selectedNodes={selectedNodes}
            selectedEdge={selectedEdge}
            gridStyle={gridStyle}
            snapToGrid={snapToGrid}
            layoutMode={layoutMode}
            layoutType={layoutType}
            searchQuery={searchQuery}
            indicatorSnapshots={indicatorSnapshots}
            allCalcCards={allCalcCards}
            allImageNodes={allImageNodes}
            lockedFrames={lockedFrames}
            onChangeGridStyle={setGridStyle}
            onToggleSnapToGrid={() => setSnapToGrid((s) => !s)}
            onToggleAutoLayout={handleToggleAutoLayout}
            onApplyLayout={handleApplyLayout}
            onSearchChange={setSearchQuery}
            onQuickInsert={handleQuickInsert}
            onUpdateNode={handleUpdateNode}
            onToggleNodeLock={handleToggleNodeLock}
            onAddSequenceNext={handleAddSequenceNext}
            onFocusNode={focusNode}
            onCreateImageReferenceCard={(imgId) => handleCreateImageReferenceCard(imgId)}
            onConnectImageReference={handleConnectImageReference}
            onUpdateEdge={handleUpdateEdge}
            onApplyEdgeStyleToAll={handleApplyEdgeStyleToAll}
            onDeleteEdge={handleDeleteEdge}
            onOpenTransform={() => setTransformModalOpen(true)}
            onClose={() => setInspectorOpen(false)}
          />
        )}
      </div>

      {/* Modals */}
      <NewMindMapModal
        open={newMapModalOpen}
        onClose={() => setNewMapModalOpen(false)}
        onCreate={handleCreateMap}
      />
      <DeleteNodesModal
        open={Boolean(pendingDeleteIds)}
        selectedCount={pendingDeleteIds?.length || 0}
        descendantCount={pendingDescendantCount}
        onClose={() => setPendingDeleteIds(null)}
        onConfirm={confirmDeleteWithStrategy}
      />
      <TransformTopicsModal
        open={transformModalOpen}
        nodes={selectedNodes}
        objectives={objectives}
        indicators={indicators}
        onClose={() => setTransformModalOpen(false)}
        onTransform={handleTransformTopics}
      />
      <VersionHistoryModal
        open={versionsModalOpen}
        versions={versions}
        onClose={() => setVersionsModalOpen(false)}
        onSaveSnapshot={handleSaveSnapshot}
        onRestore={handleRestoreVersion}
      />
      <ShortcutsModal
        open={shortcutsModalOpen}
        onClose={() => setShortcutsModalOpen(false)}
      />
      <MindMapLlmModal
        open={llmModalOpen}
        initialTab={llmModalTab}
        companyId={companyId}
        activeMap={activeMap}
        onClose={() => setLlmModalOpen(false)}
        onImported={handleLlmImported}
      />
    </div>
  );
};

export const MindMapModule: React.FC<MindMapModuleProps> = (props) => {
  return (
    <ReactFlowProvider>
      <MindMapWorkspace {...props} />
    </ReactFlowProvider>
  );
};
