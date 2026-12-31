'use strict';
const { extractKeyFromStoredUrl, getSignedDownloadUrl, logicalPracticeObjectKey } = require('../utils/storage');
// Only remint known support-attachment keys, never arbitrary storage objects.
async function hydrateSupportAttachment(row) {
  if (!row?.attachment_url) return row;
  try {
    const key = extractKeyFromStoredUrl(row.attachment_url);
    if (!key || !logicalPracticeObjectKey(key)?.startsWith('support-conversations/')) return { ...row, attachment_url: null };
    return { ...row, attachment_url: await getSignedDownloadUrl(key, 900) };
  } catch {
    // Malformed, cross-world, or otherwise unusable keys never break the
    // rest of the thread or escape the authorization/storage boundary.
    return { ...row, attachment_url: null };
  }
}
async function safeSupportMessage(row) {
  if (!row) return row;
  const { original_content, ...visible } = row;
  return hydrateSupportAttachment(visible);
}
module.exports = { hydrateSupportAttachment, safeSupportMessage };
