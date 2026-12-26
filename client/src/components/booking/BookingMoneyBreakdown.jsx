import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { moneyMinor } from '../../lib/moneyExact';

// D-2476: money truth before confirm. A priced service is quoted through
// the pricing registry (POST /pricing/quote, job channel) so customer
// pays, OxSteed keeps, seller receives, and cashback agree with checkout
// and receipts. An unpriced service says so explicitly; no amount is
// invented and confirming only sends the request.
export default function BookingMoneyBreakdown({ servicePrice }) {
  const { t, i18n } = useTranslation();
  const [quote, setQuote] = useState(null);
  const [failed, setFailed] = useState(false);
  const amountMinor = servicePrice?.amountMinor;
  const currency = servicePrice?.currency || 'USD';

  useEffect(() => {
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return undefined;
    const controller = new AbortController();
    api.post('/pricing/quote', {
      channel: 'job', amountMinor, currency, paymentMethod: 'card',
    }, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setQuote(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [amountMinor, currency]);

  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    return (
      <div className="booking-info-box" role="note">
        <div>
          <h4>{t('booking.moneyTitle')}</h4>
          <p>{t('booking.moneyUnpriced')}</p>
        </div>
      </div>
    );
  }
  const fmt = (minor) => moneyMinor(minor, currency, i18n.language);
  return (
    <div className="booking-info-box" role="note" aria-live="polite">
      <div>
        <h4>{t('booking.moneyTitle')}</h4>
        {quote ? (
          <ul>
            <li>{t('booking.moneyCustomerPays', { amount: fmt(quote.customerPaysMinor) })}</li>
            <li>{t('booking.moneySellerReceives', { amount: fmt(quote.sellerReceivesMinor) })}</li>
            <li>{t('booking.moneyOxsteedKeeps', { amount: fmt(quote.oxsteedKeepsMinor) })}</li>
            {quote.cashbackMinor > 0 && <li>{t('booking.moneyCashback', { amount: fmt(quote.cashbackMinor) })}</li>}
            <li>{t('booking.moneyTiming')}</li>
          </ul>
        ) : (
          <p>{failed ? t('booking.moneyQuoteUnavailable', { amount: fmt(amountMinor) }) : t('booking.moneyLoading')}</p>
        )}
      </div>
    </div>
  );
}
