'use strict';

// Pure preparation for an eventual delivery owner. Never enqueue to a live
// dispatcher, accept an arbitrary URL/payload, or acknowledge remote receipt.
const {withTransaction} = require('../../utils/transaction');
const {uuid,fail,choice} = require('../warehouseCustodyInput');
const {buildDeliveryHeaders} = require('../businessWebhookSecrets');
const {binding} = require('./inbound');

function publisher(pool,resolve) {
  function run(fn) {
    return withTransaction(pool, async db => {
      await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      return fn(db);
    },'wms_export');
  }
  async function pageParams(connectionId,provider,after) {
    const link = uuid(connectionId);
    const bound = await binding(resolve,link,'outbound');
    if (bound.provider !== provider) fail('scope',404);
    return [link,choice(provider,['erp','shopify']),after === null ? null : uuid(after)];
  }
  async function pending(connectionId,provider,after=null) {
    const params = await pageParams(connectionId,provider,after);
    return run(async db => {
      const {rows} = await db.query('SELECT source_id FROM wms_pending_exports($1,$2,$3)',params);
      const sources = rows.slice(0,25).map(row => uuid(row.source_id));
      return {sources,next:rows.length > 25 ? sources.at(-1) : null};
    });
  }
  async function prepared(connectionId,provider,after=null) {
    const params = await pageParams(connectionId,provider,after);
    return run(async db => {
      const {rows} = await db.query('SELECT * FROM wms_prepared_exports($1,$2,$3)',params);
      const records = rows.slice(0,25).map(row => ({id:uuid(row.delivery_id),sourceId:uuid(row.source_id)}));
      return {records,next:rows.length > 25 ? records.at(-1).id : null};
    });
  }
  async function prepare(connectionId,sourceId) {
    const link = uuid(connectionId), source = uuid(sourceId);
    const {provider,secret} = await binding(resolve,link,'outbound');
    choice(provider,['erp','shopify']);
    return run(async db => {
      const {rows} = await db.query('SELECT * FROM wms_prepare_export($1,$2,$3)',[link,provider,source]);
      if (!rows.length) fail('scope',404);
      const first = rows[0], deliveryId = uuid(first.delivery_id);
      const eventType = 'wms.book.'+choice(first.kind,['receive','adjust','ship'])+'.v1';
      const lines = rows.map(row => {
        if (row.delivery_id !== deliveryId || !row.item || !row.uom || typeof row.book_delta !== 'string'
          || !/^-?[1-9]\d*$/.test(row.book_delta)) fail('changed',409);
        return {item:row.item,uom:row.uom,bookDelta:row.book_delta};
      });
      const body = JSON.stringify({version:1,deliveryId,connectionId:link,provider,eventType,sourceId:source,
        occurredAt:first.occurred_at.toISOString(),reference:first.reference,lines});
      return {body,headers:buildDeliveryHeaders({deliveryId,eventType,body,secret})};
    });
  }
  return {pending,prepared,prepare};
}
module.exports = {publisher};
