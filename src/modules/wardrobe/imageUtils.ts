export interface ScaledDimensions {
  width: number;
  height: number;
  resized: boolean;
}

export interface CompressedPhotoResult {
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Pure aspect-ratio preserving dimension scaler for local photo compression.
 * Never upscales images that are already within maxDimension.
 */
export function calculateScaledDimensions(
  width: number,
  height: number,
  maxDimension = 1024,
): ScaledDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0, resized: false };
  }
  const limit = Math.max(64, Math.floor(maxDimension));
  const longest = Math.max(width, height);
  if (longest <= limit) {
    return { width: Math.round(width), height: Math.round(height), resized: false };
  }
  const scale = limit / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

export function extensionForMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes('webp')) return 'webp';
  if (normalized.includes('png')) return 'png';
  return 'jpg';
}

export function mimeTypeForFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

export interface ImageCompressionDeps {
  decodeImage?: (blob: Blob) => Promise<{
    width: number;
    height: number;
    drawToCanvas: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number) => void;
    close?: () => void;
  }>;
  encodeCanvas?: (
    width: number,
    height: number,
    draw: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => void,
    mimeType: string,
    quality: number,
  ) => Promise<Blob>;
}

async function defaultDecodeImage(blob: Blob) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      drawToCanvas: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number) => {
        ctx.drawImage(bitmap, 0, 0, w, h);
      },
      close: () => bitmap.close(),
    };
  }

  if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode image file.'));
        el.src = url;
      });
      return {
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        drawToCanvas: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number) => {
          ctx.drawImage(img, 0, 0, w, h);
        },
        close: () => URL.revokeObjectURL(url),
      };
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }

  throw new Error('Browser image decoding APIs are unavailable.');
}

async function defaultEncodeCanvas(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => void,
  mimeType: string,
  quality: number,
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable.');
    draw(ctx);
    return canvas.convertToBlob({ type: mimeType, quality });
  }

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable.');
    draw(ctx);
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (out) => {
          if (out) resolve(out);
          else reject(new Error('Failed to encode compressed photo.'));
        },
        mimeType,
        quality,
      );
    });
  }

  throw new Error('Canvas encoding APIs are unavailable.');
}

/**
 * Compresses an uploaded/captured image locally in the browser to at most
 * `maxDimension` px on its longest side (default 1024 px) and returns a Blob
 * ready to persist directly in IndexedDB.
 */
export async function compressImageToBlob(
  file: Blob,
  options?: { maxDimension?: number; quality?: number; mimeType?: string },
  deps?: ImageCompressionDeps,
): Promise<CompressedPhotoResult> {
  const maxDimension = options?.maxDimension ?? 1024;
  const quality = options?.quality ?? 0.82;
  const targetMime = options?.mimeType ?? 'image/jpeg';

  if (file.size === 0) {
    throw new Error('Selected image file is empty.');
  }

  const decoder = deps?.decodeImage ?? defaultDecodeImage;
  const encoder = deps?.encodeCanvas ?? defaultEncodeCanvas;

  try {
    const decoded = await decoder(file);
    try {
      const scaled = calculateScaledDimensions(decoded.width, decoded.height, maxDimension);
      if (scaled.width === 0 || scaled.height === 0) {
        throw new Error('Image has invalid dimensions.');
      }

      const compressed = await encoder(
        scaled.width,
        scaled.height,
        (ctx) => {
          decoded.drawToCanvas(ctx, scaled.width, scaled.height);
        },
        targetMime,
        quality,
      );

      return {
        blob: compressed,
        mimeType: compressed.type || targetMime,
        width: scaled.width,
        height: scaled.height,
        sizeBytes: compressed.size,
      };
    } finally {
      decoded.close?.();
    }
  } catch (err) {
    // Only fall back to raw blob when running without browser canvas APIs and the file is small (< 2 MB)
    const isEnvMissing =
      err instanceof Error &&
      (err.message.includes('unavailable') || err.message.includes('not defined'));
    if (isEnvMissing && file.size <= 2 * 1024 * 1024) {
      return {
        blob: file,
        mimeType: file.type || targetMime,
        width: 0,
        height: 0,
        sizeBytes: file.size,
      };
    }
    throw err;
  }
}
