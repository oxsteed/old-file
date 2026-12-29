'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

const PRACTICE_PERSONAS = Object.freeze([
  'customer', 'helper', 'business_owner', 'restaurant_owner', 'restaurant_manager', 'restaurant_staff',
  'consultant', 'tool_owner', 'logistics', 'restaurant_runner', 'investor', 'lender',
]);

const contextStorage = new AsyncLocalStorage();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeWorldId(value) {
  const worldId = String(value || '').trim();
  return UUID_PATTERN.test(worldId) ? worldId.toLowerCase() : null;
}

function currentPracticeContext() {
  return contextStorage.getStore() || null;
}

function withPracticeWorld(worldId, callback, persona = null, { userId = null, exclusive = false } = {}) {
  const normalizedWorldId = normalizeWorldId(worldId);
  if (!normalizedWorldId) throw new TypeError('A valid practice world ID is required');
  return contextStorage.run({ worldId: normalizedWorldId, persona, userId, exclusive, system: false }, callback);
}

function withPracticeSystemContext(callback) {
  return contextStorage.run({ worldId: null, system: true }, callback);
}

module.exports = { PRACTICE_PERSONAS, normalizeWorldId, currentPracticeContext, withPracticeWorld, withPracticeSystemContext };
