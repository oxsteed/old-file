'use strict';

const crypto = require('node:crypto');
const {withTransaction} = require('../../utils/transaction');
const {uuid, shape, code, units, fail} = require('../warehouseCustodyInput');
const x12 = require('./x12');

const maxBytes = 65536;
const deny = () => fail('signature',401);
function required(condition) {
  if (!condition) fail('document');
}

// JSON.parse silently keeps the last duplicate property. Check keys (including
// escaped spellings) and bound nesting before projecting the signed bytes.
function json(text) {
  // Validate token boundaries first so an unterminated string cannot
  // trigger repeated scans of malformed input. Byte size is bounded above.
  try { JSON.parse(text); } catch { fail('document'); }
  const stack = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
    const value = token[0];
    if (value === '{' || value === '[') {
      required(stack.length < 32);
      stack.push(new Set());
    } else if (value === '}' || value === ']') {
      stack.pop();
    } else if (/^\s*:/.test(text.slice(token.index+value.length))) {
      const names = stack.at(-1);
      let key;
      try { key = JSON.parse(value); } catch { fail('document'); }
      required(names && !names.has(key));
      names.add(key);
    }
  }
  try {
    return JSON.parse(text, (key, value, context) => {
      // Node 22 preserves the token. Never round a Shopify variant/order
      // identity or allow a fractional/exponent quantity to become an integer.
      if (typeof value === 'number' && ['id','variant_id','quantity'].includes(key)) {
        if (!/^[1-9]\d{0,18}$/.test(context?.source)) return null;
        return context.source;
      }
      return value;
    });
  } catch { fail('document'); }
}

function normalize(provider, text, headers) {
  if (provider === 'x12') return x12.parse(text);
  const body = json(text);
  let kind, reference, lines, sender = null;
  if (provider === 'shopify') {
    sender = headers['x-shopify-shop-domain'];
    if (headers['x-shopify-topic'] !== 'orders/create' || typeof sender !== 'string'
      || !/^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/.test(sender)) deny();
    required(typeof body?.id === 'string' && /^[1-9]\d{0,18}$/.test(body.id)
      && body.admin_graphql_api_id === 'gid://shopify/Order/'+body.id
      && Array.isArray(body.line_items) && body.line_items.length <= 50);
    reference = body.id;
    kind = 'orders/create';
    // A variant mapping is explicit and unique across Shopify connections.
    // Do not infer warehouse identity from a mutable SKU, a header or a URL.
    lines = body.line_items.map(row => {
      required(typeof row?.variant_id === 'string' && /^[1-9]\d{0,18}$/.test(row.variant_id));
      return {item:row.variant_id,units:units(row.quantity),uom:'EA'};
    });
  } else {
    shape(body,['version','type','reference','lines']);
    required(body.version === 1 && ['order.created','asn.created'].includes(body.type)
      && Array.isArray(body.lines) && body.lines.length <= 50);
    kind = body.type;
    reference = code(body.reference);
    required(reference === body.reference);
    lines = body.lines.map(row => {
      shape(row,['item','units','uom']);
      required(code(row.item) === row.item && code(row.uom) === row.uom);
      return {item:row.item, units:units(row.units), uom:row.uom};
    });
  }
  required(lines.length && lines.every(row => row.units !== '0')
    && new Set(lines.map(row => row.item)).size === lines.length);
  return {kind, reference, lines, sender};
}

// Trusted, local binding supplied at composition time. No credential lookup
// from request metadata, process configuration, database secrets or URLs.
async function binding(resolve, connectionId, direction) {
  const result = await resolve({connectionId,direction});
  if (result?.connectionId !== connectionId || result.direction !== direction
    || !['shopify','erp','x12'].includes(result.provider)
    || typeof result.secret !== 'string' || Buffer.byteLength(result.secret) < 32) deny();
  return result;
}

async function verify(resolve, connectionId, headers, raw) {
  if (!Buffer.isBuffer(raw) || !raw.length || raw.length > maxBytes || !headers) deny();
  const bytes = Buffer.from(raw);
  const {provider,secret} = await binding(resolve,connectionId,'inbound');
  const mac = crypto.createHmac('sha256',secret);
  const shop = provider === 'shopify';
  const delivery = headers[shop?'x-shopify-webhook-id':'x-oxsteed-delivery-id'];
  if (typeof delivery !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(delivery)) deny();
  const content = headers['content-type'];
  if (typeof content !== 'string' || (provider === 'x12' ? content !== 'application/edi-x12'
    : !/^application\/json(?:; *charset=utf-8)?$/i.test(content))) deny();
  if (!shop) {
    const timestamp = headers['x-oxsteed-timestamp'];
    if (typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)
      || Math.abs(Math.floor(Date.now()/1000)-Number(timestamp)) > 300) deny();
    mac.update(['wms.v1',provider,connectionId,delivery,timestamp,''].join('\n'));
  }
  const expected = shop ? mac.update(bytes).digest('base64') : 'sha256='+mac.update(bytes).digest('hex');
  const signature = headers[shop?'x-shopify-hmac-sha256':'x-oxsteed-signature'];
  if (typeof signature !== 'string' || Buffer.byteLength(signature) !== expected.length
    || !crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(signature))) deny();
  let text;
  try { text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes); }
  catch { fail('document'); }
  const doc = normalize(provider,text,headers);
  return {provider,delivery,doc,digest:crypto.createHash('sha256').update(bytes).digest('hex')};
}

function receiver(pool,resolve) {
  return async function receive(id,headers,rawBody) {
    const link = uuid(id);
    const {provider,delivery,doc,digest} = await verify(resolve,link,headers,rawBody);
    const params = [link,provider,delivery,digest,doc.kind,doc.reference,doc.related ?? null,
      doc.sender,doc.receiver ?? null,doc.interchange ?? null,doc.group ?? null,doc.transaction ?? null,
      doc.lines.map(l=>l.item),doc.lines.map(l=>l.units),doc.lines.map(l=>l.uom)];
    return withTransaction(pool, async db => {
      await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      const result = await db.query(`SELECT document_id,replay FROM wms_stage_inbound(
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,params);
      const row = result.rows[0];
      if (result.rowCount !== 1 || typeof row?.replay !== 'boolean') fail('changed',409);
      return {id:uuid(row.document_id),replay:row.replay};
    },'wms_stage_inbound');
  };
}

module.exports = {receiver,binding,maxBytes};
