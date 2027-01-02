'use strict';
// OxSteed Verify wallet passes (spec section 16.2, D-2515).
//
// Real signed artifacts or nothing: an Apple .pkpass is a zip whose
// manifest is PKCS#7-signed with the operator pass certificate; a
// Google Wallet pass is an RS256 save-link JWT signed with the
// operator service account. Signing material is operator env only,
// never generated here, never returned by any endpoint. Incomplete
// or unparseable configuration means the wallet kind is unavailable
// and unseen (orderable-only), not a payload claiming to be a pass.
//
// Pass contents are claims only: OxSteed ID, tier, entity, the QR
// credential token, expiry, and the not-government-ID statement.
// No name (self-asserted), photo, document number, or biometric
// data ever enters a pass.
const crypto = require('crypto');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../middleware/errorHandler');

function fail(msg, code, status = 503) { throw new AppError(msg, status, code); }
function pemFromEnv(name) {
  const raw = process.env[name] || '';
  return raw ? raw.replace(/\\n/g, '\n') : '';
}
function b64url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ── Capability truth ────────────────────────────────────────────────
function appleConfig() {
  const cfg = {
    passTypeId: (process.env.APPLE_WALLET_PASS_TYPE_ID || '').trim(),
    teamId: (process.env.APPLE_WALLET_TEAM_ID || '').trim(),
    certPem: pemFromEnv('APPLE_WALLET_CERT_PEM'),
    keyPem: pemFromEnv('APPLE_WALLET_KEY_PEM'),
    wwdrPem: pemFromEnv('APPLE_WALLET_WWDR_PEM'),
  };
  if (!cfg.passTypeId || !cfg.teamId || !cfg.certPem || !cfg.keyPem || !cfg.wwdrPem) {
    return null;
  }
  try {
    crypto.createPrivateKey(cfg.keyPem);
    pemToDer(cfg.certPem);
    pemToDer(cfg.wwdrPem);
  } catch { return null; }
  return cfg;
}
function googleConfig() {
  const cfg = {
    issuerId: (process.env.GOOGLE_WALLET_ISSUER_ID || '').trim(),
    classId: (process.env.GOOGLE_WALLET_CLASS_ID || '').trim(),
    serviceAccountEmail: (process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL || '').trim(),
    keyPem: pemFromEnv('GOOGLE_WALLET_PRIVATE_KEY_PEM'),
  };
  if (!cfg.issuerId || !cfg.classId || !cfg.serviceAccountEmail || !cfg.keyPem) {
    return null;
  }
  try {
    const key = crypto.createPrivateKey(cfg.keyPem);
    // Google specifies RS256. Never advertise or emit a mislabeled JWT
    // with another key type (including RSA-PSS) or an undersized RSA key.
    if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) return null;
  } catch { return null; }
  return cfg;
}
function walletCapabilities() {
  return {
    apple: Boolean(appleConfig()),
    google: Boolean(googleConfig()),
  };
}

// ── Minimal DER encoder (PKCS#7 SignedData) ─────────────────────────
function derLength(len) {
  if (len < 128) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function tlv(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}
const derSeq = (parts) => tlv(0x30, Buffer.concat(parts));
const derSet = (parts) => tlv(0x31, Buffer.concat(
  [...parts].sort((a, b) => Buffer.compare(a, b))));
const derInt = (bytes) => tlv(0x02, bytes);
const derNull = () => Buffer.from([0x05, 0x00]);
function derOid(arcs) {
  const out = [arcs[0] * 40 + arcs[1]];
  for (const arc of arcs.slice(2)) {
    const stack = [arc & 0x7f];
    let n = arc >> 7;
    while (n > 0) { stack.unshift(0x80 | (n & 0x7f)); n >>= 7; }
    out.push(...stack);
  }
  return tlv(0x06, Buffer.from(out));
}
function derUtcTime(date) {
  const p = (n) => String(n).padStart(2, '0');
  const s = `${p(date.getUTCFullYear() % 100)}${p(date.getUTCMonth() + 1)}`
    + `${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}`
    + `${p(date.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(s, 'ascii'));
}
const OID = {
  data: [1, 2, 840, 113549, 1, 7, 1],
  signedData: [1, 2, 840, 113549, 1, 7, 2],
  contentType: [1, 2, 840, 113549, 1, 9, 3],
  signingTime: [1, 2, 840, 113549, 1, 9, 5],
  messageDigest: [1, 2, 840, 113549, 1, 9, 4],
  sha256: [2, 16, 840, 1, 101, 3, 4, 2, 1],
  rsaEncryption: [1, 2, 840, 113549, 1, 1, 1],
};
const algId = (oid, params) => derSeq(params ? [derOid(oid), params] : [derOid(oid)]);

function pemToDer(pem) {
  const body = String(pem)
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const der = Buffer.from(body, 'base64');
  if (!der.length || der[0] !== 0x30) throw new Error('not a certificate');
  return der;
}
// Read one DER TLV at offset; returns { tag, contentStart, end }.
function readTlv(buf, offset) {
  const tag = buf[offset];
  let lenByte = buf[offset + 1];
  let header = 2;
  let length;
  if (lenByte < 128) {
    length = lenByte;
  } else {
    const count = lenByte & 0x7f;
    length = 0;
    for (let i = 0; i < count; i += 1) length = (length << 8) | buf[offset + 2 + i];
    header = 2 + count;
  }
  return { tag, start: offset, contentStart: offset + header, end: offset + header + length };
}
// Issuer name (raw TLV) and serial number bytes from an X.509 cert:
// Certificate ::= SEQ { tbs SEQ { [0] version?, serial, alg, issuer, ... } }
function certIssuerAndSerial(certDer) {
  const cert = readTlv(certDer, 0);
  const tbs = readTlv(certDer, cert.contentStart);
  let cursor = tbs.contentStart;
  let field = readTlv(certDer, cursor);
  if (field.tag === 0xa0) { cursor = field.end; field = readTlv(certDer, cursor); }
  const serial = certDer.subarray(field.contentStart, field.end);
  cursor = field.end;
  cursor = readTlv(certDer, cursor).end; // signature algorithm
  const issuerField = readTlv(certDer, cursor);
  const issuer = certDer.subarray(issuerField.start, issuerField.end);
  return { issuer, serial };
}

function pkcs7SignDetached(content, certPem, keyPem, wwdrPem, now = new Date()) {
  const certDer = pemToDer(certPem);
  const wwdrDer = pemToDer(wwdrPem);
  const { issuer, serial } = certIssuerAndSerial(certDer);
  const digest = crypto.createHash('sha256').update(content).digest();
  const signedAttrs = [
    derSeq([derOid(OID.contentType), derSet([derOid(OID.data)])]),
    derSeq([derOid(OID.signingTime), derSet([derUtcTime(now)])]),
    derSeq([derOid(OID.messageDigest), derSet([tlv(0x04, digest)])]),
  ];
  // The signature covers the DER encoding of SET OF attributes
  // (tag 0x31), while the field itself is [0] IMPLICIT (tag 0xa0).
  const attrsSet = derSet(signedAttrs);
  const signature = crypto.sign('sha256', attrsSet, {
    key: crypto.createPrivateKey(keyPem),
    padding: crypto.constants.RSA_PKCS1_PADDING,
  });
  const signerInfo = derSeq([
    derInt(Buffer.from([1])),
    derSeq([issuer, derInt(serial)]),
    algId(OID.sha256, derNull()),
    tlv(0xa0, attrsSet.subarray(readTlv(attrsSet, 0).contentStart)),
    algId(OID.rsaEncryption, derNull()),
    tlv(0x04, signature),
  ]);
  const signedData = derSeq([
    derInt(Buffer.from([1])),
    derSet([algId(OID.sha256, derNull())]),
    derSeq([derOid(OID.data)]),
    tlv(0xa0, Buffer.concat([certDer, wwdrDer])),
    derSet([signerInfo]),
  ]);
  return derSeq([derOid(OID.signedData), tlv(0xa0, signedData)]);
}

// ── Zip (stored) and PNG icon ───────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zipStored(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
// Brand-orange square icon with a white inner square. Apple requires
// icon.png in every pass; this is generated, never a user image.
function passIconPng(size = 58) {
  const raw = [];
  for (let y = 0; y < size; y += 1) {
    raw.push(0);
    for (let x = 0; x < size; x += 1) {
      const inner = x > size / 4 && x < (3 * size) / 4
        && y > size / 4 && y < (3 * size) / 4;
      raw.push(...(inner ? [255, 255, 255, 255] : [234, 88, 12, 255]));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(Buffer.from(raw))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// The real OxSteed logo asset, always: the pass icon and logo are
// the shipped brand icon, never a generated substitute. The
// generated square is only a last resort when the asset is absent
// from the deployment, so pass issuance never hard-fails on art.
let cachedLogoIcon = null;
function realLogoIcon() {
  if (cachedLogoIcon) return cachedLogoIcon;
  const candidates = [
    path.join(__dirname, '..', '..', 'client', 'public', 'icons', 'icon-192.png'),
    path.join(__dirname, '..', '..', 'client', 'dist', 'icons', 'icon-192.png'),
  ];
  for (const candidate of candidates) {
    try {
      const data = fs.readFileSync(candidate);
      if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50) {
        cachedLogoIcon = data;
        return data;
      }
    } catch { /* try next candidate */ }
  }
  cachedLogoIcon = passIconPng(58);
  return cachedLogoIcon;
}

// ── Pass builders ───────────────────────────────────────────────────
function buildApplePass({ credentialId, oxsteedId, tier, entity, token, expiresAt }) {
  const cfg = appleConfig();
  if (!cfg) {
    fail('Apple Wallet passes are not available yet. Use the QR credential.',
      'verify_wallet_pass_unavailable');
  }
  const pass = {
    formatVersion: 1,
    passTypeIdentifier: cfg.passTypeId,
    teamIdentifier: cfg.teamId,
    organizationName: 'OxSteed',
    description: 'OxSteed Verify identity credential. Not government identification.',
    serialNumber: credentialId,
    logoText: 'OxSteed Verify',
    foregroundColor: 'rgb(255, 255, 255)',
    backgroundColor: 'rgb(234, 88, 12)',
    labelColor: 'rgb(255, 237, 213)',
    expirationDate: new Date(expiresAt).toISOString(),
    voided: false,
    generic: {
      primaryFields: [{ key: 'oxsteedId', label: 'OXSTEED ID', value: oxsteedId }],
      secondaryFields: [
        { key: 'tier', label: 'TIER', value: `Tier ${tier}` },
        { key: 'entity', label: 'TYPE', value: entity },
      ],
      auxiliaryFields: [{
        key: 'notGov', label: 'NOTICE',
        value: 'Not government identification',
      }],
    },
    barcode: {
      format: 'PKBarcodeFormatQR', message: token,
      messageEncoding: 'iso-8859-1', altText: oxsteedId,
    },
    barcodes: [{
      format: 'PKBarcodeFormatQR', message: token,
      messageEncoding: 'iso-8859-1', altText: oxsteedId,
    }],
  };
  const icon = realLogoIcon();
  const files = [
    { name: 'pass.json', data: Buffer.from(JSON.stringify(pass), 'utf8') },
    { name: 'icon.png', data: icon },
    { name: 'icon@2x.png', data: icon },
    { name: 'logo.png', data: icon },
  ];
  const manifest = {};
  for (const file of files) {
    manifest[file.name] = crypto.createHash('sha1').update(file.data).digest('hex');
  }
  const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8');
  const signature = pkcs7SignDetached(manifestBuf, cfg.certPem, cfg.keyPem, cfg.wwdrPem);
  return zipStored([
    ...files,
    { name: 'manifest.json', data: manifestBuf },
    { name: 'signature', data: signature },
  ]);
}

function buildGoogleSaveUrl({ credentialId, oxsteedId, tier, entity, token, expiresAt }) {
  const cfg = googleConfig();
  if (!cfg) {
    fail('Google Wallet passes are not available yet. Use the QR credential.',
      'verify_wallet_pass_unavailable');
  }
  const classId = cfg.classId.includes('.') ? cfg.classId : `${cfg.issuerId}.${cfg.classId}`;
  const objectId = `${cfg.issuerId}.${String(credentialId).replace(/[^A-Za-z0-9._-]/g, '_')}`;
  const origin = String(process.env.PUBLIC_APP_URL || process.env.APP_URL
    || 'https://oxsteed.com').replace(/\/$/, '');
  const claims = {
    iss: cfg.serviceAccountEmail,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(Date.now() / 1000),
    origins: [origin],
    payload: {
      genericObjects: [{
        id: objectId,
        classId,
        state: 'ACTIVE',
        cardTitle: { defaultValue: { language: 'en', value: 'OxSteed Verify' } },
        header: { defaultValue: { language: 'en', value: oxsteedId } },
        subheader: {
          defaultValue: { language: 'en', value: `Tier ${tier} · ${entity}` },
        },
        textModulesData: [{
          id: 'notGov', header: 'Notice',
          body: 'Not government identification. Verify the QR credential online for current tier and revocation.',
        }],
        barcode: { type: 'QR_CODE', value: token, alternateText: oxsteedId },
        validTimeInterval: { end: { date: new Date(expiresAt).toISOString() } },
      }],
    },
  };
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(claims));
  const signingInput = `${header}.${body}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: crypto.createPrivateKey(cfg.keyPem),
    padding: crypto.constants.RSA_PKCS1_PADDING,
  });
  return `https://pay.google.com/gp/v/save/${signingInput}.${b64url(signature)}`;
}

module.exports = {
  walletCapabilities, buildApplePass, buildGoogleSaveUrl,
  // Exported for the regression gate: structure, never key material.
  pkcs7SignDetached, zipStored, crc32, pemToDer, certIssuerAndSerial,
};
