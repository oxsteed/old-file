// Only the unresolved request ID, not form text or files, is retained across
// same-tab reloads. The immutable FormData stays in-memory for exact retry.
const key = actor => 'oxsteed:post-job-pending:' + String(actor || '');
export function pendingJobIntent(actor) {
  if (!actor) return null;
  try { return sessionStorage.getItem(key(actor)); } catch { return null; }
}
export function markJobIntent(actor, id) {
  if (!actor || !id) return;
  try { sessionStorage.setItem(key(actor), id); } catch {}
}
export function clearJobIntent(actor, id) {
  if (!actor) return;
  try { if (!id || pendingJobIntent(actor) === id) sessionStorage.removeItem(key(actor)); } catch {}
}
