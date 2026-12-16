'use strict';

const { getAiAvailability, peekAiAvailability } = require('./aiAvailability');
const { customerFirstSignup } = require('./access/flags');

function present(name) {
  return typeof process.env[name] === 'string' && process.env[name].trim().length > 0;
}

function capability(available, unavailableReason = 'configuration_missing') {
  return {
    available,
    status: available ? 'available' : 'unavailable',
    ...(available ? {} : { unavailableReason }),
  };
}

function buildCapabilities(ai) {
  return {
    smsOtp: capability(
      present('TWILIO_ACCOUNT_SID') && present('TWILIO_AUTH_TOKEN') && present('TWILIO_PHONE_NUMBER')
    ),
    backgroundChecks: capability(
      present('CHECKR_API_KEY') && present('CHECKR_WEBHOOK_SECRET')
    ),
    // Item 13 (D-2263): AI is available only when the self-hosted Ollama
    // server (the only provider, security review F-04) is verified healthy
    // right now. Configuration alone never counts; unknown fails closed.
    aiSupport: capability(ai?.available === true, 'provider_unavailable'),
    geocoding: capability(present('GOOGLE_MAPS_API_KEY')),
    customerFirstSignup: capability(customerFirstSignup(), 'feature_disabled'),
  };
}

// Synchronous read: last verified health only, fail closed when stale or
// never checked (a background probe is kicked for the next read).
function getPublicCapabilities() {
  return buildCapabilities(peekAiAvailability());
}

// Awaited read for the public endpoint: probes (cached, single-flight)
// so the answer is current truth, never an unverified claim.
async function getPublicCapabilitiesAsync(opts) {
  return buildCapabilities(await getAiAvailability(opts));
}

module.exports = { getPublicCapabilities, getPublicCapabilitiesAsync };
