const express = require('express');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const requireEmailVerified = require('../middleware/requireEmailVerified');
const requireTermsAcceptance = require('../middleware/requireTermsAcceptance');
const bookingController = require('../controllers/bookingController');
const bookingRecipientController = require('../controllers/bookingRecipientController');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');
const { requireHelperCapability } = require('../middleware/requireAccess');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireOnboardingStep } = require('../middleware/helperOnboardingMiddleware');
const pool = require('../db');

const router = express.Router();
const { scopeExempt } = require('../middleware/scopeGates');

// Booking routes serve both helper-owned bookings and business bookings. Only
// helper-owned provider mutations need the helper capability; business members
// continue through bookingLifecycle's business-scope authorization.
const requireBookingProviderCapability = async (req, res, next) => {
  if (!req.params?.bookingId) return next();
  try {
    const { rows } = await pool.query(
      'SELECT business_id FROM booking_requests WHERE id = $1',
      [req.params.bookingId],
    );
    req.bookingProviderNeedsActivation = Boolean(rows[0] && !rows[0].business_id);
    if (!req.bookingProviderNeedsActivation) return next();
    return requireHelperCapability(req, res, next);
  } catch (err) {
    return next(err);
  }
};

// Business providers use their organization scope; helper-owned bookings must
// be fully activated before accepting work or counter-proposing a time. Keep
// decline/cancel available so revoked helpers can safely unwind existing work.
const requireBookingProviderActivation = (req, res, next) => {
  if (!req.bookingProviderNeedsActivation) return next();
  return requireOnboardingStep('active')(req, res, next);
};

// Review P2-7-F06/F08: booking requests lead to payment; require verified
// email and current terms acceptance.
router.post('/', requireAuth, rejectImpersonated, requireEmailVerified, requireTermsAcceptance, bookingController.createBookingRequest);
router.get('/', requireAuth, bookingController.getMyBookingRequests);
router.get('/incoming', requireAuth, bookingController.getIncomingBookingRequests);

/** Static paths must be registered before /:bookingId */
router.get('/status/:token', bookingController.getPublicBookingStatus);
// G-6: recipient accept/decline via their invite token. Optional auth so a
// signed-in recipient links their account on accept; token-only otherwise.
router.post('/status/:token/respond', optionalAuth, bookingController.respondToRecipientInvite);
// Group 3 (Recipient and sponsor): token-gated participant surfaces. No
// sign-in: the token is the credential, mirroring the respond route above.
router.get('/status/:token/summary', bookingRecipientController.getTokenParticipantSummary);
router.get('/status/:token/checklist', bookingRecipientController.getTokenChecklist);
router.get('/status/:token/receipt', bookingRecipientController.getTokenReceipt);
router.get('/status/:token/site-actions', bookingRecipientController.listTokenSiteActions);
router.get('/status/:token/support', bookingRecipientController.listTokenSupportIntake);
router.get('/status/:token/callbacks', bookingRecipientController.listTokenCallbacks);
router.post('/status/:token/site-actions', bookingRecipientController.recordTokenSiteAction);
router.post('/status/:token/renewal-request', bookingRecipientController.requestTokenLinkRenewal);
router.post('/status/:token/update-email', bookingRecipientController.registerUpdateEmail);
router.post('/status/:token/update-email/remove', bookingRecipientController.removeUpdateEmail);
router.post('/status/:token/notifications/opt-out', bookingRecipientController.optOutTokenNotifications);
router.post('/status/:token/notifications/opt-in', bookingRecipientController.optInTokenNotifications);
router.post('/status/:token/cancel', bookingRecipientController.cancelTokenBooking);
router.post('/status/:token/archive', bookingRecipientController.archiveTokenVisit);
router.post('/status/:token/archive/remove', bookingRecipientController.unarchiveTokenVisit);
router.post('/status/:token/support', bookingRecipientController.submitTokenSupportIntake);
router.post('/status/:token/feedback', bookingRecipientController.submitTokenFeedback);
router.post('/status/:token/photos', upload.single('file'), validateFileUpload, bookingRecipientController.uploadTokenSitePhoto);
router.get('/status/:token/photos', bookingRecipientController.listTokenSitePhotos);
router.get('/status/:token/feedback', bookingRecipientController.listTokenFeedback);
router.post('/status/:token/contact-correction', bookingRecipientController.submitTokenContactCorrection);
router.post('/status/:token/relay-message', bookingRecipientController.relayTokenMessage);
router.get('/status/:token/sponsor', bookingRecipientController.getSponsorPreviewByToken);
router.post('/status/:token/sponsor/respond', bookingRecipientController.respondToSponsorshipByToken);
router.post('/status/:token/sponsor/void', bookingRecipientController.voidSponsorshipByToken);
// Group 3: the token sponsor pays with their own card, no account needed.
// Same money path as the account handlers; only the credential differs.
router.post('/status/:token/sponsor/payment-intent', bookingRecipientController.createSponsorPaymentIntentByToken);
router.post('/status/:token/sponsor/confirm-payment', bookingRecipientController.confirmSponsorPaymentByToken);
router.get('/status/:token/sponsor/receipt', bookingRecipientController.getSponsorReceiptByToken);
router.get('/status/:token/sponsor/charges', bookingRecipientController.listTokenSponsorshipCharges);
router.post('/status/:token/sponsor/charges/:chargeId/respond', bookingRecipientController.respondToChargeByToken);
router.post('/status/:token/sponsor/charges/:chargeId/payment-intent', bookingRecipientController.createChargePaymentIntentByToken);
router.post('/status/:token/sponsor/charges/:chargeId/confirm-payment', bookingRecipientController.confirmChargePaymentByToken);
router.get('/recurring', requireAuth, bookingController.listRecurringBookings);
router.post('/recurring', requireAuth, rejectImpersonated, bookingController.createRecurringBooking);
router.post('/recurring/:id/cancel', requireAuth, rejectImpersonated, bookingController.updateRecurringBookingStatus);
router.post('/recurring/:id/pause', requireAuth, rejectImpersonated, bookingController.updateRecurringBookingStatus);
router.post('/recurring/:id/resume', requireAuth, rejectImpersonated, bookingController.updateRecurringBookingStatus);
router.get('/business/:businessId/available-slots', scopeExempt('public-storefront'), bookingController.getBusinessAvailableSlots);
router.get('/helper/:helperId/available-slots', bookingController.getHelperAvailableSlots);

router.get('/:bookingId/ical', requireAuth, bookingController.getBookingIcal);
router.get('/:bookingId', requireAuth, bookingController.getBookingRequest);
// G-6: account-linked recipient accept/decline; booker revokes the links.
router.post('/:bookingId/recipient/respond', requireAuth, rejectImpersonated, bookingController.respondAsRecipient);
router.post('/:bookingId/status-link/revoke', requireAuth, rejectImpersonated, bookingController.revokeStatusLink);
router.post('/:bookingId/accept', requireAuth, rejectImpersonated, requireBookingProviderCapability, requireBookingProviderActivation, bookingController.acceptBookingRequest);
router.post('/:bookingId/decline', requireAuth, rejectImpersonated, requireBookingProviderCapability, bookingController.declineBookingRequest);
router.post('/:bookingId/cancel', requireAuth, rejectImpersonated, bookingController.cancelBookingRequest);
router.post('/:bookingId/reschedule', requireAuth, rejectImpersonated, bookingController.proposeReschedule);
router.post('/:bookingId/reschedule/:proposalId/respond', requireAuth, rejectImpersonated, bookingController.respondToReschedule);
router.get('/:bookingId/reschedule', requireAuth, bookingController.listReschedules);
router.post('/:bookingId/helper-cancel', requireAuth, rejectImpersonated, requireBookingProviderCapability, bookingController.helperCancelAcceptedBooking);
// G-37: transfer an accepted booking to another eligible provider.
// No activation gate for the caller: a revoked helper can still hand
// existing work to someone who can do it, like decline/cancel.
router.post('/:bookingId/transfer', requireAuth, rejectImpersonated, requireBookingProviderCapability, bookingController.transferBookingRequest);
// G5-11 (260): dispatch a pending business booking to a member (manager-gated).
// No activation gate for the caller: dispatch is a business management action.
router.post('/:bookingId/dispatch', requireAuth, rejectImpersonated, requireBookingProviderCapability, bookingController.dispatchBookingRequest);
// G5-R3 (slice B, D-1837): return a dispatched booking to the queue
// (manager-gated, same capability as dispatch, no activation gate).
router.post('/:bookingId/dispatch/return', requireAuth, rejectImpersonated, requireBookingProviderCapability, bookingController.returnDispatch);
// G5-12 (257): dispatch + transfer candidates for one booking (manager-gated).
router.get('/:bookingId/transfer-candidates', requireAuth, bookingController.listTransferCandidates);
router.post('/:bookingId/counter-propose', requireAuth, rejectImpersonated, requireBookingProviderCapability, requireBookingProviderActivation, bookingController.counterProposeBooking);
router.post('/:bookingId/counter-propose/respond', requireAuth, rejectImpersonated, bookingController.respondToCounterPropose);
router.post('/:bookingId/convert-to-job', requireAuth, rejectImpersonated, bookingController.convertBookingToJob);
// Group 3 (Recipient and sponsor): account participant surfaces.
// D-601: static before the :bookingId block — a sponsor's own list must
// never be shadowed by a parametric booking route.
router.get('/sponsorships/mine', requireAuth, bookingRecipientController.listMySponsorships);
router.get('/:bookingId/participant-summary', requireAuth, bookingRecipientController.getParticipantSummary);
router.get('/:bookingId/sharing-preview', requireAuth, bookingRecipientController.getSharingPreview);
router.get('/:bookingId/checklist', requireAuth, bookingRecipientController.getChecklist);
router.get('/:bookingId/site-actions', requireAuth, bookingRecipientController.listSiteActions);
router.post('/:bookingId/site-actions', requireAuth, rejectImpersonated, bookingRecipientController.recordSiteAction);
router.post('/:bookingId/arrive', requireAuth, rejectImpersonated, bookingRecipientController.markProviderArrived);
router.post('/:bookingId/care-instructions', requireAuth, rejectImpersonated, bookingRecipientController.setCareInstructions);
router.post('/:bookingId/receipt/share', requireAuth, rejectImpersonated, bookingRecipientController.shareReceipt);
router.get('/:bookingId/receipt', requireAuth, bookingRecipientController.getReceipt);
router.post('/:bookingId/contacts/replace', requireAuth, rejectImpersonated, bookingRecipientController.replaceContact);
router.post('/:bookingId/guest-access/remove', requireAuth, rejectImpersonated, bookingRecipientController.removeGuestAccess);
router.post('/:bookingId/link-renewal/request', requireAuth, rejectImpersonated, bookingRecipientController.requestLinkRenewal);
router.post('/:bookingId/status-link/renew', requireAuth, rejectImpersonated, bookingRecipientController.renewStatusLink);
router.post('/:bookingId/link-delivery', requireAuth, rejectImpersonated, bookingRecipientController.deliverLinkToAlternate);
router.post('/:bookingId/update-email', requireAuth, rejectImpersonated, bookingRecipientController.registerAccountUpdateEmail);
router.post('/:bookingId/update-email/remove', requireAuth, rejectImpersonated, bookingRecipientController.removeAccountUpdateEmail);
router.post('/:bookingId/notifications/opt-out', requireAuth, rejectImpersonated, bookingRecipientController.optOutNotifications);
router.post('/:bookingId/notifications/opt-in', requireAuth, rejectImpersonated, bookingRecipientController.optInNotifications);
router.post('/:bookingId/archive-visit', requireAuth, rejectImpersonated, bookingRecipientController.archiveVisit);
router.post('/:bookingId/archive-visit/remove', requireAuth, rejectImpersonated, bookingRecipientController.unarchiveVisit);
router.post('/:bookingId/contact-correction', requireAuth, rejectImpersonated, bookingRecipientController.submitContactCorrection);
router.post('/:bookingId/relay-message', requireAuth, rejectImpersonated, bookingRecipientController.relayMessage);
router.post('/:bookingId/support', requireAuth, rejectImpersonated, bookingRecipientController.submitSupportIntake);
router.get('/:bookingId/support', requireAuth, bookingRecipientController.listSupportIntake);
router.get('/:bookingId/callbacks', requireAuth, bookingRecipientController.listCallbacks);
router.post('/:bookingId/feedback', requireAuth, rejectImpersonated, bookingRecipientController.submitFeedback);
router.get('/:bookingId/feedback', requireAuth, bookingRecipientController.listFeedback);
router.post('/:bookingId/photos', requireAuth, rejectImpersonated, upload.single('file'), validateFileUpload, bookingRecipientController.uploadSitePhoto);
router.get('/:bookingId/photos', requireAuth, bookingRecipientController.listSitePhotos);
router.get('/:bookingId/payment-breakdown', requireAuth, bookingRecipientController.getPaymentBreakdown);
// Group 3 sponsorships: invite, respond, pay with the sponsor's own card.
router.post('/:bookingId/sponsorships', requireAuth, rejectImpersonated, bookingRecipientController.createSponsorship);
router.get('/:bookingId/sponsorships', requireAuth, bookingRecipientController.listSponsorships);
router.post('/:bookingId/sponsorships/:sponsorshipId/respond', requireAuth, rejectImpersonated, bookingRecipientController.respondToSponsorship);
router.post('/:bookingId/sponsorships/:sponsorshipId/void', requireAuth, rejectImpersonated, bookingRecipientController.voidSponsorship);
router.post('/:bookingId/sponsorships/:sponsorshipId/payment-intent', requireAuth, rejectImpersonated, bookingRecipientController.createSponsorPaymentIntent);
router.post('/:bookingId/sponsorships/:sponsorshipId/confirm-payment', requireAuth, rejectImpersonated, bookingRecipientController.confirmSponsorPayment);
router.get('/:bookingId/sponsorships/:sponsorshipId/receipt', requireAuth, bookingRecipientController.getSponsorReceipt);
router.post('/:bookingId/sponsorships/:sponsorshipId/charges', requireAuth, rejectImpersonated, bookingRecipientController.requestAdditionalCharge);
router.get('/:bookingId/sponsorships/:sponsorshipId/charges', requireAuth, bookingRecipientController.listAdditionalCharges);
router.post('/:bookingId/sponsorships/:sponsorshipId/charges/:chargeId/respond', requireAuth, rejectImpersonated, bookingRecipientController.respondToCharge);
router.post('/:bookingId/sponsorships/:sponsorshipId/charges/:chargeId/payment-intent', requireAuth, rejectImpersonated, bookingRecipientController.createChargePaymentIntent);
router.post('/:bookingId/sponsorships/:sponsorshipId/charges/:chargeId/confirm-payment', requireAuth, rejectImpersonated, bookingRecipientController.confirmChargePayment);

module.exports = router;
