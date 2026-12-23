import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { formatMoney, toMinor } from '../../shared/money.js';
import usePaymentLayersConfig from '../../hooks/usePaymentLayersConfig';
import SectionLoadError from '../SectionLoadError';

const PROTECTION = { stripe: 3, credit: 2, offline: 1 };

function newKey() {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
}

function errorText(t, err) {
  const code = err?.response?.data?.code;
  return t(`paymentRail.reasons.${code}`, { defaultValue: t('paymentRail.genericError') });
}

/** Rail switch (#6): only before work starts, both parties must agree. */
function RailSwitchSection({ job, onChanged }) {
  const { t } = useTranslation();
  const [state, setState] = useState(null);
  const [target, setTarget] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  // D-3081: a failed rail-switch read is named with retry and keeps
  // stale state; it never renders as switching being unavailable.
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    try { const { data } = await api.get(`/payment-layers/jobs/${job.id}/rail-switch`); setState(data); setLoadError(false); }
    catch { setLoadError(true); }
  }, [job.id]);
  useEffect(() => { load(); }, [load]);
  if (!state?.can_switch) {
    return loadError ? <div className="mt-4"><SectionLoadError compact onRetry={load} /></div> : null;
  }

  const run = async (fn) => {
    setBusy(true);
    try { await fn(); load(); onChanged?.(); } catch (err) { toast.error(errorText(t, err)); } finally { setBusy(false); }
  };
  const pending = state.pending;
  const mine = Boolean(pending?.requested_by_me);
  const available = (state.options || []).filter((o) => o.available);

  return (
    <section aria-labelledby="rail-switch-h" className="mt-4">
      <h3 id="rail-switch-h" className="font-semibold">{t('paymentRail.switch.title')}</h3>
      {loadError && <SectionLoadError compact onRetry={load} />}
      <p className="text-sm">{t('paymentRail.switch.current', { rail: t(`paymentRail.rails.${state.rail}.title`) })}</p>
      {pending ? (
        <div className="text-sm mt-2" role="status">
          <p>{t('paymentRail.switch.pending', { from: t(`paymentRail.rails.${pending.from_rail}.title`), to: t(`paymentRail.rails.${pending.to_rail}.title`) })}</p>
          {!mine && (
            <div className="flex flex-col gap-2 mt-2">
              {pending.to_rail === 'offline' && (
                <label className="flex gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-track-private />{t('paymentRail.offlineAck')}</label>
              )}
              <div className="flex gap-2">
                <button type="button" className="px-3 py-2 bg-solid-orange text-on-solid rounded" disabled={busy || (pending.to_rail === 'offline' && !ack)}
                  onClick={() => run(() => api.post(`/payment-layers/jobs/${job.id}/rail-switch/${pending.id}/respond`, { accept: true, offline_ack: ack }))} data-track-private>
                  {t('paymentRail.switch.accept')}
                </button>
                <button type="button" className="px-3 py-2 border rounded" disabled={busy}
                  onClick={() => run(() => api.post(`/payment-layers/jobs/${job.id}/rail-switch/${pending.id}/respond`, { accept: false }))} data-track-private>
                  {t('paymentRail.switch.decline')}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : available.length > 0 && (
        <div className="flex flex-col gap-2 mt-2 text-sm">
          <label>
            <span className="block">{t('paymentRail.switch.choose')}</span>
            <select value={target} onChange={(e) => { setTarget(e.target.value); setAck(false); }} className="border rounded p-1">
              <option value="">—</option>
              {available.map((o) => <option key={o.rail} value={o.rail}>{t(`paymentRail.rails.${o.rail}.title`)}</option>)}
            </select>
          </label>
          {target && (PROTECTION[target] || 0) < (PROTECTION[state.rail] || 0) && (
            <p className="text-xs">{t('paymentRail.switch.lessProtected')}</p>
          )}
          {target === 'offline' && (
            <label className="flex gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-track-private />{t('paymentRail.offlineAck')}</label>
          )}
          <button type="button" className="px-3 py-2 border rounded self-start" disabled={busy || !target || (target === 'offline' && !ack)}
            onClick={() => run(() => api.post(`/payment-layers/jobs/${job.id}/rail-switch`, { to_rail: target, offline_ack: ack }))} data-track-private>
            {t('paymentRail.switch.request')}
          </button>
          <p className="text-xs">{t('paymentRail.switch.consentNote')}</p>
        </div>
      )}
    </section>
  );
}

/** Offline rail: each side confirms money changed hands (not covered). */
function OfflineConfirmSection({ job }) {
  const { t } = useTranslation();
  const [confirmation, setConfirmation] = useState(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  // D-3081: unknown confirmation state is named, never shown as both
  // sides unconfirmed, and confirming stays blocked until it loads.
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    try { const { data } = await api.get(`/payment-layers/jobs/${job.id}/offline-payment`); setConfirmation(data.confirmation); setLoadError(false); }
    catch { setLoadError(true); }
  }, [job.id]);
  useEffect(() => { load(); }, [load]);
  const confirm = async () => {
    setBusy(true);
    try { await api.post(`/payment-layers/jobs/${job.id}/offline-payment/confirm`, { acknowledge_not_covered: true }); toast.success(t('paymentRail.offline.confirmed')); load(); }
    catch (err) { toast.error(errorText(t, err)); } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="offline-h" className="mt-4 text-sm">
      <h3 id="offline-h" className="font-semibold">{t('paymentRail.offline.title')}</h3>
      <p>{t('paymentRail.offline.notCovered')}</p>
      {loadError && <SectionLoadError compact onRetry={load} />}
      {!loadError && <p>{t('paymentRail.offline.status', {
        customer: confirmation?.customer_confirmed_at ? t('paymentRail.offline.yes') : t('paymentRail.offline.no'),
        helper: confirmation?.helper_confirmed_at ? t('paymentRail.offline.yes') : t('paymentRail.offline.no'),
      })}</p>}
      <label className="flex gap-2 mt-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-track-private />{t('paymentRail.offlineAck')}</label>
      <button type="button" className="mt-2 px-3 py-2 border rounded" disabled={busy || !ack || loadError} onClick={confirm} data-track-private>{t('paymentRail.offline.confirm')}</button>
    </section>
  );
}

/** Tips (#9): the helper gets the tip minus only processing costs. */
function TipSection({ job, currency }) {
  const { t, i18n } = useTranslation();
  const [value, setValue] = useState('');
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tips, setTips] = useState([]);
  // D-3081: failed tip history and failed quote are named with retry;
  // stale tips stay and sending stays blocked while the cost quote
  // for the entered amount is unknown.
  const [tipsError, setTipsError] = useState(false);
  const [quoteError, setQuoteError] = useState(false);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const minor = toMinor(value, currency);
  const load = useCallback(async () => {
    try { const { data } = await api.get(`/payment-layers/jobs/${job.id}/tips`); setTips(data.tips || []); setTipsError(false); }
    catch { setTipsError(true); }
  }, [job.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!minor || minor <= 0) { setQuote(null); setQuoteError(false); return undefined; }
    const timer = setTimeout(() => {
      api.post(`/payment-layers/jobs/${job.id}/tips/quote`, { amount_minor: minor })
        .then(({ data }) => { setQuote(data); setQuoteError(false); })
        .catch(() => setQuoteError(true));
    }, 300);
    return () => clearTimeout(timer);
  }, [job.id, minor, quoteRetry]);
  const send = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`/payment-layers/jobs/${job.id}/tips`, { amount_minor: minor }, { headers: { 'Idempotency-Key': newKey() } });
      if (data?.client_secret) toast(t('paymentRail.tips.confirmCard'));
      else toast.success(t('paymentRail.tips.sent'));
      setValue(''); load();
    } catch (err) { toast.error(errorText(t, err)); } finally { setBusy(false); }
  };
  const fmt = (m) => formatMoney(Number(m), currency, i18n.language);
  return (
    <section aria-labelledby="tip-h" className="mt-4 text-sm">
      <h3 id="tip-h" className="font-semibold">{t('paymentRail.tips.title')}</h3>
      <label className="block">
        <span className="block">{t('paymentRail.tips.amount', { currency })}</span>
        <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className="border rounded p-1" dir="ltr" />
      </label>
      {quoteError && <SectionLoadError compact onRetry={() => setQuoteRetry((n) => n + 1)} />}
      {quote && !quoteError && quote.processing_cost_minor !== null && (
        <p className="text-xs mt-1">{t('paymentRail.tips.breakdown', { cost: fmt(quote.processing_cost_minor), helper: fmt(quote.helper_receives_minor) })}</p>
      )}
      <p className="text-xs">{t('paymentRail.tips.noPlatformFee')}</p>
      <button type="button" className="mt-2 px-3 py-2 border rounded" disabled={busy || !minor || minor <= 0 || quote?.tippable === false || quoteError} onClick={send} data-track-private>{t('paymentRail.tips.send')}</button>
      {tipsError && <SectionLoadError compact onRetry={load} />}
      {tips.length > 0 && (
        <ul className="mt-2">
          {tips.map((tip) => <li key={tip.id}>{fmt(tip.amount_minor)} · {t(`paymentRail.tips.status.${tip.status}`, { defaultValue: tip.status })}</li>)}
        </ul>
      )}
    </section>
  );
}

/**
 * Bonus Credit receipt for a completed job (payer only; the server
 * 404s anyone else). Hides itself when nothing was earned or the
 * bonus already left the pending/vested states.
 */
export function JobCashbackReceipt({ job }) {
  const { t, i18n } = useTranslation();
  const [receipt, setReceipt] = useState(null);
  // D-3081: a 404 is the true not-the-payer state and stays hidden;
  // any other failure is named with retry, never shown as no bonus.
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    try { const { data } = await api.get(`/payment-layers/jobs/${job.id}/cashback`); setReceipt(data.cashback || null); setLoadError(false); }
    catch (err) { if (err?.response?.status !== 404) setLoadError(true); }
  }, [job.id]);
  useEffect(() => { load(); }, [load]);
  if (!receipt) {
    return loadError ? <div className="mt-4"><SectionLoadError compact onRetry={load} /></div> : null;
  }
  const fmt = (m) => formatMoney(Number(m), receipt.currency_code, i18n.language);
  return (
    <section className="border rounded-lg p-4 mt-4 text-sm" aria-labelledby="job-cashback-h" dir={i18n.dir?.()}>
      <h2 id="job-cashback-h" className="text-lg font-semibold">{t('paymentRail.cashbackReceiptTitle')}</h2>
      {loadError && <SectionLoadError compact onRetry={load} />}
      {receipt.pending_minor > 0 && (
        <p>{t('paymentRail.cashbackPending', {
          amount: fmt(receipt.pending_minor),
          date: receipt.vest_at
            ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(new Date(receipt.vest_at))
            : '',
        })}</p>
      )}
      {receipt.vested_minor > 0 && (
        <p>{t('paymentRail.cashbackVested', { amount: fmt(receipt.vested_minor) })}</p>
      )}
    </section>
  );
}

/**
 * Job page panel for the payment layers. Renders nothing while the rail
 * engine is off.
 */
export default function JobPaymentLayersPanel({ job, isOwner, isAssignedHelper, onChanged }) {
  const { t, i18n } = useTranslation();
  const flags = usePaymentLayersConfig();
  if (!flags.PAYMENT_RAILS || !job || (!isOwner && !isAssignedHelper) || !job.assigned_helper_id) return null;
  const currency = job.settlement_currency || job.currency_code || 'USD';
  const rail = job.payment_rail;
  const status = String(job.status);
  return (
    <section className="border rounded-lg p-4 mt-4" aria-labelledby="payment-layers-h" dir={i18n.dir?.()}>
      <h2 id="payment-layers-h" className="text-lg font-semibold">{t('paymentRail.panelTitle')}</h2>
      {rail && <p className="text-sm">{t('paymentRail.switch.current', { rail: t(`paymentRail.rails.${rail}.title`) })}</p>}
      <RailSwitchSection job={job} onChanged={onChanged} />
      {rail === 'offline' && <OfflineConfirmSection job={job} />}
      {flags.TIPS && isOwner && rail !== 'offline' && ['in_progress', 'completed', 'closed'].includes(status) && <TipSection job={job} currency={currency} />}
    </section>
  );
}
