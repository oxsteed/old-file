'use strict';

/**
 * Slice D (message-page build, item 36): classify a stored attachment into
 * the shared-files filter bucket. Shared by messageController (customer /
 * helper threads) and businessMessagingController (business threads) so
 * both panels filter identically.
 */
function msgMediaKind(type, filename) {
  const mime = String(type || '').toLowerCase();
  const name = String(filename || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|svg)$/.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|3gp|3g2)$/.test(name)) return 'video';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (/\.(docx?|txt|csv)$/.test(name) || mime.includes('msword') || mime.includes('wordprocessingml')) return 'document';
  return 'other';
}

module.exports = { msgMediaKind };
