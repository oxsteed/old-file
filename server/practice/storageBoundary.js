'use strict';

const { isPracticeMode } = require('./runtime');
const { normalizeWorldId, currentPracticeContext } = require('./worldScope');

// Called only with the application's existing normalized storage key.
// Return a canonical world namespace, never a caller-supplied foreign path.
function scopeNormalizedKey(normalized, { allowWorldRoot = false } = {}) {
  if (!normalized || !isPracticeMode()) return normalized;
  const context = currentPracticeContext();
  const worldId = normalizeWorldId(context?.worldId);
  const prefix = worldId ? `practice-worlds/${worldId}` : null;
  if (normalized === 'practice-worlds' || normalized.startsWith('practice-worlds/')) {
    const [, claimed, ...rest] = normalized.split('/');
    if (!normalizeWorldId(claimed) || claimed !== normalizeWorldId(claimed)
      || (!context?.system && (!prefix || claimed !== worldId))) {
      throw new Error('Practice storage key belongs to another world');
    }
    if (!rest.length && !allowWorldRoot) throw new Error('Practice storage operations require a world-scoped object key');
    return normalized;
  }
  if (!prefix || context?.system) throw new Error('Practice storage operations require a world-scoped key');
  return `${prefix}/${normalized}`;
}

function logicalNormalizedKey(normalized) {
  const scoped = scopeNormalizedKey(normalized);
  return scoped && isPracticeMode() ? scoped.split('/').slice(2).join('/') : scoped;
}

module.exports = { scopeNormalizedKey, logicalNormalizedKey };
