'use strict';
/**
 * JSONB per-value encryption (encryption hardening spec section 8,
 * D-2508). The write-time companion to jsonbClassification: a writer
 * passes its payload plus the operational keys it has inventoried, and
 * gets back a payload safe to persist:
 *
 *   - S1 secret keys throw (never stored, hashed or dropped instead).
 *   - S2/S3 string values encrypt per value as { $enc: "v2..." } under
 *     the jsonb DEK, AAD bound to table + column + key path + row binding
 *     id, so a value transplanted to another key or row fails auth.
 *   - O1 keys and explicitly allowlisted operational keys pass through.
 *   - Unknown keys throw (fail closed): a new key must be classified or
 *     allowlisted by the owning writer, never stored by inertia.
 *
 * Numbers/booleans/null under S2/S3 keys pass through (a count or flag
 * carries no readable content); strings are the leak. Decryption is the
 * exact inverse and only for authorized readers; legacy plaintext values
 * dual-read until the JSONB sweep converts them.
 */
const { encryptValue, decryptValue } = require('../utils/encryptionKeyring');
const { classifyJsonbKey } = require('./jsonbClassification');

const ENC_MARKER = '$enc';
const ENC_JSON_MARKER = '$encJson';

function isEncryptedValue(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && (typeof value[ENC_MARKER] === 'string' || typeof value[ENC_JSON_MARKER] === 'string')
    && Object.keys(value).length === 1);
}

function encryptJsonbPayload(value, { table, column, rowId, operationalKeys = [] } = {}, env = process.env) {
  if (!table || !column) throw new Error('JSONB encryption requires table and column context (fail closed)');
  const operational = new Set(operationalKeys);
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.map((item, i) => walk(item, `${path}[${i}]`));
    if (!node || typeof node !== 'object') return node;
    const out = {};
    for (const [key, child] of Object.entries(node)) {
      const childPath = path ? `${path}.${key}` : key;
      if (isEncryptedValue(child)) { out[key] = child; continue; }
      const { class: cls, protection } = classifyJsonbKey(key);
      if (cls === 'S1' && protection === 'never-stored') {
        throw new Error(`JSONB write blocked: ${childPath} is an S1 secret key and must never be stored`);
      }
      if (cls === 'UNCLASSIFIED' && !operational.has(key)) {
        throw new Error(`JSONB write blocked: ${childPath} is unclassified (fail closed); classify it or allowlist it as operational in the owning writer`);
      }
      if ((cls === 'S2' || cls === 'S3') && typeof child === 'string' && child !== '') {
        out[key] = {
          [ENC_MARKER]: encryptValue(child, {
            purpose: 'jsonb', table, column: `${column}:${childPath}`, rowId,
          }, env),
        };
      } else if ((cls === 'S2' || cls === 'S3') && child && typeof child === 'object') {
        // Arrays/objects under a sensitive key (e.g. scopes, recipients)
        // encrypt whole as JSON so no element leaks as plaintext.
        out[key] = {
          [ENC_JSON_MARKER]: encryptValue(JSON.stringify(child), {
            purpose: 'jsonb', table, column: `${column}:${childPath}`, rowId,
          }, env),
        };
      } else {
        out[key] = walk(child, childPath);
      }
    }
    return out;
  };
  return walk(value, '');
}

function decryptJsonbPayload(value, { table, column, rowId } = {}, env = process.env) {
  if (!table || !column) throw new Error('JSONB decryption requires table and column context (fail closed)');
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.map((item, i) => walk(item, `${path}[${i}]`));
    if (isEncryptedValue(node)) {
      const marker = node[ENC_JSON_MARKER] ? ENC_JSON_MARKER : ENC_MARKER;
      const plain = decryptValue(node[marker], {
        purpose: 'jsonb', table, column: `${column}:${path}`, rowId,
      }, env);
      return marker === ENC_JSON_MARKER ? JSON.parse(plain) : plain;
    }
    if (!node || typeof node !== 'object') return node;
    const out = {};
    for (const [key, child] of Object.entries(node)) {
      out[key] = walk(child, path ? `${path}.${key}` : key);
    }
    return out;
  };
  return walk(value, '');
}

module.exports = { ENC_MARKER, ENC_JSON_MARKER, isEncryptedValue, encryptJsonbPayload, decryptJsonbPayload };
