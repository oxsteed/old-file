// Runner Phase 3 offline checkpoint (D-2337..D-2340): signed offline
// event queue for custody actions, now composing the shared signed
// queue core (signedOfflineQueue.js, portal Phase 2 generalization).
// Storage keys, event shape, and signatures are unchanged: scope fields
// are restaurant_id + task_id, exactly what the server verifies.
// Runner-specific pieces stay here: pending status projection and the
// cached active-job wipe.

import {
  loadQueueState, saveQueueState, queueSignedEvent,
} from './signedOfflineQueue.js';

export {
  canonicalJson, ensureDevice, markDeviceRegistered, applySyncResults,
} from './signedOfflineQueue.js';

const KEY_PREFIX = 'oxsteed.runnerOffline.v1';
export const TERMINAL_GRACE_MS = 15 * 60 * 1000;

function runnerExtra() {
  return { cached_tasks: [], cached_at: null, text_first: false };
}

export function loadOfflineState({ restaurantId, userId, storage = globalThis.localStorage }) {
  return loadQueueState({
    keyPrefix: KEY_PREFIX, scopeId: restaurantId, userId, storage, extra: runnerExtra(),
  });
}

export function saveOfflineState({ restaurantId, userId, storage = globalThis.localStorage }, state) {
  return saveQueueState({ keyPrefix: KEY_PREFIX, scopeId: restaurantId, userId, storage }, state);
}

export async function queueOfflineEvent(state, { restaurantId, taskId, action, payload }) {
  return queueSignedEvent(state, {
    scopeFields: { restaurant_id: Number(restaurantId), task_id: Number(taskId) },
    action,
    payload,
  });
}

// Effective local status for a task with pending events, so the runner
// can keep moving pickup -> en route -> proof through a dead zone. The
// server status label stays visible beside the pending badge.
export function pendingStatusFor(state, taskId) {
  let status = null;
  for (const event of state.pending) {
    if (Number(event.task_id) !== Number(taskId)) continue;
    if (event.action === 'status') status = event.payload.to_status;
    else if (event.action === 'proof') status = 'Completed';
    else if (event.action === 'issue') status = 'Issue';
  }
  return status;
}

export function pendingCountFor(state, taskId) {
  return state.pending.filter((e) => Number(e.task_id) === Number(taskId)).length;
}

// Cache only active assigned jobs (address/instructions needed offline).
// Terminal jobs wipe after a short grace so customer data does not sit
// on a shared device; stale caches are named, never presented as live.
export function cacheActiveTasks(state, tasks, now = Date.now()) {
  const active = (tasks || []).filter((task) => (
    ['Assigned', 'Ready', 'Picked up', 'En route', 'Issue'].includes(task.status)
  ));
  const terminal = (state.cached_tasks || []).filter((task) => (
    ['Completed', 'Cancelled'].includes(task.status)
    && task._terminal_at && now - task._terminal_at < TERMINAL_GRACE_MS
  ));
  return { ...state, cached_tasks: [...active, ...terminal], cached_at: now };
}

export function markCachedTerminal(state, taskId, now = Date.now()) {
  return {
    ...state,
    cached_tasks: (state.cached_tasks || []).map((task) => (
      Number(task.id) === Number(taskId)
        ? { ...task, status: 'Completed', _terminal_at: now }
        : task
    )).filter((task) => !(
      ['Completed', 'Cancelled'].includes(task.status)
      && task._terminal_at && now - task._terminal_at >= TERMINAL_GRACE_MS
    )),
  };
}

export function wipeCachedTasks(state) {
  return { ...state, cached_tasks: [], cached_at: null };
}
