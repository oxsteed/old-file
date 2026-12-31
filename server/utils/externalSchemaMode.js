'use strict';

const { appMode } = require('../practice/runtime');

// Opt-in only. This is startup dispatch, not a database privilege proof.
// In the standard externally managed mode no migration credential may be
// present in a long-lived application process, even if not currently used.
function usesExternalRuntimeSchema(env = process.env) {
  const value = env.OXSTEED_EXTERNAL_RUNTIME_SCHEMA;
  if (value === undefined || value === '' || value === 'false') return false;
  const refuse = () => {
    throw Object.assign(new Error('Standard external runtime schema configuration refused'), {
      code: 'EXTERNAL_RUNTIME_SCHEMA_REFUSED',
    });
  };
  if (value !== 'true' || appMode(env) !== 'standard'
    || env.PRACTICE_DEPLOYMENT === 'true'
    || Object.prototype.hasOwnProperty.call(env, 'MIGRATION_DATABASE_URL')
    || (env.OXSTEED_MIGRATION_STRATEGY && env.OXSTEED_MIGRATION_STRATEGY !== 'legacy')) refuse();
  return true;
}

module.exports = { usesExternalRuntimeSchema };
