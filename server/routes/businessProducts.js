/**
 * Business Products Routes
 * Mounted at /api/businesses in server/index.js — all paths include :businessId.
 */

const express = require('express');
const router = express.Router({ mergeParams: true });
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const ctrl = require('../controllers/businessProductsController');
const sync = require('../services/businessProductMarketplaceSync');
const db = require('../db');
const { sendError, sendSuccess } = require('../utils/apiError');
const { logBusinessAction } = require('../services/businessAuditLog');
const { businessEnforcement } = require('../services/access/flags');
const { checkPublish, gateMessage } = require('../services/access/businessGate');

const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {strictLimiter}=require('../middleware/rateLimiter');
const marketplaceFulfillment=require('../services/marketplaceFulfillment');
// A seller sees only its own immutable suborder evidence, never a cash balance.
router.get('/:businessId/retail-settlement-statement',requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'owner'}),requirePermission('payouts.view'),async(req,res,next)=>{
 try{res.set('Cache-Control','no-store');const result=await require('../services/marketplaceRetailSettlementReview').listReviews({businessId:req.business.id,limit:req.query.limit,offset:req.query.offset});
 res.json({...result,enabled:false});}catch(err){next(err);}
});
router.get('/:businessId/marketplace-orders',requireAuth,requireBusinessAccess({minRole:'any'}),requirePermission('products.view'),async(req,res,next)=>{
 try{const filter=req.query.marketplaceOrder;if(filter!=null&&(typeof filter!=='string'||! /^[1-9]\d{0,18}$/.test(filter)||BigInt(filter)>9223372036854775807n))return res.status(400).json({error:'Invalid Marketplace order'});const result=await marketplaceFulfillment.listSellerOrders(db,{businessId:req.business.id,userId:req.user.id,limit:req.query.limit,offset:req.query.offset,marketplaceOrder:filter||null,includeAuthorization:true});res.set('Cache-Control','private, no-store');res.json({success:true,canManage:result.canManage,data:result.orders});}catch(error){next(error);}
});
router.post('/:businessId/marketplace-orders/:orderId/suborders/:suborderId/accept',strictLimiter,requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'manager'}),requirePermission('products.manage'),async(req,res,next)=>{
 try{const data=await marketplaceFulfillment.accept(db,{businessId:req.business.id,userId:req.user.id,...req.params});res.json({success:true,data:{id:data.id,fulfillment_state:data.fulfillment_state}});}catch(error){next(error);}
});
router.post('/:businessId/marketplace-orders/:orderId/suborders/:suborderId/shipments',strictLimiter,requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'manager'}),requirePermission('products.manage'),async(req,res,next)=>{
 try{const data=await marketplaceFulfillment.createParcel(db,{businessId:req.business.id,userId:req.user.id,...req.params,input:req.body});res.json({success:true,data});}catch(error){next(error);}
});
router.post('/:businessId/marketplace-orders/:orderId/shipments/:shipmentId/pickup',strictLimiter,requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'manager'}),requirePermission('products.manage'),async(req,res,next)=>{
 try{const data=await marketplaceFulfillment.confirmParcel(db,{businessId:req.business.id,userId:req.user.id,...req.params,code:req.body?.code});res.json({success:true,data});}catch(error){next(error);}
});

// List / create products
router.get ('/:businessId/products',                          requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('products.view'),     ctrl.listProducts);
router.post('/:businessId/products',                          requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.createProduct);

// Low-stock alerts (specific path before :productId to avoid shadowing)
router.get ('/:businessId/products/alerts/low-stock',         requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('products.view'),     ctrl.getLowStockAlerts);

// Single product
router.get ('/:businessId/products/:productId',               requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('products.view'),     ctrl.getProduct);
router.put ('/:businessId/products/:productId',               requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.updateProduct);
router.delete('/:businessId/products/:productId',             requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.deleteProduct);

router.get ('/:businessId/products/:productId/stock-history', requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('products.view'),     ctrl.getStockHistory);

// Variants
router.post('/:businessId/products/:productId/variants',      requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.createVariant);

// Inventory
router.put('/:businessId/products/:productId/variants/:variantId/inventory',
  requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.updateVariantInventory);

// ── Phase 3: marketplace publishing ────────────────────────────────────
router.post('/:businessId/products/:productId/publish',
  requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'),
  async (req, res, next) => {
    try {
      if (businessEnforcement() !== 'off') {
        const gate = await checkPublish(db, {
          userId: req.user.id,
          businessId: req.params.businessId,
          kind: 'service',
        });
        if (!gate.allowed) {
          return sendError(res, 403, gateMessage(gate), gate.code || 'access_required');
        }
      }
      const result = await sync.publishBusinessProduct(req.params.productId, {
        businessId: req.params.businessId,
      });
      await logBusinessAction(req, {
        action: 'business.product.published',
        target_type: 'business_product',
        target_id: req.params.productId,
        after_state: { marketplace_product_id: result.marketplaceProductId, created: result.created },
      });
      return sendSuccess(res, result);
    } catch (err) {
      if (/not found/i.test(err.message)) return sendError(res, 404, err.message, 'not_found');
      if (/inactive|deleted/i.test(err.message)) return sendError(res, 409, err.message, 'invalid_state');
      next(err);
    }
  });

router.post('/:businessId/products/:productId/unpublish',
  requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'),
  async (req, res, next) => {
    try {
      await sync.unpublishBusinessProduct(req.params.productId, {
        businessId: req.params.businessId,
      });
      await logBusinessAction(req, {
        action: 'business.product.unpublished',
        target_type: 'business_product',
        target_id: req.params.productId,
      });
      return sendSuccess(res, { ok: true });
    } catch (err) {
      if (/not found/i.test(err.message)) return sendError(res, 404, err.message, 'not_found');
      next(err);
    }
  });

router.post('/:businessId/products/:productId/sync-stock',
  requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('products.manage'),
  async (req, res, next) => {
    try {
      const stock = await sync.syncStock(req.params.productId, {
        businessId: req.params.businessId,
      });
      return sendSuccess(res, { quantity_available: stock });
    } catch (err) {
      if (/not found/i.test(err.message)) return sendError(res, 404, err.message, 'not_found');
      next(err);
    }
  });

module.exports = router;
