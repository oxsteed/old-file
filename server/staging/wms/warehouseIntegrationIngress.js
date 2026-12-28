'use strict';

// Unmounted. An eventual composition root must install this BEFORE JSON
// parsers, supply the dedicated staging pool and a trusted resolver, and
// apply the platform's public ingress controls. No operator/user fallback.
const express = require('express');
const {receiver,maxBytes} = require('../../services/warehouseIntegrations/inbound');

module.exports = function integrationIngress(pool,resolve) {
  const router = express.Router();
  const receive = receiver(pool,resolve);
  const raw = express.raw({type:()=>true,inflate:false,limit:maxBytes});
  router.post('/:connectionId', (req,res,next) => {
    res.set('Cache-Control','no-store');
    if (req.headers['content-encoding'] || Object.entries(req.headersDistinct).some(([key,values]) =>
      (key.startsWith('x-shopify-') || key.startsWith('x-oxsteed-') || key === 'content-type')
        && values.length !== 1)) return res.sendStatus(400);
    raw(req,res,err => err ? res.sendStatus(err.status === 413 ? 413 : 400) : next());
  }, async (req,res) => {
    try {
      const ack = await receive(req.params.connectionId,req.headers,req.body);
      return res.status(ack.replay ? 200 : 202).json({staged:true,...ack});
    } catch (err) {
      // Never echo or log a provider body, local identity, key or SQL error.
      if (err.status === 401 || err.constraint === 'wms_connection_denied') return res.sendStatus(401);
      if (err.code === '23505' || err.status === 409) return res.sendStatus(409);
      if (['23503','23514','22003'].includes(err.code) || err.status === 400) return res.sendStatus(400);
      return res.sendStatus(503);
    }
  });
  return router;
};
