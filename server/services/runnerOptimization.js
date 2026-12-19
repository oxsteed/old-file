'use strict';

// Runner Phase 5 optimization checkpoint (D-2341..D-2344): one advisory
// dispatch-optimization engine. It explains a fair offer order, honest ETA
// confidence/risk, consent-based batch proposals, and load-balanced runner
// suggestions. It never assigns, claims, moves money, activates the
// independent tier, or reads decline history / pay / tip as ranking inputs.
// Manual dispatch and self-claim stay exactly as Phases 0/1/3 shipped them.
//
// D-2341: advisory only, default ON, kill switch
//   RUNNER_OPTIMIZATION_ADVISORY_ENABLED=false (per-store switch parked).
// D-2342: fair ranking = readiness + wait + expiry/promised urgency only.
// D-2343: ETA confidence reflects data completeness, never a learned claim.
// D-2344: batches need same store/area/currency, <=3 tasks, <=12 items,
//   promised window <=30 minutes, and explicit runner consent.

const MAX_BATCH_TASKS = 3;
const MAX_BATCH_ITEMS = 12;
const BATCH_WINDOW_MINUTES = 30;
const MAX_SUGGESTIONS = 50;

function optimizationEnabled(env = process.env) {
  const raw = env.RUNNER_OPTIMIZATION_ADVISORY_ENABLED;
  if (raw === undefined || raw === null || raw === '') return true;
  return !['false', '0', 'off', 'no'].includes(String(raw).trim().toLowerCase());
}

function parseTime(value) {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function minutesBetween(laterMs, earlierMs) {
  if (laterMs == null || earlierMs == null) return null;
  return Math.round((laterMs - earlierMs) / 60000);
}

// Honest ETA assessment from the timestamps the job contract already
// carries. Confidence is about evidence, not a prediction model: both
// pickup and delivery ETA plus a promise is high, one ETA is medium, a
// promise alone is low, nothing is unknown. Risk compares the delivery
// ETA (or now, when already past promise with no ETA) to the promise.
function assessEta(task, now = new Date()) {
  const nowMs = parseTime(now) ?? Date.now();
  const pickupMs = parseTime(task?.pickup_eta_at);
  const deliveryMs = parseTime(task?.delivery_eta_at);
  const promisedMs = parseTime(task?.promised_at);
  const etaMs = deliveryMs ?? pickupMs;

  let confidence = 'unknown';
  if (pickupMs != null && deliveryMs != null && promisedMs != null) confidence = 'high';
  else if (etaMs != null && promisedMs != null) confidence = 'medium';
  else if (etaMs != null || promisedMs != null) confidence = 'low';

  let risk = 'unknown';
  if (promisedMs != null) {
    const compareMs = etaMs ?? nowMs;
    const slack = minutesBetween(promisedMs, compareMs);
    if (slack < 0) risk = 'late';
    // An ETA already in the past on an undelivered job is stale evidence,
    // never a clean on-time read.
    else if (slack <= 10 || (etaMs != null && etaMs < nowMs)) risk = 'at_risk';
    else risk = 'on_time';
  }

  return {
    confidence,
    risk,
    eta_at: etaMs == null ? null : new Date(etaMs).toISOString(),
    promised_at: promisedMs == null ? null : new Date(promisedMs).toISOString(),
    minutes_to_promised: promisedMs == null ? null : minutesBetween(promisedMs, nowMs),
    slack_minutes: promisedMs == null || etaMs == null
      ? null
      : minutesBetween(promisedMs, etaMs),
  };
}

// Fair offer score. Inputs are deliberately limited to facts every runner
// can see on the offer card; decline history, fee, and tip are never read,
// so declining cannot hidden-penalize and pay cannot buy queue position.
function fairScore(task, nowMs) {
  const reasons = [];
  let score = 0;
  if (task.status === 'Ready') { score += 40; reasons.push('ready_now'); }
  const createdMs = parseTime(task.created_at);
  const waitMinutes = createdMs == null ? 0 : Math.max(0, minutesBetween(nowMs, createdMs));
  if (waitMinutes >= 15) reasons.push('waiting_longest');
  score += Math.min(waitMinutes, 60);
  const expiresMs = parseTime(task.offer_expires_at);
  if (expiresMs != null) {
    const toExpiry = minutesBetween(expiresMs, nowMs);
    if (toExpiry <= 10) { score += 30; reasons.push('expiring_soon'); }
    else if (toExpiry <= 30) score += 10;
  }
  const eta = assessEta(task, new Date(nowMs));
  if (eta.risk === 'late') { score += 35; reasons.push('eta_risk'); }
  else if (eta.risk === 'at_risk') { score += 20; reasons.push('eta_risk'); }
  else if (eta.minutes_to_promised != null && eta.minutes_to_promised <= 30) {
    score += 10; reasons.push('promised_soon');
  }
  return { score, reasons, eta };
}

// Returns annotated copies in fair order. Stable tie-break: oldest first,
// then id, so equal offers never reshuffle between polls.
function rankOffers(tasks, now = new Date()) {
  const nowMs = parseTime(now) ?? Date.now();
  return (tasks || [])
    .map((task) => {
      const { score, reasons, eta } = fairScore(task, nowMs);
      return { task, score, reasons, eta, createdMs: parseTime(task.created_at) ?? nowMs };
    })
    .sort((a, b) => (b.score - a.score)
      || (a.createdMs - b.createdMs)
      || String(a.task.id).localeCompare(String(b.task.id), undefined, { numeric: true }))
    .map((entry, index) => ({
      ...entry.task,
      fair_rank: index + 1,
      fair_score: entry.score,
      fair_reasons: entry.reasons,
      eta_assessment: entry.eta,
    }));
}

function normalizeArea(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
}

// Consent-based batch proposals over unassigned, pre-pickup tasks only.
// Custody already picked up is physical and never re-batched. Cash is
// flagged for the runner/manager to see; no amount is moved or settled.
function batchSuggestions(tasks, now = new Date()) {
  const nowMs = parseTime(now) ?? Date.now();
  const eligible = (tasks || []).filter((task) => (
    task.assigned_to == null
    && ['Queued', 'Ready'].includes(task.status)
    && normalizeArea(task.delivery_area)
    && parseTime(task.promised_at) != null
  ));
  const groups = new Map();
  for (const task of eligible) {
    const key = [
      task.location_id ?? 'none',
      normalizeArea(task.delivery_area),
      task.currency_code || 'USD',
    ].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(task);
  }

  const suggestions = [];
  for (const group of groups.values()) {
    const ranked = rankOffers(group, new Date(nowMs));
    // Greedy window: anchor on the fairest task, take later tasks whose
    // promise stays inside the food-quality window and item cap.
    const used = new Set();
    for (const anchor of ranked) {
      if (used.has(anchor.id)) continue;
      const anchorPromised = parseTime(anchor.promised_at);
      const batch = [anchor];
      let items = Number(anchor.item_count || 0);
      for (const candidate of ranked) {
        if (candidate.id === anchor.id || used.has(candidate.id)) continue;
        if (batch.length >= MAX_BATCH_TASKS) break;
        const candidateItems = Number(candidate.item_count || 0);
        if (items + candidateItems > MAX_BATCH_ITEMS) continue;
        const candidatePromised = parseTime(candidate.promised_at);
        if (anchorPromised != null && candidatePromised != null
          && Math.abs(minutesBetween(candidatePromised, anchorPromised)) > BATCH_WINDOW_MINUTES) {
          continue;
        }
        batch.push(candidate);
        items += candidateItems;
      }
      if (batch.length < 2) continue;
      batch.forEach((task) => used.add(task.id));
      const promisedTimes = batch.map((t) => parseTime(t.promised_at)).filter((v) => v != null);
      suggestions.push({
        task_ids: batch.map((t) => t.id),
        location_id: anchor.location_id ?? null,
        store_name: anchor.store_name || null,
        delivery_area: anchor.delivery_area,
        currency_code: anchor.currency_code || 'USD',
        item_count: items,
        cash_collection_required: batch.some((t) => Boolean(t.cash_collection_required)),
        earliest_promised_at: promisedTimes.length
          ? new Date(Math.min(...promisedTimes)).toISOString() : null,
        consent_required: true,
        auto_assign: false,
        reasons: ['same_store', 'same_area', 'promised_window'],
      });
      if (suggestions.length >= MAX_SUGGESTIONS) return suggestions;
    }
  }
  return suggestions;
}

// Load-balanced runner suggestion per unassigned task. Simulated custody
// increments as suggestions are made so one idle runner is not suggested
// for every job. Only online, eligible roster members are suggested;
// cash outstanding and decline history never affect the choice.
function dispatchSuggestions(tasks, roster, now = new Date()) {
  const candidates = (roster || [])
    .filter((person) => person.can_take_runner_work !== false && person.presence?.online)
    .map((person) => ({
      user_id: person.user_id,
      display_name: person.display_name || null,
      custody: Number(person.active_custody || 0),
      onlineSinceMs: parseTime(person.presence?.online_since) ?? Number.MAX_SAFE_INTEGER,
      presenceLocationId: person.presence?.location_id ?? null,
      // Tie-break only: working runners before owner/manager accounts.
      roleRank: ['owner', 'manager'].includes(person.role) ? 1 : 0,
    }));
  if (!candidates.length) return [];

  const unassigned = rankOffers(
    (tasks || []).filter((task) => task.assigned_to == null
      && ['Queued', 'Ready'].includes(task.status)),
    now
  ).slice(0, MAX_SUGGESTIONS);

  const suggestions = [];
  for (const task of unassigned) {
    const sorted = candidates
      .filter((person) => person.presenceLocationId == null
        || task.location_id == null
        || String(person.presenceLocationId) === String(task.location_id))
      .sort((a, b) => (a.custody - b.custody)
        || (a.roleRank - b.roleRank)
        || (a.onlineSinceMs - b.onlineSinceMs)
        || String(a.user_id).localeCompare(String(b.user_id)));
    if (!sorted.length) continue;
    const pick = sorted[0];
    const suggestion = {
      task_id: task.id,
      suggested_user_id: pick.user_id,
      suggested_display_name: pick.display_name,
      active_custody_before: pick.custody,
      fair_rank: task.fair_rank,
      auto_assign: false,
      reasons: ['eligible', 'online', 'lowest_custody'],
    };
    pick.custody += 1;
    suggestions.push(suggestion);
  }
  return suggestions;
}

function buildOptimization({ tasks = [], roster = [], now = new Date(), enabled = optimizationEnabled() } = {}) {
  const generatedAt = new Date(parseTime(now) ?? Date.now()).toISOString();
  if (!enabled) {
    return {
      enabled: false, mode: 'advisory', auto_assign: false,
      manual_dispatch_available: true, generated_at: generatedAt,
      ranked_task_ids: [], batch_suggestions: [], dispatch_suggestions: [],
    };
  }
  const ranked = rankOffers(
    tasks.filter((task) => task.assigned_to == null && ['Queued', 'Ready'].includes(task.status)),
    now
  );
  return {
    enabled: true, mode: 'advisory', auto_assign: false,
    manual_dispatch_available: true, generated_at: generatedAt,
    ranked_task_ids: ranked.map((task) => task.id),
    batch_suggestions: batchSuggestions(tasks, now),
    dispatch_suggestions: dispatchSuggestions(tasks, roster, now),
  };
}

module.exports = {
  MAX_BATCH_TASKS,
  MAX_BATCH_ITEMS,
  BATCH_WINDOW_MINUTES,
  optimizationEnabled,
  assessEta,
  rankOffers,
  batchSuggestions,
  dispatchSuggestions,
  buildOptimization,
};
