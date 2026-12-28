'use strict';

// Intentionally unmounted until schema, database permissions and the combined
// business/warehouse access boundary have been independently reviewed.
const { Router } = require('express');
const { requireAuth } = require('../../middleware/auth');
const { rejectImpersonated } = require('../../middleware/rejectImpersonated');
const requireBusinessAccess = require('../../middleware/requireBusinessAccess');
const requirePermission = require('../../middleware/requirePermission');
const { requireLogisticsCapability, requireCountryOnFile } = require('../../middleware/requireLogisticsAccess');
const { fail } = require('../../services/warehouseCustodyInput');
const stock = require('../../services/warehouseIntegrations/merchantStock');

module.exports = function merchantStockRouter(pool) {
  const router = Router();
  router.get('/:businessId/products/:productId/variants/:variantId/warehouse/:custodyId',
    (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); },
    requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'owner' }),
    requirePermission('products.view'), requireLogisticsCapability('warehouse.view'), requireCountryOnFile(),
    async (req, res, next) => {
      try {
        const { businessId, productId, variantId, custodyId } = req.params;
        if (String(req.business.id) !== businessId) fail('scope', 404);
        if (Object.keys(req.query).length || (req.body != null && Object.keys(req.body).length)) fail();
        const actor = { userId: req.user.id, country: req.buyerCountry, businessId: req.business.id };
        const data = await stock.inspect(pool, actor, { productId, variantId, custodyId });
        return res.json({ data });
      } catch (err) {
        if (['42P01', '42703', '42883', '42501'].includes(err.code)) {
          return res.status(503).json({ code: 'wms_pending' });
        }
        return next(err);
      }
    });
  return router;
};
