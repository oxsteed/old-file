'use strict';

// Runner Phase 0 (D-2296): one shared job contract. The state machine and
// the per-actor allowed_actions projection live here so the dashboard,
// offers, status endpoint, and client never guess legal transitions or
// field names independently. Phase 1+ builds runner mode/dispatch on this.

const TASK_STATUSES = ['Queued', 'Assigned', 'Ready', 'Picked up', 'En route', 'Completed', 'Issue', 'Cancelled'];

const TASK_TRANSITIONS = {
  Queued: new Set(['Assigned', 'Cancelled']),
  Assigned: new Set(['Ready', 'Issue', 'Cancelled']),
  Ready: new Set(['Picked up', 'Issue', 'Cancelled']),
  'Picked up': new Set(['En route', 'Issue']),
  'En route': new Set(['Completed', 'Issue']),
  Issue: new Set(['Assigned', 'Ready', 'Picked up', 'En route', 'Cancelled']),
  Completed: new Set(),
  Cancelled: new Set(),
};

const STATUS_KEYS = {
  Queued: 'queued',
  Assigned: 'assigned',
  Ready: 'ready',
  'Picked up': 'picked_up',
  'En route': 'en_route',
  Completed: 'completed',
  Issue: 'issue',
  Cancelled: 'cancelled',
};

function statusKey(status) {
  return STATUS_KEYS[status] || 'queued';
}

// Primary forward action per status for the assigned runner (or manager).
// Issue recovery is one entry per legal target so the client renders the
// exact recovery choices the server will accept.
function allowedActions(task, { canManage = false, userId = null } = {}) {
  const isAssignee = task.assigned_to != null && userId != null
    && String(task.assigned_to) === String(userId);
  if (!canManage && !isAssignee) return [];
  const actions = [];
  switch (task.status) {
    case 'Assigned':
      actions.push({ action: 'mark_ready', to_status: 'Ready' });
      break;
    case 'Ready':
      actions.push({ action: 'mark_picked_up', to_status: 'Picked up' });
      break;
    case 'Picked up':
      actions.push({ action: 'start_delivery', to_status: 'En route' });
      break;
    case 'En route':
      actions.push({ action: 'mark_delivered', to_status: 'Completed' });
      actions.push({ action: 'log_proof' });
      actions.push({ action: 'share_location' });
      break;
    case 'Issue':
      for (const target of TASK_TRANSITIONS.Issue) {
        if (target === 'Cancelled' && !canManage) continue;
        actions.push({ action: 'recover', to_status: target });
      }
      break;
    case 'Completed':
      if (task.cash_collection_required) actions.push({ action: 'create_settlement' });
      break;
    default:
      break;
  }
  if (!['Completed', 'Cancelled'].includes(task.status)) {
    actions.push({ action: 'report_issue' });
  }
  return actions;
}

function formatDeliveryAddress(address) {
  if (!address || typeof address !== 'object') return null;
  const parts = [
    address.line1 || address.line_1 || address.street,
    address.line2 || address.line_2,
    address.city,
    address.state,
    address.postalCode || address.postal_code || address.zip,
  ].filter((part) => typeof part === 'string' && part.trim());
  return parts.length ? parts.join(', ') : null;
}

function deliveryArea(address) {
  if (!address || typeof address !== 'object') return null;
  const city = typeof address.city === 'string' && address.city.trim() ? address.city.trim() : null;
  const state = typeof address.state === 'string' && address.state.trim() ? address.state.trim() : null;
  return [city, state].filter(Boolean).join(', ') || null;
}

// Narrow job projection. `revealAddress` is true only for the assigned
// runner and managers; offers get area only. No SELECT * fields, no
// customer phone/email, no other-runner data, no precise coordinates.
function projectRunnerTask(row, { canManage = false, userId = null, revealAddress = true } = {}) {
  const address = row.delivery_address_json || null;
  const cashDue = row.cash_collection_required ? Number(row.total_cents || 0) : 0;
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    location_id: row.location_id ?? null,
    store_name: row.store_name || null,
    food_order_id: row.food_order_id ?? null,
    order_reference: row.order_reference,
    order_number: row.queue_number ?? null,
    stop_name: row.stop_name,
    task_type: row.task_type,
    status: row.status,
    status_key: statusKey(row.status),
    route_window: row.route_window || null,
    customer_name: row.customer_name || null,
    delivery_address: revealAddress ? formatDeliveryAddress(address) : null,
    delivery_area: deliveryArea(address),
    delivery_instructions: revealAddress
      ? (address?.instructions || address?.notes || null)
      : null,
    contact_rule: revealAddress ? (row.customer_contact_rule || null) : null,
    items_summary: row.items_summary || null,
    item_count: row.item_count == null ? null : Number(row.item_count),
    cash_collection_required: Boolean(row.cash_collection_required),
    cash_due_cents: cashDue,
    delivery_fee_cents: Number(row.delivery_fee_cents || 0),
    tip_cents: Number(row.tip_cents || 0),
    total_cents: Number(row.total_cents || 0),
    currency_code: row.currency_code || 'USD',
    payment_status: row.payment_status || null,
    requires_proof: Boolean(row.requires_proof),
    assigned_to: row.assigned_to ?? null,
    offer_expires_at: row.offer_expires_at || null,
    pickup_eta_at: row.pickup_eta_at || null,
    delivery_eta_at: row.delivery_eta_at || null,
    promised_at: row.promised_at || null,
    picked_up_at: row.picked_up_at || null,
    completed_at: row.completed_at || null,
    created_at: row.created_at,
    allowed_actions: revealAddress
      ? allowedActions(row, { canManage, userId })
      : [{ action: 'claim' }, { action: 'decline' }],
  };
}

// SQL fragment: task rows joined to the minimum order/store facts the job
// card needs. Items summary is aggregated server-side, never client-guessed.
const RUNNER_TASK_SELECT = `
  t.id, t.restaurant_id, t.location_id, t.food_order_id, t.order_reference,
  t.stop_name, t.task_type, t.status, t.route_window, t.customer_contact_rule,
  t.requires_proof, t.cash_collection_required, t.assigned_to,
  t.offer_expires_at, t.pickup_eta_at, t.delivery_eta_at, t.picked_up_at,
  t.completed_at, t.created_at,
  loc.name AS store_name,
  o.queue_number, o.guest_name AS customer_name, o.total_cents,
  o.delivery_fee_cents, o.tip_cents, o.currency_code, o.payment_status,
  o.promised_at,
  COALESCE(o.metadata->'deliveryAddress', o.metadata->'delivery_address') AS delivery_address_json,
  (SELECT string_agg(oi.quantity || 'x ' || oi.item_name, ', ' ORDER BY oi.id)
     FROM food_order_items oi WHERE oi.order_id = o.id) AS items_summary,
  (SELECT COALESCE(SUM(oi.quantity), 0) FROM food_order_items oi WHERE oi.order_id = o.id) AS item_count`;

const RUNNER_TASK_JOINS = `
  LEFT JOIN food_orders o ON o.id = t.food_order_id
  LEFT JOIN restaurant_locations loc ON loc.id = t.location_id`;

module.exports = {
  TASK_STATUSES,
  TASK_TRANSITIONS,
  STATUS_KEYS,
  statusKey,
  allowedActions,
  formatDeliveryAddress,
  deliveryArea,
  projectRunnerTask,
  RUNNER_TASK_SELECT,
  RUNNER_TASK_JOINS,
};
