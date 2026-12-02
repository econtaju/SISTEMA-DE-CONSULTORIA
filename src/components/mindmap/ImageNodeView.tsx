import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Highlighter,
  ImagePlus,
  Link2,
  Lock,
  MapPin,
  MoreHorizontal,
  Pen,
  RotateCw,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import type { ImageNodeData, ImagePinAnnotation, MindMapNode } from '../../types';
import {
  IMAGE_ANNOTATION_COLORS,
  addPinAnnotation,
  addStrokeAnnotation,
  addTextAnnotation,
  buildImageCssFilter,
  buildImageCssTransform,
  clampPct,
  ensureImageData,
  normalizeCropRect,
  removeAnnotation,
  rotateImageData,
  undoLastAnnotation,
  updateAnnotation,
  type NormalizedCropRect,
} from '../../utils/imageAnnotationEngine';
import { cropImageDataUrl, processImageFileForCanvas } from '../../utils/imageUploadHelper';

type ActiveImageTool = 'none' | 'text' | 'pen' | 'highlighter' | 'pin' | 'crop';

interface ImageNodeViewProps {
  node: MindMapNode;
  selected: boolean;
  onUpdateNode: (id: string, patch: Partial<MindMapNode>) => void;
  onCreateReferenceCard: (imageNodeId: string, pin?: ImagePinAnnotation) => void;
  onOpenInspector: (id: string) => void;
}

export const ImageNodeView: React.FC<ImageNodeViewProps> = ({
  node,
  selected,
  onUpdateNode,
  onCreateReferenceCard,
  onOpenInspector,
}) => {
  const imageData: ImageNodeData = useMemo(() => ensureImageData(node), [node]);
  const [tool, setTool] = useState<ActiveImageTool>('none');
  const [activeColor, setActiveColor] = useState<string>('#F0D078');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.label);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [liveStroke, setLiveStroke] = useState<{ xPct: number; yPct: number }[] | null>(null);
  const [cropRect, setCropRect] = useState<NormalizedCropRect | null>(null);
  const [cropError, setCropError] = useState<string | null>(null);
  const [imgBroken, setImgBroken] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draggingAnnRef = useRef<{ id: string } | null>(null);
  const cropStartRef = useRef<{ xPct: number; yPct: number } | null>(null);
  const liveStrokeRef = useRef<{ xPct: number; yPct: number }[] | null>(null);

  const locked = Boolean(imageData.lockedAsBackground);
  const showAnnotations = imageData.showAnnotations !== false;
  const annotations = imageData.annotations || [];

  const pins = useMemo(
    () =>
      annotations
        .filter((a): a is ImagePinAnnotation => a.kind === 'pin')
        .sort((a, b) => a.number - b.number),
    [annotations]
  );

  const getRelativePct = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return { xPct: 0.5, yPct: 0.5 };
    }
    return {
      xPct: clampPct((clientX - rect.left) / rect.width),
      yPct: clampPct((clientY - rect.top) / rect.height),
    };
  };

  const commitImageData = (next: ImageNodeData) => {
    onUpdateNode(node.id, { imageData: next });
  };

  const handleUploadInline = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const processed = await processImageFileForCanvas(file);
      setImgBroken(false);
      onUpdateNode(node.id, {
        imageUrl: processed.dataUrl,
        label: node.label && node.label !== 'Foto / Referência' ? node.label : processed.name,
        width: processed.width,
        height: processed.height,
        imageData: {
          ...imageData,
          originalImageUrl: processed.dataUrl,
        },
      });
    } catch (err) {
      setCropError(err instanceof Error ? err.message : 'Erro ao carregar imagem.');
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'none') return;
    e.stopPropagation();
    e.preventDefault();
    const pt = getRelativePct(e.clientX, e.clientY);

    if (tool === 'text') {
      const { nextData, created } = addTextAnnotation(imageData, {
        xPct: pt.xPct,
        yPct: pt.yPct,
        text: 'Escreva aqui',
        color: activeColor === '#0F172A' ? '#0F172A' : activeColor,
        bgColor:
          activeColor === '#0F172A'
            ? 'rgba(255, 255, 255, 0.92)'
            : 'rgba(13, 13, 17, 0.84)',
      });
      commitImageData(nextData);
      setEditingTextId(created.id);
      setTool('none');
      return;
    }

    if (tool === 'pin') {
      const { nextData, created } = addPinAnnotation(imageData, {
        xPct: pt.xPct,
        yPct: pt.yPct,
        color: activeColor === '#FFFFFF' ? '#C99D2E' : activeColor,
      });
      commitImageData(nextData);
      setActivePinId(created.id);
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Synthetic mouse events in headless browsers may not support pointer capture
      }
      liveStrokeRef.current = [pt];
      setLiveStroke([pt]);
      return;
    }

    if (tool === 'crop') {
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore capture failures on synthetic events
      }
      cropStartRef.current = pt;
      setCropError(null);
      setCropRect({ xPct: pt.xPct, yPct: pt.yPct, wPct: 0.08, hPct: 0.08 });
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingAnnRef.current) {
      e.stopPropagation();
      const pt = getRelativePct(e.clientX, e.clientY);
      commitImageData(
        updateAnnotation(imageData, draggingAnnRef.current.id, {
          xPct: pt.xPct,
          yPct: pt.yPct,
        })
      );
      return;
    }

    if (liveStrokeRef.current && (tool === 'pen' || tool === 'highlighter')) {
      e.stopPropagation();
      const pt = getRelativePct(e.clientX, e.clientY);
      const nextPts = [...liveStrokeRef.current, pt];
      liveStrokeRef.current = nextPts;
      setLiveStroke(nextPts);
      return;
    }

    if (tool === 'crop' && cropStartRef.current) {
      e.stopPropagation();
      const pt = getRelativePct(e.clientX, e.clientY);
      setCropRect(normalizeCropRect(cropStartRef.current, pt));
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingAnnRef.current) {
      e.stopPropagation();
      draggingAnnRef.current = null;
      return;
    }

    if (liveStrokeRef.current && (tool === 'pen' || tool === 'highlighter')) {
      e.stopPropagation();
      const finalPts = liveStrokeRef.current;
      liveStrokeRef.current = null;
      setLiveStroke(null);
      const { nextData } = addStrokeAnnotation(imageData, {
        points: finalPts,
        color: activeColor,
        highlighter: tool === 'highlighter',
        width: tool === 'highlighter' ? 18 : 3.5,
      });
      commitImageData(nextData);
      return;
    }

    if (tool === 'crop' && cropStartRef.current) {
      e.stopPropagation();
      const pt = getRelativePct(e.clientX, e.clientY);
      setCropRect(normalizeCropRect(cropStartRef.current, pt));
      cropStartRef.current = null;
    }
  };

  const handleApplyCrop = async () => {
    if (!node.imageUrl || !cropRect) return;
    setCropError(null);
    try {
      const cropped = await cropImageDataUrl(node.imageUrl, cropRect);
      onUpdateNode(node.id, {
        imageUrl: cropped.dataUrl,
        width: cropped.width,
        height: cropped.height,
        imageData: {
          ...imageData,
          originalImageUrl: imageData.originalImageUrl || node.imageUrl,
        },
      });
      setCropRect(null);
      setTool('none');
    } catch (err) {
      setCropError(err instanceof Error ? err.message : 'Erro ao recortar imagem.');
    }
  };

  const activeToolbarVisible = selected || tool !== 'none';

  return (
    <div
      data-image-node={node.id}
      data-image-ref={imageData.refCode}
      data-image-locked={locked ? 'true' : 'false'}
      className={`w-full h-full flex flex-col rounded-xl overflow-hidden border transition-shadow ${
        locked
          ? 'border-[#C99D2E]/35 bg-white/80 dark:bg-[#14141A]/80 shadow-sm'
          : selected
          ? 'border-[#C99D2E] bg-white dark:bg-[#14141A] shadow-xl ring-2 ring-[#C99D2E]/35'
          : 'border-slate-200 dark:border-white/12 bg-white dark:bg-[#14141A] shadow-md'
      }`}
    >
      {/* Hidden inline file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={handleUploadInline}
        className="hidden"
      />

      {/* Compact Obsidian/Gold Header Bar */}
      <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 bg-slate-50/95 dark:bg-[#0D0D11]/95 border-b border-slate-200/80 dark:border-white/10 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span
            data-testid="image-ref-badge"
            className="shrink-0 px-1.5 py-0.5 rounded bg-[#C99D2E]/15 border border-[#C99D2E]/35 text-[10px] font-mono font-bold tracking-wider text-[#9A7214] dark:text-[#F0D078]"
          >
            {imageData.refCode}
          </span>
          {locked && (
            <span
              title="Imagem travada no fundo — você pode colocar cards e setas por cima"
              className="shrink-0 text-[#C99D2E]"
            >
              <Lock className="w-3 h-3" />
            </span>
          )}
          {editingTitle ? (
            <input
              type="text"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                setEditingTitle(false);
                onUpdateNode(node.id, { label: titleDraft.trim() || node.label });
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  setEditingTitle(false);
                  onUpdateNode(node.id, { label: titleDraft.trim() || node.label });
                } else if (e.key === 'Escape') {
                  setEditingTitle(false);
                  setTitleDraft(node.label);
                }
              }}
              className="nodrag nopan min-w-0 flex-1 h-6 px-1.5 rounded bg-white dark:bg-[#181820] border border-[#C99D2E] text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onDoubleClick={(e) => {
                e.stopPropagation();
                setTitleDraft(node.label);
                setEditingTitle(true);
              }}
              title="Duplo clique para renomear a imagem"
              className="truncate text-left text-xs font-semibold text-slate-800 dark:text-slate-100 hover:text-[#C99D2E] transition-colors cursor-text"
            >
              {node.label || 'Imagem'}
            </button>
          )}
        </div>

        {/* Quick Annotation, Edit & Reference Action Strip */}
        <div
          className={`nodrag nopan flex items-center gap-0.5 shrink-0 transition-opacity ${
            activeToolbarVisible ? 'opacity-100' : 'opacity-65 group-hover:opacity-100'
          }`}
        >
          <button
            type="button"
            data-image-action="text"
            title="Escrever texto sobre a imagem"
            onClick={(e) => {
              e.stopPropagation();
              setTool((t) => (t === 'text' ? 'none' : 'text'));
            }}
            className={`p-1 rounded transition-colors cursor-pointer ${
              tool === 'text'
                ? 'bg-[#C99D2E] text-[#0D0D11]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-image-action="pen"
            title="Desenhar / riscar em cima da imagem"
            onClick={(e) => {
              e.stopPropagation();
              setTool((t) => (t === 'pen' ? 'none' : 'pen'));
            }}
            className={`p-1 rounded transition-colors cursor-pointer ${
              tool === 'pen'
                ? 'bg-[#C99D2E] text-[#0D0D11]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10'
            }`}
          >
            <Pen className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-image-action="highlighter"
            title="Marca-texto sobre a imagem"
            onClick={(e) => {
              e.stopPropagation();
              setTool((t) => (t === 'highlighter' ? 'none' : 'highlighter'));
            }}
            className={`p-1 rounded transition-colors cursor-pointer ${
              tool === 'highlighter'
                ? 'bg-[#C99D2E] text-[#0D0D11]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10'
            }`}
          >
            <Highlighter className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-image-action="pin"
            title="Marcar ponto numerado (#1, #2) na imagem"
            onClick={(e) => {
              e.stopPropagation();
              setTool((t) => (t === 'pin' ? 'none' : 'pin'));
            }}
            className={`p-1 rounded transition-colors cursor-pointer ${
              tool === 'pin'
                ? 'bg-[#C99D2E] text-[#0D0D11]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-3.5 bg-slate-300 dark:bg-white/15 mx-0.5" />

          <button
            type="button"
            data-image-action="rotate"
            title="Girar imagem 90°"
            onClick={(e) => {
              e.stopPropagation();
              commitImageData(rotateImageData(imageData, 90));
            }}
            className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-image-action="crop"
            title="Recortar imagem"
            onClick={(e) => {
              e.stopPropagation();
              setCropRect(null);
              setCropError(null);
              setTool((t) => (t === 'crop' ? 'none' : 'crop'));
            }}
            className={`p-1 rounded transition-colors cursor-pointer ${
              tool === 'crop'
                ? 'bg-[#C99D2E] text-[#0D0D11]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10'
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-image-action="lock-bg"
            title={
              locked
                ? 'Destravar imagem do fundo'
                : 'Travar no fundo (escreva e arraste cards por cima)'
            }
            onClick={(e) => {
              e.stopPropagation();
              commitImageData({ ...imageData, lockedAsBackground: !locked });
            }}
            className={`p-1 rounded transition-colors cursor-pointer ${
              locked
                ? 'bg-[#C99D2E]/20 text-[#C99D2E]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10'
            }`}
          >
            {locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            data-image-action="reference"
            title={`Criar card conectado referenciando ${imageData.refCode}`}
            onClick={(e) => {
              e.stopPropagation();
              onCreateReferenceCard(node.id);
            }}
            className="p-1 rounded text-[#9A7214] dark:text-[#F0D078] hover:bg-[#C99D2E]/15 transition-colors cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Mais ajustes no painel lateral"
            onClick={(e) => {
              e.stopPropagation();
              onOpenInspector(node.id);
            }}
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Active Annotation / Crop Sub-bar */}
      {tool !== 'none' && (
        <div
          data-testid="image-annotate-bar"
          className="nodrag nopan flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0D0D11] text-white border-b border-[#C99D2E]/35 text-[11px] shrink-0"
        >
          <div className="flex items-center gap-1.5">
            {tool !== 'crop' && (
              <div className="flex items-center gap-1 mr-1">
                {IMAGE_ANNOTATION_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveColor(hex);
                    }}
                    className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                      activeColor === hex
                        ? 'scale-115 border-[#F0D078] ring-2 ring-[#F0D078]/60'
                        : 'border-white/30'
                    }`}
                    style={{ backgroundColor: hex }}
                    title={`Cor ${hex}`}
                  />
                ))}
              </div>
            )}
            <span className="text-slate-300 font-medium">
              {tool === 'text' && 'Clique na imagem para escrever'}
              {tool === 'pen' && 'Arraste na imagem para riscar'}
              {tool === 'highlighter' && 'Arraste para destacar'}
              {tool === 'pin' && 'Clique na imagem para marcar ponto'}
              {tool === 'crop' && (cropRect ? 'Recorte pronto' : 'Arraste sobre a área desejada')}
            </span>
          </div>

          <div className="flex items-center gap-1">
            {tool === 'crop' && cropRect && (
              <button
                type="button"
                data-image-action="apply-crop"
                onClick={(e) => {
                  e.stopPropagation();
                  handleApplyCrop();
                }}
                className="px-2 py-0.5 rounded bg-[#C99D2E] hover:bg-[#b58b25] text-[#0D0D11] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3 h-3" />
                <span>Aplicar recorte</span>
              </button>
            )}
            {tool !== 'crop' && annotations.length > 0 && (
              <button
                type="button"
                data-image-action="undo-annotation"
                onClick={(e) => {
                  e.stopPropagation();
                  commitImageData(undoLastAnnotation(imageData));
                }}
                title="Desfazer última anotação"
                className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <Undo2 className="w-3 h-3" />
                <span>Desfazer</span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setTool('none');
                setCropRect(null);
                setCropError(null);
              }}
              className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 font-semibold cursor-pointer"
            >
              Concluir
            </button>
          </div>
        </div>
      )}

      {cropError && (
        <div className="px-2.5 py-1 bg-rose-950/90 text-rose-200 text-[10px] border-b border-rose-700/50">
          {cropError}
        </div>
      )}

      {/* Interactive Image + Overlay Stage */}
      <div
        ref={stageRef}
        data-testid="image-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        className={`relative flex-1 min-h-0 w-full bg-slate-100/90 dark:bg-[#09090D] overflow-hidden select-none flex items-center justify-center ${
          tool !== 'none' ? 'nodrag nopan touch-none cursor-crosshair' : ''
        }`}
      >
        {node.imageUrl && !imgBroken ? (
          <img
            src={node.imageUrl}
            alt={node.label || 'Imagem na lousa'}
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setImgBroken(true)}
            className={`w-full h-full pointer-events-none select-none transition-transform duration-150 ${
              imageData.objectFit === 'cover' ? 'object-cover' : 'object-contain'
            }`}
            style={{
              opacity: imageData.opacity ?? 1,
              filter: buildImageCssFilter(imageData),
              transform: buildImageCssTransform(imageData),
            }}
          />
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="nodrag nopan flex flex-col items-center justify-center gap-2 p-5 text-slate-500 dark:text-slate-400 hover:text-[#C99D2E] transition-colors cursor-pointer"
          >
            <ImagePlus className="w-7 h-7 opacity-80" />
            <span className="text-xs font-semibold">
              {imgBroken ? 'Imagem indisponível — clique para substituir' : 'Clique para anexar uma imagem'}
            </span>
          </button>
        )}

        {/* Freehand Pen & Highlighter SVG Overlay */}
        {showAnnotations && (
          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
          >
            {annotations.map((ann) => {
              if (ann.kind !== 'stroke' || ann.points.length < 2) return null;
              const d = ann.points
                .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.xPct * 1000).toFixed(1)} ${(p.yPct * 1000).toFixed(1)}`)
                .join(' ');
              return (
                <path
                  key={ann.id}
                  d={d}
                  fill="none"
                  stroke={ann.color}
                  strokeWidth={ann.width * 2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity={ann.highlighter ? 0.42 : 0.96}
                />
              );
            })}
            {liveStroke && liveStroke.length >= 2 && (
              <path
                d={liveStroke
                  .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.xPct * 1000).toFixed(1)} ${(p.yPct * 1000).toFixed(1)}`)
                  .join(' ')}
                fill="none"
                stroke={activeColor}
                strokeWidth={(tool === 'highlighter' ? 18 : 3.5) * 2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={tool === 'highlighter' ? 0.42 : 0.96}
              />
            )}
          </svg>
        )}

        {/* Text Annotations Pinned Directly on Image */}
        {showAnnotations &&
          annotations.map((ann) => {
            if (ann.kind !== 'text') return null;
            const isEditingThis = editingTextId === ann.id;
            return (
              <div
                key={ann.id}
                data-image-text-annotation={ann.id}
                style={{
                  left: `${ann.xPct * 100}%`,
                  top: `${ann.yPct * 100}%`,
                }}
                onPointerDown={(e) => {
                  if (isEditingThis || tool !== 'none') return;
                  e.stopPropagation();
                  draggingAnnRef.current = { id: ann.id };
                }}
                className="nodrag nopan absolute z-20 -translate-x-1/2 -translate-y-1/2 group/ann"
              >
                {isEditingThis ? (
                  <input
                    type="text"
                    autoFocus
                    data-testid="image-text-editor"
                    value={ann.text}
                    onChange={(e) =>
                      commitImageData(updateAnnotation(imageData, ann.id, { text: e.target.value }))
                    }
                    onBlur={() => setEditingTextId(null)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter' || e.key === 'Escape') {
                        setEditingTextId(null);
                      }
                    }}
                    className="min-w-[110px] px-2 py-0.5 rounded-md bg-[#0D0D11]/95 text-white border border-[#F0D078] text-xs font-semibold shadow-lg focus:outline-none"
                  />
                ) : (
                  <div
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setEditingTextId(ann.id);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (selected) setEditingTextId(ann.id);
                    }}
                    style={{
                      color: ann.color,
                      backgroundColor: ann.bgColor || 'rgba(13, 13, 17, 0.84)',
                      fontSize: `${ann.fontSize || 13}px`,
                    }}
                    className="relative px-2 py-0.5 rounded-md shadow-md border border-white/15 font-semibold whitespace-nowrap cursor-move select-none"
                  >
                    {ann.text || 'Texto'}
                    <button
                      type="button"
                      title="Remover texto"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitImageData(removeAnnotation(imageData, ann.id));
                      }}
                      className="opacity-0 group-hover/ann:opacity-100 absolute -top-2 -right-2 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center shadow cursor-pointer transition-opacity"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}

        {/* Numbered Callout Pins Directly on Image */}
        {showAnnotations &&
          pins.map((pin) => {
            const isOpen = activePinId === pin.id;
            return (
              <div
                key={pin.id}
                data-image-pin={pin.number}
                style={{
                  left: `${pin.xPct * 100}%`,
                  top: `${pin.yPct * 100}%`,
                }}
                className="nodrag nopan absolute z-20 -translate-x-1/2 -translate-y-1/2"
              >
                <button
                  type="button"
                  onPointerDown={(e) => {
                    if (tool !== 'none') return;
                    e.stopPropagation();
                    draggingAnnRef.current = { id: pin.id };
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActivePinId((prev) => (prev === pin.id ? null : pin.id));
                  }}
                  style={{ backgroundColor: pin.color || '#C99D2E' }}
                  title={`#${pin.number}: ${pin.label}`}
                  className="w-6 h-6 rounded-full border-2 border-white dark:border-[#0D0D11] text-[#0D0D11] text-[11px] font-mono font-extrabold shadow-lg flex items-center justify-center cursor-pointer hover:scale-110 transition-transform"
                >
                  {pin.number}
                </button>

                {isOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-1/2 -translate-x-1/2 top-7 w-52 p-2 rounded-lg bg-[#0D0D11]/95 border border-[#C99D2E]/50 shadow-2xl text-white space-y-1.5 z-30"
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono text-[#F0D078]">
                      <span>
                        {imageData.refCode} · PONTO #{pin.number}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivePinId(null)}
                        className="text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <input
                      type="text"
                      autoFocus
                      data-testid="image-pin-label-input"
                      value={pin.label}
                      onChange={(e) =>
                        commitImageData(updateAnnotation(imageData, pin.id, { label: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter' || e.key === 'Escape') setActivePinId(null);
                      }}
                      placeholder="Descreva este ponto..."
                      className="w-full h-7 px-2 rounded bg-white/10 border border-white/15 text-xs text-white focus:outline-none focus:border-[#F0D078]"
                    />
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <button
                        type="button"
                        data-image-action="pin-reference"
                        onClick={() => {
                          onCreateReferenceCard(node.id, pin);
                          setActivePinId(null);
                        }}
                        className="flex-1 py-1 px-1.5 rounded bg-[#C99D2E]/20 hover:bg-[#C99D2E]/35 text-[#F0D078] text-[10px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Referenciar card</span>
                      </button>
                      <button
                        type="button"
                        title="Remover marcador"
                        onClick={() => {
                          commitImageData(removeAnnotation(imageData, pin.id));
                          setActivePinId(null);
                        }}
                        className="p-1 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

        {/* Crop Selection Overlay */}
        {tool === 'crop' && cropRect && (
          <div
            data-testid="image-crop-rect"
            style={{
              left: `${cropRect.xPct * 100}%`,
              top: `${cropRect.yPct * 100}%`,
              width: `${cropRect.wPct * 100}%`,
              height: `${cropRect.hPct * 100}%`,
            }}
            className="absolute z-30 border-2 border-dashed border-[#F0D078] bg-[#F0D078]/10 shadow-[0_0_0_9999px_rgba(9,9,13,0.55)] pointer-events-none"
          />
        )}
      </div>

      {/* Optional Footer: Source note + Pin Legend */}
      {(imageData.sourceNote || pins.length > 0) && (
        <div className="px-2.5 py-1.5 bg-slate-50/95 dark:bg-[#0D0D11]/95 border-t border-slate-200/80 dark:border-white/10 text-[10px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 shrink-0">
          {imageData.sourceNote && (
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[200px]">
              Fonte: {imageData.sourceNote}
            </span>
          )}
          {pins.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActivePinId(p.id);
              }}
              className="nodrag nopan inline-flex items-center gap-1 hover:text-[#C99D2E] cursor-pointer"
            >
              <span className="font-mono font-bold text-[#9A7214] dark:text-[#F0D078]">
                #{p.number}
              </span>
              <span className="truncate max-w-[140px]">{p.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
