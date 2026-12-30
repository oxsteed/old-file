'use strict';

const { AppError } = require('../utils/apiError');
const { getSignedDownloadUrl } = require('../utils/storage');

// A customer's copy lives below the primary chat folder, so the normal
// private-message reader can refresh it. Team files never enter that tree.
function businessFileFolder(businessId, conversationId, thread) {
  const root = thread?.conversation_type === 'customer' && thread.legacy_conversation_id
    ? `chat-attachments/c-${thread.legacy_conversation_id}`
    : 'business-message-attachments';
  return `${root}/b-${businessId}/c-${conversationId}`;
}

function belongsTo(key, folder) {
  const prefix = `${folder}/`;
  return typeof key === 'string' && key.startsWith(prefix)
    && /^[a-f0-9]{32}(?:\.[a-z0-9]{1,12})?$/.test(key.slice(prefix.length));
}

function normalizeBusinessFiles(files, folder) {
  return files.map(file => {
    const key = file?.file_key;
    if (!belongsTo(key, folder)) {
      throw new AppError('Attachment was not issued for this conversation', 400, 'attachment_key_not_issued_here');
    }
    const name = typeof file.file_name === 'string' && file.file_name.trim();
    if (!name) throw new AppError('Missing attachment name', 400, 'validation_failed');
    const bytes = Number(file.file_size_bytes);
    return {
      file_url: `private://${key}`,
      file_name: name.slice(0, 255),
      file_size_bytes: Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null,
      file_type: typeof file.file_type === 'string' ? file.file_type.slice(0, 100) : null,
    };
  });
}

function sameBusinessFiles(stored, files) {
  const incoming = files.map(f => [f.file_url, f.file_name, f.file_size_bytes, f.file_type]);
  const canonical = entries => entries.map(entry => JSON.stringify(entry)).sort();
  return JSON.stringify(canonical(stored)) === JSON.stringify(canonical(incoming));
}

async function businessFileUrl(value, folder) {
  // Older clients saved temporary URLs. Never treat an unscoped private
  // key as authorization, even when it came from a historical row.
  if (typeof value !== 'string') return null;
  if (!value.startsWith('private://')) return /^(https?:\/\/|\/(?!\/))/i.test(value) ? value : null;
  const key = value.slice('private://'.length);
  const primary = folder.match(/^(chat-attachments\/c-[a-zA-Z0-9_-]+)\/b-/)?.[1];
  if (!belongsTo(key, folder) && !(primary && belongsTo(key, primary))) return null;
  return getSignedDownloadUrl(key, 3600);
}

module.exports = { belongsTo, businessFileFolder, normalizeBusinessFiles, businessFileUrl, sameBusinessFiles };
