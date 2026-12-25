import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import PageMeta from '../../components/PageMeta';
import HelperPayoutTimeline from '../../components/HelperPayoutTimeline';
import { formatMoney } from '../../lib/format';
import { requestStepUpCode } from '../../components/stepup/stepUpPrompt';

const cents = (n) => formatMoney((Number(n) || 0) / 100, { currency: 'USD' });

function methodDetail(method, t) {
  if (method.method_type === 'paypal') return method.paypal_email || t('helperPayouts.methods.paypal');
  if (method.method_type === 'stripe_connect') return method.stripe_account_id || t('helperPayouts.methods.stripeConnect');
  return [method.bank_name, method.account_last_four ? `••${method.account_last_four}` : null].filter(Boolean).join(' · ')
    || t('helperPayouts.methods.bankAccount');
}

// Payout destination management: the server mutations all require a fresh
// TOTP step-up code (backup codes are deliberately not accepted) and an
// active onboarding step; both failures surface as guidance, not dead ends.
function PayoutMethodsSection() {
  const { t } = useTranslation();
  const [methods, setMethods] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [form, setForm] = useState({
    method_type: 'bank_account',
    account_holder_name: '',
    bank_name: '',
    account_last_four: '',
    routing_number_last_four: '',
    account_type: 'checking',
    paypal_email: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/payouts/payout-methods');
      setMethods(data?.payout_methods || []);
    } catch {
      setError(t('helperPayouts.methods.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const describeError = (err, fallback) => {
    const code = err?.response?.data?.code;
    if (code === 'totp_stepup_required') return t('helperPayouts.methods.totpEnroll');
    if (code === 'totp_stepup_invalid') return t('helperPayouts.methods.totpInvalid');
    return err?.response?.data?.message || err?.response?.data?.error || fallback;
  };

  const mutate = async (fn, doneKey) => {
    const code = totp.replace(/[\s-]/g, '');
    if (!code) {
      setError(t('helperPayouts.methods.totpMissing'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn(code);
      setTotp('');
      setNotice(t(doneKey));
      await load();
    } catch (err) {
      setError(describeError(err, t('helperPayouts.methods.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const addMethod = async (event) => {
    event.preventDefault();
    const body = { method_type: form.method_type };
    if (form.method_type === 'bank_account') {
      body.account_holder_name = form.account_holder_name.trim() || undefined;
      body.bank_name = form.bank_name.trim() || undefined;
      body.account_last_four = form.account_last_four.trim() || undefined;
      body.routing_number_last_four = form.routing_number_last_four.trim() || undefined;
      body.account_type = form.account_type || undefined;
    } else if (form.method_type === 'paypal') {
      body.account_holder_name = form.account_holder_name.trim() || undefined;
      body.paypal_email = form.paypal_email.trim() || undefined;
    } else {
      body.account_holder_name = form.account_holder_name.trim() || undefined;
    }
    await mutate(
      (code) => api.post('/payouts/payout-methods', { ...body, totp_code: code }),
      'helperPayouts.methods.methodAdded',
    );
  };

  const setPrimary = (method) => {
    if (!window.confirm(t('helperPayouts.methods.confirmSetPrimary', { method: methodDetail(method, t) }))) return;
    return mutate(
      (code) => api.put(`/payouts/payout-methods/${method.id}`, { is_primary: true, totp_code: code }),
      'helperPayouts.methods.methodPrimary',
    );
  };

  const deactivate = (method) => {
    if (!window.confirm(t('helperPayouts.methods.confirmDeactivate', { method: methodDetail(method, t) }))) return;
    return mutate(
      (code) => api.put(`/payouts/payout-methods/${method.id}`, { status: 'inactive', totp_code: code }),
      'helperPayouts.methods.methodDeactivated',
    );
  };

  const remove = (method) => {
    if (!window.confirm(t('helperPayouts.methods.confirmDelete'))) return;
    setBusyId(method.id);
    setError('');
    setNotice('');
    const code = totp.replace(/[\s-]/g, '');
    if (!code) {
      setError(t('helperPayouts.methods.totpMissing'));
      setBusyId(null);
      return;
    }
    api.delete(`/payouts/payout-methods/${method.id}`, { data: { totp_code: code } })
      .then(() => {
        setTotp('');
        setNotice(t('helperPayouts.methods.methodDeleted'));
        load();
      })
      .catch((err) => setError(describeError(err, t('helperPayouts.methods.actionFailed'))))
      .finally(() => setBusyId(null));
  };

  const setField = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  return (
    <section className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5 space-y-4">
      <h2 className="text-lg font-semibold text-fg-white">{t('helperPayouts.methods.title')}</h2>
      <p className="text-sm text-fg-gray-muted">{t('helperPayouts.methods.copy')}</p>
      <p className="text-sm text-fg-emerald">{t('bonusTender.payoutBoostLine')}</p>
      {notice && <p role="status" className="text-sm text-fg-emerald">{notice}</p>}
      {error && (
        <p role="alert" className="text-sm text-fg-red">
          {error}
          {error === t('helperPayouts.methods.totpEnroll') && (
            <> <Link to="/settings/2fa" className="font-semibold text-fg-orange-muted">{t('helperPayouts.methods.totpEnrollCta')}</Link></>
          )}
        </p>
      )}
      {loading && <p role="status" className="text-fg-gray-muted">{t('helperPayouts.methods.loading')}</p>}
      {!loading && methods.length === 0 && !error && <p className="text-sm text-fg-gray-muted">{t('helperPayouts.methods.empty')}</p>}
      {!loading && methods.length > 0 && (
        <ul className="space-y-3">
          {methods.map((method) => (
            <li key={method.id} className="rounded-xl border border-line-gray-700 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-fg-white">{methodDetail(method, t)}</span>
                <span className="flex items-center gap-2">
                  {method.is_primary && <span className="rounded-full bg-orange-500/20 px-2 py-0.5 text-xs font-semibold text-fg-orange">{t('helperPayouts.methods.primary')}</span>}
                  <span className="text-xs text-fg-gray-muted">{method.status}</span>
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {!method.is_primary && (
                  <button type="button" onClick={() => setPrimary(method)} disabled={busy} className="rounded-lg bg-surf-gray-800 px-3 py-1.5 text-xs font-semibold text-fg-white disabled:opacity-85" data-track="ui.ac312e2612.3">
                    {t('helperPayouts.methods.setPrimary')}
                  </button>
                )}
                {method.status !== 'inactive' && (
                  <button type="button" onClick={() => deactivate(method)} disabled={busy} className="rounded-lg bg-surf-gray-800 px-3 py-1.5 text-xs font-semibold text-fg-white disabled:opacity-85" data-track="ui.ac312e2612.4">
                    {t('helperPayouts.methods.deactivate')}
                  </button>
                )}
                <button type="button" onClick={() => remove(method)} disabled={busyId === method.id} className="rounded-lg bg-surf-gray-800 px-3 py-1.5 text-xs font-semibold text-fg-red disabled:opacity-85" data-track="ui.ac312e2612.5">
                  {busyId === method.id ? t('helperPayouts.methods.deleting') : t('helperPayouts.methods.deleteMethod')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={addMethod} className="space-y-3 border-t border-line-gray-700 pt-4" data-track="ui.ac312e2612.6">
        <label className="block text-sm text-fg-gray">
          {t('helperPayouts.methods.methodType')}
          <select value={form.method_type} onChange={setField('method_type')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white">
            <option value="bank_account">{t('helperPayouts.methods.bankAccount')}</option>
            <option value="paypal">{t('helperPayouts.methods.paypal')}</option>
            <option value="stripe_connect">{t('helperPayouts.methods.stripeConnect')}</option>
          </select>
        </label>
        <label className="block text-sm text-fg-gray">
          {t('helperPayouts.methods.holderLabel')}
          <input value={form.account_holder_name} onChange={setField('account_holder_name')} placeholder={t('helperPayouts.methods.holderPlaceholder')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
        </label>
        {form.method_type === 'bank_account' && (
          <>
            <label className="block text-sm text-fg-gray">
              {t('helperPayouts.methods.bankLabel')}
              <input value={form.bank_name} onChange={setField('bank_name')} placeholder={t('helperPayouts.methods.bankPlaceholder')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm text-fg-gray">
                {t('helperPayouts.methods.lastFourLabel')}
                <input value={form.account_last_four} onChange={(event) => setForm((prev) => ({ ...prev, account_last_four: event.target.value.replace(/\D/g, '').slice(0, 4) }))} inputMode="numeric" placeholder={t('helperPayouts.methods.lastFourPlaceholder')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
              </label>
              <label className="block text-sm text-fg-gray">
                {t('helperPayouts.methods.routingLastFourLabel')}
                <input value={form.routing_number_last_four} onChange={(event) => setForm((prev) => ({ ...prev, routing_number_last_four: event.target.value.replace(/\D/g, '').slice(0, 4) }))} inputMode="numeric" placeholder={t('helperPayouts.methods.lastFourPlaceholder')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
              </label>
            </div>
            <label className="block text-sm text-fg-gray">
              {t('helperPayouts.methods.accountTypeLabel')}
              <select value={form.account_type} onChange={setField('account_type')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white">
                <option value="checking">{t('helperPayouts.methods.accountChecking')}</option>
                <option value="savings">{t('helperPayouts.methods.accountSavings')}</option>
              </select>
            </label>
          </>
        )}
        {form.method_type === 'paypal' && (
          <label className="block text-sm text-fg-gray">
            {t('helperPayouts.methods.paypalEmailLabel')}
            <input type="email" value={form.paypal_email} onChange={setField('paypal_email')} placeholder={t('helperPayouts.methods.paypalEmailPlaceholder')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
          </label>
        )}
        {form.method_type === 'stripe_connect' && (
          <p className="text-sm text-fg-gray-muted">{t('helperPayouts.methods.stripeNote')}</p>
        )}
        <label className="block text-sm text-fg-gray">
          {t('helperPayouts.methods.totpLabel')}
          <input required value={totp} onChange={(event) => setTotp(event.target.value.replace(/[\s-]/g, '').slice(0, 8))} inputMode="numeric" placeholder={t('helperPayouts.methods.totpPlaceholder')} className="mt-1 w-full rounded-lg bg-surf-gray-800 px-3 py-2 text-fg-white" />
          <span className="mt-1 block text-xs text-fg-gray-muted">{t('helperPayouts.methods.totpHint')}</span>
        </label>
        <button type="submit" disabled={busy} className="rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85" data-track="ui.ac312e2612.7">
          {busy ? t('helperPayouts.methods.addingMethod') : t('helperPayouts.methods.addMethod')}
        </button>
      </form>
    </section>
  );
}

// Item 155: one payout-readiness checklist. Identity, terms, W-9, Connect
// and the Credit default each lived on a different surface; this section
// shows all five with per-item status on /helper/payouts, driven by the
// onboarding status and the Connect status. The Connect start button posts
// to /payments/connect in place; the old setup link dropped the helper on
// the invoices list.
function PayoutReadinessChecklist({ onStartConnect, startingConnect }) {
  const { t } = useTranslation();
  const [checklist, setChecklist] = useState({ status: 'loading', onboarding: null, connect: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [onboarding, connect] = await Promise.allSettled([
        api.get('/helper-registration/onboarding/status'),
        api.get('/payments/connect/status'),
      ]);
      if (cancelled) return;
      setChecklist({
        status: 'ready',
        onboarding: onboarding.status === 'fulfilled' ? onboarding.value.data : null,
        connect: connect.status === 'fulfilled' ? connect.value.data : null,
      });
    })();
    return () => { cancelled = true; };
  }, []);

  const { onboarding, connect } = checklist;
  const identityDone = onboarding?.id_verified === true;
  const termsDone = onboarding?.terms_accepted === true;
  const w9Done = onboarding?.w9_completed === true;
  const connectDone = connect?.connected === true;
  const payoutsDone = connect?.payouts_enabled === true;
  const doneCount = [identityDone, termsDone, w9Done, connectDone, payoutsDone].filter(Boolean).length;
  const rows = [
    {
      key: 'identity',
      done: identityDone,
      label: t('helperPayouts.readiness.identity'),
      action: identityDone ? null : <Link to="/verify-identity" className="text-sm font-semibold text-fg-orange-muted">{t('helperPayouts.readiness.verifyIdentity')}</Link>,
    },
    {
      key: 'terms',
      done: termsDone,
      label: t('helperPayouts.readiness.terms'),
      action: termsDone ? null : <Link to="/jobs" className="text-sm font-semibold text-fg-orange-muted">{t('helperPayouts.readiness.acceptTerms')}</Link>,
    },
    {
      key: 'w9',
      done: w9Done,
      label: t('helperPayouts.readiness.w9'),
      action: w9Done ? null : <Link to="/settings?tab=tax" className="text-sm font-semibold text-fg-orange-muted">{t('helperPayouts.readiness.completeW9')}</Link>,
    },
    {
      key: 'connect',
      done: connectDone,
      label: t('helperPayouts.readiness.connect'),
      action: connectDone ? null : (
        <button type="button" onClick={onStartConnect} disabled={startingConnect || !identityDone || !termsDone} title={!identityDone || !termsDone ? t('helperPayouts.readiness.connectNeedsBasics') : undefined} className="text-sm font-semibold text-fg-orange-muted disabled:opacity-85" data-track="ui.ac312e2612.3">
          {startingConnect ? t('helperPayouts.readiness.startingConnect') : t('helperPayouts.readiness.startConnect')}
        </button>
      ),
    },
    {
      key: 'payoutsEnabled',
      done: payoutsDone,
      label: t('helperPayouts.readiness.payoutsEnabled'),
      action: null,
    },
  ];

  return (
    <section aria-labelledby="payout-readiness-title" className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
      <h2 id="payout-readiness-title" className="text-base font-semibold text-fg-white">{t('helperPayouts.readiness.title')}</h2>
      <p className="mt-1 text-sm text-fg-gray-muted">{t('helperPayouts.readiness.intro', { done: doneCount, total: rows.length })}</p>
      {checklist.status === 'loading' ? (
        <p role="status" className="mt-3 text-sm text-fg-gray-muted">{t('helperPayouts.loading')}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.map((row) => (
            <li key={row.key} className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2 text-fg-gray-strong">
                <span className={row.done ? 'font-semibold text-fg-emerald-muted' : 'font-semibold text-fg-amber'}>
                  {row.done ? t('helperPayouts.readiness.done') : t('helperPayouts.readiness.pending')}
                </span>
                {row.label}
              </span>
              {row.action}
            </li>
          ))}
        </ul>
      )}
      {!connectDone && checklist.status === 'ready' && (
        <p className="mt-4 text-sm text-fg-gray-muted">{t('helperPayouts.readiness.creditDefault')}</p>
      )}
    </section>
  );
}

// Review P2-481: helper payout balance and instant payout.
export default function HelperPayoutsPage() {
  const { t } = useTranslation();
  const [state, setState] = useState({ status: 'loading', data: null });
  const [paying, setPaying] = useState(false);
  const [startingConnect, setStartingConnect] = useState(false);
  // Review P2-2-F08: the requireTaxIdentity gate 403s with code
  // tax_identity_required; surface the W-9 path instead of a dead end.
  const [taxBlocked, setTaxBlocked] = useState(false);

  // Item 155: start Stripe Connect onboarding in place instead of linking
  // away. The server returns the Stripe onboarding URL; a helper whose
  // onboarding is not active yet gets the server's step error as a toast.
  async function startConnect() {
    setStartingConnect(true);
    try {
      const { data } = await api.post('/payments/connect');
      const url = data?.onboarding_url || data?.url;
      if (url) window.location.href = url;
      else toast.error(t('helperPayouts.readiness.connectStartFailed'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('helperPayouts.readiness.connectStartFailed'));
    } finally {
      setStartingConnect(false);
    }
  }

  const load = useCallback(async () => {
    setState({ status: 'loading', data: null });
    try {
      const { data } = await api.get('/payments/payout/balance');
      setState({ status: 'success', data });
    } catch {
      setState({ status: 'error', data: null });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function requestInstant() {
    const amount = state.data?.instant_payout_amount_cents || 0;
    if (!(amount > 0)) return;
    setPaying(true);
    try {
      // The server requires a fresh step-up challenge for every instant
      // payout (finding 27); posting without one always failed, which
      // made this control dead. Issue the challenge, collect the code
      // in the shared in-app step-up modal (the modal body carries the
      // amount confirmation), then post with the challenge proof.
      // Cancelling aborts before any money request is sent.
      const challengeResponse = await api.post('/payments/payout/instant/stepup-challenges', { amountCents: amount });
      const challengeId = challengeResponse.data?.challenge?.id;
      if (!challengeId) throw new Error(t('helperPayouts.stepupFailed'));
      const code = await requestStepUpCode({
        body: challengeResponse.data?.delivery === 'totp'
          ? t('helperPayouts.stepupTotpBody', { amount: cents(amount) })
          : t('helperPayouts.stepupEmailBody', { amount: cents(amount) }),
        submitLabel: t('helperPayouts.stepupSubmit', { amount: cents(amount) }),
      });
      if (!code) return;
      const { data } = await api.post('/payments/payout/instant', {
        stepupChallengeId: challengeId,
        stepupCode: code,
      });
      if (data?.status === 'no_available_balance') toast(t('helperPayouts.noBalance'));
      else toast.success(t('helperPayouts.requested', { amount: cents(data?.amount_cents) }));
      load();
    } catch (err) {
      const code = err.response?.data?.code;
      if (!err.response && err.message === t('helperPayouts.stepupFailed')) {
        toast.error(err.message);
        return;
      }
      // Review P2-2-F08: point helpers at the in-app W-9 form instead of a
      // generic failure when the tax-identity gate blocks the payout.
      if (code === 'tax_identity_required') {
        setTaxBlocked(true);
        toast.error(t('helperPayouts.taxIdentityRequired'));
      } else {
        toast.error(code === 'payouts_not_enabled'
          ? t('helperPayouts.notEnabled')
          : (typeof code === 'string' && code.startsWith('credit_stepup_')
            ? t('helperPayouts.stepupFailed')
            : t('helperPayouts.failed')));
      }
    } finally {
      setPaying(false);
    }
  }

  const d = state.data;
  // Proactive W-9 unlock path: the balance endpoint reports the tax-identity
  // gate state, so helpers see the "complete your W-9" CTA before attempting
  // a payout, not only after a 403. taxBlocked covers the reactive case.
  const taxIdentityBlocked = d?.tax_identity ? d.tax_identity.ready === false : false;
  const showTaxBanner = taxBlocked || taxIdentityBlocked;
  return (
    <div className="min-h-screen flex flex-col bg-surf-gray-950">
      <PageMeta title={t('helperPayouts.title')} noIndex />
      <Navbar />
      <main className="flex-1 max-w-2xl mx-auto w-full px-4 py-8 space-y-4">
        <h1 className="text-2xl font-bold text-fg-white">{t('helperPayouts.title')}</h1>
        <PayoutReadinessChecklist onStartConnect={startConnect} startingConnect={startingConnect} />
        {/* Review P2-2-F08: W-9 compliance path when the tax-identity gate blocks payouts. */}
        {showTaxBanner && (
          <div role="alert" className="rounded-2xl border border-amber-700 bg-amber-500/15 p-5 text-fg-amber-strong">
            <p className="font-semibold text-sm">{t('helperPayouts.taxBlockedTitle')}</p>
            <p className="text-sm mt-1 text-fg-amber-strong/80">{t('helperPayouts.taxBlockedCopy')}</p>
            <Link to="/settings?tab=tax" className="mt-3 inline-block rounded-lg bg-solid-amber px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-amber-hover">
              {t('helperPayouts.taxBlockedCta')}
            </Link>
          </div>
        )}
        {state.status === 'loading' && <p role="status" className="text-fg-gray-muted">{t('helperPayouts.loading')}</p>}
        {state.status === 'error' && (
          <div role="alert" className="text-fg-gray">
            <p>{t('helperPayouts.loadFailed')}</p>
            <button type="button" onClick={load} className="mt-2 text-fg-orange-muted" data-track="ui.ac312e2612.1">{t('helperPayouts.retry')}</button>
          </div>
        )}
        {state.status === 'success' && !d?.connected && (
          <div className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5 text-fg-gray">
            <p>{t('helperPayouts.notConnected')}</p>
            <button type="button" onClick={startConnect} disabled={startingConnect} className="mt-2 inline-block font-semibold text-fg-orange-muted disabled:opacity-85" data-track="ui.ac312e2612.4">
              {startingConnect ? t('helperPayouts.readiness.startingConnect') : t('helperPayouts.setup')}
            </button>
          </div>
        )}
        {state.status === 'success' && d?.connected && (
          <div className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5 space-y-3">
            {!d.payouts_enabled && <p role="alert" className="text-fg-amber">{t('helperPayouts.notEnabled')}</p>}
            {d.configured === false && <p className="text-fg-gray-muted">{t('helperPayouts.unconfigured')}</p>}
            {d.configured !== false && (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <dt className="text-fg-gray-muted">{t('helperPayouts.available')}</dt><dd className="text-fg-white text-end">{cents(d.available_cents)}</dd>
                <dt className="text-fg-gray-muted">{t('helperPayouts.pending')}</dt><dd className="text-fg-white text-end">{cents(d.pending_cents)}</dd>
                <dt className="text-fg-gray-muted">{t('helperPayouts.instantAvailable')}</dt><dd className="text-fg-white text-end">{cents(d.instant_available_cents)}</dd>
              </dl>
            )}
            <p className="text-xs text-fg-gray-muted">{t('helperPayouts.limitNote', { max: cents(d.instant_payout_max_cents || 50000) })}</p>
            <button type="button" onClick={requestInstant}
              disabled={paying || taxIdentityBlocked || !d.payouts_enabled || d.configured === false || !(d.instant_payout_amount_cents > 0)}
              className="rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85" data-track="ui.ac312e2612.2">
              {paying ? t('helperPayouts.requesting') : t('helperPayouts.instantButton', { amount: cents(d.instant_payout_amount_cents) })}
            </button>
          </div>
        )}
        <section aria-labelledby="payout-help-title" className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
          <h2 id="payout-help-title" className="text-base font-semibold text-fg-white">{t('helperPayouts.paymentIssueTitle')}</h2>
          <p className="mt-1 text-sm text-fg-gray-muted">{t('helperPayouts.paymentIssueBody')}</p>
          <p className="mt-3 flex flex-wrap gap-4 text-sm font-semibold">
            <Link to="/helper-dashboard?tab=earnings" className="text-fg-orange-muted">{t('helperPayouts.paymentIssueCta')}</Link>
            <Link to="/statements?statementRecord=helperEarnings" className="text-fg-orange-muted">{t('helperEarningsV2.statementLink')}</Link>
          </p>
        </section>
        <PayoutMethodsSection />
        <HelperPayoutTimeline />
      </main>
      <Footer />
    </div>
  );
}
