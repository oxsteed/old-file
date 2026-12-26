import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { formatDay } from './creditLicenceClient';
import { PAYOUT_DESTINATIONS_ANCHOR } from './CreditWindDownDestinations';
import SectionLoadError from '../SectionLoadError';
import './CreditLicencePanels.css';

/**
 * Shown to every Credit holder while an orderly wind-down is active
 * (licence readiness §10): the redemption deadline and what happens to
 * money that is not cashed out by then. Signed-in holders also get a link
 * to their payout accounts (gap fill 1), which stay available even when
 * cash-out is off.
 */
export default function CreditWindDownBanner() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState(null);
  const [mine, setMine] = useState(null);
  // D-3081: a failed wind-down read is named with retry, never
  // rendered as no wind-down; stale status and holder state stay.
  const [statusError, setStatusError] = useState(false);
  const [mineError, setMineError] = useState(false);
  const loadMine = useCallback(async () => {
    try { const { data: own } = await api.get('/payment-layers/credit/wind-down/mine'); setMine(own); setMineError(false); }
    catch { setMineError(true); }
  }, []);
  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/payment-layers/credit/wind-down');
      setStatus(data); setStatusError(false);
      if (data?.active) loadMine();
    } catch { setStatusError(true); }
  }, [loadMine]);
  useEffect(() => { load(); }, [load]);
  if (!status?.active) {
    return statusError ? <SectionLoadError compact onRetry={load} /> : null;
  }
  return (
    <section className="ox-licence-banner" role="alert" aria-labelledby="credit-wind-down-h" dir={i18n.dir?.()}>
      <h2 id="credit-wind-down-h">{t('paymentRail.windDown.title')}</h2>
      <p>{t('paymentRail.windDown.body', { date: formatDay(status.deadline, i18n.language) })}</p>
      <p>{t('paymentRail.windDown.after')}</p>
      {statusError && <SectionLoadError compact onRetry={load} />}
      {mineError && <SectionLoadError compact onRetry={loadMine} />}
      {mine?.destinations_allowed && (
        <p>
          <Link className="ox-licence-link" to={`/wallet#${PAYOUT_DESTINATIONS_ANCHOR}`}>
            {mine.needs_destination ? t('paymentRail.windDown.addDestination') : t('paymentRail.windDown.manageDestinations')}
          </Link>
        </p>
      )}
    </section>
  );
}
