import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import '../../pages/LocalEconomyPage.css';

// Local Economy Backbone P1 admin registry (D-2485). Grant-gated by
// manage_operations in the route manifest and on the server. Creating a
// row never publishes it: residents only see a service when the operator
// credential is verified, the facility is open and the offering active.
const FACILITY_KINDS = [
  'service_center', 'clinic', 'pharmacy', 'lab', 'dental', 'maternal',
  'school', 'childcare', 'library', 'computer_center', 'utility_office',
  'water_point', 'power_station',
];
const OFFERING_KINDS = [
  'utility_account', 'utility_ticket', 'health_appointment',
  'pharmacy_order', 'education_fee', 'childcare_booking',
];
const OPERATOR_KINDS = ['utility', 'health', 'education', 'municipal', 'cooperative', 'private'];

export default function LocalEconomyAdmin() {
  const { t } = useTranslation();
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [town, setTown] = useState({ status: 'draft' });
  const [operator, setOperator] = useState({ kind: 'utility', status: 'pending', credentialStatus: 'unverified' });
  const [facility, setFacility] = useState({ kind: 'service_center', status: 'draft' });
  const [offering, setOffering] = useState({ kind: 'utility_account', status: 'draft' });

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/local-economy/overview');
      setOverview(data);
    } catch {
      setError(t('localEconomy.error'));
    }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setError(''); setNotice('');
    try {
      await fn();
      setNotice(t('localEconomy.saved'));
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || t('localEconomy.error'));
    }
  };

  const field = (labelKey, value, onChange, attrs = {}) => (
    <label className="le-field">
      {t(labelKey)}
      <input value={value || ''} onChange={(e) => onChange(e.target.value)} {...attrs} />
    </label>
  );
  const select = (labelKey, value, onChange, options) => (
    <label className="le-field">
      {t(labelKey)}
      <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
  const statusOptions = (statuses) => statuses.map((status) => ({
    value: status, label: t(`localEconomy.status_${status}`),
  }));

  if (!overview) {
    return (
      <main className="le-admin">
        <h1>{t('localEconomy.adminTitle')}</h1>
        {error
          ? <p role="alert">{error}</p>
          : <p role="status">{t('localEconomy.loading')}</p>}
      </main>
    );
  }

  const townOptions = overview.towns.map((item) => ({ value: item.id, label: item.name }));
  const operatorOptions = overview.operators.map((item) => ({ value: item.id, label: item.name }));
  const facilityOptions = overview.facilities.map((item) => ({ value: item.id, label: item.name }));

  return (
    <main className="le-admin">
      <h1>{t('localEconomy.adminTitle')}</h1>
      <p>{t('localEconomy.adminSubtitle')}</p>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <p>
        {t('localEconomy.towns')}: {overview.towns.length}
        {' · '}{t('localEconomy.operators')}: {overview.operators.length}
        {' · '}{t('localEconomy.facilities')}: {overview.facilities.length}
        {' · '}{t('localEconomy.offerings')}: {overview.offerings.length}
        {' · '}{t('localEconomy.openTickets')}: {
          overview.ticketCounts
            .filter((row) => ['open', 'assigned', 'in_progress'].includes(row.status))
            .reduce((sum, row) => sum + row.n, 0)
        }
      </p>

      <section className="le-card">
        <h2>{t('localEconomy.createTown')}</h2>
        <div className="le-form">
          {field('localEconomy.name', town.name, (v) => setTown({ ...town, name: v }))}
          {field('localEconomy.country', town.countryCode, (v) => setTown({ ...town, countryCode: v }))}
          {field('localEconomy.region', town.regionCode, (v) => setTown({ ...town, regionCode: v }))}
          {field('localEconomy.slug', town.slug, (v) => setTown({ ...town, slug: v }))}
          {field('localEconomy.timezone', town.timezone, (v) => setTown({ ...town, timezone: v }))}
          {field('localEconomy.currency', town.currencyCode, (v) => setTown({ ...town, currencyCode: v }))}
          {select('localEconomy.status', town.status, (v) => setTown({ ...town, status: v }),
            statusOptions(['draft', 'active', 'emergency', 'archived']))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/towns', town))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {overview.towns.map((item) => (
            <li key={item.id} className="le-row">
              <span><bdi>{item.name}</bdi> · {item.country_code} · {t(`localEconomy.status_${item.status}`)}</span>
              <span className="le-actions">
                {['active', 'emergency', 'archived'].map((status) => (
                  <button
                    key={status} type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(`/admin/local-economy/towns/${item.id}/status`, { status }))}
                  >
                    {t(`localEconomy.status_${status}`)}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="le-card">
        <h2>{t('localEconomy.createOperator')}</h2>
        <div className="le-form">
          {select('localEconomy.town', operator.townId, (v) => setOperator({ ...operator, townId: v }),
            [{ value: '', label: t('localEconomy.town') }, ...townOptions])}
          {field('localEconomy.name', operator.name, (v) => setOperator({ ...operator, name: v }))}
          {field('localEconomy.userId', operator.userId, (v) => setOperator({ ...operator, userId: v }))}
          {select('localEconomy.kind', operator.kind, (v) => setOperator({ ...operator, kind: v }),
            OPERATOR_KINDS.map((kind) => ({ value: kind, label: kind })))}
          {select('localEconomy.status', operator.status, (v) => setOperator({ ...operator, status: v }),
            statusOptions(['pending', 'active', 'suspended', 'archived']))}
          {select('localEconomy.credentialStatus', operator.credentialStatus,
            (v) => setOperator({ ...operator, credentialStatus: v }),
            ['unverified', 'verified', 'expired'].map((value) => ({ value, label: value })))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/operators', operator))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {overview.operators.map((item) => (
            <li key={item.id} className="le-row">
              <span>
                <bdi>{item.name}</bdi> · {item.kind} · {t(`localEconomy.status_${item.status}`)}
                {' · '}{item.credential_status}
              </span>
              <span className="le-actions">
                {['active', 'suspended', 'archived'].map((status) => (
                  <button
                    key={status} type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(`/admin/local-economy/operators/${item.id}/status`, { status }))}
                  >
                    {t(`localEconomy.status_${status}`)}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="le-card">
        <h2>{t('localEconomy.createFacility')}</h2>
        <div className="le-form">
          {select('localEconomy.town', facility.townId, (v) => setFacility({ ...facility, townId: v }),
            [{ value: '', label: t('localEconomy.town') }, ...townOptions])}
          {select('localEconomy.operator', facility.operatorId, (v) => setFacility({ ...facility, operatorId: v }),
            [{ value: '', label: t('localEconomy.operator') }, ...operatorOptions])}
          {field('localEconomy.name', facility.name, (v) => setFacility({ ...facility, name: v }))}
          {select('localEconomy.kind', facility.kind, (v) => setFacility({ ...facility, kind: v }),
            FACILITY_KINDS.map((kind) => ({ value: kind, label: kind })))}
          {select('localEconomy.status', facility.status, (v) => setFacility({ ...facility, status: v }),
            statusOptions(['draft', 'open', 'closed', 'emergency', 'archived']))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/facilities', facility))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {overview.facilities.map((item) => (
            <li key={item.id} className="le-row">
              <span><bdi>{item.name}</bdi> · {item.kind} · {t(`localEconomy.status_${item.status}`)}</span>
              <span className="le-actions">
                {['open', 'closed', 'emergency', 'archived'].map((status) => (
                  <button
                    key={status} type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(`/admin/local-economy/facilities/${item.id}/status`, { status }))}
                  >
                    {t(`localEconomy.status_${status}`)}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="le-card">
        <h2>{t('localEconomy.createOffering')}</h2>
        <div className="le-form">
          {select('localEconomy.facility', offering.facilityId, (v) => setOffering({ ...offering, facilityId: v }),
            [{ value: '', label: t('localEconomy.facility') }, ...facilityOptions])}
          {field('localEconomy.name', offering.name, (v) => setOffering({ ...offering, name: v }))}
          {select('localEconomy.kind', offering.kind, (v) => setOffering({ ...offering, kind: v }),
            OFFERING_KINDS.map((kind) => ({ value: kind, label: t(`localEconomy.kind_${kind}`) })))}
          {field('localEconomy.priceMinor', offering.priceMinor,
            (v) => setOffering({ ...offering, priceMinor: v === '' ? undefined : Number(v) }),
            { inputMode: 'numeric' })}
          {field('localEconomy.currency', offering.currencyCode, (v) => setOffering({ ...offering, currencyCode: v }))}
          <label className="le-check">
            <input
              type="checkbox" checked={Boolean(offering.requiresConsent)}
              onChange={(e) => setOffering({ ...offering, requiresConsent: e.target.checked })}
            />
            {' '}{t('localEconomy.requiresConsent')}
          </label>
          <label className="le-check">
            <input
              type="checkbox" checked={Boolean(offering.requiresAppointment)}
              onChange={(e) => setOffering({ ...offering, requiresAppointment: e.target.checked })}
            />
            {' '}{t('localEconomy.requiresAppointment')}
          </label>
          {select('localEconomy.status', offering.status, (v) => setOffering({ ...offering, status: v }),
            statusOptions(['draft', 'active', 'paused', 'archived']))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/offerings', offering))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {overview.offerings.map((item) => (
            <li key={item.id} className="le-row">
              <span>
                <bdi>{item.name}</bdi> · {t(`localEconomy.kind_${item.kind}`)}
                {' · '}{t(`localEconomy.status_${item.status}`)}
              </span>
              <span className="le-actions">
                {['active', 'paused', 'archived'].map((status) => (
                  <button
                    key={status} type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(`/admin/local-economy/offerings/${item.id}/status`, { status }))}
                  >
                    {t(`localEconomy.status_${status}`)}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
