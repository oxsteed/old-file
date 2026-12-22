// server/utils/validateEnv.js
// Called once at startup. Exits the process if any REQUIRED var is missing
// so the container fails fast and loudly instead of silently misbehaving.

const logger = require('./logger');
const { parseDatabaseUrl } = require('./databaseConfig');

const REQUIRED = [
  'JWT_SECRET',
  'DATABASE_URL',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'ENCRYPTION_KEY',
  // Dedicated signed-download secret (key separation): storage must never
  // fall back to the JWT secret or a hardcoded constant.
  'SIGNED_URL_SECRET',
  // Dec 1 audit batch (B18, D-1148): the Careers guest-IP pepper. The old
  // fallbacks (JWT_SECRET, then the literal 'careers-ip') made guest-IP
  // hashes effectively unkeyed; the pepper is required at boot.
  'CAREERS_IP_PEPPER',
];

// Missing these disables the corresponding feature, not the entire API.
const RETIRED_AI_KEYS = ['OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'META_AI_API_KEY'];

const OPTIONAL = [
  ['SENTRY_DSN',               'Server error monitoring unavailable; Credit production activation disabled'],
  ['SECURITY_ALERT_EMAIL',     'Security incident email alerts use the default recipient'],
  ['SLACK_SECURITY_WEBHOOK',   'Slack security incident alerts disabled'],
  ['CLAMAV_HOST',              'ClamAV malware scanning unavailable unless static validation is approved'],
  ['AWS_ACCESS_KEY_ID',        'S3 file uploads disabled'],
  ['AWS_SECRET_ACCESS_KEY',    'S3 file uploads disabled'],
  ['AWS_REGION',               'Amazon Location and S3 region defaults are unavailable'],
  ['AWS_GEO_PLACES_ENABLED',   'Amazon Location Places v2 disabled'],
  ['AWS_GEO_ROUTES_ENABLED',   'Amazon Location Routes v2 disabled'],
  ['RESEND_API_KEY',           'Transactional emails disabled'],
  ['TWILIO_ACCOUNT_SID',       'SMS / OTP via Twilio disabled'],
  ['TWILIO_RELAY_NUMBER_PICKUP', 'Delivery phone relay disabled for pickup stops: drivers get no call link there'],
  ['TWILIO_RELAY_NUMBER_DROPOFF', 'Delivery phone relay disabled for dropoff stops: drivers get no call link there'],
  ['DIDIT_WEBHOOK_SECRET',     'Didit identity webhooks disabled'],
  ['CHECKR_API_KEY',           'Background checks disabled'],
  ['CHECKR_WEBHOOK_SECRET',    'Checkr webhooks disabled'],
  ['SUPPORT_CHANNEL_WEBHOOK_SECRET', 'Support channel webhooks disabled unless channel-specific secrets are configured'],
  ['TELEMATICS_SAMSARA_WEBHOOK_SECRET', 'Samsara telematics webhooks disabled'],
  ['TELEMATICS_MOTIVE_WEBHOOK_SECRET', 'Motive telematics webhooks disabled'],
  ['TELEMATICS_GEOTAB_WEBHOOK_SECRET', 'Geotab telematics webhooks disabled'],
  ['TELEMATICS_VERIZON_CONNECT_WEBHOOK_SECRET', 'Verizon Connect telematics webhooks disabled'],
  ['OLLAMA_URL',               'AI support chat, triage, drafts and AI translation disabled (self-hosted Ollama is the only AI provider)'],
  ['GOOGLE_MAPS_API_KEY',      'Geocoding / distance features disabled'],
  ['STRIPE_PUBLISHABLE_KEY', 'Marketplace card checkout and mobile payment setup unavailable'],
  ['STRIPE_CONNECT_WEBHOOK_SECRET', 'Connected-account webhook reconciliation unavailable'],
  ['STRIPE_IDENTITY_WEBHOOK_SECRET', 'Stripe Identity webhook verification unavailable'],
  ['STRIPE_CLIENT_ID', 'Business Stripe OAuth onboarding unavailable; helper Express onboarding is separate'],
];

function looksLikePlaceholder(value) {
  if (!value) return false;
  const lowered = String(value).toLowerCase();
  return [
    'placeholder',
    'change-me',
    'change_this',
    'replace-me',
    'replace_this',
    'todo',
    'test_only',
    'dev-',
  ].some((token) => lowered.includes(token));
}

function warnIfSuspicious(key, note) {
  const value = process.env[key];
  if (!value) return;

  const lowered = String(value).toLowerCase();
  if (
    looksLikePlaceholder(lowered) ||
    (key === 'STRIPE_SECRET_KEY' && lowered.startsWith('sk_test_')) ||
    (key === 'STRIPE_WEBHOOK_SECRET' && lowered.startsWith('whsec_test_')) ||
    (key === 'JWT_SECRET' && lowered.length < 32)
  ) {
    logger.warn('Suspicious environment variable value detected', { key, impact: note });
  }
}

function getProductionConfigurationErrors(env = process.env) {
  if ((env.NODE_ENV || 'production') !== 'production') return [];

  const errors = [];
  errors.push(...require('../growth/config').configurationErrors(env));
  const requiredProductionSecrets = [
    'JWT_SECRET',
    'DATABASE_URL',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'ENCRYPTION_KEY',
    'OXSTEED_CREDIT_LEDGER_HMAC_SECRET',
    'SIGNED_URL_SECRET',
  ];
  requiredProductionSecrets.forEach((key) => {
    if (!env[key]) {
      errors.push(`${key} is required in production`);
    } else if (looksLikePlaceholder(env[key])) {
      errors.push(`${key} contains a placeholder value`);
    }
  });
  if (env.DATABASE_URL) {
    try {
      parseDatabaseUrl(env.DATABASE_URL);
    } catch (error) {
      errors.push(`DATABASE_URL is invalid: ${error.message}`);
    }
  }
  for (const key of ['OXSTEED_KEK', 'OXSTEED_TIN_HMAC_KEY']) {
    if (env[key] && !/^[a-fA-F0-9]{64}$/.test(String(env[key]).trim())) {
      errors.push(`${key} must be exactly 64 hexadecimal characters (32 bytes)`);
    }
  }
  if (env.OXSTEED_DEK_KEYRING) {
    try {
      require('./encryptionKeyring').loadKeyring(env);
    } catch (keyringErr) {
      errors.push(`OXSTEED_DEK_KEYRING is invalid: ${keyringErr.message}`);
    }
  }
  // Restricted keys (rk_live_) are the target shape; a test key of any
  // kind, a publishable key in the secret slot, or a test/live mismatch
  // with the publishable key can never take production payments.
  const { classifyStripeKey } = require('../services/stripeKeyReadiness');
  const appKey = classifyStripeKey(env.STRIPE_SECRET_KEY);
  if (appKey.mode === 'test') {
    errors.push('STRIPE_SECRET_KEY must use a live Stripe key in production');
  }
  if (appKey.kind === 'publishable') {
    errors.push('STRIPE_SECRET_KEY holds a publishable key; use a secret or restricted key');
  }
  const publishableKey = classifyStripeKey(env.STRIPE_PUBLISHABLE_KEY);
  if (publishableKey.kind === 'publishable' && appKey.mode !== 'unknown'
    && publishableKey.mode !== appKey.mode) {
    errors.push('STRIPE_PUBLISHABLE_KEY mode must match STRIPE_SECRET_KEY mode');
  }
  if (String(env.STRIPE_WEBHOOK_SECRET || '').toLowerCase().startsWith('whsec_test_')) {
    errors.push('STRIPE_WEBHOOK_SECRET must use a live Stripe signing secret in production');
  }
  return errors;
}

module.exports = function validateEnv() {
  const missing = REQUIRED.filter(k => !process.env[k]);

  if (missing.length > 0) {
    logger.error('Missing required environment variables', { missing });
    console.error('');
    console.error('╔══════════════════════════════════════════════════════╗');
    console.error('║  [FATAL] Missing required environment variables       ║');
    console.error('╠══════════════════════════════════════════════════════╣');
    missing.forEach(k => console.error(`║  ✗ ${k.padEnd(50)}║`));
    console.error('╚══════════════════════════════════════════════════════╝');
    console.error('');
    console.error('Set these variables and restart the server.');
    process.exit(1);
  }

  if (process.env.JWT_SECRET.length < 32) {
    logger.error('JWT_SECRET must be at least 32 characters');
    console.error('');
    console.error('╔══════════════════════════════════════════════════════╗');
    console.error('║  [FATAL] JWT_SECRET must be at least 32 characters   ║');
    console.error('╚══════════════════════════════════════════════════════╝');
    console.error('');
    process.exit(1);
  }

  // Dec 1 audit batch (B18, D-1148): the pepper must be a real secret, not
  // a short placeholder.
  if (process.env.CAREERS_IP_PEPPER.length < 32) {
    logger.error('CAREERS_IP_PEPPER must be at least 32 characters');
    console.error('');
    console.error('╔══════════════════════════════════════════════════════╗');
    console.error('║  [FATAL] CAREERS_IP_PEPPER must be at least 32 chars ║');
    console.error('╚══════════════════════════════════════════════════════╝');
    console.error('');
    process.exit(1);
  }

  if (!/^[a-fA-F0-9]{64}$/.test(process.env.ENCRYPTION_KEY || '')) {
    logger.error('ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes)');
    process.exit(1);
    return;
  }

  // Encryption Phase 1 keyring: malformed KEK / wrapped DEK keyring /
  // missing active purpose key fails startup closed in every environment.
  // ENCRYPTION_KEY remains required in this phase as the legacy v1 read
  // key and bootstrap KEK source; see docs/encryption-keyring-runbook.md
  // for the rotation path that retires it.
  try {
    const keyringState = require('./encryptionKeyring').validateKeyringOrThrow();
    logger.info('Encryption keyring validated', keyringState);
    if (keyringState.mode === 'bootstrap-derived') {
      logger.warn('Encryption keyring is in bootstrap-derived mode; set OXSTEED_KEK and OXSTEED_DEK_KEYRING to complete key separation (runbook)');
    }
  } catch (keyringErr) {
    logger.error('Encryption keyring configuration is invalid; refusing to start', { error: keyringErr.message });
    process.exit(1);
    return;
  }

  const productionConfigurationErrors = getProductionConfigurationErrors();
  if (productionConfigurationErrors.length > 0) {
    logger.error('Unsafe production environment configuration', {
      variables: productionConfigurationErrors,
    });
    console.error('Production startup blocked: replace placeholder or test credentials before accepting traffic.');
    process.exit(1);
    return;
  }

  // Security review 2026-11-10 F-04: external AI providers were removed. A
  // leftover key is ignored, but say so loudly so nobody assumes it is used.
  RETIRED_AI_KEYS.forEach((key) => {
    if (String(process.env[key] || '').trim()) {
      logger.warn('Retired external AI provider key is set and ignored (self-hosted Ollama only)', { key });
    }
  });

  OPTIONAL.forEach(([key, note]) => {
    if (!process.env[key]) {
      logger.warn('Optional environment variable not set', { key, impact: note });
    }
  });

  // Review P3-6-F09: prominent startup warning for the tiered upload-malware
  // posture. Public media paths (restaurant media, media creator posts)
  // fail closed without a real scanner. General uploads accept files on
  // static validation only (magic bytes, extension allowlist, EICAR
  // signature) unless FILE_SCAN_REQUIRE_MALWARE forces fail-closed. This is
  // a deliberate availability trade-off; see services/fileScanService.js.
  try {
    const scanStatus = require('../services/fileScanService').getStatus();
    if (!scanStatus.configured && !scanStatus.required) {
      logger.warn('UPLOAD MALWARE POSTURE: static validation only', {
        impact: 'General uploads accept files without a real malware scan (magic bytes, extension allowlist, and the EICAR test signature only). Public media uploads are blocked (503) until a scanner is configured.',
        remediation: 'Set CLAMAV_HOST (and CLAMAV_PORT) to enable ClamAV scanning, or set FILE_SCAN_REQUIRE_MALWARE=true to block all uploads until a scanner is reachable.',
        adminSurface: 'GET /api/monitoring/upload-security (manage_operations grant)',
      });
      console.error('');
      console.error('[WARN] Upload malware posture: STATIC VALIDATION ONLY (no ClamAV configured).');
      console.error('       General uploads skip real malware scanning; public media uploads 503.');
      console.error('       Set CLAMAV_HOST or FILE_SCAN_REQUIRE_MALWARE=true to change this.');
      console.error('');
    }
  } catch (warnErr) {
    logger.warn('Could not evaluate upload malware posture at startup', { error: warnErr.message });
  }

  if ((process.env.NODE_ENV || 'production') === 'production' && process.env.SENTRY_ENABLED === 'false') {
    logger.warn('Server error monitoring is explicitly disabled', {
      impact: 'OxSteed Credit production activation disabled',
    });
  }

  warnIfSuspicious('JWT_SECRET', 'Auth tokens may be easy to guess');
  warnIfSuspicious('ENCRYPTION_KEY', 'Stored secrets may not be protected');
  warnIfSuspicious('SIGNED_URL_SECRET', 'Signed download URLs may be forgeable');
  warnIfSuspicious('STRIPE_SECRET_KEY', 'Payments may be using test or placeholder credentials');
  warnIfSuspicious('STRIPE_WEBHOOK_SECRET', 'Webhook verification may be using test or placeholder credentials');

  try {
    require('../services/mediaSafetyPolicy').logPolicyStartupWarnings();
  } catch (err) {
    logger.warn('Media safety startup checks skipped', { message: err.message });
  }

  logger.info('All required environment variables present');
};

module.exports.getProductionConfigurationErrors = getProductionConfigurationErrors;
module.exports.looksLikePlaceholder = looksLikePlaceholder;
