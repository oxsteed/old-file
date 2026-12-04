'use strict';

/**
 * Bridges the legacy launch-visibility map onto the access control center:
 * a launch key stays true only when its env value is true AND this person
 * may use the registry feature that owns it.
 */

const registry = require('./featureRegistry');
const { featureKeyForLaunchKey } = require('./featureCatalog');

async function resolveLaunchVisibilityFor(base, user, req) {
  const out = { ...base };
  const previewAs = req?.get ? req.get('X-OxSteed-Preview-As') : null;
  await Promise.all(Object.keys(out).map(async (launchKey) => {
    if (!out[launchKey]) return;
    const featureKey = featureKeyForLaunchKey(launchKey);
    if (!featureKey) return;
    const decision = await registry.resolveAccess(featureKey, user, { previewAs });
    out[launchKey] = decision.allowed;
  }));
  return out;
}

module.exports = { resolveLaunchVisibilityFor };
