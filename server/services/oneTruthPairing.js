'use strict';

/**
 * One Truth duplicate-signal linking (decision 10, extended by the
 * email-audit batch B1, D-1008).
 *
 * Users sharing a signal (same phone, same last login IP, ...) form a
 * group. The linear comparison links each member to ONE reference user,
 * the earliest account in the group, so a group of k users yields k-1
 * links instead of k(k-1)/2. A NAT IP shared by 5,000 users is now 4,999
 * links, not ~12.5M.
 *
 * B1: all signals for ONE pair merge into a SINGLE scored card. Two
 * users sharing a phone (3) and an IP (3) are one score-6 High card, not
 * two score-3 Medium cards. The score is the sum of the merged signals'
 * weights, so the score bands at 4 and 6 are reachable and the
 * cross-signal UI (`pair.signals.length > 1`) finally has data. Pair
 * keys are unchanged (`aId:bId`), so existing review state still applies.
 *
 * The old pairwise shape (every pair in every group) is kept for one release
 * behind `?comparison=pairwise` and is marked deprecated in the response.
 * Pair keys are unchanged (`pairKeyFor`), so existing review state still
 * applies to the reference links.
 */

const COMPARISON_MODES = Object.freeze(['linear', 'pairwise']);
const PAIRWISE_DEPRECATION = Object.freeze({
  deprecated: true,
  replacement: 'comparison=linear',
  message: 'Pairwise suspect comparison is deprecated and will be removed in the next release. Use the default linear comparison (each member against the group reference).',
});
const MAX_PAIRWISE_GROUP_SIZE = 100;

function comparisonMode(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return value === 'pairwise' ? 'pairwise' : 'linear';
}

/**
 * groups: [{ signalType, label, weight, userIds }] with userIds ordered
 * earliest account first. Returns { pairs, groups }.
 *
 * options.maxPairs: when set, pairing aborts with a 413
 * (one_truth_pair_limit_exceeded) as soon as the pair count would exceed
 * it, so a dashboard request cannot materialize an unbounded pair array.
 * The limit bounds memory, not coverage: callers must refine scope when
 * it trips. Unset means unbounded (existing callers, tests). The count
 * is of merged pair cards, not of signals.
 */
function linkSignalGroups(groups, mode = 'linear', { maxPairs = null } = {}) {
  const pairs = [];
  const pairByKey = new Map();
  const outGroups = [];
  const push = (aId, bId, g, referenceUserId) => {
    const key = aId < bId ? `${aId}:${bId}` : `${bId}:${aId}`;
    const existing = pairByKey.get(key);
    if (existing) {
      // B1: merge the new signal into the existing card instead of
      // emitting a second card for the same pair.
      if (!existing.signals.some((s) => s.type === g.signalType)) {
        existing.signals.push({ type: g.signalType, label: g.label, weight: g.weight });
        existing.score = existing.signals.reduce((sum, s) => sum + s.weight, 0);
      }
      return;
    }
    const pair = {
      userA: { id: aId }, userB: { id: bId },
      signals: [{ type: g.signalType, label: g.label, weight: g.weight }],
      score: g.weight,
      ...(referenceUserId ? { referenceUserId } : {}),
    };
    pairByKey.set(key, pair);
    pairs.push(pair);
    if (maxPairs !== null && pairs.length > maxPairs) {
      const error = new Error(`Suspect pairs exceed the configured limit (${maxPairs}); refine the scope to review a smaller set.`);
      error.statusCode = 413;
      error.code = 'one_truth_pair_limit_exceeded';
      throw error;
    }
  };
  for (const g of groups) {
    const ids = [...new Set((g.userIds || []).map(String))];
    if (ids.length < 2) continue;
    const referenceUserId = ids[0];
    outGroups.push({ signalType: g.signalType, label: g.label, weight: g.weight, referenceUserId, memberIds: ids, size: ids.length });
    if (mode === 'pairwise') {
      if (ids.length > MAX_PAIRWISE_GROUP_SIZE) {
        const error = new Error('Pairwise comparison is limited to groups of 100; use linear comparison.');
        error.statusCode = 400;
        error.code = 'pairwise_group_too_large';
        throw error;
      }
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) push(ids[i], ids[j], g, null);
    } else {
      for (let i = 1; i < ids.length; i++) push(referenceUserId, ids[i], g, referenceUserId);
    }
  }
  return { pairs, groups: outGroups };
}

module.exports = { COMPARISON_MODES, PAIRWISE_DEPRECATION, comparisonMode, linkSignalGroups, MAX_PAIRWISE_GROUP_SIZE };
