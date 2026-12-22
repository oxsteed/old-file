// Preview is fail-closed by construction: no production storage bindings,
// no admin identity, and no production secrets are configured for previews.
// These guards are defense in depth if a future preview binding or secret is
// added before isolated preview resources exist.
export function isPreview(env) {
  return env?.STATUS_ENVIRONMENT === 'preview'
    || String(env?.STATUS_PREVIEW_READ_ONLY || '').toLowerCase() === 'true';
}
