import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { moneyMinor } from '../lib/moneyExact';
import { formatDate } from '../lib/format';
import { toMinor } from '../shared/money.js';
import './HelperPayoutTimeline.css';

// Group 4 rest, item 187: payout timeline. Reads the existing
// GET /main-app/payouts/summary (the caller's own requests only).
export default function HelperPayoutTimeline() {
  const { t, i18n } = useTranslation();
  const c = (key, opts) => t(`helperG4.payoutTimeline.${key}`, opts);
  const [state, setState] = useState({ loading: true, error: false, data: null });
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [requestError, setRequestError] = useState('');
  // One idempotency key per submit attempt: a retry of the same
  // amount and currency reuses it, so the server replays the
  // original request instead of creating a second one.
  const attemptRef = useRef({ key: null, signature: '' });
  const load = (signal) => api.get('/main-app/payouts/summary', { signal })
    .then(({ data }) => { if (!signal?.aborted) setState({ loading: false, error: false, data }); })
    .catch(() => { if (!signal?.aborted) setState({ loading: false, error: true, data: null }); });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, []);
  async function submitRequest(event) {
    event.preventDefault();
    const code = currency || data?.summary?.currencyCode || '';
    const amountCents = code ? toMinor(amount, code) : null;
    if (!code || !amountCents || busy) { setRequestError(c('requestFailed')); return; }
    const signature = `${code}:${amountCents}`;
    if (attemptRef.current.signature !== signature || !attemptRef.current.key) {
      attemptRef.current = { key: globalThis.crypto?.randomUUID?.() || null, signature };
    }
    setBusy(true); setNotice(''); setRequestError('');
    try {
      await api.post('/main-app/payouts',
        { amountCents, currencyCode: code, idempotencyKey: attemptRef.current.key },
        { headers: attemptRef.current.key ? { 'Idempotency-Key': attemptRef.current.key } : {} });
      attemptRef.current = { key: null, signature: '' };
      setAmount('');
      setNotice(c('requested'));
      await load();
    } catch (err) {
      const errCode = err?.response?.data?.code || err?.response?.data?.error?.code;
      const known = ['payout_currency_mismatch', 'payout_currency_required', 'payout_currency_unknown',
        'payout_currency_invalid', 'payout_user_not_found'];
      setRequestError(known.includes(errCode) ? c(`errorCodes.${errCode}`) : c('requestFailed'));
    } finally { setBusy(false); }
  }
  const data = state.data;
  const cur = data?.summary?.currencyCode;
  const money = (v, code) => moneyMinor(v, code || cur, i18n.language);
  const date = (v) => (v ? formatDate(v, { locale: i18n.language }) : null);
  return <section className="helper-payout-timeline" aria-labelledby="helper-payout-timeline-title" aria-busy={state.loading}>
    <h2 id="helper-payout-timeline-title">{c('title')}</h2>
    {state.loading && <p role="status">{c('loading')}</p>}
    {state.error && <p role="alert">{c('loadFailed')}</p>}
    {data && <>
      <dl className="helper-payout-timeline-totals">
        <div><dt>{c('available')}</dt><dd>{money(data.summary.availableCents)}</dd></div>
        <div><dt>{c('pending')}</dt><dd>{money(data.summary.pendingCents)}</dd></div>
        <div><dt>{c('paid')}</dt><dd>{money(data.summary.paidCents)}</dd></div>
      </dl>
      <p>{c('settlementNote')}</p>
      {Array.isArray(data.balances) && data.balances.length > 0 && <>
        <h3>{c('balancesTitle')}</h3>
        <ul className="helper-payout-timeline-list">
          {data.balances.map((b) => {
            const code = b.currencyCode || b.currency_code;
            return <li key={code}>
              <strong>{code}</strong>{' '}
              <span>{c('available')}: {money(b.availableCents ?? b.available_cents, code)}</span>{' '}
              <span>{c('pending')}: {money(b.pendingCents ?? b.pending_cents ?? 0, code)}</span>{' '}
              <span>{c('paid')}: {money(b.paidCents ?? b.paid_cents ?? 0, code)}</span>
            </li>;
          })}
        </ul>
      </>}
      <form onSubmit={submitRequest} data-track-private>
        <h3>{c('requestTitle')}</h3>
        <label>{c('currency')} <select value={currency || cur || ''} onChange={(e) => setCurrency(e.target.value)}>
          {(Array.isArray(data.balances) && data.balances.length
            ? data.balances.map((b) => b.currencyCode || b.currency_code)
            : (cur ? [cur] : [])).map((code) => <option key={code} value={code}>{code}</option>)}
        </select></label>
        <label>{c('amount')} <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <button type="submit" disabled={busy || !amount.trim()} data-track="ui.helperG4.payoutTimeline.request">
          {busy ? c('submitting') : c('submit')}
        </button>
        {notice && <p role="status">{notice}</p>}
        {requestError && <p role="alert">{requestError}</p>}
      </form>
      {data.requests.length === 0 ? <p>{c('empty')}</p> : <ol className="helper-payout-timeline-list">
        {data.requests.map((r) => <li key={r.id} data-status={r.status}>
          <header><strong>{money(r.amountCents, r.currencyCode)}</strong> <span>{['pending','processing','completed','paid','failed','cancelled'].includes(r.status) ? c(`status.${r.status}`) : r.status}</span></header>
          <ol className="helper-payout-timeline-steps">
            <li><span>{c('requested')}</span> <time dateTime={r.requestedAt}>{date(r.requestedAt)}</time></li>
            {r.processedAt && <li><span>{c('processed')}</span> <time dateTime={r.processedAt}>{date(r.processedAt)}</time></li>}
            {r.cancelledAt && <li><span>{c('cancelled')}</span> <time dateTime={r.cancelledAt}>{date(r.cancelledAt)}</time></li>}
          </ol>
        </li>)}
      </ol>}
    </>}
  </section>;
}
