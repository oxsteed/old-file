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

// Proof must be an attested method, not an arbitrary string. One
// allowlist for the online proof endpoint, the handoff path, and
// offline signed proof events.
// Phase 2 (D-2358) adds customer_code, the top of the proof ladder.
const RUNNER_PROOF_METHODS = new Set(['customer_code', 'photo', 'signature', 'customer_name', 'delivery', 'note']);

function normalizeProofMethod(value) {
  if (value === undefined || value === null) return null;
  const canonical = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return RUNNER_PROOF_METHODS.has(canonical) ? canonical : null;
}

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
      // Location is the assigned runner's own signal; a manager viewing
      // the job must never be offered a share action the server rejects.
      if (isAssignee) actions.push({ action: 'share_location' });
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
  // Phase 1 dispatch (D-2318): managers assign from the ready pool and
  // reassign/unassign only before pickup, while custody is still at the
  // store. Picked-up/en-route custody is physical and never reassigned
  // from the board; Issue gets a named exception owner instead.
  if (canManage && task.status === 'Queued' && task.assigned_to == null) {
    actions.push({ action: 'assign' });
  }
  if (canManage && ['Assigned', 'Ready'].includes(task.status) && task.assigned_to != null) {
    actions.push({ action: 'reassign' });
    actions.push({ action: 'unassign' });
  }
  if (canManage && task.status === 'Issue') {
    actions.push({ action: 'assign_issue_owner' });
  }
  // Cancel is a legal manager transition from these states; surface it
  // instead of leaving managers with no allowed action on a Queued job.
  if (canManage && ['Queued', 'Assigned', 'Ready'].includes(task.status)) {
    actions.push({ action: 'cancel', to_status: 'Cancelled' });
  }
  // Report-issue is only offered where Issue is a legal transition (or
  // the job is already in Issue and a further report is meaningful).
  // Queued -> Issue is not in the state machine.
  if (task.status === 'Issue' || TASK_TRANSITIONS[task.status]?.has('Issue')) {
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

// Pre-claim offer projection: explicit whitelist. No customer identity,
// stop/address/instructions/contact rule, order ids/references, item
// detail, route window, totals, or assignee data before claim. Area,
// item count, cash/fee/tip, currency, and timing are the fair-offer facts.
function projectRunnerOffer(row) {
  const address = row.delivery_address_json || null;
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    location_id: row.location_id ?? null,
    store_name: row.store_name || null,
    task_type: row.task_type,
    status: row.status,
    status_key: statusKey(row.status),
    customer_name: null,
    stop_name: null,
    delivery_address: null,
    delivery_area: deliveryArea(address),
    delivery_instructions: null,
    contact_rule: null,
    item_count: row.item_count == null ? null : Number(row.item_count),
    cash_collection_required: Boolean(row.cash_collection_required),
    cash_due_cents: row.cash_collection_required ? Number(row.total_cents || 0) : 0,
    delivery_fee_cents: Number(row.delivery_fee_cents || 0),
    tip_cents: Number(row.tip_cents || 0),
    // Phase 4 (D-2400): payout and bond exposure are pre-claim facts,
    // identical for employee and independent offers (one job contract).
    payout_cents: Number(row.delivery_fee_cents || 0) + Number(row.tip_cents || 0),
    bond_exposure_cents: row.cash_collection_required ? Number(row.total_cents || 0) : 0,
    currency_code: row.currency_code || 'USD',
    offer_expires_at: row.offer_expires_at || null,
    pickup_eta_at: row.pickup_eta_at || null,
    delivery_eta_at: row.delivery_eta_at || null,
    promised_at: row.promised_at || null,
    created_at: row.created_at,
    allowed_actions: [{ action: 'claim' }, { action: 'decline' }],
  };
}

// Narrow job projection for the assigned runner and managers.
// No SELECT * fields, no customer phone/email, no precise coordinates.
function projectRunnerTask(row, { canManage = false, userId = null, revealAddress = true } = {}) {
  if (!revealAddress) return projectRunnerOffer(row);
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
    delivery_address: formatDeliveryAddress(address),
    delivery_area: deliveryArea(address),
    delivery_instructions: address?.instructions || address?.notes || null,
    contact_rule: row.customer_contact_rule || null,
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
    allowed_actions: allowedActions(row, { canManage, userId }),
  };
}

// Mutation receipt projection: identifiers, status, assignment, and
// timing only. Never task notes, stop name, contact rule, last known
// coordinates, creator, or other row internals. Clients refresh the
// dashboard job card for the full assignee/manager projection.
const TASK_SUMMARY_RETURNING = `id, restaurant_id, location_id, food_order_id,
  order_reference, task_type, status, requires_proof,
  cash_collection_required, assigned_to, offer_expires_at, pickup_eta_at,
  delivery_eta_at, picked_up_at, completed_at, created_at, updated_at`;

function projectRunnerTaskSummary(row, { canManage = false, userId = null } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    location_id: row.location_id ?? null,
    food_order_id: row.food_order_id ?? null,
    order_reference: row.order_reference,
    task_type: row.task_type,
    status: row.status,
    status_key: statusKey(row.status),
    requires_proof: Boolean(row.requires_proof),
    cash_collection_required: Boolean(row.cash_collection_required),
    assigned_to: row.assigned_to ?? null,
    offer_expires_at: row.offer_expires_at || null,
    pickup_eta_at: row.pickup_eta_at || null,
    delivery_eta_at: row.delivery_eta_at || null,
    picked_up_at: row.picked_up_at || null,
    completed_at: row.completed_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at || null,
    allowed_actions: allowedActions(row, { canManage, userId }),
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
  o.delivery_fee_cents, o.tip_cents, o.currency_code, o.payment_status, o.payment_method,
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
  RUNNER_PROOF_METHODS,
  normalizeProofMethod,
  allowedActions,
  formatDeliveryAddress,
  deliveryArea,
  projectRunnerTask,
  projectRunnerOffer,
  projectRunnerTaskSummary,
  TASK_SUMMARY_RETURNING,
  RUNNER_TASK_SELECT,
  RUNNER_TASK_JOINS,
};
