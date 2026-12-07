// D-1570: finish a server-confirmed saved-method charge in the browser.
//
// A saved method is charged (confirmed) on the server. If the bank or
// card asks for one more step (3-D Secure), Stripe leaves the intent in
// `requires_action` and only the browser can finish it. This helper does
// that without rendering a PaymentElement: it is the post-confirm step,
// not the PaymentElement checkout screen (which still waits on mockup
// approval). StripePaymentStep reuses this helper when it lands.
export async function finishServerConfirmedPayment(stripePromise, clientSecret) {
  const stripe = await stripePromise;
  if (!stripe || !clientSecret) return { status: 'unknown' };
  const { paymentIntent, error } = await stripe.retrievePaymentIntent(clientSecret);
  if (error) return { status: 'failed', error };
  if (paymentIntent?.status === 'requires_action') {
    const next = await stripe.handleNextAction({ clientSecret });
    if (next.error) return { status: 'failed', error: next.error };
    return { status: next.paymentIntent?.status || 'unknown' };
  }
  return { status: paymentIntent?.status || 'unknown' };
}
