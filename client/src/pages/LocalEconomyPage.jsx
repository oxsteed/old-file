import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import { moneyMinor } from '../lib/moneyExact';
import './LocalEconomyPage.css';

// Local Economy Backbone P1 (D-2485..D-2489). Invite-only unseen via the
// localEconomy feature gate; this page only ever renders orderable
// services the server projects. Tenant identity leads every facility
// card: operator name first, facility second, small Powered by OxSteed
// footer. Loading, error and empty are distinct states; an error never
// renders as an empty town.
export default function LocalEconomyPage() {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState({ phase: 'loading' });
  const [townId, setTownId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [slots, setSlots] = useState([]);
  const [form, setForm] = useState({});

  const load = useCallback(async () => {
    setState({ phase: 'loading' });
    try {
      const [towns, directory, appointments, tickets, accounts, charges, operator] = await Promise.all([
        api.get('/local-economy/towns').then((r) => r.data.items || []),
        api.get('/local-economy/directory').then((r) => r.data.items || []),
        api.get('/local-economy/me/appointments').then((r) => r.data.items || []),
        api.get('/local-economy/me/tickets').then((r) => r.data.items || []),
        api.get('/local-economy/me/meter-accounts').then((r) => r.data.items || []),
        api.get('/local-economy/me/charges').then((r) => r.data.items || []),
        api.get('/local-economy/operator/overview').then((r) => r.data),
      ]);
      setState({
        phase: 'ready', towns, directory, appointments, tickets, accounts, charges, operator,
      });
    } catch {
      setState({ phase: 'error' });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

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

  const submitSelected = () => {
    if (!selected) return;
    const key = `${selected.offeringId}:${Date.now()}`;
    if (selected.kind === 'utility_account') {
      run(() => api.post('/local-economy/meter-accounts', {
        offeringId: selected.offeringId,
        utilityKind: form.utilityKind || 'water',
        meterRef: form.meterRef || '',
        idempotencyKey: key,
      }), 'localEconomy.accountSuccess');
    } else if (selected.kind === 'utility_ticket') {
      run(() => api.post('/local-economy/tickets', {
        facilityId: selected.facility.id,
        offeringId: selected.offeringId,
        kind: form.ticketKind || 'other',
        detail: form.detail || '',
        idempotencyKey: key,
      }), 'localEconomy.ticketSuccess');
    } else {
      run(() => api.post('/local-economy/appointments', {
        offeringId: selected.offeringId,
        slotId: form.slotId || undefined,
        consent: Boolean(form.consent),
        reason: form.reason || '',
        idempotencyKey: key,
      }), 'localEconomy.bookSuccess');
    }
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

  const directory = townId
    ? state.directory.filter((item) => item.town.id === townId)
    : state.directory;
  const operator = state.operator || { operators: [] };

  return (
    <PageShell>
      <main className="le-page">
        <h1>{t('localEconomy.title')}</h1>
        <p>{t('localEconomy.subtitle')}</p>
        {notice && <p role="status" className="le-notice">{notice}</p>}
        {error && <p role="alert" className="le-error">{error}</p>}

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
                  <button
                    type="button"
                    className="le-button"
                    onClick={() => choose(item)}
                  >
                    {item.kind === 'utility_account'
                      ? t('localEconomy.requestAccount')
                      : item.kind === 'utility_ticket'
                        ? t('localEconomy.openTicket')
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
              {selected.kind === 'utility_ticket' && (
                <>
                  <label className="le-field">
                    {t('localEconomy.kind')}
                    <select
                      value={form.ticketKind || 'other'}
                      onChange={(e) => setForm({ ...form, ticketKind: e.target.value })}
                    >
                      {['outage', 'leak', 'meter_fault', 'billing', 'connection', 'other'].map((kind) => (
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
              {!['utility_account', 'utility_ticket'].includes(selected.kind) && (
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
                  <label className="le-field">
                    {t('localEconomy.reason')}
                    <textarea
                      value={form.reason || ''}
                      onChange={(e) => setForm({ ...form, reason: e.target.value })}
                    />
                  </label>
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
                  {' · '}{t('localEconomy.amountDue')}: {money(item.dueMinor, item.currencyCode)}
                  {' · '}{statusLabel(item.status)}
                </span>
              </li>
            ))}
          </ul>
        </section>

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
