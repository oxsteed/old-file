import { withQueueReplayLock } from '../../api/durableLocalQueue.js';

// Cash-only replay policy for the web POS. Entries are removed only after the
// order and payment callback completes, and a failed entry stops the batch so
// later cash sales cannot overtake an unresolved shift/order error.
export function isNetworkFailure(error) {
  return !error?.response || error?.code === 'ERR_NETWORK' || typeof navigator !== 'undefined' && navigator.onLine === false;
}

export async function replayCashOutboxEntries(entries, replay, changes = {}) {
  let remaining = [...entries];
  const held = new Set(entries.filter(entry=>entry.hold?.held===true).map(entry=>String(entry.orderId)));
  for (const entry of entries) {
    // Only an audited manager hold permits progress, and not for any
    // subsequent entry belonging to the same order.
    if (entry.hold?.held === true || held.has(String(entry.orderId))) continue;
    try {
      await replay(entry);
      changes.acknowledged?.(entry);
      remaining = remaining.filter((candidate) => candidate.operationId !== entry.operationId);
    } catch (error) {
      remaining = remaining.map((candidate) => candidate.operationId === entry.operationId
        ? { ...candidate, attempts: Number(candidate.attempts || 0) + 1, lastError: String(error?.message || 'Cash replay failed').slice(0, 500), ...(error?.response?.status===409&&error?.response?.data?.code==='open_pos_shift_required'?{permanentRefusal:'open_pos_shift_required'}:(candidate.permanentRefusal?{permanentRefusal:null}:{})) }
        : candidate);
      changes.failed?.(remaining.find(candidate => candidate.operationId === entry.operationId));
      break;
    }
  }
  return remaining;
}

export async function flushDurableCashQueue(queue, key, replay) {
  return withQueueReplayLock(key, () => replayCashOutboxEntries(queue.list(), replay, {
    acknowledged: queue.remove, failed: queue.put,
  }), () => {});
}
