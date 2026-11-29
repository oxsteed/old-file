const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const ordersController = require('../controllers/ordersController');
const { strictLimiter } = require('../middleware/rateLimiter');

router.get('/', requireAuth, ordersController.getOrders);
router.get('/stats', requireAuth, ordersController.getOrderStats);
router.get('/:orderId', requireAuth, ordersController.getOrder);
router.post('/:orderId/cancel', strictLimiter, requireAuth, ordersController.cancelOrder);
// Group 15 Slice 6f (780, D-842): the buyer confirms delivery. State
// change + audit record only; moves no money and changes no payout.
router.post('/:orderId/confirm-delivery', strictLimiter, requireAuth, ordersController.confirmDelivery);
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
