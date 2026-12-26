import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { createRestaurantPayoutAccount, disconnectRestaurantPayoutAccount, confirmWalletPayoutDraft, formatFoodMoney, getRestaurantPayoutStatus, getWalletPayout, getWalletPayoutBalance, listWalletPayoutPage, requestWalletPayout } from '../../api/food';
import { parseCreditMajorAmount } from '../../lib/creditCurrency';
import { apiErrorMessage } from './foodShared';
import useConfirmDialog from '../../hooks/useConfirmDialog';

function Pill({ ready, children }) { return <span className={`fd-status-pill food-finance-status fd-payout-${ready ? 'ready' : 'pending'}`} data-tone={ready?'ok':'pending'}>{children}</span>; }

const PAYOUT_PAGE_SIZE = 20;

function WalletPayoutsSection({ restaurantId, t, f, isOwner = false, onFinanceSnapshot }) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [balance, setBalance] = useState(null);
  const [payouts, setPayouts] = useState([]);
  const [payoutsTotal, setPayoutsTotal] = useState(0);
  const [payoutsOffset, setPayoutsOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [amount, setAmount] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [confirmingId, setConfirmingId] = useState(null);
  // G14-B6: one payout at a time expands to its full row (review,
  // transfer, ledger, failure) fetched from the detail route.
  const [expandedId, setExpandedId] = useState(null);
  const [details, setDetails] = useState({});
  const [detailErrorId, setDetailErrorId] = useState(null);
  const [detailLoadingId, setDetailLoadingId] = useState(null);
  const toggleDetail = async (payout) => {
    if (expandedId === payout.id) { setExpandedId(null); return; }
    setExpandedId(payout.id);
    if (details[payout.id]) return;
    setDetailLoadingId(payout.id); setDetailErrorId(null);
    try {
      const row = await getWalletPayout(restaurantId, payout.id);
      if (row) setDetails((prev) => ({ ...prev, [payout.id]: row }));
      else setDetailErrorId(payout.id);
    } catch { setDetailErrorId(payout.id); }
    finally { setDetailLoadingId(null); }
  };
  const sequence = useRef(0);
  const submitLock = useRef(false);
  const load = useCallback(async (offset = 0) => {
    const request = ++sequence.current;
    setLoading(true); setError(false);
    try {
      const [bal, hist] = await Promise.all([getWalletPayoutBalance(restaurantId), listWalletPayoutPage(restaurantId, { limit: PAYOUT_PAGE_SIZE, offset })]);
      if (request !== sequence.current) return;
      setBalance(bal);
      setPayouts(Array.isArray(hist?.payouts) ? hist.payouts : []);
      setPayoutsTotal(hist?.total ?? (hist?.payouts || []).length);
    } catch { if (request === sequence.current) { setBalance(null); setError(true); } }
    finally { if (request === sequence.current) setLoading(false); }
  }, [restaurantId]);
  useEffect(() => { load(); return () => { sequence.current++; }; }, [load]);
  useEffect(() => {
    onFinanceSnapshot?.({ status: loading ? 'loading' : error || !balance ? 'unavailable' : 'ready', amountCents: balance?.balanceCents ?? null, currencyCode: balance?.currencyCode ?? null });
  }, [balance, loading, error, onFinanceSnapshot]);
  const cents = parseCreditMajorAmount(amount, balance?.currencyCode || 'USD');
  const valid = balance?.processorEnabled !== false && Number.isSafeInteger(cents) && cents > 0 && cents >= Number(balance?.minPayoutCents || 0) && cents <= Number(balance?.balanceCents || 0);
  const submitRequest = async () => {
    // Hold the lock before confirm(): requesting is React state and
    // only flips after the dialog returns, so a second submit (a
    // double-click, or Playwright retrying the click after the first
    // confirm) could otherwise open a second native confirm.
    if (!valid || requesting || submitLock.current) return;
    submitLock.current = true;
    try {
      // Finding 46: confirm the payout request with its amount and
      // currency before it enters the admin review queue.
      const approved = await confirm({
        title: t('food.merchant.payouts.requestPayout', 'Request payout'),
        message: t('food.merchant.payouts.requestConfirm', { amount: formatFoodMoney(cents, balance?.currencyCode || 'USD') }),
        confirmLabel: t('food.merchant.payouts.requestPayout', 'Request payout'),
      });
      if (!approved) return;
      setRequesting(true);
      try {
        const key = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const payout = await requestWalletPayout(restaurantId, { amountCents: cents }, key);
        // G-18: a manager's request is a draft until the owner confirms it.
        if (payout?.status === 'draft') toast.success(f('draftCreated'));
        else toast.success(t('food.merchant.payouts.requestSubmitted', 'Payout requested. An admin will review it.'));
        setAmount(''); setPayoutsOffset(0); await load(0);
      } catch (err) { toast.error(apiErrorMessage(err, t('food.merchant.payouts.requestError', 'Could not request the payout.'))); }
      finally { setRequesting(false); }
    } finally { submitLock.current = false; }
  };
  // G-18: owner confirmation of a manager-drafted payout.
  const confirmDraft = async (payoutId) => {
    if (!payoutId || confirmingId) return;
    setConfirmingId(payoutId);
    try {
      await confirmWalletPayoutDraft(restaurantId, payoutId);
      toast.success(f('draftConfirmed'));
      await load(payoutsOffset);
    } catch (err) { toast.error(apiErrorMessage(err, f('confirmDraftError'))); }
    finally { setConfirmingId(null); }
  };
  return <section className="fd-wallet-payouts" aria-label={t('food.merchant.payouts.walletTitle', 'Wallet earnings')}>
    {confirmDialog}
    <h3>{t('food.merchant.payouts.walletTitle', 'Wallet earnings')}</h3>
    <p className="fd-card-meta">{t('bonusTender.payoutBoostLine')}</p>
    {loading ? <p role="status">{t('food.common.loading', 'Loading')}</p> : error ? <div className="fd-finance-notice fd-finance-error" role="alert"><p>{f('walletUnavailable')}</p><button className="fd-btn fd-btn-secondary" onClick={load} type="button" data-track="ui.374063ed56.1">{t('food.common.retry', 'Retry')}</button></div> : balance && <>
      <div className="fd-finance-wallet-balance"><span>{f('walletHint')}</span><strong className="fd-payout-balance"><bdi>{formatFoodMoney(balance.balanceCents, balance.currencyCode)}</bdi></strong><span><bdi>{balance.currencyCode}</bdi></span></div>
      <form onSubmit={e => { e.preventDefault(); submitRequest(); }} data-track="ui.374063ed56.2" data-track-private>
        {balance.processorEnabled === false && <p className="fd-finance-notice" role="status">{f('walletPaused')}</p>}
        <label htmlFor={`wallet-payout-${restaurantId}`}>{f('requestAmount', { currency: balance.currencyCode })}</label>
        <div className="fd-row" style={{ gap: '.5rem', flexWrap: 'wrap' }}><input id={`wallet-payout-${restaurantId}`} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} aria-describedby={`wallet-min-${restaurantId}`} disabled={requesting} /><button type="submit" className="fd-btn" disabled={requesting || !valid} data-track="ui.374063ed56.3">{requesting ? t('food.merchant.payouts.requesting', 'Requesting…') : t('food.merchant.payouts.requestPayout', 'Request payout')}</button></div>
        <p id={`wallet-min-${restaurantId}`} className="fd-card-meta">{t('food.merchant.payouts.minPayout', 'Minimum payout: {{amount}}', { amount: formatFoodMoney(balance.minPayoutCents, balance.currencyCode) })} · {f('availableLimit')}</p>
      </form>
      <section className="fd-finance-advanced fd-payout-history"><h3>{f('recentPayouts')}</h3>{payouts.length ? payouts.map(p => <div key={p.id} className="fd-payout-status-grid"><div className="fd-row fd-row-between fd-payout-row-heading"><div><strong>#{p.id}</strong>{p.created_at && <span>{new Date(p.created_at).toLocaleDateString()}</span>}</div><strong><bdi>{formatFoodMoney(p.amount_cents, p.currency_code)}</bdi></strong><Pill ready={p.status === 'completed'}>{t(`food.merchant.payouts.status.${p.status}`, p.status)}</Pill></div>{p.status === 'draft' && <div className="fd-row fd-row-between"><span className="fd-card-meta">{f('draftAwaitingOwner')}</span>{isOwner && <button type="button" className="fd-btn fd-btn-sm" disabled={confirmingId === p.id} onClick={() => confirmDraft(p.id)} data-track="ui.374063ed56.10">{confirmingId === p.id ? t('food.common.loading', 'Loading') : f('confirmDraft')}</button>}</div>}
        <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" aria-expanded={expandedId === p.id} onClick={() => toggleDetail(p)} data-track="ui.374063ed56.11">{expandedId === p.id ? f('payoutDetailHide') : f('payoutDetail')}</button>
        {expandedId === p.id && (detailLoadingId === p.id ? <p role="status">{t('food.common.loading', 'Loading')}</p> : detailErrorId === p.id ? <p className="fd-finance-notice fd-finance-error" role="alert">{f('payoutDetailUnavailable')}</p> : details[p.id] ? <dl className="fd-payout-detail">
          <div><dt>{f('payoutRequested')}</dt><dd>{details[p.id].created_at ? new Date(details[p.id].created_at).toLocaleString() : '—'}</dd></div>
          {details[p.id].reviewed_by && <div><dt>{f('payoutReviewedBy')}</dt><dd>{details[p.id].reviewed_by_name || details[p.id].reviewed_by}</dd></div>}
          {details[p.id].reviewed_at && <div><dt>{f('payoutReviewedAt')}</dt><dd>{new Date(details[p.id].reviewed_at).toLocaleString()}</dd></div>}
          {details[p.id].review_note && <div><dt>{f('payoutReviewNote')}</dt><dd>{details[p.id].review_note}</dd></div>}
          {details[p.id].stripe_transfer_id && <div><dt>{f('payoutTransfer')}</dt><dd>{details[p.id].stripe_transfer_id}</dd></div>}
          {details[p.id].ledger_transaction_id && <div><dt>{f('payoutLedger')}</dt><dd>{details[p.id].ledger_transaction_id}</dd></div>}
          {details[p.id].failure_reason && <div><dt>{f('payoutFailure')}</dt><dd>{details[p.id].failure_reason}</dd></div>}
        </dl> : null)}
      </div>) : <p className="fd-card-meta">{f('noPayouts')}</p>}
      {payoutsTotal > 0 && <div className="fd-row fd-pager-row"><span className="fd-card-meta">{t('food.merchant.payouts.historyShowing', { from: payoutsTotal === 0 ? 0 : payoutsOffset + 1, to: Math.min(payoutsTotal, payoutsOffset + PAYOUT_PAGE_SIZE), total: payoutsTotal })}</span><button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" disabled={payoutsOffset === 0} onClick={() => { const next = Math.max(0, payoutsOffset - PAYOUT_PAGE_SIZE); setPayoutsOffset(next); load(next); }} data-track="ui.374063ed56.8">{t('food.merchant.payouts.historyPrevious')}</button><button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" disabled={payoutsOffset + PAYOUT_PAGE_SIZE >= payoutsTotal} onClick={() => { const next = payoutsOffset + PAYOUT_PAGE_SIZE; setPayoutsOffset(next); load(next); }} data-track="ui.374063ed56.9">{t('food.merchant.payouts.historyNext')}</button></div>}
      </section>
    </>}
  </section>;
}

export default function RestaurantPayoutsPanel({ t: tProp, restaurant, restaurantId: restaurantIdProp }) {
  const { t: tHook, i18n } = useTranslation();
  const { t: financeT } = useTranslation('common');
  const t = tProp || tHook;
  const f = (key, options) => financeT(`merchantFinance.${key}`, options);
  const { confirm: confirmAction, dialog: confirmDialog } = useConfirmDialog();
  const restaurantId = restaurantIdProp ?? restaurant?.id;
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    if (!restaurantId) return;
    const request = ++sequence.current;
    setLoading(true); setError(''); setStatus(null);
    try { const data = await getRestaurantPayoutStatus(restaurantId); if (request === sequence.current) setStatus(data); }
    catch (err) { if (request === sequence.current) setError(err?.response?.data?.code === 'feature_disabled' ? 'disabled' : 'unavailable'); }
    finally { if (request === sequence.current) setLoading(false); }
  }, [restaurantId]);
  useEffect(() => { load(); return () => { sequence.current++; }; }, [load]);
  const startOnboarding = async () => {
    if (!restaurantId || connecting || loading || error || status?.status_unavailable) return;
    setConnecting(true);
    try {
      // Return directly to this restaurant and the finance tab. The server
      // keeps only the allowed same-origin merchant parameters.
      const business = restaurant?.business_id;
      const return_path = `/restaurants/merchant?${business ? `business=${encodeURIComponent(business)}&` : ''}tab=payouts`;
      const data = await createRestaurantPayoutAccount(restaurantId, { return_path });
      const url = data?.url || data?.onboarding_url;
      if (url) { window.location.href = url; return; }
      await load(); toast.success(t('food.merchant.payouts.connected', 'Payouts connected'));
    } catch (err) { toast.error(apiErrorMessage(err, t('food.merchant.payouts.connectError', 'Could not start payout setup. Please try again.'))); }
    finally { setConnecting(false); }
  };
  const disconnect = async () => {
    if (!restaurantId || disconnecting) return;
    const approved = await confirmAction({
      title: t('food.merchant.payouts.disconnect', 'Disconnect payouts'),
      message: t('food.merchant.payouts.disconnectConfirm', 'Disconnect payouts for this restaurant? Future payouts will stop until you reconnect.'),
      confirmLabel: t('food.merchant.payouts.disconnect', 'Disconnect payouts'),
      danger: true,
    });
    if (!approved) return;
    setDisconnecting(true);
    try { await disconnectRestaurantPayoutAccount(restaurantId); toast.success(t('food.merchant.payouts.disconnected', 'Payout account disconnected.')); await load(); }
    catch (err) { toast.error(apiErrorMessage(err, t('food.merchant.payouts.disconnectError', 'Could not disconnect payouts. Please try again.'))); }
    finally { setDisconnecting(false); }
  };
  const connected = !!status?.connected;
  const verified = status?.status_verified !== false && !status?.status_unavailable;
  const ready = connected && verified && !!status?.stripe_connect_payouts_ready;
  const needsAttention = connected && (!status?.stripe_connect_onboarded || !status?.stripe_connect_ready || !ready);
  const next = status?.next_payout;
  const arrival = next?.arrival_date ? new Date(next.arrival_date) : null;
  return <div className="fd-payout-panel">
    {confirmDialog}
    <h3>{f('bank')}</h3><p className="fd-card-meta">{f('bankDescription')}</p>
    {loading && <p role="status">{t('food.common.loading', 'Loading')}</p>}
    {!loading && (error || !verified) && <div className="fd-finance-notice" role={error === 'disabled' ? 'status' : 'alert'}>
      <strong>{f(error === 'disabled' ? 'paymentsPaused' : 'statusUnavailable')}</strong><p>{f(error === 'disabled' ? 'paymentsPausedHint' : 'statusUnavailableHint')}</p>
      {error !== 'disabled' && <button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.374063ed56.4">{t('food.common.retry', 'Retry')}</button>} <Link to="/support">{f('contactSupport')}</Link>
    </div>}
    {!loading && !error && verified && <>
      <Pill ready={ready}>{ready ? t('food.merchant.payouts.payoutsEnabled', 'Payouts enabled') : connected ? t('food.merchant.payouts.onboardingIncomplete', 'Onboarding incomplete') : t('food.merchant.payouts.notConnected', 'Not connected')}</Pill>
      {connected && <ul className="fd-payout-status-grid">{[['stripe_connect_onboarded', 'identitySetup'], ['stripe_connect_ready', 'cardPayments'], ['stripe_connect_payouts_ready', 'bankTransfers']].map(([key, label]) => <li key={key}><span>{f(label)}</span><strong>{f(status[key] ? 'ready' : 'needsSetup')}</strong></li>)}</ul>}
      {(!connected || needsAttention) ? <div className="fd-finance-notice"><p>{f('stripeHandoff')}</p><button type="button" className="fd-btn" disabled={connecting} onClick={startOnboarding} data-track="ui.374063ed56.5">{connecting ? t('food.merchant.payouts.connecting', 'Opening Stripe…') : connected ? t('food.merchant.payouts.continueOnboarding', 'Continue onboarding') : t('food.merchant.payouts.connect', 'Connect payouts')}</button></div> : <p className="fd-card-meta">{next ? t('food.merchant.payouts.nextPayoutDetail', '{{amount}} arriving {{date}}', {amount: formatFoodMoney(next.amount, (next.currency || 'USD').toUpperCase()), date: arrival && !Number.isNaN(arrival.getTime()) ? arrival.toLocaleDateString(i18n.language) : '—'}) : t('food.merchant.payouts.noScheduledPayout', 'No payout scheduled yet.')}</p>}
      <button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.374063ed56.6">{t('food.merchant.payouts.refresh', 'Refresh status')}</button>
      {connected && <details className="fd-finance-advanced"><summary>{f('accountControls')}</summary><p className="fd-card-meta">{t('food.merchant.payouts.disconnectConfirm', 'Disconnect payouts for this restaurant? Future payouts will stop until you reconnect.')}</p><button type="button" className="fd-btn fd-btn-danger" disabled={disconnecting} onClick={disconnect} data-track="ui.374063ed56.7">{disconnecting ? t('food.merchant.payouts.disconnecting', 'Disconnecting…') : t('food.merchant.payouts.disconnect', 'Disconnect payouts')}</button></details>}
    </>}
  </div>;
}

export function RestaurantWalletPayoutsPanel({ restaurantId, isOwner = false, onFinanceSnapshot }) {
  const { t } = useTranslation();
  const { t: financeT } = useTranslation('common');
  return <WalletPayoutsSection key={restaurantId} restaurantId={restaurantId} isOwner={isOwner} onFinanceSnapshot={onFinanceSnapshot} t={t} f={(key, options) => financeT(`merchantFinance.${key}`, options)} />;
}
