'use strict';

// D-2393 (logo/loading long-term program): the single server-side source for
// the OxSteed brand mark. Every server-rendered surface that names OxSteed
// (statement, settlement and delivery PDFs) draws this asset; no surface
// substitutes a text tile or wordmark-only header. The client canonical
// assets are client/public/icons/icon.svg + the PNG set beside it, and the
// in-app component is client/src/components/OxSteedIcon.jsx. The gate is
// client/scripts/brandAssets.test.mjs (build:ci). See
// docs/brand-asset-system.md.

const path = require('path');

const OXSTEED_LOGO_PATH = path.join(__dirname, '../assets/brand/oxsteed-logo.png');
const OXSTEED_LOGO_SIZE = 28;

// Draw the mark at (x, y). Returns true when drawn. A missing/corrupt asset
// must never fail a money document, so callers keep their text wordmark.
function drawOxSteedLogo(doc, x, y, size = OXSTEED_LOGO_SIZE) {
  try {
    doc.image(OXSTEED_LOGO_PATH, x, y, { width: size, height: size });
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = { OXSTEED_LOGO_PATH, OXSTEED_LOGO_SIZE, drawOxSteedLogo };
