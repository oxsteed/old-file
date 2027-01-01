import { useState, useEffect, useCallback } from 'react';
import api from '../api/axios';
import { currentAuthEpoch, assertCurrentAuthEpoch } from '../api/authSessionEpoch';

export default function useSubscription() {
  const [subscription, setSubscription] = useState(null);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchSubscription = useCallback(async () => {
    try {
      setLoading(true);
      const { data } = await api.get('/subscription/current');
      setSubscription(data?.subscription ?? null);
    } catch (err) {
      if (err.response?.status !== 404) {
        setError(err.response?.data?.error || 'Failed to fetch subscription');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchPlans = useCallback(async () => {
    try {
      const { data } = await api.get('/subscription/plans');
      setPlans(data?.plans || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch plans');
    }
  }, []);

  const createCheckout = useCallback(async (planSlug, { paymentMethod } = {}) => {
    try {
      if (!planSlug) {
        setError('Please select a plan');
        return { ok: false };
      }
      const epoch = currentAuthEpoch();
      const selected = plans.find(plan => plan.slug === planSlug);
      const quote = paymentMethod === 'credit' ? selected?.creditQuote : selected?.quote;
      if (!quote?.version) {
        setError('Review current subscription pricing before continuing.');
        return { ok: false };
      }
      const { data } = await api.post('/subscription/checkout', { planSlug, paymentMethod, quoteVersion: quote.version }, { _authEpoch: epoch });
      assertCurrentAuthEpoch(epoch);
      // Stripe checkout returns a redirect URL...
      if (data?.url) {
        window.location.href = data.url;
        return { ok: true, redirected: true };
      }
      // ...but the OxSteed Credit checkout completes in place with no URL
      // (P2-6-F14). Never navigate to `undefined`; refresh and report.
      if (data?.ok || data?.paymentMethod === 'oxsteed_credit' || data?.subscription) {
        await fetchSubscription();
        return { ok: true, redirected: false, subscription: data?.subscription ?? null };
      }
      setError('Checkout did not return a payment page. Please try again.');
      return { ok: false };
    } catch (err) {
      if (err.response?.data?.code === 'subscription_quote_changed') await fetchPlans();
      setError(err.response?.data?.error || 'Failed to create checkout');
      return { ok: false };
    }
  }, [fetchSubscription, fetchPlans, plans]);

  const cancelSubscription = useCallback(async () => {
    try {
      await api.post('/subscription/cancel');
      await fetchSubscription();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to cancel subscription');
    }
  }, [fetchSubscription]);

  const openPortal = useCallback(async () => {
    try {
      const { data } = await api.post('/subscription/portal');
      window.location.href = data.url;
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to open portal');
    }
  }, []);

  useEffect(() => {
    fetchSubscription();
    fetchPlans();
  }, [fetchSubscription, fetchPlans]);

  return {
    subscription,
    plans,
    loading,
    error,
    createCheckout,
    cancelSubscription,
    openPortal,
    refresh: fetchSubscription,
  };
}
