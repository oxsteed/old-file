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

function units(value, signed=false) {
  if (typeof value!=='string' || !/^(0|-?[1-9][0-9]{0,18})$/.test(value)
    || BigInt(value)>9223372036854775807n || BigInt(value)<(signed?-9223372036854775807n:0n)) fail('quantity');
  return value;
}
function temperature(value) {
  if (typeof value!=='string' || !/^-?(0|[1-9][0-9]{0,2})([.][0-9])?$/.test(value)
    || Math.abs(Number(value))>100) fail('temperature');
  return value;
}
function band(input) {
  if (!Object.hasOwn(input,'minC') && !Object.hasOwn(input,'maxC')) return {};
  if (!input.coldChain || Number(input.minC)>Number(input.maxC)) fail('temperature');
  return { minC:temperature(input.minC),maxC:temperature(input.maxC) };
}
function normalize(input, internal) {
  const fields = (...keys) => shape(input, ['kind','requestId', ...keys]);
  const optional = (...keys) => keys.filter(k=>Object.hasOwn(input,k));
  const measurement = () => Object.hasOwn(input,'temperatureC') ? {temperatureC:temperature(input.temperatureC)} : {};
  const kind = input?.kind;
  const requestId = uuid(input?.requestId);
  switch (kind) {
    case 'zone':
      fields('code');
      return { kind, requestId, code: code(input.code) };
    case 'bin':
      fields('code','zoneId','aisle','rack','level','bucket','coldChain','fastPick',...optional('minC','maxC'));
      return { kind, requestId, code: code(input.code), zoneId: uuid(input.zoneId),
        aisle: code(input.aisle), rack: code(input.rack), level: code(input.level),
        bucket: choice(input.bucket,['receiving','stock','quarantine','staging']),
        coldChain: flag(input.coldChain),fastPick: flag(input.fastPick),...band(input) };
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
      fields('reference','lpn','container','toBin','lines','policyVersion',...optional('asnId','temperatureC'));
      if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length>50) fail();
      const lines = input.lines.map(receiveLine);
      const identity = l => JSON.stringify([l.skuId,l.lot,l.serial,l.expiry]);
      if (new Set(lines.map(identity)).size !== lines.length) fail('duplicate_line');
      lines.sort((a,b)=>identity(a).localeCompare(identity(b)));
      return { kind,requestId,reference: code(input.reference),lpn: code(input.lpn),
        container: choice(input.container,['pallet','tote','carton']),toBin: uuid(input.toBin),
        policyVersion: positive(input.policyVersion),lines,
        ...(Object.hasOwn(input,'asnId')?{asnId:uuid(input.asnId)}:{}),...measurement() };
    }
    case 'policy': {
      fields('version','directed','stockZone','requireLot','minimumDays','fastPick','coldChain',...optional('minC','maxC'));
      const days = input.minimumDays===null ? null : Number(units(input.minimumDays));
      if (days>3650 || (input.coldChain && !Object.hasOwn(input,'minC'))) fail('policy');
      return { kind,requestId,version:positive(input.version),directed:flag(input.directed),
        stockZone:input.stockZone===null?null:uuid(input.stockZone),requireLot:flag(input.requireLot),
        minimumDays:days,fastPick:flag(input.fastPick),coldChain:flag(input.coldChain),...band(input) };
    }
    case 'asn': {
      fields('code','lines');
      if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length>50) fail();
      const lines=input.lines.map(l=>{
        shape(l,['skuId','expected','extra','lot','expiry']);
        const expected=units(l.expected), extra=units(l.extra);
        if (expected==='0'||BigInt(expected)+BigInt(extra)>9223372036854775807n) fail('quantity');
        return {skuId:uuid(l.skuId),expected,extra,lot:l.lot===null?null:code(l.lot),expiry:expiry(l.expiry)};
      }).sort((a,b)=>a.skuId.localeCompare(b.skuId));
      if(new Set(lines.map(l=>l.skuId)).size!==lines.length)fail('duplicate_line');
      return {kind,requestId,code:code(input.code),lines};
    }
    case 'reconcile':
      fields('asnId','lastReceipt','outcome');
      return {kind,requestId,asnId:uuid(input.asnId),lastReceipt:uuid(input.lastReceipt),
        outcome:choice(input.outcome,['exact','short','over','mixed'])};
    case 'count':
      fields('lineId','positionEvent');
      return {kind,requestId,lineId:uuid(input.lineId),positionEvent:uuid(input.positionEvent)};
    case 'observe':
      fields('countId','observed');
      return {kind,requestId,countId:uuid(input.countId),observed:units(input.observed)};
    case 'cancel_count':
      fields('countId','observationId','reason');
      return {kind,requestId,countId:uuid(input.countId),
        observationId:input.observationId===null?null:uuid(input.observationId),
        reason:choice(input.reason,['recount','interrupted'])};
    case 'adjust':
      if(Object.hasOwn(input,'countId')){
        fields('countId','observationId');
        return {kind,requestId,countId:uuid(input.countId),observationId:uuid(input.observationId),reason:'cycle_count'};
      }
      fields('lineId','positionEvent','delta','reason');
      if(units(input.delta,true)==='0')fail('quantity');
      return {kind,requestId,lineId:uuid(input.lineId),positionEvent:uuid(input.positionEvent),delta:input.delta,
        reason:choice(input.reason,['found','damage','loss'])};
    case 'putaway':
    case 'inspect':
    case 'hold':
    case 'release':
    case 'transfer': {
      const fixed={transfer:'relocation',release:'cleared',inspect:'passed'}[kind];
      fields('lpnId','positionEvent','fromBin','toBin',...(fixed?[]:['reason']),...optional('temperatureC'));
      const reasons=kind==='hold'?['damaged','review','expired','temperature']:['passed','damaged','expired','review'];
      return {kind,requestId,lpnId:uuid(input.lpnId),positionEvent:uuid(input.positionEvent),
        fromBin:uuid(input.fromBin),toBin:uuid(input.toBin),reason:fixed||choice(input.reason,reasons),...measurement()};
    }
    default:
      // Reservations remain internal. No outbound actions are enabled here.
      if (internal !== true) fail();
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
module.exports = { normalize, baseUnits, fail, uuid, shape, code, units, temperature, choice };
