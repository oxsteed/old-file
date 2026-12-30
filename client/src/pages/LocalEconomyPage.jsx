import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import { moneyMinor } from '../lib/moneyExact';
import { useAuth } from '../hooks/useAuth';
import {
  applySyncResults, dismissOffline, enqueueOffline, loadOfflineQueue,
  newClientSubmissionId, saveOfflineQueue, offlineBatch,
} from './localEconomyOfflineQueue';
import './LocalEconomyPage.css';

// Local Economy Backbone P1+P2+P3+remainder (D-2496..D-2524,
// D-2900..D-2907). Invite-only unseen via the
// localEconomy feature gate; this page only ever renders orderable
// services the server projects. Tenant identity leads every facility
// card: operator name first, facility second, small Powered by OxSteed
// footer. Loading, error and empty are distinct states; an error never
// renders as an empty town.
const DOMAINS = ['utility', 'health', 'education', 'housing', 'agriculture', 'safety', 'civic', 'elder', 'funeral'];
const TICKET_KINDS = [
  'outage', 'leak', 'meter_fault', 'billing', 'connection', 'maintenance',
  'inspection', 'safety_hazard', 'incident', 'missing_person', 'permit',
  'accessibility', 'caregiver', 'funeral', 'disaster_need', 'welfare_check',
  'relief', 'other',
];
const TICKET_OFFERINGS = ['utility_ticket', 'housing_maintenance', 'incident_report', 'accessibility_support'];
const PLAN_OFFERINGS = ['elder_care_plan', 'funeral_savings'];
const MILESTONE_OFFERINGS = ['construction_project', 'produce_contract'];
const STOCK_OFFERINGS = ['pharmacy_order', 'materials_order', 'farm_input', 'group_buy', 'cemetery_plot'];
const DOCUMENT_KINDS = [
  'identity', 'health', 'education', 'permit', 'housing',
  'agriculture', 'elder_care', 'funeral', 'other',
];
const ALERT_KINDS = [
  'weather', 'fire', 'flood', 'security', 'health', 'outage',
  'missing_person', 'shelter_open', 'other',
];

export default function LocalEconomyPage() {
  const { user } = useAuth();
  return <LocalEconomyContent key={user?.id || 'anonymous'} user={user}/>;
}
function LocalEconomyContent({user}) {
  const {t,i18n}=useTranslation();
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const [state, setState] = useState({ phase: 'loading' });
  const [townId, setTownId] = useState('');
  const [domain, setDomain] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [slots, setSlots] = useState([]);
  const [form, setForm] = useState({});
  const [alertForm, setAlertForm] = useState({ kind: 'weather', severity: 'info', status: 'draft' });
  const [priceForm, setPriceForm] = useState({ status: 'draft' });
  const operation = useRef(null);
  const submitting = useRef(false);
  const syncing = useRef(false);
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [partnerTownId, setPartnerTownId] = useState('');
  const [partnerOverview, setPartnerOverview] = useState(null);
  const [subsidyForm, setSubsidyForm] = useState({ funderKind: 'ngo', status: 'draft' });
  const [contributions, setContributions] = useState({});
  const [docForm, setDocForm] = useState({ kind: 'identity' });
  const [shareForm, setShareForm] = useState({ scope: 'verify_only', days: 30 });
  const [referralForm, setReferralForm] = useState({ kind: 'referral' });
  const [withdrawalAmounts, setWithdrawalAmounts] = useState({});
  const [disputeDetails, setDisputeDetails] = useState({});
  const [readDocuments, setReadDocuments] = useState({});
  const [lotForm, setLotForm] = useState({});
  const [lotAdjustments, setLotAdjustments] = useState({});
  const [withdrawalReceipts, setWithdrawalReceipts] = useState({});
  const [batchForm, setBatchForm] = useState({});
  const [lineForm, setLineForm] = useState({ kind: 'payroll' });
  const [lineReceipts, setLineReceipts] = useState({});

  const load = useCallback(async () => {
    setState({ phase: 'loading' });
    try {
      const [towns, directory, appointments, tickets, accounts, charges, operator,
        alerts, marketPrices, milestones, carePlans, savingsPlans, checkins,
        partnerGrants, documents, documentShares, referrals, withdrawals,
        settlementLines] = await Promise.all([
        api.get('/local-economy/towns').then((r) => r.data.items || []),
        api.get('/local-economy/directory').then((r) => r.data.items || []),
        api.get('/local-economy/me/appointments').then((r) => r.data.items || []),
        api.get('/local-economy/me/tickets').then((r) => r.data.items || []),
        api.get('/local-economy/me/meter-accounts').then((r) => r.data.items || []),
        api.get('/local-economy/me/charges').then((r) => r.data.items || []),
        api.get('/local-economy/operator/overview').then((r) => r.data),
        api.get('/local-economy/alerts').then((r) => r.data.items || []),
        api.get('/local-economy/market-prices').then((r) => r.data.items || []),
        api.get('/local-economy/me/milestones').then((r) => r.data.items || []),
        api.get('/local-economy/me/care-plans').then((r) => r.data.items || []),
        api.get('/local-economy/me/savings-plans').then((r) => r.data.items || []),
        api.get('/local-economy/me/safety-checkins').then((r) => r.data.items || []),
        api.get('/local-economy/partner/grants').then((r) => r.data.items || []),
        api.get('/local-economy/me/documents').then((r) => r.data.items || []),
        api.get('/local-economy/me/document-shares').then((r) => r.data.items || []),
        api.get('/local-economy/me/referrals').then((r) => r.data.items || []),
        api.get('/local-economy/me/savings-withdrawals').then((r) => r.data.items || []),
        api.get('/local-economy/me/settlement-lines').then((r) => r.data.items || []),
      ]);
      setState({
        phase: 'ready', towns, directory, appointments, tickets, accounts, charges, operator,
        alerts, marketPrices, milestones, carePlans, savingsPlans, checkins,
        partnerGrants, documents, documentShares, referrals, withdrawals,
        settlementLines,
      });
    } catch {
      setState({ phase: 'error' });
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (user?.id) setOfflineQueue(loadOfflineQueue(user.id));
  }, [user?.id]);

  const persistQueue = (queue) => {
    if (!user?.id || !saveOfflineQueue(user.id, queue)) {
      setError(t("pwaExperience.storageFailed"));
      return false;
    }
    setOfflineQueue(queue);
    return true;
  };

  const syncOffline = useCallback(async () => {
    if (!user?.id || syncing.current || !alive.current) return;
    syncing.current = true;
    let rejected = 0;
    let attempted = false;
    try {
      for (;;) {
        if (!alive.current) return;
        const waiting = offlineBatch(loadOfflineQueue(user.id));
        if (!waiting.length) break;
        attempted = true;
        const { data } = await api.post('/local-economy/offline/sync', {
          items: waiting.map(({ clientSubmissionId, kind, payload }) => ({ clientSubmissionId, kind, payload })),
        });
        if (!alive.current) return;
        const applied = applySyncResults(loadOfflineQueue(user.id), data.results || []);
        if (!applied.accepted && !applied.rejected) throw new Error('Missing sync results');
        if (!persistQueue(applied.queue)) return;
        rejected += applied.rejected;
      }
      if (attempted) {
        setNotice(t(rejected ? 'localEconomy.offlineRejected' : 'localEconomy.offlineSynced'));
        await load();
      }
    } catch {
      setError(t('localEconomy.error'));
    } finally {
      syncing.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, load, t]);

  useEffect(() => {
    const onOnline = () => { syncOffline(); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [syncOffline]);

  const run = async (fn, successKey) => {
    setError(''); setNotice('');
    try {
      await fn();
      setNotice(t(successKey));
      setSelected(null);
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || t('localEconomy.error'));
    }
  };

  const choose = async (offering) => {
    setSelected(offering);
    setForm({});
    setSlots([]);
    if (offering.requiresAppointment) {
      try {
        const { data } = await api.get(`/local-economy/offerings/${offering.offeringId}/slots`);
        setSlots(data.items || []);
      } catch {
        setError(t('localEconomy.error'));
      }
    }
  };

  const submitSelected = async () => {
    if (!selected || submitting.current) return;
    const key = `${selected.offeringId}:${Date.now()}`;
    if (selected.kind === 'utility_account') {
      run(() => api.post('/local-economy/meter-accounts', {
        offeringId: selected.offeringId,
        utilityKind: form.utilityKind || 'water',
        meterRef: form.meterRef || '',
        idempotencyKey: key,
      }), 'localEconomy.accountSuccess');
      return;
    }
    if (selected.kind === 'elder_care_plan') {
      run(() => api.post('/local-economy/care-plans', {
        offeringId: selected.offeringId,
        consent: Boolean(form.consent),
        needs: form.needs || '',
        reviewOn: form.reviewOn || undefined,
        idempotencyKey: key,
      }), 'localEconomy.carePlanSuccess');
      return;
    }
    if (selected.kind === 'funeral_savings') {
      run(() => api.post('/local-economy/savings-plans', {
        offeringId: selected.offeringId,
        targetMinor: Number(form.targetMinor),
        idempotencyKey: key,
      }), 'localEconomy.savingsSuccess');
      return;
    }
    if (MILESTONE_OFFERINGS.includes(selected.kind)) {
      run(() => api.post('/local-economy/milestones', {
        offeringId: selected.offeringId,
        amountMinor: Number(form.amountMinor),
        detail: form.detail || '',
        dueOn: form.dueOn || undefined,
        idempotencyKey: key,
      }), 'localEconomy.milestoneSuccess');
      return;
    }
    // Ticket and appointment intents are offline-queueable (D-2522): a
    // network failure saves the intent on this device as waiting; a
    // server rejection is shown as an error and never queued.
    const isTicket = TICKET_OFFERINGS.includes(selected.kind);
    const savingsPlan = ['funeral_service', 'cemetery_plot'].includes(selected.kind)
      && form.applySavings
      ? (state.savingsPlans || []).find((plan) => plan.facilityId === selected.facility.id
        && plan.status === 'active' && plan.savedMinor > 0)
      : null;
    const payload = isTicket
      ? {
        facilityId: selected.facility.id,
        offeringId: selected.offeringId,
        kind: form.ticketKind || 'other',
        priority: selected.kind === 'incident_report' ? 'urgent' : 'normal',
        detail: form.detail || '',
      }
      : {
        offeringId: selected.offeringId,
        slotId: form.slotId || undefined,
        consent: Boolean(form.consent),
        quantity: STOCK_OFFERINGS.includes(selected.kind)
          ? Number(form.quantity || 1) : undefined,
        reason: form.reason || '',
        savingsPlanId: savingsPlan?.id,
      };
    const endpoint = isTicket ? '/local-economy/tickets' : '/local-economy/appointments';
    const intent = JSON.stringify([user?.id, endpoint, payload]);
    if (operation.current && operation.current.intent !== intent) {
      // A previous request may have committed; do not create a different
      // operation until the original form is restored and reconciled.
      setError(t('localEconomy.error'));
      return;
    }
    operation.current ||= { intent, id: `v2:${newClientSubmissionId()}` };
    const submissionId = operation.current.id;
    submitting.current = true;
    setError(''); setNotice('');
    try {
      await api.post(endpoint, { ...payload, idempotencyKey: `offline:${submissionId}` });
      operation.current = null;
      setNotice(t(isTicket ? 'localEconomy.ticketSuccess' : 'localEconomy.bookSuccess'));
      setSelected(null);
      await load();
    } catch (e) {
      if (!alive.current) return;
      if (!e?.response && user?.id && !savingsPlan) {
        const saved = persistQueue(enqueueOffline(loadOfflineQueue(user.id), {
          clientSubmissionId: submissionId,
          kind: isTicket ? 'ticket' : 'appointment',
          payload,
          createdAt: new Date().toISOString(),
        }));
        if (saved) {
          operation.current = null;
          setNotice(t('localEconomy.offlineSaved'));
          setSelected(null);
        }
      } else {
        if (e?.response?.status >= 400 && e.response.status < 500) operation.current = null;
        setError(e?.response?.data?.error || t('localEconomy.error'));
      }
    } finally { submitting.current = false; }
  };

  const money = (minor, currency) => (minor === null || minor === undefined
    ? '' : moneyMinor(minor, currency, i18n.language));
  const statusLabel = (status) => t(`localEconomy.status_${status}`);

  if (state.phase === 'loading') {
    return (
      <PageShell>
        <main className="le-page">
          <h1>{t('localEconomy.title')}</h1>
          <p role="status">{t('localEconomy.loading')}</p>
        </main>
      </PageShell>
    );
  }
  if (state.phase === 'error') {
    return (
      <PageShell>
        <main className="le-page">
          <h1>{t('localEconomy.title')}</h1>
          <p role="alert">{t('localEconomy.error')}</p>
          <button type="button" className="le-button" onClick={load}>
            {t('localEconomy.retry')}
          </button>
        </main>
      </PageShell>
    );
  }

  const directory = state.directory.filter((item) => (
    (!townId || item.town.id === townId) && (!domain || item.domain === domain)
  ));
  // Facilities a document can be shared with: only open, verified
  // facilities the directory already projects (orderable-only).
  const shareFacilities = [...new Map(
    state.directory.map((item) => [item.facility.id, item.facility]),
  ).values()];
  const operator = state.operator || { operators: [] };

  return (
    <PageShell>
      <main className="le-page">
        <h1>{t('localEconomy.title')}</h1>
        <p>{t('localEconomy.subtitle')}</p>
        {notice && <p role="status" className="le-notice">{notice}</p>}
        {error && <p role="alert" className="le-error">{error}</p>}

        {state.alerts.length > 0 && (
          <section aria-label={t('localEconomy.alerts')}>
            <h2>{t('localEconomy.alerts')}</h2>
            <ul className="le-list">
              {state.alerts.map((alert) => (
                <li key={alert.id} className="le-card" role="alert">
                  <p>
                    {t(`localEconomy.severity_${alert.severity}`)}
                    {' · '}{t(`localEconomy.alert_${alert.kind}`)}
                    {' · '}<bdi>{alert.townName}</bdi>
                    {alert.facilityName && <> {' · '} <bdi>{alert.facilityName}</bdi></>}
                  </p>
                  <p><bdi>{alert.title}</bdi></p>
                  {alert.operatorName && <p><bdi>{alert.operatorName}</bdi></p>}
                  <button
                    type="button"
                    className="le-button le-button-secondary"
                    onClick={() => run(
                      () => api.post(`/local-economy/alerts/${alert.id}/ack`),
                      'localEconomy.acknowledged',
                    )}
                  >
                    {t('localEconomy.acknowledge')}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {state.marketPrices.length > 0 && (
          <section aria-label={t('localEconomy.marketPrices')}>
            <h2>{t('localEconomy.marketPrices')}</h2>
            <ul className="le-list">
              {state.marketPrices.map((price) => (
                <li key={price.id} className="le-row">
                  <span>
                    <bdi>{price.name}</bdi>
                    {' · '}{money(price.priceMinor, price.currencyCode)}
                    {' / '}<bdi>{price.unitKind}</bdi>
                    {' · '}<bdi>{price.townName}</bdi>
                    {price.facilityName && <> {' · '} <bdi>{price.facilityName}</bdi></>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label={t('localEconomy.services')}>
          <h2>{t('localEconomy.services')}</h2>
          {state.towns.length > 0 && (
            <label className="le-field">
              {t('localEconomy.town')}
              <select value={townId} onChange={(e) => setTownId(e.target.value)}>
                <option value="">{t('localEconomy.allTowns')}</option>
                {state.towns.map((town) => (
                  <option key={town.id} value={town.id}>
                    {town.name} ({town.countryCode})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="le-field">
            {t('localEconomy.domain')}
            <select value={domain} onChange={(e) => setDomain(e.target.value)}>
              <option value="">{t('localEconomy.domain_all')}</option>
              {DOMAINS.map((value) => (
                <option key={value} value={value}>
                  {t(`localEconomy.domain_${value}`)}
                </option>
              ))}
            </select>
          </label>
          {directory.length === 0 ? (
            <div className="le-card">
              <h3>{t('localEconomy.emptyTitle')}</h3>
              <p>{t('localEconomy.emptyBody')}</p>
            </div>
          ) : (
            <ul className="le-list">
              {directory.map((item) => (
                <li key={item.offeringId} className="le-card">
                  <TenantIdentity
                    name={item.operator.name}
                    workspaceLabel={item.facility.name}
                    headingLevel={3}
                  />
                  <p>
                    <bdi>{item.name}</bdi>
                    {' · '}
                    {t(`localEconomy.kind_${item.kind}`)}
                    {' · '}
                    <bdi>{item.town.name}</bdi>
                    {item.facility.emergencyMode && (
                      <> {' · '} {t('localEconomy.emergencyMode')}</>
                    )}
                  </p>
                  {item.priceMinor !== null && (
                    <p>{t('localEconomy.price')}: {money(item.priceMinor, item.currencyCode)}</p>
                  )}
                  {item.availableQuantity !== null
                    && item.availableQuantity !== undefined && (
                    <p>
                      {t('localEconomy.availableQuantity')}: {item.availableQuantity}
                    </p>
                  )}
                  <button
                    type="button"
                    className="le-button"
                    onClick={() => choose(item)}
                  >
                    {item.kind === 'utility_account'
                      ? t('localEconomy.requestAccount')
                      : item.kind === 'elder_care_plan'
                        ? t('localEconomy.requestCarePlan')
                        : item.kind === 'funeral_savings'
                          ? t('localEconomy.openSavings')
                          : TICKET_OFFERINGS.includes(item.kind)
                            ? t('localEconomy.openTicket')
                            : MILESTONE_OFFERINGS.includes(item.kind)
                              ? t('localEconomy.proposeMilestone')
                              : t('localEconomy.book')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {selected && (
          <section className="le-card" aria-label={selected.name}>
            <TenantIdentity
              name={selected.operator.name}
              workspaceLabel={selected.facility.name}
              headingLevel={2}
            />
            <p><bdi>{selected.name}</bdi></p>
            <div className="le-form">
              {selected.kind === 'utility_account' && (
                <>
                  <label className="le-field">
                    {t('localEconomy.utility')}
                    <select
                      value={form.utilityKind || 'water'}
                      onChange={(e) => setForm({ ...form, utilityKind: e.target.value })}
                    >
                      {['water', 'power', 'internet', 'fuel', 'waste'].map((kind) => (
                        <option key={kind} value={kind}>
                          {t(`localEconomy.utility_${kind}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="le-field">
                    {t('localEconomy.meterRef')}
                    <input
                      value={form.meterRef || ''}
                      onChange={(e) => setForm({ ...form, meterRef: e.target.value })}
                    />
                  </label>
                </>
              )}
              {TICKET_OFFERINGS.includes(selected.kind) && (
                <>
                  <label className="le-field">
                    {t('localEconomy.kind')}
                    <select
                      value={form.ticketKind || 'other'}
                      onChange={(e) => setForm({ ...form, ticketKind: e.target.value })}
                    >
                      {TICKET_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {t(`localEconomy.ticket_${kind}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="le-field">
                    {t('localEconomy.detail')}
                    <textarea
                      value={form.detail || ''}
                      onChange={(e) => setForm({ ...form, detail: e.target.value })}
                    />
                  </label>
                </>
              )}
              {MILESTONE_OFFERINGS.includes(selected.kind) && (
                <>
                  <p>{t('localEconomy.milestoneNote')}</p>
                  <label className="le-field">
                    {t('localEconomy.amount')}
                    <input
                      inputMode="numeric"
                      value={form.amountMinor || ''}
                      onChange={(e) => setForm({ ...form, amountMinor: e.target.value })}
                    />
                  </label>
                  <label className="le-field">
                    {t('localEconomy.dueOn')}
                    <input
                      type="date"
                      value={form.dueOn || ''}
                      onChange={(e) => setForm({ ...form, dueOn: e.target.value })}
                    />
                  </label>
                  <label className="le-field">
                    {t('localEconomy.detail')}
                    <textarea
                      value={form.detail || ''}
                      onChange={(e) => setForm({ ...form, detail: e.target.value })}
                    />
                  </label>
                </>
              )}
              {selected.kind === 'elder_care_plan' && (
                <>
                  <p>{t('localEconomy.carePlanNote')}</p>
                  <label className="le-field">
                    {t('localEconomy.careNeeds')}
                    <textarea
                      value={form.needs || ''}
                      onChange={(e) => setForm({ ...form, needs: e.target.value })}
                    />
                  </label>
                  <label className="le-field">
                    {t('localEconomy.reviewOn')}
                    <input
                      type="date"
                      value={form.reviewOn || ''}
                      onChange={(e) => setForm({ ...form, reviewOn: e.target.value })}
                    />
                  </label>
                  <label className="le-check">
                    <input
                      type="checkbox"
                      checked={Boolean(form.consent)}
                      onChange={(e) => setForm({ ...form, consent: e.target.checked })}
                    />
                    {' '}{t('localEconomy.consent')}
                  </label>
                </>
              )}
              {selected.kind === 'funeral_savings' && (
                <>
                  <p>{t('localEconomy.funeralSavingsNote')}</p>
                  <label className="le-field">
                    {t('localEconomy.savingsTarget')}
                    <input
                      inputMode="numeric"
                      value={form.targetMinor || ''}
                      onChange={(e) => setForm({ ...form, targetMinor: e.target.value })}
                    />
                  </label>
                </>
              )}
              {!['utility_account', ...TICKET_OFFERINGS, ...MILESTONE_OFFERINGS, ...PLAN_OFFERINGS].includes(selected.kind) && (
                <>
                  {selected.requiresAppointment && (
                    <label className="le-field">
                      {t('localEconomy.chooseSlot')}
                      <select
                        value={form.slotId || ''}
                        onChange={(e) => setForm({ ...form, slotId: e.target.value })}
                      >
                        <option value="">{t('localEconomy.chooseSlot')}</option>
                        {slots.map((slot) => (
                          <option key={slot.id} value={slot.id}>
                            {new Date(slot.startsAt).toLocaleString(i18n.language)}
                          </option>
                        ))}
                      </select>
                      {slots.length === 0 && <span>{t('localEconomy.noSlots')}</span>}
                    </label>
                  )}
                  {STOCK_OFFERINGS.includes(selected.kind) && (
                    <label className="le-field">
                      {t('localEconomy.quantity')}
                      <input
                        inputMode="numeric"
                        value={form.quantity || '1'}
                        onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                      />
                    </label>
                  )}
                  <label className="le-field">
                    {t('localEconomy.reason')}
                    <textarea
                      value={form.reason || ''}
                      onChange={(e) => setForm({ ...form, reason: e.target.value })}
                    />
                  </label>
                  {['funeral_service', 'cemetery_plot'].includes(selected.kind) && (
                    (state.savingsPlans || []).some((plan) => plan.facilityId === selected.facility.id
                      && plan.status === 'active' && plan.savedMinor > 0)
                      ? (
                        <label className="le-check">
                          <input
                            type="checkbox"
                            checked={Boolean(form.applySavings)}
                            onChange={(e) => setForm({ ...form, applySavings: e.target.checked })}
                          />
                          {' '}{t('localEconomy.applySavings')}
                        </label>
                      )
                      : <p>{t('localEconomy.noSavings')}</p>
                  )}
                  {selected.requiresConsent && (
                    <label className="le-check">
                      <input
                        type="checkbox"
                        checked={Boolean(form.consent)}
                        onChange={(e) => setForm({ ...form, consent: e.target.checked })}
                      />
                      {' '}{t('localEconomy.consent')}
                    </label>
                  )}
                </>
              )}
              <div className="le-actions">
                <button type="button" className="le-button" onClick={submitSelected}>
                  {t('localEconomy.submit')}
                </button>
                <button type="button" className="le-button le-button-secondary" onClick={() => setSelected(null)}>
                  {t('localEconomy.cancel')}
                </button>
              </div>
            </div>
          </section>
        )}

        <section aria-label={t('localEconomy.myRecords')}>
          <h2>{t('localEconomy.myRecords')}</h2>
          <h3>{t('localEconomy.appointments')}</h3>
          <ul className="le-list">
            {state.appointments.map((item) => (
              <li key={item.id} className="le-row">
                <span>{statusLabel(item.status)} · {new Date(item.createdAt).toLocaleString(i18n.language)}</span>
                {item.status === 'booked' && (
                  <button
                    type="button"
                    className="le-button le-button-secondary"
                    onClick={() => run(
                      () => api.post(`/local-economy/appointments/${item.id}/cancel`),
                      'localEconomy.cancelSuccess',
                    )}
                  >
                    {t('localEconomy.cancel')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <h3>{t('localEconomy.tickets')}</h3>
          <ul className="le-list">
            {state.tickets.map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {t(`localEconomy.ticket_${item.kind}`)} · {statusLabel(item.status)}
                </span>
                {['open', 'assigned'].includes(item.status) && (
                  <button
                    type="button"
                    className="le-button le-button-secondary"
                    onClick={() => run(
                      () => api.post(`/local-economy/tickets/${item.id}/cancel`),
                      'localEconomy.cancelSuccess',
                    )}
                  >
                    {t('localEconomy.cancel')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <h3>{t('localEconomy.meterAccounts')}</h3>
          <ul className="le-list">
            {state.accounts.map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {t(`localEconomy.utility_${item.utilityKind}`)}
                  {item.meterRefLast4 ? ` · ••••${item.meterRefLast4}` : ''}
                  {' · '}{statusLabel(item.status)}
                  {' · '}{t('localEconomy.balance')}: {money(item.balanceMinor, item.currencyCode)}
                  {item.shutoffProtected ? ` · ${t('localEconomy.shutoffProtected')}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <h3>{t('localEconomy.charges')}</h3>
          <p>{t('localEconomy.settlementNote')}</p>
          <ul className="le-list">
            {state.charges.map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {t('localEconomy.total')}: {money(item.amountMinor, item.currencyCode)}
                  {item.subsidyMinor > 0 && (
                    <> {' · '}{t('localEconomy.subsidy')}: {money(item.subsidyMinor, item.currencyCode)}</>
                  )}
                  {item.savingsMinor > 0 && (
                    <> {' · '}{t('localEconomy.savedAmount')}: {money(item.savingsMinor, item.currencyCode)}</>
                  )}
                  {' · '}{t('localEconomy.amountDue')}: {money(item.dueMinor, item.currencyCode)}
                  {' · '}{statusLabel(item.status)}
                </span>
                {item.status === 'due' && (
                  <button
                    type="button"
                    className="le-button le-button-secondary"
                    onClick={() => run(
                      () => api.post(`/local-economy/me/charges/${item.id}/cancel`),
                      'localEconomy.cancelSuccess',
                    )}
                  >
                    {t('localEconomy.cancel')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section aria-label={t('localEconomy.milestones')}>
          <h2>{t('localEconomy.milestones')}</h2>
          <p>{t('localEconomy.milestoneNote')}</p>
          <ul className="le-list">
            {state.milestones.map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {money(item.amountMinor, item.currencyCode)}
                  {' · '}{statusLabel(item.status)}
                  {item.dueOn && <> {' · '} {t('localEconomy.dueOn')}: {item.dueOn}</>}
                </span>
                <span className="le-actions">
                  {item.status === 'completed' && (
                    <button
                      type="button"
                      className="le-button"
                      onClick={() => run(
                        () => api.post(`/local-economy/milestones/${item.id}/confirm`),
                        'localEconomy.milestoneConfirmed',
                      )}
                    >
                      {t('localEconomy.confirmWork')}
                    </button>
                  )}
                  {['proposed', 'approved'].includes(item.status) && (
                    <button
                      type="button"
                      className="le-button le-button-secondary"
                      onClick={() => run(
                        () => api.post(`/local-economy/milestones/${item.id}/cancel`),
                        'localEconomy.cancelSuccess',
                      )}
                    >
                      {t('localEconomy.cancel')}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-label={t('localEconomy.carePlans')}>
          <h2>{t('localEconomy.carePlans')}</h2>
          <ul className="le-list">
            {(state.carePlans || []).map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {statusLabel(item.status)}
                  {item.reviewOn && <> {' · '} {t('localEconomy.reviewOn')}: {item.reviewOn}</>}
                  {item.needs && <> {' · '} <bdi>{item.needs}</bdi></>}
                </span>
                {['pending', 'paused'].includes(item.status) && (
                  <button
                    type="button"
                    className="le-button le-button-secondary"
                    onClick={() => run(
                      () => api.post(`/local-economy/care-plans/${item.id}/cancel`),
                      'localEconomy.cancelSuccess',
                    )}
                  >
                    {t('localEconomy.cancel')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section aria-label={t('localEconomy.savingsPlans')}>
          <h2>{t('localEconomy.savingsPlans')}</h2>
          <p>{t('localEconomy.funeralSavingsNote')}</p>
          <ul className="le-list">
            {(state.savingsPlans || []).map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {t('localEconomy.savedAmount')}: {money(item.savedMinor, item.currencyCode)}
                  {' / '}{t('localEconomy.savingsTarget')}: {money(item.targetMinor, item.currencyCode)}
                  {' · '}{statusLabel(item.status)}
                </span>
                {item.status === 'active' && (
                  <span className="le-actions">
                    <label className="le-field le-field-inline">
                      {t('localEconomy.amount')}
                      <input
                        inputMode="numeric"
                        value={contributions[item.id] || ''}
                        onChange={(e) => setContributions({
                          ...contributions, [item.id]: e.target.value,
                        })}
                      />
                    </label>
                    <button
                      type="button"
                      className="le-button"
                      disabled={!(Number(contributions[item.id]) > 0)}
                      onClick={() => run(
                        () => api.post(`/local-economy/savings-plans/${item.id}/contribute`, {
                          amountMinor: Number(contributions[item.id]),
                          idempotencyKey: `${item.id}:${Date.now()}`,
                        }),
                        'localEconomy.contributionSuccess',
                      )}
                    >
                      {t('localEconomy.contribute')}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section aria-label={t('localEconomy.documentsTitle')}>
          <h2>{t('localEconomy.documentsTitle')}</h2>
          <p>{t('localEconomy.documentsBody')}</p>
          {(state.documents || []).length === 0 ? (
            <p>{t('localEconomy.documentsEmpty')}</p>
          ) : (
            <ul className="le-list">
              {(state.documents || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {t(`localEconomy.document_${item.kind}`)} · {item.title}
                    {' · '}{item.reference} · {statusLabel(item.status)}
                  </span>
                  {item.status === 'active' && (
                    <span className="le-actions">
                      <button
                        type="button" className="le-button"
                        onClick={() => setShareForm({ ...shareForm, documentId: item.id })}
                      >
                        {t('localEconomy.shareDocument')}
                      </button>
                      <button
                        type="button" className="le-button"
                        onClick={() => run(
                          () => api.post(`/local-economy/documents/${item.id}/revoke`, {}),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.revokeDocument')}
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="le-form">
            <label className="le-field">
              {t('localEconomy.documentKind')}
              <select
                value={docForm.kind}
                onChange={(e) => setDocForm({ ...docForm, kind: e.target.value })}
              >
                {DOCUMENT_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`localEconomy.document_${kind}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="le-field">
              {t('localEconomy.documentTitle')}
              <input
                value={docForm.title || ''}
                onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
              />
            </label>
            <label className="le-field">
              {t('localEconomy.documentReference')}
              <input
                value={docForm.reference || ''}
                onChange={(e) => setDocForm({ ...docForm, reference: e.target.value })}
              />
              <span>{t('localEconomy.documentReferenceHint')}</span>
            </label>
            <label className="le-field">
              {t('localEconomy.documentExpiresOn')}
              <input
                type="date"
                value={docForm.expiresOn || ''}
                onChange={(e) => setDocForm({ ...docForm, expiresOn: e.target.value })}
              />
            </label>
            <button
              type="button" className="le-button"
              disabled={!docForm.title?.trim() || !docForm.reference?.trim()}
              onClick={() => run(
                () => api.post('/local-economy/documents', {
                  kind: docForm.kind,
                  title: docForm.title.trim(),
                  reference: docForm.reference.trim(),
                  expiresOn: docForm.expiresOn || undefined,
                  idempotencyKey: `doc:${Date.now()}`,
                }),
                'localEconomy.documentSuccess',
              )}
            >
              {t('localEconomy.addDocument')}
            </button>
          </div>
          <h3>{t('localEconomy.sharesTitle')}</h3>
          {(state.documentShares || []).length === 0 ? (
            <p>{t('localEconomy.sharesEmpty')}</p>
          ) : (
            <ul className="le-list">
              {(state.documentShares || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {item.facilityName} · {t(`localEconomy.scope_${item.scope}`)}
                    {' · '}{statusLabel(item.status)}
                    {' · '}{t('localEconomy.expiresAt')}: {
                      new Date(item.expiresAt).toLocaleDateString(i18n.language)}
                  </span>
                  {item.status === 'active' && (
                    <button
                      type="button" className="le-button"
                      onClick={() => run(
                        () => api.post(`/local-economy/document-shares/${item.id}/revoke`, {}),
                        'localEconomy.saved',
                      )}
                    >
                      {t('localEconomy.revokeShare')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {shareForm.documentId && (
            <div className="le-form">
              <label className="le-field">
                {t('localEconomy.shareFacility')}
                <select
                  value={shareForm.facilityId || ''}
                  onChange={(e) => setShareForm({ ...shareForm, facilityId: e.target.value })}
                >
                  <option value="">{t('localEconomy.facility')}</option>
                  {shareFacilities.map((facility) => (
                    <option key={facility.id} value={facility.id}>{facility.name}</option>
                  ))}
                </select>
              </label>
              <label className="le-field">
                {t('localEconomy.shareScope')}
                <select
                  value={shareForm.scope}
                  onChange={(e) => setShareForm({ ...shareForm, scope: e.target.value })}
                >
                  <option value="verify_only">{t('localEconomy.scope_verify_only')}</option>
                  <option value="view_reference">{t('localEconomy.scope_view_reference')}</option>
                </select>
              </label>
              <label className="le-field">
                {t('localEconomy.shareDays')}
                <input
                  inputMode="numeric"
                  value={shareForm.days}
                  onChange={(e) => setShareForm({ ...shareForm, days: e.target.value })}
                />
              </label>
              <button
                type="button" className="le-button"
                disabled={!shareForm.facilityId || !(Number(shareForm.days) > 0)}
                onClick={() => run(
                  () => api.post(`/local-economy/documents/${shareForm.documentId}/share`, {
                    facilityId: shareForm.facilityId,
                    scope: shareForm.scope,
                    expiresAt: new Date(
                      Date.now() + Number(shareForm.days) * 86400000,
                    ).toISOString(),
                  }),
                  'localEconomy.shareSuccess',
                )}
              >
                {t('localEconomy.shareDocument')}
              </button>
            </div>
          )}
        </section>

        <section aria-label={t('localEconomy.referralsTitle')}>
          <h2>{t('localEconomy.referralsTitle')}</h2>
          <p>{t('localEconomy.referralsBody')}</p>
          {(state.referrals || []).length === 0 ? (
            <p>{t('localEconomy.referralsEmpty')}</p>
          ) : (
            <ul className="le-list">
              {(state.referrals || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {t(`localEconomy.referral_${item.kind}`)}
                    {' · '}{item.destinationFacilityName}
                    {' · '}{statusLabel(item.status)}
                  </span>
                  {item.status === 'pending' && (
                    <button
                      type="button" className="le-button"
                      onClick={() => run(
                        () => api.post(`/local-economy/referrals/${item.id}/cancel`, {}),
                        'localEconomy.cancelSuccess',
                      )}
                    >
                      {t('localEconomy.cancel')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="le-form">
            <label className="le-field">
              {t('localEconomy.referralDestination')}
              <select
                value={referralForm.destinationOfferingId || ''}
                onChange={(e) => setReferralForm({
                  ...referralForm, destinationOfferingId: e.target.value,
                })}
              >
                <option value="">{t('localEconomy.offerings')}</option>
                {state.directory.map((item) => (
                  <option key={item.offeringId} value={item.offeringId}>
                    {item.facility.name} · {t(`localEconomy.kind_${item.kind}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="le-field">
              {t('localEconomy.referralKind')}
              <select
                value={referralForm.kind}
                onChange={(e) => setReferralForm({ ...referralForm, kind: e.target.value })}
              >
                <option value="referral">{t('localEconomy.referral_referral')}</option>
                <option value="transport">{t('localEconomy.referral_transport')}</option>
              </select>
            </label>
            <label className="le-field">
              {t('localEconomy.referralReason')}
              <input
                value={referralForm.reason || ''}
                onChange={(e) => setReferralForm({ ...referralForm, reason: e.target.value })}
              />
            </label>
            <label className="le-field">
              {t('localEconomy.referralDocument')}
              <select
                value={referralForm.documentId || ''}
                onChange={(e) => setReferralForm({ ...referralForm, documentId: e.target.value })}
              >
                <option value="">{t('localEconomy.referralNoDocument')}</option>
                {(state.documents || []).filter((d) => d.status === 'active').map((d) => (
                  <option key={d.id} value={d.id}>{d.title}</option>
                ))}
              </select>
            </label>
            <label className="le-check">
              <input
                type="checkbox"
                checked={Boolean(referralForm.transportNeeded)}
                onChange={(e) => setReferralForm({
                  ...referralForm, transportNeeded: e.target.checked,
                })}
              />
              {t('localEconomy.transportNeeded')}
            </label>
            <label className="le-check">
              <input
                type="checkbox"
                checked={Boolean(referralForm.consent)}
                onChange={(e) => setReferralForm({
                  ...referralForm, consent: e.target.checked,
                })}
              />
              {t('localEconomy.consent')}
            </label>
            <button
              type="button" className="le-button"
              disabled={!referralForm.destinationOfferingId || !referralForm.consent}
              onClick={() => run(
                () => api.post('/local-economy/referrals', {
                  destinationOfferingId: referralForm.destinationOfferingId,
                  kind: referralForm.kind,
                  reason: referralForm.reason || '',
                  documentId: referralForm.documentId || undefined,
                  transportNeeded: Boolean(referralForm.transportNeeded),
                  consent: true,
                  idempotencyKey: `ref:${Date.now()}`,
                }),
                'localEconomy.referralSuccess',
              )}
            >
              {t('localEconomy.requestReferral')}
            </button>
          </div>
        </section>

        <section aria-label={t('localEconomy.withdrawalsTitle')}>
          <h2>{t('localEconomy.withdrawalsTitle')}</h2>
          <p>{t('localEconomy.withdrawalsBody')}</p>
          {(state.savingsPlans || []).filter((plan) => plan.savedMinor > 0).map((plan) => (
            <div key={plan.id} className="le-actions">
              <span>
                {t('localEconomy.savedAmount')}: {money(plan.savedMinor, plan.currencyCode)}
              </span>
              <label className="le-field le-field-inline">
                {t('localEconomy.amount')}
                <input
                  inputMode="numeric"
                  value={withdrawalAmounts[plan.id] || ''}
                  onChange={(e) => setWithdrawalAmounts({
                    ...withdrawalAmounts, [plan.id]: e.target.value,
                  })}
                />
              </label>
              <button
                type="button" className="le-button"
                disabled={!(Number(withdrawalAmounts[plan.id]) > 0)}
                onClick={() => run(
                  () => api.post(`/local-economy/savings-plans/${plan.id}/withdrawals`, {
                    amountMinor: Number(withdrawalAmounts[plan.id]),
                    idempotencyKey: `wd:${plan.id}:${Date.now()}`,
                  }),
                  'localEconomy.withdrawalSuccess',
                )}
              >
                {t('localEconomy.requestWithdrawal')}
              </button>
            </div>
          ))}
          {(state.withdrawals || []).length === 0 ? (
            <p>{t('localEconomy.withdrawalsEmpty')}</p>
          ) : (
            <ul className="le-list">
              {(state.withdrawals || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {money(item.amountMinor, item.currencyCode)}
                    {' · '}{statusLabel(item.status)}
                    {item.receiptRef ? ` · ${item.receiptRef}` : ''}
                  </span>
                  <span className="le-actions">
                    {item.status === 'requested' && (
                      <button
                        type="button" className="le-button"
                        onClick={() => run(
                          () => api.post(`/local-economy/savings-withdrawals/${item.id}/cancel`, {}),
                          'localEconomy.cancelSuccess',
                        )}
                      >
                        {t('localEconomy.cancel')}
                      </button>
                    )}
                    {item.status === 'paid_pending_confirm' && (
                      <>
                        <button
                          type="button" className="le-button"
                          onClick={() => run(
                            () => api.post(`/local-economy/savings-withdrawals/${item.id}/confirm`, {}),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.confirmReceipt')}
                        </button>
                        <label className="le-field le-field-inline">
                          {t('localEconomy.disputeDetail')}
                          <input
                            value={disputeDetails[item.id] || ''}
                            onChange={(e) => setDisputeDetails({
                              ...disputeDetails, [item.id]: e.target.value,
                            })}
                          />
                        </label>
                        <button
                          type="button" className="le-button"
                          onClick={() => run(
                            () => api.post(`/local-economy/savings-withdrawals/${item.id}/dispute`, {
                              detail: disputeDetails[item.id] || '',
                            }),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.disputeWithdrawal')}
                        </button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {(state.settlementLines || []).length > 0 && (
            <>
              <h3>{t('localEconomy.mySettlementLines')}</h3>
              <ul className="le-list">
                {(state.settlementLines || []).map((item) => (
                  <li key={item.id} className="le-row">
                    <span>
                      {t(`localEconomy.line_${item.kind}`)}
                      {' · '}{money(item.amountMinor, item.currencyCode)}
                      {' · '}{statusLabel(item.status)}
                      {item.receiptRef ? ` · ${item.receiptRef}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section aria-label={t('localEconomy.disaster')}>
          <h2>{t('localEconomy.disaster')}</h2>
          <h3>{t('localEconomy.safetyCheckin')}</h3>
          {state.towns.length > 0 ? (
            <div className="le-actions">
              <label className="le-field le-field-inline">
                {t('localEconomy.town')}
                <select
                  value={townId || state.towns[0].id}
                  onChange={(e) => setTownId(e.target.value)}
                >
                  {state.towns.map((town) => (
                    <option key={town.id} value={town.id}>{town.name}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="le-button"
                onClick={() => run(
                  () => api.post('/local-economy/safety-checkins', {
                    townId: townId || state.towns[0].id,
                    status: 'safe',
                    idempotencyKey: `checkin:${Date.now()}`,
                  }),
                  'localEconomy.checkinSuccess',
                )}
              >
                {t('localEconomy.checkinSafe')}
              </button>
              <button
                type="button"
                className="le-button le-button-secondary"
                onClick={() => run(
                  () => api.post('/local-economy/safety-checkins', {
                    townId: townId || state.towns[0].id,
                    status: 'needs_help',
                    idempotencyKey: `checkin:${Date.now()}`,
                  }),
                  'localEconomy.checkinSuccess',
                )}
              >
                {t('localEconomy.checkinNeedsHelp')}
              </button>
            </div>
          ) : (
            <p>{t('localEconomy.emptyBody')}</p>
          )}
          <ul className="le-list">
            {(state.checkins || []).map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {statusLabel(item.status)}
                  {' · '}{new Date(item.createdAt).toLocaleString(i18n.language)}
                </span>
              </li>
            ))}
          </ul>
          <h3>{t('localEconomy.offlineQueue')}</h3>
          <p>{t('localEconomy.offlineNote')}</p>
          <ul className="le-list">
            {offlineQueue.map((entry) => (
              <li key={entry.clientSubmissionId} className="le-row">
                <span>
                  {entry.kind === 'ticket'
                    ? t('localEconomy.tickets') : t('localEconomy.appointments')}
                  {' · '}
                  {entry.state === 'rejected'
                    ? t('localEconomy.status_rejected')
                    : t('localEconomy.offlineWaiting')}
                </span>
                <button
                  type="button"
                  className="le-button le-button-secondary"
                  onClick={() => persistQueue(
                    dismissOffline(offlineQueue, entry.clientSubmissionId),
                  )}
                >
                  {t('localEconomy.cancel')}
                </button>
              </li>
            ))}
          </ul>
          {offlineQueue.some((entry) => entry.state === 'waiting') && (
            <button type="button" className="le-button" onClick={syncOffline}>
              {t('localEconomy.offlineSync')}
            </button>
          )}
        </section>

        {(state.partnerGrants || []).length > 0 && (
          <section aria-label={t('localEconomy.partnerPortal')}>
            <h2>{t('localEconomy.partnerPortal')}</h2>
            <p>{t('localEconomy.partnerNote')}</p>
            <ul className="le-list">
              {state.partnerGrants.map((grant) => (
                <li key={grant.id} className="le-card">
                  <TenantIdentity
                    name={grant.operatorName || grant.townName}
                    workspaceLabel={grant.townName}
                    headingLevel={3}
                  />
                  <p>{t(`localEconomy.partnerScope_${grant.scope}`)}</p>
                  <button
                    type="button"
                    className="le-button"
                    onClick={async () => {
                      setError('');
                      try {
                        const { data } = await api.get(
                          `/local-economy/partner/towns/${grant.townId}/overview`,
                        );
                        setPartnerTownId(grant.townId);
                        setPartnerOverview(data);
                      } catch (e) {
                        setError(e?.response?.data?.error || t('localEconomy.error'));
                      }
                    }}
                  >
                    {t('localEconomy.partnerAggregates')}
                  </button>
                </li>
              ))}
            </ul>
            {partnerOverview && partnerOverview.townId === partnerTownId && (
              <div className="le-card">
                <TenantIdentity
                  name={partnerOverview.operatorName || partnerOverview.townName}
                  workspaceLabel={partnerOverview.townName}
                  headingLevel={3}
                />
                {partnerOverview.aggregates && (
                  <>
                    <h3>{t('localEconomy.partnerAggregates')}</h3>
                    <ul className="le-list">
                      <li className="le-row">
                        <span>
                          {t('localEconomy.alertAcks')}: {partnerOverview.aggregates.alertAcks}
                          {' · '}{t('localEconomy.needsHelpCount')}: {
                            (partnerOverview.aggregates.safetyCheckins || [])
                              .filter((row) => row.status === 'needs_help')
                              .reduce((sum, row) => sum + row.n, 0)
                          }
                          {' · '}{t('localEconomy.openTickets')}: {
                            (partnerOverview.aggregates.tickets || [])
                              .filter((row) => ['open', 'assigned', 'in_progress'].includes(row.status))
                              .reduce((sum, row) => sum + row.n, 0)
                          }
                        </span>
                      </li>
                    </ul>
                  </>
                )}
                {(partnerOverview.permits || []).length > 0 && (
                  <>
                    <h3>{t('localEconomy.permits')}</h3>
                    <ul className="le-list">
                      {partnerOverview.permits.map((permit) => (
                        <li key={permit.id} className="le-row">
                          <span>
                            <bdi>{permit.offeringName}</bdi>
                            {' · '}<bdi>{permit.facilityName}</bdi>
                            {' · '}{statusLabel(permit.status)}
                          </span>
                          <span className="le-actions">
                            <button
                              type="button"
                              className="le-button"
                              onClick={() => run(
                                () => api.post(`/local-economy/partner/permits/${permit.id}/review`, { decision: 'approved' }),
                                'localEconomy.saved',
                              )}
                            >
                              {t('localEconomy.approve')}
                            </button>
                            <button
                              type="button"
                              className="le-button le-button-secondary"
                              onClick={() => run(
                                () => api.post(`/local-economy/partner/permits/${permit.id}/review`, { decision: 'rejected' }),
                                'localEconomy.saved',
                              )}
                            >
                              {t('localEconomy.reject')}
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {partnerOverview.scopes.includes('subsidies_manage') && (
                  <>
                    <h3>{t('localEconomy.createSubsidy')}</h3>
                    <div className="le-form">
                      <label className="le-field">
                        {t('localEconomy.name')}
                        <input
                          value={subsidyForm.name || ''}
                          onChange={(e) => setSubsidyForm({ ...subsidyForm, name: e.target.value })}
                        />
                      </label>
                      <label className="le-field">
                        {t('localEconomy.funderKind')}
                        <select
                          value={subsidyForm.funderKind}
                          onChange={(e) => setSubsidyForm({ ...subsidyForm, funderKind: e.target.value })}
                        >
                          {['municipal', 'ngo'].map((value) => (
                            <option key={value} value={value}>
                              {t(`localEconomy.funder_${value}`)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="le-field">
                        {t('localEconomy.percentBps')}
                        <input
                          inputMode="numeric"
                          value={subsidyForm.percentBps ?? ''}
                          onChange={(e) => setSubsidyForm({
                            ...subsidyForm,
                            percentBps: e.target.value === '' ? undefined : Number(e.target.value),
                          })}
                        />
                      </label>
                      <label className="le-field">
                        {t('localEconomy.capMinor')}
                        <input
                          inputMode="numeric"
                          value={subsidyForm.capMinor ?? ''}
                          onChange={(e) => setSubsidyForm({
                            ...subsidyForm,
                            capMinor: e.target.value === '' ? undefined : Number(e.target.value),
                          })}
                        />
                      </label>
                      <label className="le-field">
                        {t('localEconomy.currency')}
                        <input
                          value={subsidyForm.currencyCode || ''}
                          onChange={(e) => setSubsidyForm({ ...subsidyForm, currencyCode: e.target.value })}
                        />
                      </label>
                      <label className="le-field">
                        {t('localEconomy.status')}
                        <select
                          value={subsidyForm.status}
                          onChange={(e) => setSubsidyForm({ ...subsidyForm, status: e.target.value })}
                        >
                          {['draft', 'active', 'paused'].map((value) => (
                            <option key={value} value={value}>{statusLabel(value)}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="le-button"
                        disabled={!(subsidyForm.name || '').trim()
                          || subsidyForm.percentBps === undefined
                          || !(subsidyForm.currencyCode || '').trim()}
                        onClick={() => run(
                          () => api.post('/local-economy/partner/subsidies', {
                            ...subsidyForm, townId: partnerTownId,
                          }),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.create')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {operator.operators?.length > 0 && (
          <section aria-label={t('localEconomy.operatorWorkspace')}>
            <h2>{t('localEconomy.operatorWorkspace')}</h2>
            {operator.facilities.map((facility) => (
              <div key={facility.id} className="le-card">
                <TenantIdentity
                  name={operator.operators.find((o) => o.id === facility.operatorId)?.name}
                  workspaceLabel={facility.name}
                  headingLevel={3}
                />
                <p>{statusLabel(facility.status)}</p>
              </div>
            ))}
            <h3>{t('localEconomy.tickets')}</h3>
            <ul className="le-list">
              {operator.tickets.map((item) => (
                <li key={item.id} className="le-row">
                  <span>{t(`localEconomy.ticket_${item.kind}`)} · {statusLabel(item.status)}</span>
                  <span className="le-actions">
                    {['assigned', 'in_progress', 'resolved'].map((status) => (
                      <button
                        key={status}
                        type="button"
                        className="le-button le-button-secondary"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/tickets/${item.id}/status`, { status }),
                          'localEconomy.saved',
                        )}
                      >
                        {statusLabel(status)}
                      </button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            <h3>{t('localEconomy.appointments')}</h3>
            <ul className="le-list">
              {operator.appointments.map((item) => (
                <li key={item.id} className="le-row">
                  <span>{statusLabel(item.status)} · {new Date(item.createdAt).toLocaleString(i18n.language)}</span>
                  <span className="le-actions">
                    <button
                      type="button"
                      className="le-button le-button-secondary"
                      onClick={() => run(
                        () => api.post(`/local-economy/operator/appointments/${item.id}/status`, { status: 'completed' }),
                        'localEconomy.saved',
                      )}
                    >
                      {t('localEconomy.complete')}
                    </button>
                    <button
                      type="button"
                      className="le-button le-button-secondary"
                      onClick={() => run(
                        () => api.post(`/local-economy/operator/appointments/${item.id}/status`, { status: 'no_show' }),
                        'localEconomy.saved',
                      )}
                    >
                      {t('localEconomy.noShow')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <h3>{t('localEconomy.milestones')}</h3>
            <ul className="le-list">
              {(operator.milestones || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {money(item.amountMinor, item.currencyCode)}
                    {' · '}{statusLabel(item.status)}
                  </span>
                  <span className="le-actions">
                    {item.status === 'proposed' && (
                      <>
                        <button
                          type="button" className="le-button le-button-secondary"
                          onClick={() => run(
                            () => api.post(`/local-economy/operator/milestones/${item.id}/status`, { status: 'approved' }),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.approve')}
                        </button>
                        <button
                          type="button" className="le-button le-button-secondary"
                          onClick={() => run(
                            () => api.post(`/local-economy/operator/milestones/${item.id}/status`, { status: 'rejected' }),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.reject')}
                        </button>
                      </>
                    )}
                    {item.status === 'approved' && (
                      <button
                        type="button" className="le-button le-button-secondary"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/milestones/${item.id}/status`, { status: 'in_progress' }),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.startWork')}
                      </button>
                    )}
                    {item.status === 'in_progress' && (
                      <button
                        type="button" className="le-button le-button-secondary"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/milestones/${item.id}/status`, { status: 'completed' }),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.complete')}
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <h3>{t('localEconomy.activeAlerts')}</h3>
            <ul className="le-list">
              {(operator.alerts || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {t(`localEconomy.severity_${item.severity}`)}
                    {' · '}<bdi>{item.title}</bdi>
                    {' · '}{statusLabel(item.status)}
                  </span>
                  {item.status === 'active' && (
                    <button
                      type="button" className="le-button le-button-secondary"
                      onClick={() => run(
                        () => api.post(`/local-economy/operator/alerts/${item.id}/resolve`),
                        'localEconomy.saved',
                      )}
                    >
                      {t('localEconomy.resolve')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <h3>{t('localEconomy.createAlert')}</h3>
            <div className="le-form">
              <label className="le-field">
                {t('localEconomy.facility')}
                <select
                  value={alertForm.facilityId || ''}
                  onChange={(e) => setAlertForm({ ...alertForm, facilityId: e.target.value })}
                >
                  <option value="">{t('localEconomy.facility')}</option>
                  {operator.facilities.map((facility) => (
                    <option key={facility.id} value={facility.id}>{facility.name}</option>
                  ))}
                </select>
              </label>
              <label className="le-field">
                {t('localEconomy.titleField')}
                <input
                  value={alertForm.title || ''}
                  onChange={(e) => setAlertForm({ ...alertForm, title: e.target.value })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.alertKind')}
                <select
                  value={alertForm.kind}
                  onChange={(e) => setAlertForm({ ...alertForm, kind: e.target.value })}
                >
                  {ALERT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>{t(`localEconomy.alert_${kind}`)}</option>
                  ))}
                </select>
              </label>
              <label className="le-field">
                {t('localEconomy.severity')}
                <select
                  value={alertForm.severity}
                  onChange={(e) => setAlertForm({ ...alertForm, severity: e.target.value })}
                >
                  {['info', 'warning', 'critical'].map((value) => (
                    <option key={value} value={value}>{t(`localEconomy.severity_${value}`)}</option>
                  ))}
                </select>
              </label>
              <label className="le-field">
                {t('localEconomy.status')}
                <select
                  value={alertForm.status}
                  onChange={(e) => setAlertForm({ ...alertForm, status: e.target.value })}
                >
                  {['draft', 'active'].map((value) => (
                    <option key={value} value={value}>{statusLabel(value)}</option>
                  ))}
                </select>
              </label>
              <button
                type="button" className="le-button"
                disabled={!alertForm.facilityId || !(alertForm.title || '').trim()}
                onClick={() => run(
                  () => api.post('/local-economy/operator/alerts', alertForm),
                  'localEconomy.saved',
                )}
              >
                {t('localEconomy.create')}
              </button>
            </div>
            <h3>{t('localEconomy.createMarketPrice')}</h3>
            <div className="le-form">
              <label className="le-field">
                {t('localEconomy.facility')}
                <select
                  value={priceForm.facilityId || ''}
                  onChange={(e) => setPriceForm({ ...priceForm, facilityId: e.target.value })}
                >
                  <option value="">{t('localEconomy.facility')}</option>
                  {operator.facilities.map((facility) => (
                    <option key={facility.id} value={facility.id}>{facility.name}</option>
                  ))}
                </select>
              </label>
              <label className="le-field">
                {t('localEconomy.name')}
                <input
                  value={priceForm.name || ''}
                  onChange={(e) => setPriceForm({ ...priceForm, name: e.target.value })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.itemCode')}
                <input
                  value={priceForm.itemCode || ''}
                  onChange={(e) => setPriceForm({ ...priceForm, itemCode: e.target.value })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.unit')}
                <input
                  value={priceForm.unitKind || ''}
                  onChange={(e) => setPriceForm({ ...priceForm, unitKind: e.target.value })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.priceMinor')}
                <input
                  inputMode="numeric"
                  value={priceForm.priceMinor ?? ''}
                  onChange={(e) => setPriceForm({
                    ...priceForm,
                    priceMinor: e.target.value === '' ? undefined : Number(e.target.value),
                  })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.currency')}
                <input
                  value={priceForm.currencyCode || ''}
                  onChange={(e) => setPriceForm({ ...priceForm, currencyCode: e.target.value })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.status')}
                <select
                  value={priceForm.status}
                  onChange={(e) => setPriceForm({ ...priceForm, status: e.target.value })}
                >
                  {['draft', 'active'].map((value) => (
                    <option key={value} value={value}>{statusLabel(value)}</option>
                  ))}
                </select>
              </label>
              <button
                type="button" className="le-button"
                disabled={!priceForm.facilityId || !(priceForm.name || '').trim()
                  || !(priceForm.itemCode || '').trim() || priceForm.priceMinor === undefined
                  || !(priceForm.currencyCode || '').trim()}
                onClick={() => run(
                  () => api.post('/local-economy/operator/market-prices', priceForm),
                  'localEconomy.saved',
                )}
              >
                {t('localEconomy.create')}
              </button>
            </div>
            <h3>{t('localEconomy.carePlans')}</h3>
            <ul className="le-list">
              {(operator.carePlans || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {statusLabel(item.status)}
                    {item.needs && <> {' · '} <bdi>{item.needs}</bdi></>}
                  </span>
                  <span className="le-actions">
                    {item.status === 'pending' && (
                      <button
                        type="button" className="le-button"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/care-plans/${item.id}/status`, { status: 'active' }),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.approve')}
                      </button>
                    )}
                    {item.status === 'active' && (
                      <button
                        type="button" className="le-button le-button-secondary"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/care-plans/${item.id}/status`, { status: 'paused' }),
                          'localEconomy.saved',
                        )}
                      >
                        {statusLabel('paused')}
                      </button>
                    )}
                    {item.status === 'paused' && (
                      <button
                        type="button" className="le-button"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/care-plans/${item.id}/status`, { status: 'active' }),
                          'localEconomy.saved',
                        )}
                      >
                        {statusLabel('active')}
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <h3>{t('localEconomy.savingsPlans')}</h3>
            <ul className="le-list">
              {(operator.savingsPlans || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {t('localEconomy.savedAmount')}: {money(item.savedMinor, item.currencyCode)}
                    {' / '}{money(item.targetMinor, item.currencyCode)}
                    {' · '}{statusLabel(item.status)}
                  </span>
                </li>
              ))}
            </ul>
            <h3>{t('localEconomy.operatorReferrals')}</h3>
            {(operator.referrals || []).length === 0 ? (
              <p>{t('localEconomy.referralsEmpty')}</p>
            ) : (
              <ul className="le-list">
                {(operator.referrals || []).map((item) => (
                  <li key={item.id} className="le-row">
                    <span>
                      {t(`localEconomy.referral_${item.kind}`)}
                      {' · '}{statusLabel(item.status)}
                      {item.reason ? ` · ${item.reason}` : ''}
                    </span>
                    <span className="le-actions">
                      {item.status === 'pending' && (
                        <button
                          type="button" className="le-button"
                          onClick={() => run(
                            () => api.post(`/local-economy/operator/referrals/${item.id}/status`, { status: 'accepted' }),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.accept')}
                        </button>
                      )}
                      {item.status === 'accepted' && (
                        <button
                          type="button" className="le-button"
                          onClick={() => run(
                            () => api.post(`/local-economy/operator/referrals/${item.id}/status`, { status: 'completed' }),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.complete')}
                        </button>
                      )}
                      <button
                        type="button" className="le-button"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/referrals/${item.id}/status`, { status: 'declined' }),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.decline')}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <h3>{t('localEconomy.sharedDocumentsTitle')}</h3>
            <p>{t('localEconomy.documentReadNote')}</p>
            {(operator.sharedDocuments || []).length === 0 ? (
              <p>{t('localEconomy.sharedDocumentsEmpty')}</p>
            ) : (
              <ul className="le-list">
                {(operator.sharedDocuments || []).map((item) => (
                  <li key={item.id} className="le-row">
                    <span>
                      {t(`localEconomy.document_${item.documentKind}`)}
                      {' · '}{t(`localEconomy.scope_${item.scope}`)}
                      {readDocuments[item.id]
                        ? ` · ${readDocuments[item.id].title || ''} ${readDocuments[item.id].reference || ''}`
                        : ''}
                    </span>
                    <button
                      type="button" className="le-button"
                      onClick={async () => {
                        setError('');
                        try {
                          const { data } = await api.post(
                            `/local-economy/operator/document-shares/${item.id}/read`, {},
                          );
                          setReadDocuments({
                            ...readDocuments, [item.id]: data.document,
                          });
                        } catch (e) {
                          setError(e?.response?.data?.error || t('localEconomy.error'));
                        }
                      }}
                    >
                      {t('localEconomy.readDocument')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <h3>{t('localEconomy.lotsTitle')}</h3>
            {(operator.lots || []).length === 0 ? (
              <p>{t('localEconomy.lotsEmpty')}</p>
            ) : (
              <ul className="le-list">
                {(operator.lots || []).map((item) => (
                  <li key={item.id} className="le-row">
                    <span>
                      {item.stockItemName} · {item.lotCode}
                      {' · '}{t('localEconomy.availableQuantity')}: {item.quantityOnHand}
                      {' · '}{statusLabel(item.status)}
                      {item.expiresOn ? ` · ${item.expiresOn}` : ''}
                    </span>
                    <span className="le-actions">
                      <label className="le-field le-field-inline">
                        {t('localEconomy.newQuantity')}
                        <input
                          inputMode="numeric"
                          value={lotAdjustments[item.id] || ''}
                          onChange={(e) => setLotAdjustments({
                            ...lotAdjustments, [item.id]: e.target.value,
                          })}
                        />
                      </label>
                      <button
                        type="button" className="le-button"
                        disabled={lotAdjustments[item.id] === undefined
                          || lotAdjustments[item.id] === ''}
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/lots/${item.id}/adjust`, {
                            quantityOnHand: Number(lotAdjustments[item.id]),
                          }),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.adjustLot')}
                      </button>
                      {item.status === 'active' && (
                        <button
                          type="button" className="le-button"
                          onClick={() => run(
                            () => api.post(`/local-economy/operator/lots/${item.id}/adjust`, {
                              status: 'quarantined',
                            }),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.quarantine')}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {(operator.stockItems || []).length > 0 && (
              <div className="le-form">
                <label className="le-field">
                  {t('localEconomy.stockItem')}
                  <select
                    value={lotForm.stockItemId || ''}
                    onChange={(e) => setLotForm({ ...lotForm, stockItemId: e.target.value })}
                  >
                    <option value="">{t('localEconomy.stockItem')}</option>
                    {(operator.stockItems || []).map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({item.quantityOnHand})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="le-field">
                  {t('localEconomy.lotCode')}
                  <input
                    value={lotForm.lotCode || ''}
                    onChange={(e) => setLotForm({ ...lotForm, lotCode: e.target.value })}
                  />
                </label>
                <label className="le-field">
                  {t('localEconomy.quantity')}
                  <input
                    inputMode="numeric"
                    value={lotForm.quantity || ''}
                    onChange={(e) => setLotForm({ ...lotForm, quantity: e.target.value })}
                  />
                </label>
                <label className="le-field">
                  {t('localEconomy.lotExpiresOn')}
                  <input
                    type="date"
                    value={lotForm.expiresOn || ''}
                    onChange={(e) => setLotForm({ ...lotForm, expiresOn: e.target.value })}
                  />
                </label>
                <label className="le-check">
                  <input
                    type="checkbox"
                    checked={lotForm.coldChainOk !== false}
                    onChange={(e) => setLotForm({
                      ...lotForm, coldChainOk: e.target.checked,
                    })}
                  />
                  {t('localEconomy.coldChainOk')}
                </label>
                <button
                  type="button" className="le-button"
                  disabled={!lotForm.stockItemId || !lotForm.lotCode?.trim()
                    || !(Number(lotForm.quantity) > 0)}
                  onClick={() => run(
                    () => api.post('/local-economy/operator/lots', {
                      stockItemId: lotForm.stockItemId,
                      lotCode: lotForm.lotCode.trim(),
                      quantity: Number(lotForm.quantity),
                      expiresOn: lotForm.expiresOn || undefined,
                      coldChainOk: lotForm.coldChainOk !== false,
                    }),
                    'localEconomy.saved',
                  )}
                >
                  {t('localEconomy.receiveLot')}
                </button>
              </div>
            )}
            <h3>{t('localEconomy.operatorWithdrawals')}</h3>
            {(operator.withdrawals || []).length === 0 ? (
              <p>{t('localEconomy.withdrawalsEmpty')}</p>
            ) : (
              <ul className="le-list">
                {(operator.withdrawals || []).map((item) => (
                  <li key={item.id} className="le-row">
                    <span>
                      {money(item.amountMinor, item.currencyCode)}
                      {' · '}{statusLabel(item.status)}
                    </span>
                    <span className="le-actions">
                      {item.status === 'requested' && (
                        <>
                          <button
                            type="button" className="le-button"
                            onClick={() => run(
                              () => api.post(`/local-economy/operator/savings-withdrawals/${item.id}/transition`, { action: 'approve' }),
                              'localEconomy.saved',
                            )}
                          >
                            {t('localEconomy.approve')}
                          </button>
                          <button
                            type="button" className="le-button"
                            onClick={() => run(
                              () => api.post(`/local-economy/operator/savings-withdrawals/${item.id}/transition`, { action: 'reject' }),
                              'localEconomy.saved',
                            )}
                          >
                            {t('localEconomy.reject')}
                          </button>
                        </>
                      )}
                      {item.status === 'approved' && (
                        <>
                          <label className="le-field le-field-inline">
                            {t('localEconomy.receiptRef')}
                            <input
                              value={withdrawalReceipts[item.id] || ''}
                              onChange={(e) => setWithdrawalReceipts({
                                ...withdrawalReceipts, [item.id]: e.target.value,
                              })}
                            />
                          </label>
                          <button
                            type="button" className="le-button"
                            disabled={!withdrawalReceipts[item.id]?.trim()}
                            onClick={() => run(
                              () => api.post(`/local-economy/operator/savings-withdrawals/${item.id}/transition`, {
                                action: 'attest',
                                amountMinor: item.amountMinor,
                                receiptRef: withdrawalReceipts[item.id].trim(),
                              }),
                              'localEconomy.saved',
                            )}
                          >
                            {t('localEconomy.attestPayout')}
                          </button>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <h3>{t('localEconomy.operatorSettlement')}</h3>
            <p>{t('localEconomy.settlementBody')}</p>
            {(operator.settlementBatches || []).length === 0 ? (
              <p>{t('localEconomy.settlementEmpty')}</p>
            ) : (
              <ul className="le-list">
                {(operator.settlementBatches || []).map((item) => (
                  <li key={item.id} className="le-row">
                    <span>
                      {item.periodStart} - {item.periodEnd}
                      {' · '}{t('localEconomy.collected')}: {
                        money(item.collectedMinor, item.currencyCode)}
                      {' · '}{t('localEconomy.subsidyReceivable')}: {
                        money(item.subsidyReceivableMinor, item.currencyCode)}
                      {' · '}{t('localEconomy.chargeCount')}: {item.chargeCount}
                      {' · '}{statusLabel(item.status)}
                    </span>
                    <span className="le-actions">
                      {item.status === 'draft' && (
                        <button
                          type="button" className="le-button"
                          onClick={() => run(
                            () => api.post(`/local-economy/operator/settlement-batches/${item.id}/approve`, {}),
                            'localEconomy.saved',
                          )}
                        >
                          {t('localEconomy.approveBatch')}
                        </button>
                      )}
                      <button
                        type="button" className="le-button"
                        onClick={() => run(
                          () => api.post(`/local-economy/operator/settlement-batches/${item.id}/cancel`, {}),
                          'localEconomy.saved',
                        )}
                      >
                        {t('localEconomy.cancelBatch')}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="le-form">
              <label className="le-field">
                {t('localEconomy.facility')}
                <select
                  value={batchForm.facilityId || ''}
                  onChange={(e) => setBatchForm({ ...batchForm, facilityId: e.target.value })}
                >
                  <option value="">{t('localEconomy.facility')}</option>
                  {(operator.facilities || []).map((facility) => (
                    <option key={facility.id} value={facility.id}>{facility.name}</option>
                  ))}
                </select>
              </label>
              <label className="le-field">
                {t('localEconomy.periodStart')}
                <input
                  type="date"
                  value={batchForm.periodStart || ''}
                  onChange={(e) => setBatchForm({ ...batchForm, periodStart: e.target.value })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.periodEnd')}
                <input
                  type="date"
                  value={batchForm.periodEnd || ''}
                  onChange={(e) => setBatchForm({ ...batchForm, periodEnd: e.target.value })}
                />
              </label>
              <label className="le-field">
                {t('localEconomy.currency')}
                <input
                  value={batchForm.currencyCode || ''}
                  onChange={(e) => setBatchForm({
                    ...batchForm, currencyCode: e.target.value.toUpperCase(),
                  })}
                />
              </label>
              <button
                type="button" className="le-button"
                disabled={!batchForm.facilityId || !batchForm.periodStart
                  || !batchForm.periodEnd || !batchForm.currencyCode}
                onClick={() => run(
                  () => api.post('/local-economy/operator/settlement-batches', {
                    facilityId: batchForm.facilityId,
                    periodStart: batchForm.periodStart,
                    periodEnd: batchForm.periodEnd,
                    currencyCode: batchForm.currencyCode,
                    idempotencyKey: `batch:${Date.now()}`,
                  }),
                  'localEconomy.saved',
                )}
              >
                {t('localEconomy.createBatch')}
              </button>
            </div>
            <h3>{t('localEconomy.settlementLinesTitle')}</h3>
            <ul className="le-list">
              {(operator.settlementLines || []).map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {t(`localEconomy.line_${item.kind}`)}
                    {' · '}{money(item.amountMinor, item.currencyCode)}
                    {' · '}{statusLabel(item.status)}
                  </span>
                  <span className="le-actions">
                    <label className="le-field le-field-inline">
                      {t('localEconomy.receiptRef')}
                      <input
                        value={lineReceipts[item.id] || ''}
                        onChange={(e) => setLineReceipts({
                          ...lineReceipts, [item.id]: e.target.value,
                        })}
                      />
                    </label>
                    <button
                      type="button" className="le-button"
                      disabled={!lineReceipts[item.id]?.trim()}
                      onClick={() => run(
                        () => api.post(`/local-economy/operator/settlement-lines/${item.id}/pay`, {
                          amountMinor: item.amountMinor,
                          receiptRef: lineReceipts[item.id].trim(),
                        }),
                        'localEconomy.saved',
                      )}
                    >
                      {t('localEconomy.payLine')}
                    </button>
                    <button
                      type="button" className="le-button"
                      onClick={() => run(
                        () => api.post(`/local-economy/operator/settlement-lines/${item.id}/cancel`, {}),
                        'localEconomy.saved',
                      )}
                    >
                      {t('localEconomy.cancelLine')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            {(operator.settlementBatches || []).length > 0 && (
              <div className="le-form">
                <label className="le-field">
                  {t('localEconomy.settlementBatches')}
                  <select
                    value={lineForm.batchId || ''}
                    onChange={(e) => setLineForm({ ...lineForm, batchId: e.target.value })}
                  >
                    <option value="">{t('localEconomy.settlementBatches')}</option>
                    {(operator.settlementBatches || []).map((batch) => (
                      <option key={batch.id} value={batch.id}>
                        {batch.periodStart} - {batch.periodEnd} · {statusLabel(batch.status)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="le-field">
                  {t('localEconomy.lineKind')}
                  <select
                    value={lineForm.kind}
                    onChange={(e) => setLineForm({ ...lineForm, kind: e.target.value })}
                  >
                    <option value="payroll">{t('localEconomy.line_payroll')}</option>
                    <option value="merchant">{t('localEconomy.line_merchant')}</option>
                  </select>
                </label>
                <label className="le-field">
                  {t('localEconomy.payeeUserId')}
                  <input
                    value={lineForm.payeeUserId || ''}
                    onChange={(e) => setLineForm({ ...lineForm, payeeUserId: e.target.value })}
                  />
                </label>
                <label className="le-field">
                  {t('localEconomy.amount')}
                  <input
                    inputMode="numeric"
                    value={lineForm.amountMinor || ''}
                    onChange={(e) => setLineForm({ ...lineForm, amountMinor: e.target.value })}
                  />
                </label>
                <button
                  type="button" className="le-button"
                  disabled={!lineForm.batchId || !lineForm.payeeUserId?.trim()
                    || !(Number(lineForm.amountMinor) > 0)}
                  onClick={() => run(
                    () => api.post(`/local-economy/operator/settlement-batches/${lineForm.batchId}/lines`, {
                      kind: lineForm.kind,
                      payeeUserId: lineForm.payeeUserId.trim(),
                      amountMinor: Number(lineForm.amountMinor),
                      idempotencyKey: `line:${Date.now()}`,
                    }),
                    'localEconomy.saved',
                  )}
                >
                  {t('localEconomy.addLine')}
                </button>
              </div>
            )}
            <h3>{t('localEconomy.disaster')}</h3>
            <p>
              {t('localEconomy.alertAcks')}: {operator.disaster?.alertAcks || 0}
              {' · '}{t('localEconomy.needsHelpCount')}: {
                (operator.disaster?.safetyCheckins || [])
                  .filter((row) => row.status === 'needs_help')
                  .reduce((sum, row) => sum + row.n, 0)
              }
            </p>
            <h3>{t('localEconomy.charges')}</h3>
            <ul className="le-list">
              {operator.charges.map((item) => (
                <li key={item.id} className="le-row">
                  <span>
                    {t('localEconomy.amountDue')}: {money(item.dueMinor, item.currencyCode)}
                  </span>
                  <SettleCashForm
                    charge={item}
                    onSettle={(receiptRef) => run(
                      () => api.post(`/local-economy/operator/charges/${item.id}/settle-cash`, {
                        amountMinor: item.dueMinor, receiptRef,
                      }),
                      'localEconomy.saved',
                    )}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}

        <PoweredByOxSteed />
      </main>
    </PageShell>
  );
}

function SettleCashForm({ charge, onSettle }) {
  const { t } = useTranslation();
  const [receiptRef, setReceiptRef] = useState('');
  return (
    <span className="le-actions">
      <label className="le-field le-field-inline">
        {t('localEconomy.receiptRef')}
        <input value={receiptRef} onChange={(e) => setReceiptRef(e.target.value)} />
      </label>
      <button
        type="button"
        className="le-button"
        disabled={!receiptRef.trim()}
        onClick={() => onSettle(receiptRef.trim())}
      >
        {t('localEconomy.settleCash')}
      </button>
    </span>
  );
}
