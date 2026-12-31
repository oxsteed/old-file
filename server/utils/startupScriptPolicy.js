'use strict';
const fs = require('fs');
const path = require('path');

// Generated from the four explicit trusted startup snippets in the immutable
// client build. Missing/malformed manifests fail closed (no inline execution).
function startupScriptHashes(distDirectory) {
  try {
    const hashes=JSON.parse(fs.readFileSync(path.join(distDirectory,'.vite/startup-script-hashes.json'),'utf8'));
    return Array.isArray(hashes)&&hashes.length===4&&hashes.every(value=>typeof value==='string'&&/^'sha256-[A-Za-z0-9+/]{43}='$/.test(value)) ? hashes : [];
  } catch { return []; }
}

/** Allowed external script origins — mirrored on script-src and script-src-elem for consistent browser behavior */
const SCRIPT_SOURCES = [
  "'self'",
  'https://js.stripe.com',
  'https://www.googletagmanager.com',
  'https://www.google-analytics.com',
  // Cloudflare Web Analytics beacon when proxied via CF
  'https://static.cloudflareinsights.com',
  // Cloudflare Turnstile widget (verifyCaptcha), e.g. the public delivery estimate
  'https://challenges.cloudflare.com',
];

function startupScriptSources(distDirectory) { return [...SCRIPT_SOURCES,...startupScriptHashes(distDirectory)]; }
module.exports = { startupScriptHashes, startupScriptSources };
