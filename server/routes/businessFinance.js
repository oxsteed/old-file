const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { requireFinanceRead, requireFinanceWrite } = require('../middleware/requireBusinessFinance');
const refundRequests = require('../controllers/businessRefundRequestController');
const topupController = require('../controllers/oxsteedCreditTopupController');
const { creditMutationLimiter } = require('../middleware/rateLimiter');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const checkRestrictions = require('../middleware/checkRestrictions');
const expenses = require('../controllers/businessExpensesController');
const quotes = require('../controllers/businessQuotesController');
const recurring = require('../controllers/businessRecurringBillingController');

// G-8: finance reads and writes are gated on the migration-245 permission
// codes, not on the single manager role. Reads admit any active member
// holding a finance read code (invoices.view / payments.view /
// payouts.view, by role default or membership override); writes require
// invoices.create (managers hold it by default; payouts.manage and
// refunds.approve stay owner-or-explicitly-granted and gate their own
// surfaces). Owners hold every code.
const financeMember = requireBusinessAccess({ minRole: 'any' });
const financeRead = requireFinanceRead();
// A representative may review and send quotes without general invoice access.
// This gate is used only for quote-list and quote-detail resources.
const quoteRead = requireFinanceRead(['invoices.view','payments.view','payouts.view','invoices.create','quotes.send']);
const financeWrite = requireFinanceWrite('invoices.create');
const standards=require('../services/businessQuoteStandards');
const standardHandler=fn=>async(req,res,next)=>{res.set('Cache-Control','no-store');try{await fn(req,res);}catch(error){next(error);}};
router.get('/:businessId/quote-standards',requireAuth,financeMember,requireFinanceRead(['invoices.view','payments.view','payouts.view','invoices.create']),standardHandler(async(req,res)=>res.json(await standards.read(req.business.id))));
router.put('/:businessId/quote-standards',requireAuth,rejectImpersonated,financeMember,financeWrite,standardHandler(async(req,res)=>res.json({defaults:await standards.save(req.business.id,req.body)})));
router.post('/:businessId/quote-templates',requireAuth,rejectImpersonated,financeMember,financeWrite,standardHandler(async(req,res)=>res.status(201).json({template:await standards.saveTemplate(req.business.id,req.body)})));
router.put('/:businessId/quote-templates/:templateId',requireAuth,rejectImpersonated,financeMember,financeWrite,standardHandler(async(req,res)=>res.json({template:await standards.saveTemplate(req.business.id,req.body,req.params.templateId)})));
router.delete('/:businessId/quote-templates/:templateId',requireAuth,rejectImpersonated,financeMember,financeWrite,standardHandler(async(req,res)=>{await standards.remove(req.business.id,req.params.templateId,req.body.expectedVersion);res.sendStatus(204);}));

// G-20: business-initiated refund requests. Gated on refunds.request
// (managers hold it by default; representatives only by explicit override).
// Requests always queue for platform-admin approval (refunds.approve step in
// the Money Approvals queue); the requester can never execute the refund.
const refundRequestGate = requireFinanceWrite('refunds.request');
router.post  ('/:businessId/jobs/:jobId/refund-request',  requireAuth, rejectImpersonated, financeMember, refundRequestGate, refundRequests.requestRefund);
router.get   ('/:businessId/jobs/:jobId/refund-requests', requireAuth, financeMember, financeRead, refundRequests.listRefundRequests);

// G-22: business-funded Credit. The owner/manager pays with a registered
// business payment method (D-1317: the funder's own personal card is not
// acceptable) and the named member is credited. The controller enforces
// the owner/manager gate; the self-service /api/oxsteed-credit/topups
// route is untouched.
router.get   ('/:businessId/payment-methods',    requireAuth, financeMember, requirePermission('credit.view'), topupController.listBusinessPaymentMethods);
router.post  ('/:businessId/credit-topups',          requireAuth, financeMember, requirePermission('credit.manage'), creditMutationLimiter, rejectImpersonated, checkRestrictions('checkout'), topupController.createBusinessTopup);
router.get   ('/:businessId/credit-topups',          requireAuth, financeMember, requirePermission('credit.view'), topupController.listBusinessTopups);
// D-1588: the named member's server-resolved top-up currency, for the
// funder-side panel. Declared before /credit-topups/:topupId so
// 'currency' is never read as a top-up id.
router.get   ('/:businessId/credit-topups/currency', requireAuth, financeMember, requirePermission('credit.view'), topupController.getBusinessMemberTopupCurrency);
router.get   ('/:businessId/credit-topups/:topupId', requireAuth, financeMember, requirePermission('credit.view'), topupController.getBusinessTopup);
// Group 13, item 680 (D-379): the funder retries a failed business-funded
// top-up from its own record — same gates as funding one.
router.post  ('/:businessId/credit-topups/:topupId/retry', requireAuth, financeMember, requirePermission('credit.manage'), creditMutationLimiter, rejectImpersonated, checkRestrictions('checkout'), topupController.retryBusinessTopup);

// Expenses
router.get   ('/:businessId/expenses',               requireAuth, financeMember, financeRead, expenses.listExpenses);
router.post  ('/:businessId/expenses',               requireAuth, rejectImpersonated, financeMember, financeWrite, expenses.createExpense);
router.put   ('/:businessId/expenses/:expenseId',    requireAuth, rejectImpersonated, financeMember, financeWrite, expenses.updateExpense);
router.delete('/:businessId/expenses/:expenseId',    requireAuth, rejectImpersonated, financeMember, financeWrite, expenses.deleteExpense);

// Quotes
router.get   ('/:businessId/quotes',                 requireAuth, financeMember, quoteRead, quotes.listQuotes);
router.get   ('/:businessId/quotes/:quoteId',        requireAuth, financeMember, quoteRead, quotes.getQuote);
router.post  ('/:businessId/quotes',                 requireAuth, rejectImpersonated, financeMember, financeWrite, quotes.createQuote);
router.put   ('/:businessId/quotes/:quoteId',        requireAuth, rejectImpersonated, financeMember, financeWrite, quotes.updateQuote);
// D-2029 (BO-B1 residual): sending gates on quotes.send, the code
// representatives and managers hold by default, not invoices.create,
// which representatives never hold. The approval threshold still runs
// inside sendQuote.
router.post  ('/:businessId/quotes/:quoteId/send',   requireAuth, rejectImpersonated, financeMember, requireFinanceWrite('quotes.send'), quotes.sendQuote);
// D-2822: a lost public link cannot be read back (hash at rest); this
// rotation mints a shown-once replacement and invalidates the old one.
router.post  ('/:businessId/quotes/:quoteId/link',   requireAuth, rejectImpersonated, financeMember, requireFinanceWrite('quotes.send'), quotes.rotateQuoteLink);
router.post  ('/:businessId/quotes/:quoteId/convert', requireAuth, rejectImpersonated, financeMember, financeWrite, (req, res, next) => {
  req.params.id = req.params.quoteId;
  return quotes.convertToInvoice(req, res, next);
});
router.delete('/:businessId/quotes/:quoteId',        requireAuth, rejectImpersonated, financeMember, financeWrite, quotes.deleteQuote);
// Public quote response (no auth — client clicks link)
router.get   ('/quotes/view/:token',                                                                              quotes.getQuoteByToken);
router.post  ('/quotes/view/:token/respond',                                                                      quotes.respondToQuote);

// Recurring billing
router.get   ('/:businessId/recurring',              requireAuth, financeMember, financeRead, recurring.listRecurring);
router.post  ('/:businessId/recurring',              requireAuth, rejectImpersonated, financeMember, financeWrite, recurring.createRecurring);
router.put   ('/:businessId/recurring/:id',          requireAuth, rejectImpersonated, financeMember, financeWrite, recurring.updateRecurring);
router.delete('/:businessId/recurring/:id',          requireAuth, rejectImpersonated, financeMember, financeWrite, recurring.deleteRecurring);

module.exports = router;
