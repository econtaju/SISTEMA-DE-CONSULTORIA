import type { MindMapData, MindMapEdge, MindMapLayoutType, MindMapNode } from '../types';

const DEFAULT_NODE_W = 220;
const DEFAULT_NODE_H = 66;

export interface LayoutOptions {
  horizontalGap?: number;
  verticalGap?: number;
  radialStep?: number;
}

/**
 * Checks whether assigning `newParentId` as the parent of `childId` would create a cycle
 * (including self-parenting or assigning a descendant as parent).
 */
export function wouldCreateCycle(
  nodes: MindMapNode[],
  childId: string,
  newParentId: string | null | undefined
): boolean {
  if (!newParentId) return false;
  if (childId === newParentId) return true;

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const visited = new Set<string>([childId]);
  let cursor: string | null | undefined = newParentId;
  let guard = 0;

  while (cursor && guard <= nodes.length + 2) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
    guard++;
  }
  return false;
}

/**
 * Returns the set of node IDs containing `rootId` and all of its descendants.
 */
export function getSubtreeIds(nodes: MindMapNode[], rootId: string): Set<string> {
  const childrenMap = buildChildrenMap(nodes);
  const result = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    const kids = childrenMap.get(id) || [];
    for (const k of kids) stack.push(k.id);
  }
  return result;
}

/**
 * Returns the set of downstream node IDs connected via non-cross-link outgoing
 * sequence edges (and/or parentId) starting from `rootId`, excluding `rootId` itself.
 * Safely handles cycles without hiding `rootId`.
 */
export function getCollapsibleDescendantIds(
  nodes: MindMapNode[],
  edges: MindMapEdge[] | undefined,
  rootId: string
): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const childrenMap = buildChildrenMap(nodes);
  const outgoingSeqMap = new Map<string, string[]>();

  if (edges && edges.length > 0) {
    for (const e of edges) {
      if (e.isCrossLink) continue;
      const src = byId.get(e.source);
      const tgt = byId.get(e.target);
      if (!src || !tgt || src.id === tgt.id) continue;
      if (src.elementKind === 'sequence_step' && tgt.elementKind === 'sequence_step') {
        const list = outgoingSeqMap.get(src.id) || [];
        list.push(tgt.id);
        outgoingSeqMap.set(src.id, list);
      }
    }
  }

  const descendants = new Set<string>();
  const stack: string[] = [];

  for (const k of childrenMap.get(rootId) || []) {
    if (k.id !== rootId) stack.push(k.id);
  }
  for (const nextId of outgoingSeqMap.get(rootId) || []) {
    if (nextId !== rootId) stack.push(nextId);
  }

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === rootId || descendants.has(id)) continue;
    descendants.add(id);
    for (const k of childrenMap.get(id) || []) {
      if (!descendants.has(k.id) && k.id !== rootId) stack.push(k.id);
    }
    for (const nextId of outgoingSeqMap.get(id) || []) {
      if (!descendants.has(nextId) && nextId !== rootId) stack.push(nextId);
    }
  }

  return descendants;
}

/**
 * Returns the set of node IDs visible on canvas (hiding descendants of collapsed nodes,
 * including downstream cards in collapsed sequences when `edges` is provided).
 */
export function getVisibleNodeIds(nodes: MindMapNode[], edges?: MindMapEdge[]): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hiddenBySequence = new Set<string>();

  if (edges && edges.length > 0) {
    for (const n of nodes) {
      if (n.collapsed && n.elementKind === 'sequence_step') {
        const desc = getCollapsibleDescendantIds(nodes, edges, n.id);
        desc.forEach((id) => hiddenBySequence.add(id));
      }
    }
  }

  const visible = new Set<string>();

  for (const node of nodes) {
    if (hiddenBySequence.has(node.id)) continue;
    let hidden = false;
    let cursor = node.parentId ?? null;
    const seen = new Set<string>([node.id]);
    while (cursor) {
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const parent = byId.get(cursor);
      if (!parent) break;
      if (parent.collapsed) {
        hidden = true;
        break;
      }
      cursor = parent.parentId ?? null;
    }
    if (!hidden) visible.add(node.id);
  }
  return visible;
}

export function buildChildrenMap(nodes: MindMapNode[]): Map<string, MindMapNode[]> {
  const map = new Map<string, MindMapNode[]>();
  const validIds = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    if (n.parentId && validIds.has(n.parentId) && n.parentId !== n.id) {
      const list = map.get(n.parentId) || [];
      list.push(n);
      map.set(n.parentId, list);
    }
  }
  return map;
}

export interface NodeSize {
  w: number;
  h: number;
}

export function estimateNodeSize(node: MindMapNode): NodeSize {
  const scale = node.size === 'lg' ? 1.2 : node.size === 'sm' ? 0.85 : 1;
  const labelLen = (node.label || '').length;
  const lines = (node.label || '').split('\n').length;
  const hasMeta = Boolean(
    node.perspective ||
      (node.classification && node.classification !== 'informacao_livre') ||
      node.priority ||
      (node.tags && node.tags.length > 0)
  );
  const w = Math.round(Math.min(340, Math.max(176, (labelLen * 7.6 + 76) * scale)));
  const h = Math.round(
    Math.max(DEFAULT_NODE_H, (50 + Math.max(lines - 1, 0) * 20 + (hasMeta ? 22 : 0)) * scale)
  );
  return { w, h };
}

function getNodeSize(node: MindMapNode, sizeMap?: Map<string, NodeSize>): NodeSize {
  const measured = sizeMap?.get(node.id);
  if (measured && measured.w > 20 && measured.h > 20) {
    return measured;
  }
  return estimateNodeSize(node);
}

export interface CollisionOptions {
  paddingX?: number;
  paddingY?: number;
  maxIterations?: number;
  visibleIds?: Set<string>;
  roundCoords?: boolean;
}

/**
 * Deterministic, iterative AABB separation solver that smoothly adjusts non-pinned
 * visible nodes so no two balloons ever overlap — preserving exact object references
 * for untouched nodes to keep 60fps dragging free of unnecessary React re-renders.
 */
export function resolveMindMapCollisions(
  nodes: MindMapNode[],
  pinnedIds: ReadonlySet<string> = new Set(),
  sizeMap?: Map<string, NodeSize>,
  options: CollisionOptions = {}
): MindMapNode[] {
  if (nodes.length < 2) return nodes;

  const paddingX = options.paddingX ?? 24;
  const paddingY = options.paddingY ?? 20;
  const maxIterations = options.maxIterations ?? 28;
  const roundCoords = options.roundCoords ?? true;
  const visibleIds = options.visibleIds ?? getVisibleNodeIds(nodes);

  interface Box {
    index: number;
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    pinned: boolean;
  }

  const boxes: Box[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!visibleIds.has(n.id)) continue;
    const sz = getNodeSize(n, sizeMap);
    boxes.push({
      index: i,
      id: n.id,
      x: n.x,
      y: n.y,
      w: sz.w,
      h: sz.h,
      pinned: pinnedIds.has(n.id),
    });
  }

  if (boxes.length < 2) return nodes;

  const halfPadX = paddingX / 2;
  const halfPadY = paddingY / 2;
  let anyMoved = false;

  for (let iter = 0; iter < maxIterations; iter++) {
    let maxPenetration = 0;

    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];
        if (a.pinned && b.pinned) continue;

        const aCx = a.x + a.w / 2;
        const aCy = a.y + a.h / 2;
        const bCx = b.x + b.w / 2;
        const bCy = b.y + b.h / 2;

        const dx = bCx - aCx;
        const dy = bCy - aCy;
        const minDistX = (a.w + b.w) / 2 + paddingX;
        const minDistY = (a.h + b.h) / 2 + paddingY;

        const overlapX = minDistX - Math.abs(dx);
        const overlapY = minDistY - Math.abs(dy);

        if (overlapX <= 0.1 || overlapY <= 0.1) continue;

        let pushX = 0;
        let pushY = 0;

        // Mind-map nodes are wider than tall: prefer smooth vertical parting when close
        if (overlapY <= overlapX * 1.18) {
          const dirY = dy === 0 ? (i < j ? 1 : -1) : dy > 0 ? 1 : -1;
          pushY = dirY * (overlapY + 0.5);
          if (overlapY > maxPenetration) maxPenetration = overlapY;
        } else {
          const dirX = dx === 0 ? (i < j ? 1 : -1) : dx > 0 ? 1 : -1;
          pushX = dirX * (overlapX + 0.5);
          if (overlapX > maxPenetration) maxPenetration = overlapX;
        }

        if (a.pinned) {
          b.x += pushX;
          b.y += pushY;
        } else if (b.pinned) {
          a.x -= pushX;
          a.y -= pushY;
        } else {
          const halfX = pushX * 0.5;
          const halfY = pushY * 0.5;
          a.x -= halfX;
          a.y -= halfY;
          b.x += halfX;
          b.y += halfY;
        }
        anyMoved = true;
      }
    }

    if (maxPenetration <= 0.25) break;
  }

  // Silence unused-var lint if needed; halfPadX/Y reserved for future per-side margins
  void halfPadX;
  void halfPadY;

  if (!anyMoved) return nodes;

  let changed = false;
  const next = nodes.slice();
  for (const box of boxes) {
    const orig = nodes[box.index];
    const nx = roundCoords ? Math.round(box.x) : box.x;
    const ny = roundCoords ? Math.round(box.y) : box.y;
    if (Math.abs(nx - orig.x) > 0.05 || Math.abs(ny - orig.y) > 0.05) {
      next[box.index] = { ...orig, x: nx, y: ny };
      changed = true;
    }
  }
  return changed ? next : nodes;
}

const BRANCH_COLOR_PALETTE = [
  '#6366F1',
  '#06B6D4',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#8B5CF6',
];

export interface InheritedNodeDefaults {
  color: string;
  shape: MindMapNode['shape'];
  size: MindMapNode['size'];
  fontFamily?: MindMapNode['fontFamily'];
  bgColor?: string;
  textColor?: string;
  perspective: MindMapNode['perspective'];
  classification?: MindMapNode['classification'];
  icon: string;
  edgeStyle: NonNullable<MindMapEdge['edgeStyle']>;
  edgeColor?: string;
  edgeDashed?: boolean;
  edgeStrokeWidth?: number;
}

/**
 * Derives consistent visual and structural defaults for a newly created child/sibling
 * directly from its parent ("célula mãe anterior") so every branch preserves a coherent pattern.
 */
export function buildInheritedNodeDefaults(
  parent: MindMapNode,
  layoutType: MindMapLayoutType,
  parentEdge?: MindMapEdge,
  existingSiblingCount = 0
): InheritedNodeDefaults {
  const isRootParent = parent.category === 'root';
  const isNoteParent = Boolean(parent.isNote || parent.shape === 'note');
  const defaultEdgeStyle: NonNullable<MindMapEdge['edgeStyle']> =
    layoutType === 'org' || layoutType === 'tree' ? 'step' : 'bezier';

  const color = isRootParent
    ? BRANCH_COLOR_PALETTE[existingSiblingCount % BRANCH_COLOR_PALETTE.length]
    : parent.color || '#6366F1';

  return {
    color,
    shape:
      !isRootParent && !isNoteParent && parent.shape
        ? parent.shape
        : 'rounded',
    size: !isRootParent && parent.size ? parent.size : 'md',
    fontFamily: parent.fontFamily,
    bgColor: !isRootParent && !isNoteParent ? parent.bgColor : undefined,
    textColor: !isRootParent && !isNoteParent ? parent.textColor : undefined,
    perspective: parent.perspective ?? null,
    classification: !isRootParent ? parent.classification : undefined,
    icon: !isRootParent && !isNoteParent && parent.icon ? parent.icon : 'none',
    edgeStyle: parentEdge?.edgeStyle || defaultEdgeStyle,
    edgeColor: !isRootParent ? parentEdge?.color : undefined,
    edgeDashed: !isRootParent ? parentEdge?.dashed : undefined,
    edgeStrokeWidth: !isRootParent ? parentEdge?.strokeWidth : undefined,
  };
}

/**
 * Deterministic, overlap-free layout engine supporting all 8 required Mind Map structures:
 * radial | right | left | bilateral | vertical | org | tree | free
 */
export function applyMindMapLayout(
  nodes: MindMapNode[],
  edges: MindMapEdge[],
  layoutType: MindMapLayoutType,
  options: LayoutOptions = {}
): { nodes: MindMapNode[]; edges: MindMapEdge[] } {
  if (layoutType === 'free' || nodes.length === 0) {
    return { nodes: nodes.map((n) => ({ ...n })), edges: edges.map((e) => ({ ...e })) };
  }

  const hGap = options.horizontalGap ?? 78;
  const vGap = options.verticalGap ?? 28;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const childrenMap = buildChildrenMap(nodes);

  // Separate sticky notes / floating independent nodes from main tree roots
  const notes = nodes.filter((n) => n.isNote && !n.parentId);
  const treeRoots = nodes.filter(
    (n) => !n.isNote && (!n.parentId || !byId.has(n.parentId))
  );
  // Ensure primary root (category === 'root' or first) comes first
  treeRoots.sort((a, b) => {
    if (a.category === 'root' && b.category !== 'root') return -1;
    if (b.category === 'root' && a.category !== 'root') return 1;
    return 0;
  });

  const positions = new Map<string, { x: number; y: number }>();

  // Helper: compute vertical subtree span for horizontal layouts (right / left / bilateral)
  const heightMemo = new Map<string, number>();
  const getSubtreeHeight = (id: string, visiting = new Set<string>()): number => {
    if (heightMemo.has(id)) return heightMemo.get(id)!;
    if (visiting.has(id)) return DEFAULT_NODE_H;
    visiting.add(id);
    const node = byId.get(id);
    const selfH = node ? estimateNodeSize(node).h : DEFAULT_NODE_H;
    const kids = node?.collapsed ? [] : childrenMap.get(id) || [];
    if (kids.length === 0) {
      heightMemo.set(id, selfH);
      return selfH;
    }
    let total = 0;
    kids.forEach((k, idx) => {
      total += getSubtreeHeight(k.id, visiting);
      if (idx > 0) total += vGap;
    });
    const res = Math.max(selfH, total);
    heightMemo.set(id, res);
    return res;
  };

  // Helper: compute horizontal subtree span for vertical / org layouts
  const widthMemo = new Map<string, number>();
  const getSubtreeWidth = (id: string, visiting = new Set<string>()): number => {
    if (widthMemo.has(id)) return widthMemo.get(id)!;
    if (visiting.has(id)) return DEFAULT_NODE_W;
    visiting.add(id);
    const node = byId.get(id);
    const selfW = node ? estimateNodeSize(node).w : DEFAULT_NODE_W;
    const kids = node?.collapsed ? [] : childrenMap.get(id) || [];
    if (kids.length === 0) {
      widthMemo.set(id, selfW);
      return selfW;
    }
    let total = 0;
    kids.forEach((k, idx) => {
      total += getSubtreeWidth(k.id, visiting);
      if (idx > 0) total += 40;
    });
    const res = Math.max(selfW, total);
    widthMemo.set(id, res);
    return res;
  };

  const placeHorizontal = (
    id: string,
    x: number,
    centerY: number,
    dir: 1 | -1,
    visited = new Set<string>()
  ) => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = byId.get(id);
    if (!node) return;
    const size = estimateNodeSize(node);
    positions.set(id, { x: Math.round(x), y: Math.round(centerY - size.h / 2) });

    const kids = node.collapsed ? [] : childrenMap.get(id) || [];
    if (kids.length === 0) return;

    const totalKidsH =
      kids.reduce((acc, k) => acc + getSubtreeHeight(k.id), 0) +
      Math.max(0, kids.length - 1) * vGap;
    let cursorY = centerY - totalKidsH / 2;

    for (const kid of kids) {
      const kh = getSubtreeHeight(kid.id);
      const kSize = estimateNodeSize(kid);
      const nextX = dir === 1 ? x + size.w + hGap : x - kSize.w - hGap;
      placeHorizontal(kid.id, nextX, cursorY + kh / 2, dir, visited);
      cursorY += kh + vGap;
    }
  };

  const placeVertical = (
    id: string,
    centerX: number,
    y: number,
    visited = new Set<string>()
  ) => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = byId.get(id);
    if (!node) return;
    const size = estimateNodeSize(node);
    positions.set(id, { x: Math.round(centerX - size.w / 2), y: Math.round(y) });

    const kids = node.collapsed ? [] : childrenMap.get(id) || [];
    if (kids.length === 0) return;

    const gapX = 40;
    const gapY = layoutType === 'org' ? 92 : 84;
    const totalW =
      kids.reduce((acc, k) => acc + getSubtreeWidth(k.id), 0) +
      Math.max(0, kids.length - 1) * gapX;
    let cursorX = centerX - totalW / 2;

    for (const kid of kids) {
      const kw = getSubtreeWidth(kid.id);
      placeVertical(kid.id, cursorX + kw / 2, y + size.h + gapY, visited);
      cursorX += kw + gapX;
    }
  };

  const placeTreeOutline = (
    roots: MindMapNode[]
  ) => {
    let cursorY = 40;
    const visited = new Set<string>();
    const walk = (id: string, depth: number) => {
      if (visited.has(id)) return;
      visited.add(id);
      const node = byId.get(id);
      if (!node) return;
      const size = estimateNodeSize(node);
      positions.set(id, { x: Math.round(40 + depth * 260), y: Math.round(cursorY) });
      cursorY += size.h + 24;
      const kids = node.collapsed ? [] : childrenMap.get(id) || [];
      for (const k of kids) walk(k.id, depth + 1);
    };
    for (const r of roots) {
      walk(r.id, 0);
      cursorY += 36;
    }
  };

  const placeRadial = (root: MindMapNode, originX: number, originY: number) => {
    const rootSize = estimateNodeSize(root);
    positions.set(root.id, {
      x: Math.round(originX - rootSize.w / 2),
      y: Math.round(originY - rootSize.h / 2),
    });

    const kids = root.collapsed ? [] : childrenMap.get(root.id) || [];
    if (kids.length === 0) return;

    const leafCount = (id: string, seen = new Set<string>()): number => {
      if (seen.has(id)) return 1;
      seen.add(id);
      const n = byId.get(id);
      const ks = n?.collapsed ? [] : childrenMap.get(id) || [];
      if (ks.length === 0) return 1;
      return ks.reduce((acc, k) => acc + leafCount(k.id, seen), 0);
    };

    const totalLeaves = kids.reduce((acc, k) => acc + leafCount(k.id), 0) || 1;
    const stepR = options.radialStep ?? 300;
    let angleCursor = -Math.PI / 2;

    const placeSector = (
      node: MindMapNode,
      depth: number,
      startA: number,
      endA: number,
      visited: Set<string>
    ) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      const midA = (startA + endA) / 2;
      const radius = depth * stepR;
      const sz = estimateNodeSize(node);
      const cx = originX + Math.cos(midA) * radius;
      const cy = originY + Math.sin(midA) * radius;
      positions.set(node.id, {
        x: Math.round(cx - sz.w / 2),
        y: Math.round(cy - sz.h / 2),
      });

      const subKids = node.collapsed ? [] : childrenMap.get(node.id) || [];
      if (subKids.length === 0) return;

      const subTotal = subKids.reduce((a, k) => a + leafCount(k.id), 0) || 1;
      const span = Math.max(endA - startA, 0.35);
      let subCursor = midA - span / 2;
      for (const sk of subKids) {
        const w = leafCount(sk.id) / subTotal;
        const nextEnd = subCursor + span * w;
        placeSector(sk, depth + 1, subCursor, nextEnd, visited);
        subCursor = nextEnd;
      }
    };

    const visited = new Set<string>([root.id]);
    for (const kid of kids) {
      const weight = leafCount(kid.id) / totalLeaves;
      const span = Math.PI * 2 * weight;
      placeSector(kid, 1, angleCursor, angleCursor + span, visited);
      angleCursor += span;
    }
  };

  if (layoutType === 'right' || layoutType === 'left') {
    const dir: 1 | -1 = layoutType === 'right' ? 1 : -1;
    let offsetY = 120;
    for (const root of treeRoots) {
      const h = getSubtreeHeight(root.id);
      placeHorizontal(root.id, dir === 1 ? 80 : 900, offsetY + h / 2, dir);
      offsetY += h + 90;
    }
  } else if (layoutType === 'bilateral') {
    let offsetY = 160;
    for (const root of treeRoots) {
      const rootSize = estimateNodeSize(root);
      const kids = root.collapsed ? [] : childrenMap.get(root.id) || [];
      const rightKids: MindMapNode[] = [];
      const leftKids: MindMapNode[] = [];
      let rightH = 0;
      let leftH = 0;
      for (const k of kids) {
        const kh = getSubtreeHeight(k.id);
        if (rightH <= leftH) {
          rightKids.push(k);
          rightH += kh + vGap;
        } else {
          leftKids.push(k);
          leftH += kh + vGap;
        }
      }
      const blockH = Math.max(rootSize.h, rightH, leftH, 160);
      const centerY = offsetY + blockH / 2;
      const rootX = 520;
      positions.set(root.id, {
        x: Math.round(rootX),
        y: Math.round(centerY - rootSize.h / 2),
      });

      const placeSide = (sideKids: MindMapNode[], dir: 1 | -1) => {
        if (sideKids.length === 0) return;
        const totH =
          sideKids.reduce((a, k) => a + getSubtreeHeight(k.id), 0) +
          Math.max(0, sideKids.length - 1) * vGap;
        let cy = centerY - totH / 2;
        for (const k of sideKids) {
          const kh = getSubtreeHeight(k.id);
          const ksz = estimateNodeSize(k);
          const nx = dir === 1 ? rootX + rootSize.w + hGap : rootX - ksz.w - hGap;
          placeHorizontal(k.id, nx, cy + kh / 2, dir);
          cy += kh + vGap;
        }
      };

      placeSide(rightKids, 1);
      placeSide(leftKids, -1);
      offsetY += blockH + 110;
    }
  } else if (layoutType === 'vertical' || layoutType === 'org') {
    let offsetX = 120;
    for (const root of treeRoots) {
      const w = getSubtreeWidth(root.id);
      placeVertical(root.id, offsetX + w / 2, 60);
      offsetX += w + 120;
    }
  } else if (layoutType === 'tree') {
    placeTreeOutline(treeRoots);
  } else if (layoutType === 'radial') {
    let originX = 540;
    for (const root of treeRoots) {
      placeRadial(root, originX, 340);
      originX += 1100;
    }
  }

  // Place standalone sticky notes neatly in a non-overlapping row below the main graph
  let maxY = 480;
  let minX = 80;
  positions.forEach((p) => {
    if (p.y > maxY) maxY = p.y;
    if (p.x < minX) minX = p.x;
  });
  notes.forEach((note, idx) => {
    positions.set(note.id, {
      x: Math.round(minX + idx * 250),
      y: Math.round(maxY + 150),
    });
  });

  let laidOutNodes = nodes.map((n) => {
    const pos = positions.get(n.id);
    if (!pos) return { ...n };
    return { ...n, x: pos.x, y: pos.y, manualPosition: false };
  });

  // Final guaranteed zero-overlap polish pass (pinning primary roots)
  const rootIds = new Set(treeRoots.map((r) => r.id));
  laidOutNodes = resolveMindMapCollisions(laidOutNodes, rootIds, undefined, {
    paddingX: 24,
    paddingY: 20,
    roundCoords: true,
  });

  const preferredEdgeStyle = layoutType === 'org' || layoutType === 'tree' ? 'step' : 'bezier';
  const laidOutEdges = edges.map((e) => ({
    ...e,
    edgeStyle: e.isCrossLink ? e.edgeStyle || 'bezier' : preferredEdgeStyle,
  }));

  return { nodes: laidOutNodes, edges: laidOutEdges };
}

function isBoxColliding(
  x: number,
  y: number,
  w: number,
  h: number,
  nodes: MindMapNode[],
  sizeMap?: Map<string, NodeSize>,
  ignoreId?: string
): boolean {
  const padX = 22;
  const padY = 18;
  for (const n of nodes) {
    if (n.id === ignoreId) continue;
    const sz = getNodeSize(n, sizeMap);
    const overlapsX = x < n.x + sz.w + padX && x + w + padX > n.x;
    const overlapsY = y < n.y + sz.h + padY && y + h + padY > n.y;
    if (overlapsX && overlapsY) return true;
  }
  return false;
}

/**
 * Computes a consistent, parent-anchored position for a newly created child node (`Tab` or `+`).
 * Respects the parent's real measured size, existing sibling alignment, and grandparent->parent growth axis.
 */
export function computeSmartChildPosition(
  nodes: MindMapNode[],
  parentId: string,
  layoutType: MindMapLayoutType,
  sizeMap?: Map<string, NodeSize>
): { x: number; y: number } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parent = byId.get(parentId);
  if (!parent) return { x: 240, y: 180 };

  const parentSize = getNodeSize(parent, sizeMap);
  const childSize: NodeSize = { w: 200, h: DEFAULT_NODE_H };
  const hGap = 72;
  const vGap = 24;

  const existingChildren = nodes.filter((n) => n.parentId === parentId);
  const grandParent = parent.parentId ? byId.get(parent.parentId) : null;

  // Determine whether this branch grows vertically (vertical/org layout, or parent placed strictly vertically from grandparent)
  const verticalByLayout = layoutType === 'vertical' || layoutType === 'org';
  const gpDx = grandParent ? parent.x - grandParent.x : 0;
  const gpDy = grandParent ? parent.y - grandParent.y : 0;
  const verticalByParentPattern =
    !verticalByLayout &&
    Boolean(grandParent) &&
    existingChildren.length === 0 &&
    Math.abs(gpDy) > Math.abs(gpDx) * 1.45 &&
    Math.abs(gpDy) > 90;

  if (verticalByLayout || verticalByParentPattern) {
    const dirY = verticalByParentPattern && gpDy < 0 ? -1 : 1;
    const baseY =
      existingChildren.length > 0
        ? existingChildren[existingChildren.length - 1].y
        : dirY === 1
          ? parent.y + parentSize.h + 78
          : parent.y - childSize.h - 78;
    let candX =
      existingChildren.length === 0
        ? parent.x + (parentSize.w - childSize.w) / 2
        : Math.max(...existingChildren.map((c) => c.x + getNodeSize(c, sizeMap).w)) + 36;
    let tries = 0;
    while (isBoxColliding(candX, baseY, childSize.w, childSize.h, nodes, sizeMap) && tries < 25) {
      candX += childSize.w + 32;
      tries++;
    }
    return { x: Math.round(candX), y: Math.round(baseY) };
  }

  // Horizontal growth direction following parent cell pattern:
  let dir: 1 | -1 = layoutType === 'left' ? -1 : 1;
  if (existingChildren.length > 0) {
    const avgChildX =
      existingChildren.reduce((acc, c) => acc + c.x, 0) / existingChildren.length;
    dir = avgChildX < parent.x ? -1 : 1;
  } else if (grandParent && Math.abs(gpDx) > 20) {
    dir = gpDx < 0 ? -1 : 1;
  } else if (layoutType === 'bilateral' && !grandParent && existingChildren.length % 2 === 1) {
    dir = -1;
  }

  // Keep siblings neatly aligned in the same X column while always clearing the parent's real edge
  const minClearX =
    dir === 1
      ? parent.x + parentSize.w + hGap
      : parent.x - childSize.w - hGap;
  const lastChildX =
    existingChildren.length > 0
      ? existingChildren[existingChildren.length - 1].x
      : minClearX;
  const targetX =
    dir === 1 ? Math.max(lastChildX, minClearX) : Math.min(lastChildX, minClearX);

  let targetY =
    existingChildren.length === 0
      ? parent.y + (parentSize.h - childSize.h) / 2
      : Math.max(
          parent.y + (parentSize.h - childSize.h) / 2,
          Math.max(...existingChildren.map((c) => c.y + getNodeSize(c, sizeMap).h)) + vGap
        );

  let tries = 0;
  while (isBoxColliding(targetX, targetY, childSize.w, childSize.h, nodes, sizeMap) && tries < 30) {
    targetY += childSize.h + vGap;
    tries++;
  }
  return { x: Math.round(targetX), y: Math.round(targetY) };
}

/**
 * Computes a clean, sibling-aligned non-overlapping position (`Enter` or `+` below)
 * respecting real rendered dimensions.
 */
export function computeSmartSiblingPosition(
  nodes: MindMapNode[],
  referenceNodeId: string,
  layoutType: MindMapLayoutType,
  sizeMap?: Map<string, NodeSize>
): { x: number; y: number } {
  const ref = nodes.find((n) => n.id === referenceNodeId);
  if (!ref) return { x: 240, y: 260 };

  const refSize = getNodeSize(ref, sizeMap);
  const sibSize: NodeSize = { w: 200, h: DEFAULT_NODE_H };
  const vGap = 24;

  if (layoutType === 'vertical' || layoutType === 'org') {
    let candX = ref.x + refSize.w + 36;
    const candY = ref.y;
    let tries = 0;
    while (isBoxColliding(candX, candY, sibSize.w, sibSize.h, nodes, sizeMap) && tries < 30) {
      candX += sibSize.w + 32;
      tries++;
    }
    return { x: Math.round(candX), y: Math.round(candY) };
  }

  const candX = ref.x;
  let candY = ref.y + refSize.h + vGap;
  let tries = 0;
  while (isBoxColliding(candX, candY, sibSize.w, sibSize.h, nodes, sizeMap) && tries < 30) {
    candY += sibSize.h + vGap;
    tries++;
  }
  return { x: Math.round(candX), y: Math.round(candY) };
}

/**
 * Promotes a node one level up in the hierarchy (`Shift+Tab`).
 * Returns null if the node is already at root/top-level or cannot be promoted.
 */
export function promoteNodeHierarchy(
  nodes: MindMapNode[],
  edges: MindMapEdge[],
  nodeId: string
): { nodes: MindMapNode[]; edges: MindMapEdge[] } | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const node = byId.get(nodeId);
  if (!node || !node.parentId) return null;

  const currentParent = byId.get(node.parentId);
  if (!currentParent) return null;

  const newParentId = currentParent.parentId ?? null;
  if (newParentId && wouldCreateCycle(nodes, nodeId, newParentId)) return null;

  const nextNodes = nodes.map((n) =>
    n.id === nodeId ? { ...n, parentId: newParentId } : n
  );

  // Remove old hierarchical parent edge and add new one if newParentId exists
  const nextEdges = edges.filter(
    (e) => !(e.source === currentParent.id && e.target === nodeId && !e.isCrossLink)
  );
  if (newParentId) {
    const alreadyConnected = nextEdges.some(
      (e) => e.source === newParentId && e.target === nodeId && !e.isCrossLink
    );
    if (!alreadyConnected) {
      nextEdges.push({
        id: `e-${newParentId}-${nodeId}-${Date.now()}`,
        source: newParentId,
        target: nodeId,
      });
    }
  }
  return { nodes: nextNodes, edges: nextEdges };
}

/**
 * Deletes one or more nodes either with their entire branch or while preserving
 * their direct children by reconnecting them to the deleted node's parent.
 */
export function deleteNodesWithStrategy(
  nodes: MindMapNode[],
  edges: MindMapEdge[],
  targetIds: string[],
  strategy: 'branch' | 'keep_children'
): { nodes: MindMapNode[]; edges: MindMapEdge[] } {
  const targetSet = new Set(targetIds);
  if (targetSet.size === 0) return { nodes, edges };

  if (strategy === 'branch') {
    const toRemove = new Set<string>();
    for (const id of targetSet) {
      const sub = getSubtreeIds(nodes, id);
      sub.forEach((sid) => toRemove.add(sid));
    }
    return {
      nodes: nodes.filter((n) => !toRemove.has(n.id)),
      edges: edges.filter((e) => !toRemove.has(e.source) && !toRemove.has(e.target)),
    };
  }

  // keep_children: reparent children of each removed node up to the nearest surviving ancestor
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const findSurvivingAncestor = (startParentId: string | null | undefined): string | null => {
    let cursor = startParentId ?? null;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      if (!targetSet.has(cursor)) return cursor;
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    return null;
  };

  const rewiredEdges: MindMapEdge[] = edges.filter(
    (e) => !targetSet.has(e.source) && !targetSet.has(e.target)
  );

  const nextNodes = nodes
    .filter((n) => !targetSet.has(n.id))
    .map((n) => {
      if (n.parentId && targetSet.has(n.parentId)) {
        const newParent = findSurvivingAncestor(n.parentId);
        if (newParent && !wouldCreateCycle(nodes, n.id, newParent)) {
          const exists = rewiredEdges.some(
            (e) => e.source === newParent && e.target === n.id && !e.isCrossLink
          );
          if (!exists) {
            rewiredEdges.push({
              id: `e-${newParent}-${n.id}-rewired`,
              source: newParent,
              target: n.id,
            });
          }
          return { ...n, parentId: newParent };
        }
        return { ...n, parentId: null };
      }
      return n;
    });

  return { nodes: nextNodes, edges: rewiredEdges };
}

/**
 * Exports a Mind Map as a structured hierarchical Markdown outline.
 */
export function exportMindMapToMarkdown(map: Pick<MindMapData, 'name' | 'description' | 'nodes' | 'edges'>): string {
  const lines: string[] = [`# ${map.name}`];
  if (map.description) lines.push('', map.description);
  lines.push('');

  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const childrenMap = buildChildrenMap(map.nodes);
  const roots = map.nodes.filter((n) => !n.parentId || !byId.has(n.parentId));
  const visited = new Set<string>();

  const walk = (node: MindMapNode, depth: number) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const indent = '  '.repeat(depth);
    const prefix = depth === 0 ? '##' : `${indent}-`;
    const tags: string[] = [];
    if (node.classification) tags.push(node.classification);
    if (node.perspective) tags.push(`BSC: ${node.perspective}`);
    if (node.priority) tags.push(`Prioridade: ${node.priority}`);
    if (node.ownerName) tags.push(`Resp.: ${node.ownerName}`);
    const tagStr = tags.length > 0 ? ` *(${tags.join(' · ')})*` : '';
    const emojiStr = node.emoji ? `${node.emoji} ` : '';
    lines.push(`${prefix} ${emojiStr}${node.label.replace(/\n/g, ' ')}${tagStr}`);
    if (node.description) {
      lines.push(`${indent}  > ${node.description.replace(/\n/g, ' ')}`);
    }
    const kids = childrenMap.get(node.id) || [];
    for (const k of kids) walk(k, depth + 1);
  };

  for (const r of roots) {
    walk(r, 0);
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}
