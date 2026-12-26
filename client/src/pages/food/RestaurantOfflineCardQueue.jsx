// F-08: manager review queue for offline (store-and-forward) card payments.
// Payments taken during an outage that broke a limit, could not be matched
// to their order, or were never reported back land here. "Accept" keeps a
// payment Stripe confirms; "Void" is only allowed when Stripe has no charge.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import './RestaurantPOSExperience.css';
import { apiErrorMessage, formatMinorUnits } from './foodShared';

const REASONS = ['over_transaction_limit', 'over_lease_budget', 'outside_lease_window', 'amount_differs_from_order',
  'order_already_paid', 'order_already_has_offline_card', 'order_not_found', 'checkout_session_open'];

export default function RestaurantOfflineCardQueue({ restaurant }) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const requestVersion = useRef(0);
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    try {
      const { data } = await api.get(`/restaurants/${restaurant.id}/pos/offline-card/open`);
      const payments = (data.payments || []).map((p) => ({ id: p.offline_id, amount: p.amount_cents, currency: p.currency_code, status: p.status, reasons: p.review_reasons || [], orderId: p.food_order_id, at: p.collected_at }));
      const permits = (data.permits || []).filter((p) => !payments.some((x) => x.id === p.id))
        .map((p) => ({ id: p.id, amount: p.amount_cents, currency: p.currency_code, status: p.status, reasons: ['not_reported'], orderId: p.food_order_id, at: p.expires_at }));
      if (version !== requestVersion.current) return;
      setItems([...payments, ...permits]);
      setLoadError(false);
    } catch {
      if (version === requestVersion.current) setLoadError(true);
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [restaurant.id]);
  useEffect(() => {
    load();
    return () => { requestVersion.current += 1; };
  }, [load]);

  // This is an embedded exception queue; hide only a successfully loaded
  // empty queue, not an unresolved/loading request.
  if (!loading && !loadError && items?.length === 0) return null;
  const hasMoney = (item) => Number.isSafeInteger(Number(item.amount)) && Number(item.amount) > 0
    && typeof item.currency === 'string' && /^[A-Z]{3}$/.test(item.currency.toUpperCase());
  const money = (item) => hasMoney(item)
    ? formatMinorUnits(item.amount, item.currency, i18n.language)
    : t('customerWorkspace.unknownCurrency', { value: new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 }).format(Number(item.amount)) });
  const when = (v) => (v ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)) : '');

  const resolve = async (id, action) => {
    if (busy !== null || loading || loadError || !items?.some(item => item.id === id && hasMoney(item))) return;
    const note = (notes[id] || '').trim();
    if (note.length < 5) { toast.error(t('food.offlineCard.noteRequired')); return; }
    setBusy(id);
    try {
      await api.post(`/restaurants/${restaurant.id}/pos/offline-card/${id}/resolve`, { action, note });
      toast.success(t(action === 'void' ? 'food.offlineCard.voided' : 'food.offlineCard.accepted'));
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.offlineCard.failed')));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="fd-section fd-pos-offline-review" aria-labelledby="offline-card-queue-title">
      <h3 id="offline-card-queue-title">{t('food.offlineCard.title')}</h3>
      <p className="fd-muted">{t('food.offlineCard.intro')}</p>
      {loading && <p role="status" className="fd-muted">{t('food.common.loading')}</p>}
      {loadError && <div role="alert" className="fd-pos-review-error">{t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-secondary" onClick={load} disabled={loading || busy !== null} data-track="ui.d8d55ce542.1">{t('food.common.retry')}</button></div>}
      <ul className="fd-list" role="list">
        {(items || []).map((item) => (
          <li key={item.id} className="fd-card">
            <div><strong>{money(item)}</strong>{item.orderId ? ` · ${t('food.offlineCard.order', { id: item.orderId })}` : ''} · <span>{when(item.at)}</span></div>
            <ul aria-label={t('food.offlineCard.reasons')}>
              {item.reasons.map((r) => <li key={r}>{t(REASONS.includes(r) || r === 'not_reported' ? `food.offlineCard.reason.${r}` : 'food.offlineCard.reason.other')}</li>)}
            </ul>
            <label>
              {t('food.offlineCard.note')}
              <input type="text" value={notes[item.id] || ''} maxLength={500} dir="auto" disabled={busy !== null || loading || loadError || !hasMoney(item)}
                onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))} data-track="restaurant.offline_card.note" />
            </label>
            <div className="fd-pos-offline-actions">
              <button type="button" className="fd-btn" disabled={busy !== null || loading || loadError || !hasMoney(item)} onClick={() => resolve(item.id, 'accept')} data-track="restaurant.offline_card.accept">
                {t('food.offlineCard.accept')}
              </button>
              <button type="button" className="fd-btn fd-btn-secondary" disabled={busy !== null || loading || loadError || !hasMoney(item)} onClick={() => resolve(item.id, 'void')} data-track="restaurant.offline_card.void">
                {t('food.offlineCard.void')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
