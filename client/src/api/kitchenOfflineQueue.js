import { durableQueue, withQueueReplayLock } from './durableLocalQueue';
import {
  performRestaurantKitchenCourseAction,
  performRestaurantKitchenItemAction,
  performRestaurantKitchenOrderAction,
  updateFoodOrderStatus,
} from './food';

const STORAGE_KEY = 'oxsteed:kitchen:pending-actions:v1';

const openQueue = () => durableQueue(STORAGE_KEY);
const notify = () => window.dispatchEvent(new CustomEvent('oxsteed:kitchen-queue-changed'));
export function pendingKitchenActionCount(restaurantId) {
  try { return openQueue().list().filter(entry => String(entry.restaurantId) === String(restaurantId)).length; }
  catch { return 0; }
}
export function enqueueKitchenAction(entry) {
  const queue = openQueue();
  if (!queue.list().some(item => item.id === entry.id)) {
    queue.put({ ...entry, queuedAt: new Date().toISOString(), attempts: 0 });
    notify();
  }
}

async function dispatch(entry) {
  if (entry.type === 'item_action') {
    return performRestaurantKitchenItemAction(entry.restaurantId, entry.entityId, entry.payload);
  }
  if (entry.type === 'course_action') {
    return performRestaurantKitchenCourseAction(entry.restaurantId, entry.orderId, entry.courseNumber, entry.payload);
  }
  if (entry.type === 'order_action') {
    return performRestaurantKitchenOrderAction(entry.restaurantId, entry.entityId, entry.payload);
  }
  if (entry.type === 'order_status') {
    return updateFoodOrderStatus(entry.restaurantId, entry.entityId, entry.payload.status, entry.payload);
  }
  throw new Error(`Unsupported queued kitchen action: ${entry.type}`);
}

function responseErrorCode(error) {
  const data = error?.response?.data;
  return data?.code || data?.error?.code || null;
}

function isSupersededConflict(error) {
  if (error?.response?.status !== 409) return false;
  return new Set([
    'illegal_kitchen_transition',
    'illegal_state_transition',
    'kitchen_ticket_terminal',
    'kitchen_order_terminal',
    'course_action_not_allowed',
  ]).has(responseErrorCode(error));
}

export async function replayKitchenActions(restaurantId) {
  if (!navigator.onLine) return { replayed: 0, pending: pendingKitchenActionCount(restaurantId) };
  const busy = () => ({ replayed: 0, pending: pendingKitchenActionCount(restaurantId) });
  return withQueueReplayLock(STORAGE_KEY, async () => {
    const queue = openQueue();
    let replayed = 0;
    for (const entry of queue.list()) {
      if (String(entry.restaurantId) !== String(restaurantId)) continue;
      try {
        await dispatch(entry);
        queue.remove(entry);
        replayed += 1;
      } catch (error) {
        if (!isSupersededConflict(error)) {
          queue.put({ ...entry, attempts: Number(entry.attempts || 0) + 1 });
          break;
        }
        queue.remove(entry);
      }
    }
    notify();
    return { replayed, pending: pendingKitchenActionCount(restaurantId) };
  }, busy);
}
