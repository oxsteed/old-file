import axios from './axios';

// Group 10 Slice E (G10-39 residual, D-1430): getPaymentStatus is deleted —
// zero UI callers, and the server endpoint is deleted with it. refundPayment
// stays: it is now wired into the admin payments page.

const getPackages = () => axios.get('/consulting/packages');

// D-1450: packages priced in the currency this session would be charged in.
const getSessionPricing = (sessionId) => axios.get(`/consulting/sessions/${encodeURIComponent(sessionId)}/pricing`);

const createPaymentIntent = (sessionId, packageId) =>
  axios.post('/consulting/payment-intent', {
    sessionId,
    packageId,
  });

// Review P3-1067: the server resolves the PaymentIntent from the payment id;
// the intent id is sent when known so a mismatch is rejected.
const confirmPayment = (paymentId, stripePaymentIntentId) =>
  axios.post(`/consulting/confirm-payment`, {
    paymentId,
    ...(stripePaymentIntentId ? { stripePaymentIntentId } : {}),
  });

const refundPayment = (paymentId, reason) =>
  axios.post(`/consulting/refund`, { paymentId, reason });

export default {
  getPackages,
  getSessionPricing,
  createPaymentIntent,
  confirmPayment,
  refundPayment,
};
