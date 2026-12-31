'use strict';

const { Router } = require('express');
const custody = require('../services/warehouseCustodyService');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireLogisticsCapability, requireCountryOnFile } = require('../middleware/requireLogisticsAccess');

// Mounted under the authenticated Logistics router, using its existing capability.
module.exports = function warehouseCustody(pool, guard) {
  const router = Router();
  router.use(rejectImpersonated,requireLogisticsCapability('warehouse.manage'),requireCountryOnFile());
  if (guard) router.use(guard);
  const handle = (fn) => async (req,res,next) => {
    res.set('Cache-Control','private, no-store');
    try {
      const actor = { userId:req.user.id, country:req.buyerCountry };
      const data = await fn(pool,actor,req.params.custodyId,req.body,req.params);
      return res.status(data?.replay===false ? 201 : 200).json({ success:true,data });
    } catch (err) {
      if (['42P01','42703','42883','42501','wms_pending'].includes(err.code)) {
        return res.status(503).json({ code:'wms_pending' });
      }
      return next(err);
    }
  };
  router.get('/',handle(custody.list));
  router.get('/:custodyId',handle(custody.snapshot));
  // Explicit legacy configuration panels only; initial balances use paged reads.
  router.get('/:custodyId/configuration',handle(custody.configurationSnapshot));
  // A read-only POST keeps operator-entered search text out of URLs.
  router.post('/:custodyId/balances/search',handle(custody.balancePage));
  router.post('/:custodyId/containers/directory',handle(custody.containerDirectory));
  router.post('/:custodyId/containers/scan',handle(custody.scanContainer));
  router.get('/:custodyId/receiving/setup',handle(custody.receivingSetup));
  router.post('/:custodyId/items/directory',handle(custody.receiptItemDirectory));
  router.post('/:custodyId/items/scan',handle(custody.scanReceiptItem));
  router.get('/:custodyId/containers/:lpnId/destinations/:positionEvent',
    handle((db,actor,id,body,params)=>custody.destinations(db,actor,id,params.lpnId,params.positionEvent)));
  router.get('/:custodyId/inbound-windows',handle(custody.inboundWindows));
  router.post('/:custodyId/outbound/search',handle(custody.outboundBoard));
  router.post('/:custodyId/commands',handle(custody.post));
  return router;
};
