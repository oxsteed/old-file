'use strict';

/**
 * G17-A13: duplicate links form a chain (duplicate_of_id points at the
 * original). Blocking only the direct 2-cycle lets A->B, B->C, C->A
 * close a longer loop, after which "the original" is undefined and any
 * chain walk spins. Before linking source -> target, walk the target's
 * chain: if it reaches the source, the link would close a cycle.
 *
 * Shared by the access half (access_requests, bigint ids) and the
 * provisioning half (signup_provisioning_requests, uuid ids); ids are
 * compared as strings. The caller supplies the row lookup so each half
 * keeps its own table, transaction and locking.
 */

/**
 * Walk duplicate_of_id links starting at startId. Returns true when the
 * chain reaches soughtId (including startId itself). fetchDuplicateOf(id)
 * resolves to that row's duplicate_of_id, or null/undefined when the row
 * has no link or no longer exists. A pre-existing cycle in stored data
 * terminates the walk instead of looping: the visited set caps it, and
 * maxDepth bounds pathological chains.
 */
async function chainReaches(fetchDuplicateOf, startId, soughtId, { maxDepth = 1000 } = {}) {
  const sought = String(soughtId);
  const visited = new Set();
  let current = startId == null ? null : String(startId);
  for (let depth = 0; current != null && depth <= maxDepth; depth += 1) {
    if (current === sought) return true;
    if (visited.has(current)) return false;
    visited.add(current);
    const next = await fetchDuplicateOf(current);
    current = next == null ? null : String(next);
  }
  return false;
}

module.exports = { chainReaches };
