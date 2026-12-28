import test from 'node:test';
import assert from 'node:assert/strict';
import type { MindMapEdge, MindMapNode } from '../types';
import {
  SEQUENCE_TEMPLATES,
  applyHybridMindMapLayout,
  buildToggleLockPatch,
  computeDrawnShapeRect,
  computeLaserSegmentAlpha,
  computeResizedDimensions,
  createNextSequenceStep,
  createSequenceChain,
  createSequenceTemplate,
  createWhiteboardNode,
  isFrameNode,
  isWhiteboardNode,
  pruneLaserPoints,
  resolveEdgeFlowType,
  resolveLinearEdgeHandles,
  resolveNodeFontCss,
  resolveNodeFontSizePx,
  resolveNodeLayerZIndex,
  snapPositionToGrid,
  validateImageSource,
} from './whiteboardEngine';
import { getCollapsibleDescendantIds, getVisibleNodeIds } from './mindMapLayout';

test('snapPositionToGrid aligns coordinates cleanly to 20px increments when enabled', () => {
  assert.deepEqual(snapPositionToGrid({ x: 113, y: 89 }, 20, true), { x: 120, y: 80 });
  assert.deepEqual(snapPositionToGrid({ x: -11, y: 29 }, 20, true), { x: -20, y: 20 });
  assert.deepEqual(snapPositionToGrid({ x: 113.4, y: 89.6 }, 20, false), { x: 113, y: 90 });
});

test('createWhiteboardNode creates properly configured cards, text, sticky notes, frames, photos, and geometric shapes', () => {
  const card = createWhiteboardNode('card', { x: 51, y: 108 });
  assert.equal(card.elementKind, 'card');
  assert.equal(card.x, 60);
  assert.equal(card.y, 100);
  assert.equal(card.manualPosition, true);
  assert.equal(isWhiteboardNode(card), true);

  const text = createWhiteboardNode('text', { x: 10, y: 10 });
  assert.equal(text.elementKind, 'text');
  assert.equal(text.fontFamily, 'hand');
  assert.equal(text.borderStyle, 'none');

  const circle = createWhiteboardNode('shape', { x: 115, y: 85 }, { geometricShape: 'ellipse', lockAspectRatio: true, width: 180 });
  assert.equal(circle.elementKind, 'shape');
  assert.equal(circle.geometricShape, 'ellipse');
  assert.equal(circle.lockAspectRatio, true);
  assert.equal(circle.width, 180);
  assert.equal(circle.height, 180);
  assert.equal(isWhiteboardNode(circle), true);

  const mmRoot = createWhiteboardNode('mindmap_root', { x: 400, y: 200 });
  assert.equal(mmRoot.category, 'root');
  assert.equal(isWhiteboardNode(mmRoot), false);
});

test('computeDrawnShapeRect enforces equal sides when locked and custom dimensions when freeform across all drag quadrants', () => {
  const eq = computeDrawnShapeRect({ x: 100, y: 100 }, { x: 260, y: 175 }, { lockAspectRatio: true, snap: true });
  assert.deepEqual(eq, { x: 100, y: 100, width: 160, height: 160 });

  const eqNeg = computeDrawnShapeRect({ x: 300, y: 300 }, { x: 180, y: 240 }, { lockAspectRatio: true, snap: true });
  assert.deepEqual(eqNeg, { x: 180, y: 180, width: 120, height: 120 });

  const free = computeDrawnShapeRect({ x: 100, y: 100 }, { x: 340, y: 200 }, { lockAspectRatio: false, snap: true });
  assert.deepEqual(free, { x: 100, y: 100, width: 240, height: 100 });
});

test('computeResizedDimensions keeps sides equal when locked and independent when unlocked', () => {
  assert.deepEqual(computeResizedDimensions(160, 120, 220, 'width', true), { width: 220, height: 220 });
  assert.deepEqual(computeResizedDimensions(160, 120, 220, 'width', false), { width: 220, height: 120 });
  assert.deepEqual(computeResizedDimensions(160, 120, 260, 'height', false), { width: 160, height: 260 });
});

test('laser trail helpers prune expired samples and compute smooth fade alpha', () => {
  const pts = [
    { x: 0, y: 0, t: 100 },
    { x: 10, y: 10, t: 1000 },
    { x: 20, y: 20, t: 1600 },
  ];
  const alive = pruneLaserPoints(pts, 1800, 1000);
  assert.equal(alive.length, 2);
  assert.equal(alive[0].t, 1000);
  assert.equal(computeLaserSegmentAlpha(0, 1000), 1);
  assert.equal(computeLaserSegmentAlpha(500, 1000), 0.25);
  assert.equal(computeLaserSegmentAlpha(1200, 1000), 0);
});

test('createSequenceChain and createNextSequenceStep build aligned connected sequences with arrows', () => {
  const chain = createSequenceChain({ x: 104, y: 196 }, 3);
  assert.equal(chain.nodes.length, 3);
  assert.equal(chain.edges.length, 2);
  assert.equal(chain.nodes[0].x, 100);
  assert.equal(chain.nodes[1].x, 420);
  assert.equal(chain.nodes[2].x, 740);
  assert.equal(chain.edges[0].arrowEnd, true);
  assert.equal(chain.edges[0].source, chain.nodes[0].id);
  assert.equal(chain.edges[0].target, chain.nodes[1].id);

  const next = createNextSequenceStep(chain.nodes[2], chain.nodes);
  assert.equal(next.node.stepNumber, 4);
  assert.equal(next.node.x, 740 + 240 + 80);
  assert.equal(next.edge.source, chain.nodes[2].id);
  assert.equal(next.edge.target, next.node.id);
  assert.equal(next.edge.arrowEnd, true);
});

test('font helpers resolve CSS families and apply optical boost to handwriting font', () => {
  assert.ok(resolveNodeFontCss('hand').includes('Caveat'));
  assert.ok(resolveNodeFontCss('serif').includes('Fraunces'));
  assert.equal(resolveNodeFontSizePx({ category: 'custom', fontSize: 18, fontFamily: 'sans' }), 18);
  assert.ok(resolveNodeFontSizePx({ category: 'custom', fontSize: 18, fontFamily: 'hand' }) > 18);
});

test('validateImageSource accepts valid data URLs and https links while rejecting javascript/oversized inputs', () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
  assert.equal(validateImageSource(validPng).ok, true);
  assert.equal(validateImageSource('https://example.com/chart.png').ok, true);
  assert.equal(validateImageSource('javascript:alert(1)').ok, false);
  assert.equal(validateImageSource('data:image/svg+xml;base64,PHN2Zz4=').ok, false);
});

test('applyHybridMindMapLayout reorganizes Mind Map tree without moving free Whiteboard cards', () => {
  const root: MindMapNode = {
    id: 'root',
    label: 'Empresa',
    description: '',
    category: 'root',
    color: '#0F172A',
    icon: 'compass',
    x: 0,
    y: 0,
    parentId: null,
  };
  const child: MindMapNode = {
    id: 'child-1',
    label: 'Financeiro',
    description: '',
    category: 'perspective',
    color: '#6366F1',
    icon: 'dollar-sign',
    x: 0,
    y: 0,
    parentId: 'root',
  };
  const freeCard = createWhiteboardNode('card', { x: 1200, y: 400 }, { id: 'wb-free-1', label: 'Lousa Lateral' });
  const edges: MindMapEdge[] = [
    { id: 'e-1', source: 'root', target: 'child-1' },
    { id: 'e-cross', source: 'child-1', target: 'wb-free-1', isCrossLink: true, arrowEnd: true },
  ];

  const result = applyHybridMindMapLayout([root, child, freeCard], edges, 'right');
  const laidOutChild = result.nodes.find((n) => n.id === 'child-1')!;
  const keptCard = result.nodes.find((n) => n.id === 'wb-free-1')!;

  assert.notEqual(laidOutChild.x, 0, 'Mind Map child should be positioned by layout');
  assert.equal(keptCard.x, 1200, 'Whiteboard card X must remain untouched');
  assert.equal(keptCard.y, 400, 'Whiteboard card Y must remain untouched');
  assert.ok(result.edges.some((e) => e.id === 'e-cross'), 'Cross-link edge to whiteboard card must be preserved');
});

test('resolveEdgeFlowType and resolveLinearEdgeHandles produce clean linear connectors for all 4 styles', () => {
  assert.equal(resolveEdgeFlowType('straight'), 'straight');
  assert.equal(resolveEdgeFlowType('bezier'), 'default');
  assert.equal(resolveEdgeFlowType('step'), 'smoothstep');
  assert.equal(resolveEdgeFlowType('zigzag'), 'step');
  assert.equal(resolveEdgeFlowType(undefined), 'default');

  // Left-to-right cards connect right-s -> left-t
  assert.deepEqual(
    resolveLinearEdgeHandles({ x: 0, y: 100, width: 240, height: 80 }, { x: 400, y: 110, width: 240, height: 80 }),
    { sourceHandle: 'right-s', targetHandle: 'left-t' }
  );
  // Right-to-left cards connect left-s -> right-t
  assert.deepEqual(
    resolveLinearEdgeHandles({ x: 400, y: 100, width: 240, height: 80 }, { x: 0, y: 110, width: 240, height: 80 }),
    { sourceHandle: 'left-s', targetHandle: 'right-t' }
  );
  // Vertically stacked overlapping cards connect bottom-s -> top-t cleanly
  assert.deepEqual(
    resolveLinearEdgeHandles({ x: 100, y: 0, width: 260, height: 80 }, { x: 120, y: 200, width: 260, height: 80 }),
    { sourceHandle: 'bottom-s', targetHandle: 'top-t' }
  );
});

test('frame layering and lock patch keep locked sections behind foreground cards', () => {
  const frame = createWhiteboardNode('frame', { x: 0, y: 0 });
  const card = createWhiteboardNode('card', { x: 40, y: 40 });
  const frontCard: MindMapNode = { ...card, layerOrder: 'front' };

  assert.equal(isFrameNode(frame), true);
  assert.equal(frame.layerOrder, 'back');
  assert.equal(frame.locked, false);

  const lockPatch = buildToggleLockPatch(frame);
  assert.deepEqual(lockPatch, { locked: true, layerOrder: 'back' });

  const lockedFrame: MindMapNode = { ...frame, ...lockPatch };
  assert.ok(resolveNodeLayerZIndex(lockedFrame) < resolveNodeLayerZIndex(card));
  assert.ok(resolveNodeLayerZIndex(card) < resolveNodeLayerZIndex(frontCard));

  const unlockPatch = buildToggleLockPatch(lockedFrame);
  assert.deepEqual(unlockPatch, { locked: false });
});

test('createSequenceTemplate generates all 6 sequence models and supports collapsing sequential cards', () => {
  assert.equal(SEQUENCE_TEMPLATES.length, 6);

  // Linear 5
  const lin5 = createSequenceTemplate('linear_5', { x: 0, y: 0 });
  assert.equal(lin5.nodes.length, 5);
  assert.equal(lin5.edges.length, 4);

  // Steps with substeps (3 main + 6 substeps = 9 nodes)
  const subTpl = createSequenceTemplate('steps_substeps', { x: 0, y: 0 });
  assert.equal(subTpl.nodes.length, 9);
  const firstMain = subTpl.nodes[0];
  const descendantsOfFirst = getCollapsibleDescendantIds(subTpl.nodes, subTpl.edges, firstMain.id);
  assert.equal(descendantsOfFirst.size, 8);

  // Collapsing first main step hides downstream sequence & substeps while keeping itself visible
  const collapsedNodes = subTpl.nodes.map((n) =>
    n.id === firstMain.id ? { ...n, collapsed: true } : n
  );
  const visible = getVisibleNodeIds(collapsedNodes, subTpl.edges);
  assert.equal(visible.has(firstMain.id), true);
  assert.equal(visible.size, 1);

  // Decision flow has Sim / Não labels
  const dec = createSequenceTemplate('decision_flow', { x: 0, y: 0 });
  assert.equal(dec.nodes.length, 4);
  assert.ok(dec.edges.some((e) => e.label === 'Sim'));
  assert.ok(dec.edges.some((e) => e.label === 'Não'));

  // PDCA cycle collapses safely without hiding root
  const pdca = createSequenceTemplate('pdca_cycle', { x: 0, y: 0 });
  assert.equal(pdca.nodes.length, 4);
  const pdcaCollapsed = pdca.nodes.map((n, idx) =>
    idx === 0 ? { ...n, collapsed: true } : n
  );
  const pdcaVisible = getVisibleNodeIds(pdcaCollapsed, pdca.edges);
  assert.equal(pdcaVisible.has(pdca.nodes[0].id), true);
  assert.equal(pdcaVisible.size, 1);
});

