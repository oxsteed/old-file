'use strict';
const AppError = require('../utils/appError');

function fail(code = 'invalid', status = 400) {
  throw new AppError('Warehouse operation refused', status, 'wms_' + code);
}
function shape(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== fields.length
    || !fields.every(k => Object.hasOwn(value, k))) fail();
}
function uuid(value) {
  if (typeof value !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) fail();
  return value.toLowerCase();
}
function code(value, length = 40) {
  if (typeof value !== 'string' || value.length > length || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value)) fail();
  return value.toUpperCase();
}
function flag(value) {
  if (typeof value !== 'boolean') fail();
  return value;
}
function choice(value, choices) {
  if (!choices.includes(value)) fail();
  return value;
}
// Do not accept floating point JSON numbers where precision affects stock.
function positive(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value) || Number(value)>2147483647) fail('quantity');
  return Number(value);
}
function expiry(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) fail('tracking');
  return value;
}
function receiveLine(line) {
  shape(line,['skuId','quantity','uom','lot','serial','expiry']);
  if (typeof line.quantity !== 'string' || !/^(0|[1-9]\d{0,18})(\.\d{1,6})?$/.test(line.quantity)) fail('quantity');
  return { skuId: uuid(line.skuId), quantity: line.quantity, uom: code(line.uom),
    lot: line.lot === null ? null : code(line.lot), serial: line.serial === null ? null : code(line.serial),
    expiry: expiry(line.expiry) };
}
function baseUnits(line, profile) {
  if (profile.track_lot !== !!line.lot || profile.track_serial !== !!line.serial
    || profile.track_expiry !== !!line.expiry) fail('tracking');
  const [whole,fraction=''] = line.quantity.split('.');
  const n = BigInt(whole+fraction)*BigInt(profile.numerator);
  const d = (10n**BigInt(fraction.length))*BigInt(profile.denominator);
  if (n<=0n || n%d || n/d>9223372036854775807n) fail('quantity');
  if (profile.track_serial && n/d !== 1n) fail('tracking');
  return String(n/d);
}

function normalize(input, internal) {
  const fields = (...keys) => shape(input, ['kind','requestId', ...keys]);
  const kind = input?.kind;
  const requestId = uuid(input?.requestId);
  switch (kind) {
    case 'zone':
      fields('code');
      return { kind, requestId, code: code(input.code) };
    case 'bin':
      fields('code','zoneId','aisle','rack','level','bucket','coldChain','fastPick');
      return { kind, requestId, code: code(input.code), zoneId: uuid(input.zoneId),
        aisle: code(input.aisle), rack: code(input.rack), level: code(input.level),
        bucket: choice(input.bucket,['receiving','stock','quarantine']),
        coldChain: flag(input.coldChain),fastPick: flag(input.fastPick) };
    case 'sku': {
      fields('sku','barcode','variantId','lengthMm','widthMm','heightMm','weightG','baseUom',
        'conversions','trackLot','trackSerial','trackExpiry');
      if (!Array.isArray(input.conversions) || input.conversions.length>12) fail();
      const baseUom = code(input.baseUom);
      const conversions = input.conversions.map(c => {
        shape(c, ['code','numerator','denominator']);
        return { code: code(c.code), numerator: positive(c.numerator), denominator: positive(c.denominator) };
      }).sort((a,b)=>a.code.localeCompare(b.code));
      if (new Set([baseUom,...conversions.map(c=>c.code)]).size !== 1+conversions.length) fail('duplicate_line');
      if (input.trackSerial && baseUom!=='EA') fail('tracking');
      return { kind, requestId, sku: input.sku===null ? null : code(input.sku,100),
        barcode: code(input.barcode,80),variantId: input.variantId===null ? null : uuid(input.variantId),
        lengthMm: positive(input.lengthMm),widthMm: positive(input.widthMm),
        heightMm: positive(input.heightMm),weightG: positive(input.weightG),baseUom,conversions,
        trackLot: flag(input.trackLot),trackSerial: flag(input.trackSerial),trackExpiry: flag(input.trackExpiry) };
    }
    case 'receive': {
      fields('reference','lpn','container','toBin','lines','policyVersion');
      if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length>50) fail();
      const lines = input.lines.map(receiveLine);
      const identity = l => JSON.stringify([l.skuId,l.lot,l.serial,l.expiry]);
      if (new Set(lines.map(identity)).size !== lines.length) fail('duplicate_line');
      lines.sort((a,b)=>identity(a).localeCompare(identity(b)));
      return { kind,requestId,reference: code(input.reference),lpn: code(input.lpn),
        container: choice(input.container,['pallet','tote','carton']),toBin: uuid(input.toBin),
        policyVersion: positive(input.policyVersion),lines };
    }
    case 'putaway':
      fields('lpnId','positionEvent','fromBin','toBin','reason');
      return { kind,requestId,lpnId: uuid(input.lpnId),positionEvent: uuid(input.positionEvent),
        fromBin: uuid(input.fromBin),toBin: uuid(input.toBin),
        reason: choice(input.reason,['passed','damaged','expired','review']) };
    default:
      // No public reservation, outbound, adjustment or relocation API in Phase 1.
      if (internal !== true) fail();
      if (kind==='transfer') {
        fields('lpnId','positionEvent','fromBin','toBin');
        return { kind,requestId,lpnId: uuid(input.lpnId),positionEvent: uuid(input.positionEvent),
          fromBin: uuid(input.fromBin),toBin: uuid(input.toBin),reason:'relocation' };
      }
      if (kind==='reserve') {
        fields('lineId','positionEvent','units');
        if (typeof input.units!=='string' || !/^[1-9]\d{0,18}$/.test(input.units)
            || BigInt(input.units)>9223372036854775807n) fail('quantity');
        return { kind,requestId,lineId:uuid(input.lineId),positionEvent:uuid(input.positionEvent),units:input.units };
      }
      if (kind==='unreserve') {
        fields('reservationId');
        return { kind,requestId,reservationId:uuid(input.reservationId) };
      }
      fail();
  }
}
module.exports = { normalize, baseUnits, fail, uuid };
