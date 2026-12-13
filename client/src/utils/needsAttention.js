// Navbar needs-attention aggregate payload shaping (D-2093). Pure:
// the hook fetches, this decides what is safe to show. Anything
// malformed, non-positive, or without a same-app destination hides
// that class (fail closed, no takeover).

export const EMPTY_NEEDS_ATTENTION = Object.freeze({
  ordersRequests: Object.freeze({ count: 0, to: null }),
  payment: Object.freeze({ count: 0, to: null }),
  confirmation: Object.freeze({ count: 0, to: null }),
});

const CLASSES = ['ordersRequests', 'payment', 'confirmation'];

function normalizeClass(value) {
  const count = Number(value?.count);
  const to = typeof value?.to === 'string' && value.to.startsWith('/') && !value.to.startsWith('//')
    ? value.to
    : null;
  if (!Number.isSafeInteger(count) || count <= 0 || !to) return { count: 0, to: null };
  return { count, to };
}

export function normalizeNeedsAttention(payload) {
  if (!payload || typeof payload !== 'object') return EMPTY_NEEDS_ATTENTION;
  const out = {};
  for (const key of CLASSES) out[key] = normalizeClass(payload[key]);
  return out;
}
