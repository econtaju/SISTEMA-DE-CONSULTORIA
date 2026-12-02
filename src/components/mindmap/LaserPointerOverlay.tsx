import React, { useEffect, useRef } from 'react';
import {
  computeLaserSegmentAlpha,
  pruneLaserPoints,
  type LaserTrailPoint,
} from '../../utils/whiteboardEngine';

export interface LaserPointerOverlayProps {
  active: boolean;
  color: string;
  followMouse: boolean;
  trailDurationMs?: number;
}

interface LaserStroke {
  points: LaserTrailPoint[];
}

/**
 * Full-canvas ephemeral Laser Pointer overlay for live presentations.
 * Renders a crisp glowing laser dot tracking the cursor plus silky quadratic-smoothed
 * fading neon trails when dragging (or continuously when `followMouse` is enabled).
 */
export const LaserPointerOverlay: React.FC<LaserPointerOverlayProps> = ({
  active,
  color,
  followMouse,
  trailDurationMs = 2200,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<LaserStroke[]>([]);
  const activeStrokeRef = useRef<LaserStroke | null>(null);
  const isPointerDownRef = useRef(false);
  const cursorRef = useRef<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });

  const colorRef = useRef(color);
  colorRef.current = color;
  const followRef = useRef(followMouse);
  followRef.current = followMouse;
  const ttlRef = useRef(trailDurationMs);
  ttlRef.current = trailDurationMs;

  useEffect(() => {
    if (!active) {
      strokesRef.current = [];
      activeStrokeRef.current = null;
      isPointerDownRef.current = false;
      cursorRef.current.visible = false;
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resizeCanvas = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resizeCanvas();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resizeCanvas) : null;
    if (ro && canvas.parentElement) ro.observe(canvas.parentElement);

    let rafId = 0;

    const drawFrame = () => {
      const now = performance.now();
      const ttl = ttlRef.current;
      const laserColor = colorRef.current;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

      // Prune expired points and drop completely faded strokes
      const nextStrokes: LaserStroke[] = [];
      for (const stroke of strokesRef.current) {
        const alive = pruneLaserPoints(stroke.points, now, ttl);
        if (alive.length > 0) {
          stroke.points = alive;
          nextStrokes.push(stroke);
        } else if (stroke === activeStrokeRef.current) {
          stroke.points = [];
          nextStrokes.push(stroke);
        }
      }
      strokesRef.current = nextStrokes;

      // Render smooth tapered neon laser ribbons
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const stroke of strokesRef.current) {
        const pts = stroke.points;
        if (pts.length < 2) continue;

        for (let i = 1; i < pts.length; i++) {
          const p0 = pts[i - 1];
          const p1 = pts[i];
          const midX = (p0.x + p1.x) / 2;
          const midY = (p0.y + p1.y) / 2;
          const prevMidX = i === 1 ? p0.x : (pts[i - 2].x + p0.x) / 2;
          const prevMidY = i === 1 ? p0.y : (pts[i - 2].y + p0.y) / 2;

          const age = now - p1.t;
          const alpha = computeLaserSegmentAlpha(age, ttl);
          if (alpha <= 0.01) continue;

          // Tapered stroke thickness (bright thick head -> sharp fading tail)
          const headRatio = i / Math.max(1, pts.length - 1);
          const outerWidth = 3.5 + 8 * alpha * (0.5 + 0.5 * headRatio);
          const coreWidth = Math.max(1.5, outerWidth * 0.36);

          // Outer laser bloom
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(prevMidX, prevMidY);
          ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
          ctx.strokeStyle = laserColor;
          ctx.globalAlpha = Math.min(0.92, alpha * 0.86);
          ctx.shadowColor = laserColor;
          ctx.shadowBlur = 18 * alpha;
          ctx.lineWidth = outerWidth;
          ctx.stroke();

          // White-hot inner core
          ctx.beginPath();
          ctx.moveTo(prevMidX, prevMidY);
          ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
          ctx.strokeStyle = '#FFFFFF';
          ctx.globalAlpha = Math.min(0.95, alpha * 0.92);
          ctx.shadowBlur = 0;
          ctx.lineWidth = coreWidth;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Render live glowing laser pointer dot at cursor
      if (cursorRef.current.visible) {
        const { x, y } = cursorRef.current;
        const isDrawing = isPointerDownRef.current || followRef.current;
        const outerR = isDrawing ? 13 : 10;
        const innerR = isDrawing ? 4.5 : 3.5;

        ctx.save();
        const grad = ctx.createRadialGradient(x, y, 0.5, x, y, outerR);
        grad.addColorStop(0, '#FFFFFF');
        grad.addColorStop(0.32, laserColor);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, outerR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.shadowColor = laserColor;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(x, y, innerR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [active]);

  if (!active) return null;

  const getLocalPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const appendPoint = (x: number, y: number) => {
    const now = performance.now();
    let stroke = activeStrokeRef.current;
    if (!stroke) {
      stroke = { points: [] };
      strokesRef.current.push(stroke);
      activeStrokeRef.current = stroke;
    }
    const last = stroke.points[stroke.points.length - 1];
    // Avoid ultra-dense duplicate points within 1.5px
    if (last && Math.hypot(x - last.x, y - last.y) < 1.5) {
      last.t = now;
      return;
    }
    stroke.points.push({ x, y, t: now });
  };

  return (
    <canvas
      ref={canvasRef}
      data-testid="laser-pointer-overlay"
      data-export-ignore="true"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const pt = getLocalPoint(e);
        cursorRef.current = { x: pt.x, y: pt.y, visible: true };
        isPointerDownRef.current = true;
        const fresh: LaserStroke = { points: [{ x: pt.x, y: pt.y, t: performance.now() }] };
        strokesRef.current.push(fresh);
        activeStrokeRef.current = fresh;
      }}
      onPointerMove={(e) => {
        const pt = getLocalPoint(e);
        cursorRef.current = { x: pt.x, y: pt.y, visible: true };
        if (isPointerDownRef.current || followRef.current) {
          appendPoint(pt.x, pt.y);
        }
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        isPointerDownRef.current = false;
        activeStrokeRef.current = null;
      }}
      onPointerLeave={() => {
        cursorRef.current.visible = false;
        isPointerDownRef.current = false;
        activeStrokeRef.current = null;
      }}
      className="absolute inset-0 z-20 cursor-none touch-none no-print"
    />
  );
};
