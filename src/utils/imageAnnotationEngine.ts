import type {
  ImageAnnotationItem,
  ImageNodeData,
  ImagePinAnnotation,
  ImageStrokeAnnotation,
  ImageTextAnnotation,
  MindMapNode,
} from '../types';

export const IMAGE_ANNOTATION_COLORS = [
  '#F0D078', // Champagne gold
  '#EF4444', // Crimson red
  '#06B6D4', // Cyan
  '#10B981', // Emerald
  '#FFFFFF', // White
  '#0F172A', // Deep obsidian
] as const;

export function clampPct(value: number, min = 0, max = 1): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function createDefaultImageData(
  refCode = 'IMG-1',
  originalImageUrl?: string
): ImageNodeData {
  return {
    refCode: refCode.trim() || 'IMG-1',
    sourceNote: '',
    ...(originalImageUrl ? { originalImageUrl } : {}),
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    brightness: 100,
    contrast: 100,
    objectFit: 'contain',
    lockedAsBackground: false,
    showAnnotations: true,
    annotations: [],
  };
}

export function ensureImageData(
  node: Pick<MindMapNode, 'imageData' | 'imageUrl'>,
  fallbackRefCode = 'IMG-1'
): ImageNodeData {
  const existing = node.imageData;
  if (!existing) {
    return createDefaultImageData(fallbackRefCode, node.imageUrl);
  }
  return {
    refCode: existing.refCode?.trim() || fallbackRefCode,
    sourceNote: existing.sourceNote || '',
    originalImageUrl: existing.originalImageUrl || node.imageUrl,
    rotation: existing.rotation ?? 0,
    flipX: Boolean(existing.flipX),
    flipY: Boolean(existing.flipY),
    opacity: typeof existing.opacity === 'number' ? clampPct(existing.opacity, 0.15, 1) : 1,
    brightness:
      typeof existing.brightness === 'number'
        ? Math.max(50, Math.min(160, Math.round(existing.brightness)))
        : 100,
    contrast:
      typeof existing.contrast === 'number'
        ? Math.max(50, Math.min(160, Math.round(existing.contrast)))
        : 100,
    objectFit: existing.objectFit === 'cover' ? 'cover' : 'contain',
    lockedAsBackground: Boolean(existing.lockedAsBackground),
    showAnnotations: existing.showAnnotations !== false,
    annotations: Array.isArray(existing.annotations) ? existing.annotations : [],
  };
}

export function nextImageRefCode(
  nodes: Pick<MindMapNode, 'elementKind' | 'imageData'>[]
): string {
  const used = new Set<number>();
  for (const n of nodes) {
    const code = n.imageData?.refCode;
    if (!code) continue;
    const match = /^IMG-(\d+)$/i.exec(code.trim());
    if (match) {
      used.add(Number(match[1]));
    }
  }
  let idx = 1;
  while (used.has(idx)) idx += 1;
  return `IMG-${idx}`;
}

export function nextPinNumber(annotations: ImageAnnotationItem[]): number {
  let maxNum = 0;
  for (const item of annotations) {
    if (item.kind === 'pin' && item.number > maxNum) {
      maxNum = item.number;
    }
  }
  return maxNum + 1;
}

export function rotateImageData(
  data: ImageNodeData,
  delta: 90 | -90 = 90
): ImageNodeData {
  const current = data.rotation ?? 0;
  const next = (((current + delta) % 360) + 360) % 360;
  const normalized = (next === 90 || next === 180 || next === 270 ? next : 0) as
    | 0
    | 90
    | 180
    | 270;
  return {
    ...data,
    rotation: normalized,
  };
}

export function resetImageAdjustments(data: ImageNodeData): ImageNodeData {
  return {
    ...data,
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    brightness: 100,
    contrast: 100,
    objectFit: 'contain',
  };
}

export function buildImageCssFilter(data?: ImageNodeData): string {
  const brightness = data?.brightness ?? 100;
  const contrast = data?.contrast ?? 100;
  const parts: string[] = [];
  if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
  if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function buildImageCssTransform(data?: ImageNodeData): string {
  const rot = data?.rotation ?? 0;
  const scaleX = data?.flipX ? -1 : 1;
  const scaleY = data?.flipY ? -1 : 1;
  const parts: string[] = [];
  if (rot !== 0) parts.push(`rotate(${rot}deg)`);
  if (scaleX !== 1 || scaleY !== 1) parts.push(`scale(${scaleX}, ${scaleY})`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function simplifyStrokePoints(
  points: { xPct: number; yPct: number }[],
  minDist = 0.004
): { xPct: number; yPct: number }[] {
  if (points.length <= 2) {
    return points.map((p) => ({ xPct: clampPct(p.xPct), yPct: clampPct(p.yPct) }));
  }
  const out: { xPct: number; yPct: number }[] = [
    { xPct: clampPct(points[0].xPct), yPct: clampPct(points[0].yPct) },
  ];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1];
    const curr = { xPct: clampPct(points[i].xPct), yPct: clampPct(points[i].yPct) };
    const dist = Math.hypot(curr.xPct - prev.xPct, curr.yPct - prev.yPct);
    if (dist >= minDist) {
      out.push(curr);
    }
  }
  const last = points[points.length - 1];
  out.push({ xPct: clampPct(last.xPct), yPct: clampPct(last.yPct) });
  return out;
}

export function addTextAnnotation(
  data: ImageNodeData,
  input: {
    id?: string;
    xPct: number;
    yPct: number;
    text?: string;
    color?: string;
    bgColor?: string;
    fontSize?: number;
    bold?: boolean;
  }
): { nextData: ImageNodeData; created: ImageTextAnnotation } {
  const created: ImageTextAnnotation = {
    id: input.id || `ann-txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: 'text',
    xPct: clampPct(input.xPct, 0.03, 0.92),
    yPct: clampPct(input.yPct, 0.04, 0.92),
    text: input.text ?? 'Anotação',
    color: input.color || '#FFFFFF',
    bgColor: input.bgColor ?? 'rgba(13, 13, 17, 0.82)',
    fontSize: input.fontSize ?? 13,
    bold: input.bold !== false,
  };
  return {
    nextData: {
      ...data,
      showAnnotations: true,
      annotations: [...(data.annotations || []), created],
    },
    created,
  };
}

export function addPinAnnotation(
  data: ImageNodeData,
  input: {
    id?: string;
    xPct: number;
    yPct: number;
    label?: string;
    color?: string;
  }
): { nextData: ImageNodeData; created: ImagePinAnnotation } {
  const num = nextPinNumber(data.annotations || []);
  const created: ImagePinAnnotation = {
    id: input.id || `ann-pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: 'pin',
    xPct: clampPct(input.xPct, 0.03, 0.97),
    yPct: clampPct(input.yPct, 0.03, 0.97),
    number: num,
    label: input.label ?? `Ponto #${num}`,
    color: input.color || '#C99D2E',
  };
  return {
    nextData: {
      ...data,
      showAnnotations: true,
      annotations: [...(data.annotations || []), created],
    },
    created,
  };
}

export function addStrokeAnnotation(
  data: ImageNodeData,
  input: {
    id?: string;
    points: { xPct: number; yPct: number }[];
    color?: string;
    width?: number;
    highlighter?: boolean;
  }
): { nextData: ImageNodeData; created: ImageStrokeAnnotation | null } {
  const simplified = simplifyStrokePoints(input.points);
  if (simplified.length < 2) {
    return { nextData: data, created: null };
  }
  const created: ImageStrokeAnnotation = {
    id: input.id || `ann-str-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: 'stroke',
    points: simplified,
    color: input.color || '#F0D078',
    width: input.width ?? (input.highlighter ? 14 : 3.5),
    highlighter: Boolean(input.highlighter),
  };
  return {
    nextData: {
      ...data,
      showAnnotations: true,
      annotations: [...(data.annotations || []), created],
    },
    created,
  };
}

export function updateAnnotation(
  data: ImageNodeData,
  annotationId: string,
  patch: Partial<ImageTextAnnotation> & Partial<ImagePinAnnotation>
): ImageNodeData {
  return {
    ...data,
    annotations: (data.annotations || []).map((item) => {
      if (item.id !== annotationId) return item;
      if (item.kind === 'text') {
        return {
          ...item,
          ...(patch.text !== undefined ? { text: patch.text } : {}),
          ...(patch.xPct !== undefined ? { xPct: clampPct(patch.xPct, 0.02, 0.95) } : {}),
          ...(patch.yPct !== undefined ? { yPct: clampPct(patch.yPct, 0.02, 0.95) } : {}),
          ...(patch.color !== undefined ? { color: patch.color } : {}),
          ...(patch.bgColor !== undefined ? { bgColor: patch.bgColor } : {}),
          ...(patch.fontSize !== undefined ? { fontSize: patch.fontSize } : {}),
          ...(patch.bold !== undefined ? { bold: patch.bold } : {}),
        };
      }
      if (item.kind === 'pin') {
        return {
          ...item,
          ...(patch.label !== undefined ? { label: patch.label } : {}),
          ...(patch.xPct !== undefined ? { xPct: clampPct(patch.xPct, 0.02, 0.98) } : {}),
          ...(patch.yPct !== undefined ? { yPct: clampPct(patch.yPct, 0.02, 0.98) } : {}),
          ...(patch.color !== undefined ? { color: patch.color } : {}),
        };
      }
      return item;
    }),
  };
}

export function removeAnnotation(
  data: ImageNodeData,
  annotationId: string
): ImageNodeData {
  return {
    ...data,
    annotations: (data.annotations || []).filter((item) => item.id !== annotationId),
  };
}

export function undoLastAnnotation(data: ImageNodeData): ImageNodeData {
  if (!data.annotations || data.annotations.length === 0) return data;
  return {
    ...data,
    annotations: data.annotations.slice(0, -1),
  };
}

export interface NormalizedCropRect {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export function normalizeCropRect(
  start: { xPct: number; yPct: number },
  end: { xPct: number; yPct: number },
  minSize = 0.08
): NormalizedCropRect {
  const x1 = clampPct(start.xPct);
  const y1 = clampPct(start.yPct);
  const x2 = clampPct(end.xPct);
  const y2 = clampPct(end.yPct);
  let xPct = Math.min(x1, x2);
  let yPct = Math.min(y1, y2);
  let wPct = Math.max(minSize, Math.abs(x2 - x1));
  let hPct = Math.max(minSize, Math.abs(y2 - y1));
  if (xPct + wPct > 1) xPct = Math.max(0, 1 - wPct);
  if (yPct + hPct > 1) yPct = Math.max(0, 1 - hPct);
  return {
    xPct: Number(xPct.toFixed(4)),
    yPct: Number(yPct.toFixed(4)),
    wPct: Number(Math.min(1, wPct).toFixed(4)),
    hPct: Number(Math.min(1, hPct).toFixed(4)),
  };
}

export interface ResolvedImageRef {
  id: string;
  refCode: string;
  label: string;
}

export function resolveNodeImageReferences(
  node: Pick<MindMapNode, 'referencedImageIds'>,
  allNodes: Pick<MindMapNode, 'id' | 'elementKind' | 'label' | 'imageData'>[]
): ResolvedImageRef[] {
  const ids = node.referencedImageIds;
  if (!ids || ids.length === 0) return [];
  const byId = new Map(allNodes.map((n) => [n.id, n]));
  const result: ResolvedImageRef[] = [];
  for (const id of ids) {
    const img = byId.get(id);
    if (!img) continue;
    result.push({
      id: img.id,
      refCode: img.imageData?.refCode || 'IMG',
      label: img.label || 'Imagem',
    });
  }
  return result;
}

export function buildImageReferenceCardDraft(
  imageNode: Pick<MindMapNode, 'id' | 'label' | 'imageData'>,
  pin?: Pick<ImagePinAnnotation, 'number' | 'label'>
): {
  label: string;
  description: string;
  referencedImageIds: string[];
  edgeLabel: string;
} {
  const refCode = imageNode.imageData?.refCode || 'IMG-1';
  if (pin) {
    return {
      label: `${refCode} · Ponto #${pin.number}`,
      description: pin.label || `Análise referenciada de ${imageNode.label}`,
      referencedImageIds: [imageNode.id],
      edgeLabel: `Ref #${pin.number}`,
    };
  }
  return {
    label: `Análise · ${refCode}`,
    description: `Referência à imagem "${imageNode.label}"`,
    referencedImageIds: [imageNode.id],
    edgeLabel: `Ref ${refCode}`,
  };
}
