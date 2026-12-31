import { isImageAttachment } from './messageAttachments.js';

// Slice D (message-page build, items 31-40): shared media helpers for the
// message thread. Pure functions, covered by client/src/utils/msgMedia.test.mjs.

export const MSG_MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const MSG_MEDIA_IMAGE_WARN_BYTES = 5 * 1024 * 1024;
export const MSG_MEDIA_CAPTION_MAX = 500;

// Mirrors the server multer allowlist (server/middleware/upload.js) so the
// composer can refuse a blocked type before any upload starts.
export const MSG_MEDIA_ALLOWED = {
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.webm': ['video/webm'],
  '.mp4': ['video/mp4'],
  '.mov': ['video/quicktime'],
  '.m4v': ['video/x-m4v', 'video/mp4'],
  '.3gp': ['video/3gpp'],
  '.3g2': ['video/3gpp2'],
  '.mp3': ['audio/mpeg'],
  '.wav': ['audio/wav', 'audio/x-wav'],
  '.ogg': ['audio/ogg', 'video/ogg'],
};

// Keep the file chooser narrower than the transport's audio allowlist;
// voice notes use their existing controlled recorder path. MIME + extension
// specifiers improve OS picker filtering without changing server admission.
const pickerSpec = extensions => [...new Set(extensions.flatMap(ext=>[ext,...MSG_MEDIA_ALLOWED[ext]]))].join(',');
const VIDEO_PICKER_EXTENSIONS = ['.mp4','.webm','.mov','.m4v','.3gp','.3g2'];
export const MSG_MEDIA_FILE_PICKER_ACCEPT = pickerSpec(['.pdf','.doc','.docx',...VIDEO_PICKER_EXTENSIONS]);
export const MSG_MEDIA_VISUAL_PICKER_ACCEPT = pickerSpec(['.jpg','.jpeg','.png','.gif','.webp',...VIDEO_PICKER_EXTENSIONS]);

export function formatFileSize(bytes) {
  if (bytes === null || bytes === undefined || bytes === '') return null;
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, '');
  return `${text} ${units[unit]}`;
}

export function isVideoAttachment(att) {
  const type = att?.type || att?.mimeType || '';
  if (typeof type === 'string' && type.startsWith('video/')) return true;
  return /\.(mp4|webm|mov|m4v|3gp|3g2)(\?|$)/i.test(att?.filename || att?.name || att?.url || '');
}

export function isPdfAttachment(att) {
  const type = att?.type || att?.mimeType || '';
  if (typeof type === 'string' && type.toLowerCase() === 'application/pdf') return true;
  return /\.pdf(\?|$)/i.test(att?.filename || att?.name || att?.url || '');
}

export function attachmentKind(att) {
  if (isImageAttachment(att)) return 'image';
  if (isVideoAttachment(att)) return 'video';
  if (isPdfAttachment(att)) return 'pdf';
  const type = String(att?.type || att?.mimeType || '').toLowerCase();
  const name = String(att?.filename || att?.name || att?.url || '').toLowerCase();
  if (/\.(docx?|txt|csv)$/.test(name) || type.includes('msword') || type.includes('wordprocessingml')) return 'document';
  return 'other';
}

export function fileExtensionOf(att) {
  const name = String(att?.filename || att?.name || att?.url || '');
  const clean = name.split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  return dot > 0 ? clean.slice(dot).toLowerCase() : '';
}

export function attachmentTypeLabel(att) {
  const ext = fileExtensionOf(att);
  switch (ext) {
    case '.pdf': return 'PDF';
    case '.doc':
    case '.docx': return 'Word document';
    case '.mp4': return 'MP4 video';
    case '.webm': return 'WebM video';
    case '.mov': return 'MOV video';
    case '.m4v': return 'M4V video';
    case '.3gp': return '3GP video';
    case '.3g2': return '3G2 video';
    case '.jpg':
    case '.jpeg': return 'JPEG image';
    case '.png': return 'PNG image';
    case '.gif': return 'GIF image';
    case '.webp': return 'WebP image';
    case '.mp3': return 'MP3 audio';
    case '.wav': return 'WAV audio';
    case '.ogg': return 'OGG audio';
    default: {
      const type = String(att?.type || att?.mimeType || '');
      if (type.startsWith('image/')) return 'Image';
      if (type.startsWith('video/')) return 'Video';
      if (type.startsWith('audio/')) return 'Audio';
      return 'File';
    }
  }
}

/**
 * Client-side pre-check mirroring the server allowlist. Returns
 * { ok: true } or { ok: false, code } where code matches the server error
 * codes so the composer shows one specific notice per failure.
 */
export function clientAttachmentCheck(file) {
  if (!file || typeof file !== 'object') return { ok: false, code: 'attachment_missing' };
  if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, code: 'attachment_empty' };
  if (file.size > MSG_MEDIA_MAX_BYTES) return { ok: false, code: 'attachment_too_large' };
  const name = String(file.name || '');
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  const allowedMimes = MSG_MEDIA_ALLOWED[ext];
  if (!allowedMimes) return { ok: false, code: 'attachment_blocked_type' };
  if (file.type && !allowedMimes.includes(file.type)) return { ok: false, code: 'attachment_blocked_type' };
  return { ok: true };
}

export function captionCheck(caption) {
  const text = typeof caption === 'string' ? caption : '';
  if (text.length > MSG_MEDIA_CAPTION_MAX) return { ok: false, code: 'attachment_caption_too_long' };
  return { ok: true };
}

export function isCompressibleImage(file) {
  if (!file || typeof file.type !== 'string' || !file.type.startsWith('image/')) return false;
  return ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
}

export function needsSizeWarning(file) {
  return Boolean(file && Number.isFinite(file.size) && file.size > MSG_MEDIA_IMAGE_WARN_BYTES);
}

// Lightbox navigation helpers (wrap-around).
export function lightboxNextIndex(index, count) {
  if (!count) return 0;
  return (index + 1) % count;
}

export function lightboxPrevIndex(index, count) {
  if (!count) return 0;
  return (index - 1 + count) % count;
}

// Server upload error codes (validateFileUpload + errorHandler) mapped to
// msgMedia locale keys. Anything unmapped falls back to the generic key.
export const MSG_MEDIA_UPLOAD_ERROR_KEYS = {
  attachment_virus_detected: 'msgMedia.errors.virusDetected',
  attachment_blocked_type: 'msgMedia.errors.blockedType',
  attachment_type_mismatch: 'msgMedia.errors.typeMismatch',
  attachment_type_unknown: 'msgMedia.errors.typeUnknown',
  attachment_scan_unavailable: 'msgMedia.errors.scanUnavailable',
  attachment_too_large: 'msgMedia.errors.tooLarge',
  file_too_large: 'msgMedia.errors.tooLarge',
  invalid_file_type: 'msgMedia.errors.blockedType',
  upload_quota_exceeded: 'msgMedia.errors.quotaExceeded',
  conversation_blocked: 'msgMedia.errors.conversationBlocked',
  conversation_archived: 'msgMedia.errors.conversationArchived',
};

export function uploadErrorLocaleKey(error) {
  const code = error?.response?.data?.code || error?.code;
  if (code && MSG_MEDIA_UPLOAD_ERROR_KEYS[code]) return MSG_MEDIA_UPLOAD_ERROR_KEYS[code];
  return 'msgMedia.errors.uploadFailed';
}
