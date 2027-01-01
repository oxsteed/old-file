const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ordersController = require('../controllers/ordersController');
const { strictLimiter, authenticatedLimiter } = require('../middleware/rateLimiter');

router.get('/', requireAuth, ordersController.getOrders);
router.get('/stats', requireAuth, ordersController.getOrderStats);
router.get('/:orderId', requireAuth, ordersController.getOrder);
router.post('/:orderId/cancel', strictLimiter, requireAuth, rejectImpersonated, ordersController.cancelOrder);
// Outside-payment receipt reconciliation remains scoped to original parties.
const manualRefunds = require('../services/marketplaceManualRefundService');
router.get('/:orderId/manual-refunds', requireAuth, rejectImpersonated, async(req,res,next)=>{
  try { res.json({success:true,data:await manualRefunds.listEvidence({orderId:req.params.orderId,actor:req.user.id})}); }catch(error){next(error);}
});
for(const [action,confirm] of [['attest',false],['confirm',true]]) {
  router.post(`/:orderId/manual-refunds/:refundId/${action}`,strictLimiter,requireAuth,rejectImpersonated,async(req,res,next)=>{
    try {
      const {amountMinor,currencyCode,receiptReference,receiptConfirmed}=req.body||{};
      if(confirm&&receiptConfirmed!==true)return res.status(400).json({success:false,code:'manual_refund_receipt_required'});
      res.json({success:true,data:await manualRefunds.changeEvidence({orderId:req.params.orderId,refundId:req.params.refundId,
        actor:req.user.id,amountMinor,currencyCode,receiptReference,confirm})});
    }catch(error){next(error);}
  });
}

// Group 15 Slice 6f (780, D-842): the buyer confirms delivery. State
// change + audit record only; moves no money and changes no payout.
router.post('/:orderId/confirm-delivery', strictLimiter, requireAuth,rejectImpersonated, ordersController.confirmDelivery);
router.post('/:orderId/shipments/:shipmentId/confirm',strictLimiter,requireAuth,rejectImpersonated,ordersController.confirmShipment);
// Manifested courier receipts remain accessible after new intake is paused.
const courierReceipt=require('../services/marketplaceCourierReceipt');
const courierDb=require('../db');
router.get('/:orderId/suborders/:suborderId/courier-receipt',requireAuth,rejectImpersonated,authenticatedLimiter,async(req,res,next)=>{
 try{res.set('Cache-Control','no-store');res.json({success:true,data:await courierReceipt.readReceipt(courierDb,{...req.params,userId:req.user.id})});}catch(error){next(error);}
});
router.post('/:orderId/suborders/:suborderId/courier-receipt',strictLimiter,requireAuth,rejectImpersonated,async(req,res,next)=>{
 try{res.set('Cache-Control','no-store');res.json({success:true,data:await courierReceipt.confirmReceipt(courierDb,{...req.params,userId:req.user.id,body:req.body})});}catch(error){next(error);}
});

// Group 1, item 35: return requests record the customer's request; they
// never issue a refund (refunds stay in the money-approvals flow).
router.post('/:orderId/return', strictLimiter, requireAuth, ordersController.createReturnRequest);
router.get('/:orderId/return', requireAuth, ordersController.getReturnRequests);
router.post('/:orderId/return/:returnId/cancel', strictLimiter, requireAuth, ordersController.cancelReturnRequest);
// Group 15 Slice 6h (786, D-866): the return receipt — the stored
// request plus its lines, events, and replacement. (789, D-869): the
// buyer ships the approved return back.
router.get('/:orderId/return/:returnId', requireAuth, ordersController.getReturnReceiptById);
router.post('/:orderId/return/:returnId/ship-back', strictLimiter, requireAuth, ordersController.shipBackReturn);

module.exports = router;
