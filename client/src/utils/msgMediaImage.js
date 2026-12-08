// Slice D (message-page build, item 37): client-side image compression so
// photos over 5 MB shrink before upload instead of failing or eating
// bandwidth. Canvas re-encoding also drops EXIF/GPS metadata (the server
// strips it again as a backstop).

export const MSG_MEDIA_COMPRESS_MAX_EDGE = 1920;
export const MSG_MEDIA_COMPRESS_QUALITY = 0.8;

/** Pure geometry: scale a w x h image so the long edge is at most maxEdge. */
export function compressionTargetSize(width, height, maxEdge = MSG_MEDIA_COMPRESS_MAX_EDGE) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  const longEdge = Math.max(w, h);
  if (longEdge <= maxEdge) return { width: w, height: h, scale: 1 };
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale,
  };
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the image'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Image compression failed'))),
      mime,
      quality,
    );
  });
}

/**
 * Compress an image file. Returns { file, compressed, originalSize, size }.
 * PNG keeps its format (transparency); JPEG/WebP re-encode at quality 0.8.
 * When compression does not shrink the file, or anything fails, the
 * original file is returned with compressed: false so the send still works.
 */
export async function compressImageFile(file, {
  maxEdge = MSG_MEDIA_COMPRESS_MAX_EDGE,
  quality = MSG_MEDIA_COMPRESS_QUALITY,
} = {}) {
  const originalSize = file?.size || 0;
  const fallback = { file, compressed: false, originalSize, size: originalSize };
  if (!file || typeof file.type !== 'string' || !file.type.startsWith('image/')) return fallback;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return fallback;
  try {
    const img = await loadImageElement(file);
    const target = compressionTargetSize(img.naturalWidth || img.width, img.naturalHeight || img.height, maxEdge);
    if (!target) return fallback;
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback;
    ctx.drawImage(img, 0, 0, target.width, target.height);
    const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await canvasToBlob(canvas, mime, quality);
    if (!blob || blob.size >= originalSize) return fallback;
    const compressed = new File([blob], file.name, { type: mime, lastModified: Date.now() });
    return { file: compressed, compressed: true, originalSize, size: compressed.size };
  } catch {
    return fallback;
  }
}
