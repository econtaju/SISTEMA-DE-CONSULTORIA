import { validateImageSource } from './whiteboardEngine';

export interface ProcessedCanvasImage {
  dataUrl: string;
  width: number;
  height: number;
  name: string;
}

/**
 * Reads a user-selected or pasted image File/Blob, downscales gracefully if wider than maxDim,
 * and returns a compact data URL ready to persist inside a canvas card.
 */
export async function processImageFileForCanvas(
  file: File,
  maxDim: number = 1280
): Promise<ProcessedCanvasImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (PNG, JPG, WebP ou GIF).');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('A imagem excede o limite de 12 MB.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Não foi possível ler a imagem.'));
    };
    reader.onerror = () => reject(new Error('Erro ao ler o arquivo de imagem.'));
    reader.readAsDataURL(file);
  });

  // Load into an offscreen HTMLImageElement to inspect dimensions & compress cleanly
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Formato de imagem inválido ou corrompido.'));
    el.src = rawDataUrl;
  });

  const naturalW = img.naturalWidth || 320;
  const naturalH = img.naturalHeight || 220;
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
  const outW = Math.max(1, Math.round(naturalW * scale));
  const outH = Math.max(1, Math.round(naturalH * scale));

  // Keep tiny PNGs intact, compress larger photos to crisp JPEG/WebP
  let finalDataUrl = rawDataUrl;
  if (scale < 1 || rawDataUrl.length > 350_000 || file.type === 'image/bmp') {
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, outW, outH);
      const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      finalDataUrl = canvas.toDataURL(mime, 0.86);
      // Fallback to jpeg if PNG is still too large
      if (finalDataUrl.length > 1_200_000) {
        finalDataUrl = canvas.toDataURL('image/jpeg', 0.8);
      }
    }
  }

  const validated = validateImageSource(finalDataUrl);
  if (!validated.ok || !validated.url) {
    throw new Error(validated.error || 'Não foi possível processar a imagem.');
  }

  // Compute pleasant default card box dimensions preserving aspect ratio
  const cardW = Math.max(260, Math.min(460, Math.round(outW * 0.58) || 340));
  const cardH = Math.max(190, Math.min(480, Math.round((cardW * outH) / outW) + 54));
  const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Foto';

  return {
    dataUrl: validated.url,
    width: Math.round(cardW / 20) * 20,
    height: Math.round(cardH / 20) * 20,
    name: cleanName,
  };
}

/**
 * Crops an existing image (data URL or CORS-safe URL) using normalized 0..1 coordinates
 * and returns a new crisp data URL along with suggested card dimensions.
 */
export async function cropImageDataUrl(
  sourceUrl: string,
  crop: { xPct: number; yPct: number; wPct: number; hPct: number }
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    if (!sourceUrl.startsWith('data:')) {
      el.crossOrigin = 'anonymous';
    }
    el.onload = () => resolve(el);
    el.onerror = () =>
      reject(new Error('Não foi possível carregar a imagem para recorte (verifique CORS ou formato).'));
    el.src = sourceUrl;
  });

  const natW = img.naturalWidth || 320;
  const natH = img.naturalHeight || 220;
  const sx = Math.max(0, Math.round(crop.xPct * natW));
  const sy = Math.max(0, Math.round(crop.yPct * natH));
  const sw = Math.max(16, Math.min(natW - sx, Math.round(crop.wPct * natW)));
  const sh = Math.max(16, Math.min(natH - sy, Math.round(crop.hPct * natH)));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto gráfico indisponível para recorte.');
  }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

  let dataUrl = canvas.toDataURL('image/png');
  if (dataUrl.length > 1_100_000) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  }
  const validated = validateImageSource(dataUrl);
  if (!validated.ok || !validated.url) {
    throw new Error(validated.error || 'Recorte inválido.');
  }

  const cardW = Math.max(240, Math.min(460, Math.round(sw * 0.65) || 320));
  const cardH = Math.max(170, Math.min(460, Math.round((cardW * sh) / sw) + 54));
  return {
    dataUrl: validated.url,
    width: Math.round(cardW / 20) * 20,
    height: Math.round(cardH / 20) * 20,
  };
}

