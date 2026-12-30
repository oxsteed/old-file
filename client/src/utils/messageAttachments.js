/**
 * Map an upload response or composer payload onto the shape the messages API stores.
 */
export function toStoredAttachment(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const url = typeof meta.url === 'string' ? meta.url.trim() : '';
  if (!url) return null;
  // Slice I (item 90): keep the author-supplied screen-reader alt text on
  // the stored attachment so it survives the send and renders as img alt.
  const altText = typeof meta.altText === 'string' ? meta.altText.trim().slice(0, 200) : '';
  // Slice D (items 32, 39): keep the stored byte size and the sender's
  // caption so the thread can show "PDF, 1.2 MB" and the caption without a
  // second fetch. The server normalizer persists both on the message row.
  const size = Number.isFinite(Number(meta.size)) && Number(meta.size) > 0
    ? Math.trunc(Number(meta.size))
    : null;
  const caption = typeof meta.caption === 'string'
    ? meta.caption.trim().slice(0, 500) || null
    : null;
  return {
    url,
    ...(typeof meta.key === 'string' && meta.key ? { key: meta.key } : {}),
    type: meta.type || meta.mimeType || null,
    filename: meta.filename || meta.name || null,
    ...(altText ? { altText } : {}),
    size,
    caption,
  };
}

export function attachmentLabel(att) {
  return att?.filename || att?.name || 'Attachment';
}

export function isImageAttachment(att) {
  const type = att?.type || att?.mimeType || '';
  if (typeof type === 'string' && type.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|heic|svg)(\?|$)/i.test(att?.filename || att?.name || att?.url || '');
}

/**
 * Slice H verification: a shared-cart attachment renders SharedCartCard
 * (MessageAttachments.jsx:42-43), never a file row or image figure. The
 * stored type is the literal 'shared_cart'.
 */
export function isSharedCartAttachment(att) {
  return att?.type === 'shared_cart';
}

/**
 * Profile live-chat historically encoded files in message text.
 * Render those as attachments when the JSON column is empty.
 */
export function parseInlineAttachments(content) {
  if (!content || typeof content !== 'string') {
    return { text: content || '', attachments: [] };
  }
  const attachments = [];
  const text = content.replace(/\[attachment:([^|\]]+)\|([^|\]]*)\|([^\]]*)\]/g, (_match, url, name, mimeType) => {
    attachments.push({
      url: url.trim(),
      filename: (name || '').trim() || null,
      type: (mimeType || '').trim() || null,
    });
    return '';
  }).trim();
  return { text, attachments };
}
