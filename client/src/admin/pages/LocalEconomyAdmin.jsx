import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import '../../pages/LocalEconomyPage.css';

// Local Economy Backbone P1+P2+P3+remainder admin registry
// (D-2496..D-2524, D-2900..D-2907). Grant-gated by
// manage_operations in the route manifest and on the server. Creating a
// row never publishes it: residents only see a service when the operator
// credential is verified, the facility is open and the offering active.
const FACILITY_KINDS = [
  'service_center', 'clinic', 'pharmacy', 'lab', 'dental', 'maternal',
  'school', 'childcare', 'library', 'computer_center', 'utility_office',
  'water_point', 'power_station',
  'housing_office', 'construction_yard', 'materials_depot',
  'farm', 'cooperative_store', 'cold_storage', 'market',
  'shelter', 'emergency_station',
  'community_hall', 'plaza', 'sports_field', 'faith_center',
  'elder_center', 'care_home', 'funeral_home', 'cemetery',
  'partner_office', 'relief_center',
];
const OFFERING_KINDS = [
  'utility_account', 'utility_ticket', 'health_appointment',
  'pharmacy_order', 'education_fee', 'childcare_booking',
  'housing_rent', 'housing_maintenance', 'construction_project',
  'materials_order',
  'farm_input', 'produce_contract', 'storage_booking', 'group_buy',
  'shelter_booking', 'incident_report',
  'civic_event', 'hall_booking', 'volunteer_shift', 'permit_application',
  'elder_care_plan', 'caregiver_visit', 'accessibility_support',
  'funeral_service', 'funeral_savings', 'cemetery_plot',
  'disaster_relief',
];
const OPERATOR_KINDS = [
  'utility', 'health', 'education', 'municipal', 'cooperative', 'private',
  'housing', 'agriculture', 'safety', 'civic',
  'elder_care', 'funeral', 'ngo',
];
const PARTNER_SCOPES = [
  'permits_review', 'subsidies_manage', 'reports_read', 'records_read',
];
const ALERT_KINDS = [
  'weather', 'fire', 'flood', 'security', 'health', 'outage',
  'missing_person', 'shelter_open', 'other',
];

export default function LocalEconomyAdmin() {
  const { t } = useTranslation();
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [town, setTown] = useState({ status: 'draft' });
  const [operator, setOperator] = useState({ kind: 'utility', status: 'pending', credentialStatus: 'unverified' });
  const [facility, setFacility] = useState({ kind: 'service_center', status: 'draft' });
  const [offering, setOffering] = useState({ kind: 'utility_account', status: 'draft' });
  const [alert, setAlert] = useState({ kind: 'weather', severity: 'info', status: 'draft' });
  const [marketPrice, setMarketPrice] = useState({ status: 'draft' });
  const [partnerGrant, setPartnerGrant] = useState({ scope: 'reports_read', status: 'active' });
  const [lot, setLot] = useState({});
  const [batch, setBatch] = useState({});
  const [line, setLine] = useState({ kind: 'payroll' });
  const [lineReceipts, setLineReceipts] = useState({});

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
        {' · '}{t('localEconomy.activeAlerts')}: {
          (overview.alerts || []).filter((row) => row.status === 'active').length
        }
        {' · '}{t('localEconomy.marketPrices')}: {(overview.marketPrices || []).length}
        {' · '}{t('localEconomy.milestones')}: {
          (overview.milestoneCounts || []).reduce((sum, row) => sum + row.n, 0)
        }
        {' · '}{t('localEconomy.openTickets')}: {
          overview.ticketCounts
            .filter((row) => ['open', 'assigned', 'in_progress'].includes(row.status))
            .reduce((sum, row) => sum + row.n, 0)
        }
        {' · '}{t('localEconomy.carePlans')}: {
          (overview.carePlanCounts || []).reduce((sum, row) => sum + row.n, 0)
        }
        {' · '}{t('localEconomy.savingsPlans')}: {
          (overview.savingsCounts || []).reduce((sum, row) => sum + row.n, 0)
        }
        {' · '}{t('localEconomy.partnerGrants')}: {
          (overview.partnerGrants || []).filter((row) => row.status === 'active').length
        }
        {' · '}{t('localEconomy.alertAcks')}: {overview.disasterCounts?.alert_acks || 0}
        {' · '}{t('localEconomy.needsHelpCount')}: {overview.disasterCounts?.needs_help || 0}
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
            OPERATOR_KINDS.map((kind) => ({ value: kind, label: t(`localEconomy.operator_${kind}`) })))}
          {select('localEconomy.status', operator.status, (v) => setOperator({ ...operator, status: v }),
            statusOptions(['pending', 'active', 'suspended', 'archived']))}
          {select('localEconomy.credentialStatus', operator.credentialStatus,
            (v) => setOperator({ ...operator, credentialStatus: v }),
            ['unverified', 'verified', 'expired'].map((value) => ({ value, label: t(`localEconomy.status_${value}`) })))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/operators', operator))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {overview.operators.map((item) => (
            <li key={item.id} className="le-row">
              <span>
                <bdi>{item.name}</bdi> · {t(`localEconomy.operator_${item.kind}`)} · {t(`localEconomy.status_${item.status}`)}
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
            FACILITY_KINDS.map((kind) => ({ value: kind, label: t(`localEconomy.facility_${kind}`) })))}
          {select('localEconomy.status', facility.status, (v) => setFacility({ ...facility, status: v }),
            statusOptions(['draft', 'open', 'closed', 'emergency', 'archived']))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/facilities', facility))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {overview.facilities.map((item) => (
            <li key={item.id} className="le-row">
              <span><bdi>{item.name}</bdi> · {t(`localEconomy.facility_${item.kind}`)} · {t(`localEconomy.status_${item.status}`)}</span>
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

      <section className="le-card">
        <h2>{t('localEconomy.createAlert')}</h2>
        <div className="le-form">
          {select('localEconomy.town', alert.townId, (v) => setAlert({ ...alert, townId: v }),
            [{ value: '', label: t('localEconomy.town') }, ...townOptions])}
          {select('localEconomy.facility', alert.facilityId, (v) => setAlert({ ...alert, facilityId: v }),
            [{ value: '', label: t('localEconomy.facility') }, ...facilityOptions])}
          {field('localEconomy.titleField', alert.title, (v) => setAlert({ ...alert, title: v }))}
          {select('localEconomy.alertKind', alert.kind, (v) => setAlert({ ...alert, kind: v }),
            ALERT_KINDS.map((kind) => ({ value: kind, label: t(`localEconomy.alert_${kind}`) })))}
          {select('localEconomy.severity', alert.severity, (v) => setAlert({ ...alert, severity: v }),
            ['info', 'warning', 'critical'].map((value) => ({
              value, label: t(`localEconomy.severity_${value}`),
            })))}
          {select('localEconomy.status', alert.status, (v) => setAlert({ ...alert, status: v }),
            statusOptions(['draft', 'active', 'resolved', 'archived']))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/alerts', alert))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {(overview.alerts || []).map((item) => (
            <li key={item.id} className="le-row">
              <span>
                <bdi>{item.title}</bdi> · {t(`localEconomy.alert_${item.kind}`)}
                {' · '}{t(`localEconomy.severity_${item.severity}`)}
                {' · '}{t(`localEconomy.status_${item.status}`)}
              </span>
              <span className="le-actions">
                {['active', 'resolved', 'archived'].map((status) => (
                  <button
                    key={status} type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(`/admin/local-economy/alerts/${item.id}/status`, { status }))}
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
        <h2>{t('localEconomy.createMarketPrice')}</h2>
        <div className="le-form">
          {select('localEconomy.town', marketPrice.townId, (v) => setMarketPrice({ ...marketPrice, townId: v }),
            [{ value: '', label: t('localEconomy.town') }, ...townOptions])}
          {select('localEconomy.facility', marketPrice.facilityId, (v) => setMarketPrice({ ...marketPrice, facilityId: v }),
            [{ value: '', label: t('localEconomy.facility') }, ...facilityOptions])}
          {field('localEconomy.name', marketPrice.name, (v) => setMarketPrice({ ...marketPrice, name: v }))}
          {field('localEconomy.itemCode', marketPrice.itemCode, (v) => setMarketPrice({ ...marketPrice, itemCode: v }))}
          {field('localEconomy.unit', marketPrice.unitKind, (v) => setMarketPrice({ ...marketPrice, unitKind: v }))}
          {field('localEconomy.priceMinor', marketPrice.priceMinor,
            (v) => setMarketPrice({ ...marketPrice, priceMinor: v === '' ? undefined : Number(v) }),
            { inputMode: 'numeric' })}
          {field('localEconomy.currency', marketPrice.currencyCode, (v) => setMarketPrice({ ...marketPrice, currencyCode: v }))}
          {select('localEconomy.status', marketPrice.status, (v) => setMarketPrice({ ...marketPrice, status: v }),
            statusOptions(['draft', 'active', 'paused', 'archived']))}
          <button type="button" className="le-button" onClick={() => run(() => api.post('/admin/local-economy/market-prices', marketPrice))}>
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {(overview.marketPrices || []).map((item) => (
            <li key={item.id} className="le-row">
              <span>
                <bdi>{item.name}</bdi> · {item.price_minor} {item.currency_code}
                {' / '}<bdi>{item.unit_kind}</bdi>
                {' · '}{t(`localEconomy.status_${item.status}`)}
              </span>
              <span className="le-actions">
                {['active', 'paused', 'archived'].map((status) => (
                  <button
                    key={status} type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(`/admin/local-economy/market-prices/${item.id}/status`, { status }))}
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
        <h2>{t('localEconomy.createPartnerGrant')}</h2>
        <p>{t('localEconomy.partnerNote')}</p>
        <div className="le-form">
          {field('localEconomy.userId', partnerGrant.userId,
            (v) => setPartnerGrant({ ...partnerGrant, userId: v }))}
          {select('localEconomy.town', partnerGrant.townId,
            (v) => setPartnerGrant({ ...partnerGrant, townId: v }),
            [{ value: '', label: t('localEconomy.town') }, ...townOptions])}
          {select('localEconomy.operator', partnerGrant.operatorId,
            (v) => setPartnerGrant({ ...partnerGrant, operatorId: v || undefined }),
            [{ value: '', label: t('localEconomy.operator') }, ...operatorOptions])}
          {select('localEconomy.scope', partnerGrant.scope,
            (v) => setPartnerGrant({ ...partnerGrant, scope: v }),
            PARTNER_SCOPES.map((scope) => ({
              value: scope, label: t(`localEconomy.partnerScope_${scope}`),
            })))}
          {field('localEconomy.expiresAt', partnerGrant.expiresAt,
            (v) => setPartnerGrant({ ...partnerGrant, expiresAt: v || undefined }),
            { type: 'datetime-local' })}
          <button
            type="button" className="le-button"
            onClick={() => run(() => api.post('/admin/local-economy/partner-grants', partnerGrant))}
          >
            {t('localEconomy.create')}
          </button>
        </div>
        <ul className="le-list">
          {(overview.partnerGrants || []).map((item) => (
            <li key={item.id} className="le-row">
              <span>
                <bdi>{item.operator_name || item.town_name}</bdi>
                {' · '}<bdi>{item.town_name}</bdi>
                {' · '}{t(`localEconomy.partnerScope_${item.scope}`)}
                {' · '}{t(`localEconomy.status_${item.status}`)}
              </span>
              {item.status === 'active' && (
                <button
                  type="button" className="le-button le-button-secondary"
                  onClick={() => run(() => api.post(
                    `/admin/local-economy/partner-grants/${item.id}/status`,
                    { status: 'revoked' },
                  ))}
                >
                  {t('localEconomy.revoke')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="le-card">
        <h2>{t('localEconomy.adminRemainderTitle')}</h2>
        <p>
          {t('localEconomy.documentsCount')}: {overview.remainderCounts?.documents || 0}
          {' · '}{t('localEconomy.documentSharesCount')}: {
            overview.remainderCounts?.document_shares || 0}
          {' · '}{t('localEconomy.referralsPending')}: {
            overview.remainderCounts?.referrals_pending || 0}
          {' · '}{t('localEconomy.lotsExpired')}: {
            overview.remainderCounts?.lots_expired || 0}
          {' · '}{t('localEconomy.notificationsPending')}: {
            overview.remainderCounts?.notifications_pending || 0}
          {' · '}{t('localEconomy.notificationsFailed')}: {
            overview.remainderCounts?.notifications_failed || 0}
          {' · '}{t('localEconomy.withdrawalsDisputed')}: {
            overview.remainderCounts?.withdrawals_disputed || 0}
        </p>

        <h3>{t('localEconomy.disputedWithdrawals')}</h3>
        {(overview.disputedWithdrawals || []).length === 0 ? (
          <p>{t('localEconomy.withdrawalsEmpty')}</p>
        ) : (
          <ul className="le-list">
            {(overview.disputedWithdrawals || []).map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {item.amount_minor} {item.currency_code}
                  {' · '}{t(`localEconomy.status_${item.status}`)}
                  {item.receipt_ref ? ` · ${item.receipt_ref}` : ''}
                </span>
                <span className="le-actions">
                  <button
                    type="button" className="le-button"
                    onClick={() => run(() => api.post(
                      `/admin/local-economy/savings-withdrawals/${item.id}/resolve`,
                      { resolution: 'restore' },
                    ))}
                  >
                    {t('localEconomy.resolveRestore')}
                  </button>
                  <button
                    type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(
                      `/admin/local-economy/savings-withdrawals/${item.id}/resolve`,
                      { resolution: 'complete' },
                    ))}
                  >
                    {t('localEconomy.resolveComplete')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}

        <h3>{t('localEconomy.lotsTitle')}</h3>
        {(overview.lots || []).length === 0 ? (
          <p>{t('localEconomy.lotsEmpty')}</p>
        ) : (
          <ul className="le-list">
            {(overview.lots || []).map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  <bdi>{item.stock_item_name}</bdi> · {item.lot_code}
                  {' · '}{t('localEconomy.availableQuantity')}: {item.quantity_on_hand}
                  {' · '}{t(`localEconomy.status_${item.status}`)}
                  {item.expires_on ? ` · ${item.expires_on}` : ''}
                </span>
                {item.status === 'active' && (
                  <button
                    type="button" className="le-button le-button-secondary"
                    onClick={() => run(() => api.post(
                      `/admin/local-economy/lots/${item.id}/adjust`,
                      { status: 'quarantined' },
                    ))}
                  >
                    {t('localEconomy.quarantine')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {(overview.stockItems || []).length > 0 && (
          <div className="le-form">
            {select(
              'localEconomy.stockItem', lot.stockItemId,
              (v) => setLot({ ...lot, stockItemId: v }),
              [{ value: '', label: t('localEconomy.stockItem') },
                ...(overview.stockItems || []).map((item) => ({
                  value: item.id,
                  label: `${item.facility_name} · ${item.name} (${item.quantity_on_hand})`,
                }))],
            )}
            {field('localEconomy.lotCode', lot.lotCode, (v) => setLot({ ...lot, lotCode: v }))}
            {field('localEconomy.quantity', lot.quantity, (v) => setLot({ ...lot, quantity: v }), { inputMode: 'numeric' })}
            {field('localEconomy.lotExpiresOn', lot.expiresOn, (v) => setLot({ ...lot, expiresOn: v }), { type: 'date' })}
            <label className="le-check">
              <input
                type="checkbox"
                checked={lot.coldChainOk !== false}
                onChange={(e) => setLot({ ...lot, coldChainOk: e.target.checked })}
              />
              {t('localEconomy.coldChainOk')}
            </label>
            <button
              type="button" className="le-button"
              disabled={!lot.stockItemId || !lot.lotCode?.trim()
                || !(Number(lot.quantity) > 0)}
              onClick={() => run(() => api.post('/admin/local-economy/lots', {
                stockItemId: lot.stockItemId,
                lotCode: lot.lotCode.trim(),
                quantity: Number(lot.quantity),
                expiresOn: lot.expiresOn || undefined,
                coldChainOk: lot.coldChainOk !== false,
              }))}
            >
              {t('localEconomy.receiveLot')}
            </button>
          </div>
        )}

        <h3>{t('localEconomy.settlementBatches')}</h3>
        <p>{t('localEconomy.settlementBody')}</p>
        {(overview.settlementBatches || []).length === 0 ? (
          <p>{t('localEconomy.settlementEmpty')}</p>
        ) : (
          <ul className="le-list">
            {(overview.settlementBatches || []).map((item) => (
              <li key={item.id} className="le-row">
                <span>
                  {item.period_start} - {item.period_end}
                  {' · '}{t('localEconomy.collected')}: {
                    item.collected_minor} {item.currency_code}
                  {' · '}{t('localEconomy.subsidyReceivable')}: {
                    item.subsidy_receivable_minor}
                  {' · '}{t(`localEconomy.status_${item.status}`)}
                </span>
                <span className="le-actions">
                  {item.status === 'draft' && (
                    <button
                      type="button" className="le-button"
                      onClick={() => run(() => api.post(
                        `/admin/local-economy/settlement-batches/${item.id}/approve`, {},
                      ))}
                    >
                      {t('localEconomy.approveBatch')}
                    </button>
                  )}
                  {['draft', 'approved'].includes(item.status) && (
                    <button
                      type="button" className="le-button le-button-secondary"
                      onClick={() => run(() => api.post(
                        `/admin/local-economy/settlement-batches/${item.id}/cancel`, {},
                      ))}
                    >
                      {t('localEconomy.cancelBatch')}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="le-form">
          {select(
            'localEconomy.facility', batch.facilityId,
            (v) => setBatch({ ...batch, facilityId: v }),
            [{ value: '', label: t('localEconomy.facility') }, ...facilityOptions],
          )}
          {field('localEconomy.periodStart', batch.periodStart, (v) => setBatch({ ...batch, periodStart: v }), { type: 'date' })}
          {field('localEconomy.periodEnd', batch.periodEnd, (v) => setBatch({ ...batch, periodEnd: v }), { type: 'date' })}
          {field('localEconomy.currency', batch.currencyCode, (v) => setBatch({ ...batch, currencyCode: v.toUpperCase() }))}
          <button
            type="button" className="le-button"
            disabled={!batch.facilityId || !batch.periodStart
              || !batch.periodEnd || !batch.currencyCode}
            onClick={() => run(() => api.post('/admin/local-economy/settlement-batches', {
              facilityId: batch.facilityId,
              periodStart: batch.periodStart,
              periodEnd: batch.periodEnd,
              currencyCode: batch.currencyCode,
              idempotencyKey: `batch:${Date.now()}`,
            }))}
          >
            {t('localEconomy.createBatch')}
          </button>
        </div>

        <h3>{t('localEconomy.settlementLinesTitle')}</h3>
        <ul className="le-list">
          {(overview.settlementLines || []).map((item) => (
            <li key={item.id} className="le-row">
              <span>
                {t(`localEconomy.line_${item.kind}`)}
                {' · '}{item.amount_minor} {item.currency_code}
                {' · '}{t(`localEconomy.status_${item.status}`)}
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
                  onClick={() => run(() => api.post(
                    `/admin/local-economy/settlement-lines/${item.id}/pay`,
                    {
                      amountMinor: item.amount_minor,
                      receiptRef: lineReceipts[item.id].trim(),
                    },
                  ))}
                >
                  {t('localEconomy.payLine')}
                </button>
                <button
                  type="button" className="le-button le-button-secondary"
                  onClick={() => run(() => api.post(
                    `/admin/local-economy/settlement-lines/${item.id}/cancel`, {},
                  ))}
                >
                  {t('localEconomy.cancelLine')}
                </button>
              </span>
            </li>
          ))}
        </ul>
        {(overview.settlementBatches || []).length > 0 && (
          <div className="le-form">
            {select(
              'localEconomy.settlementBatches', line.batchId,
              (v) => setLine({ ...line, batchId: v }),
              [{ value: '', label: t('localEconomy.settlementBatches') },
                ...(overview.settlementBatches || []).map((item) => ({
                  value: item.id,
                  label: `${item.period_start} - ${item.period_end}`,
                }))],
            )}
            {select(
              'localEconomy.lineKind', line.kind,
              (v) => setLine({ ...line, kind: v }),
              [{ value: 'payroll', label: t('localEconomy.line_payroll') },
                { value: 'merchant', label: t('localEconomy.line_merchant') }],
            )}
            {field('localEconomy.payeeUserId', line.payeeUserId, (v) => setLine({ ...line, payeeUserId: v }))}
            {field('localEconomy.amount', line.amountMinor, (v) => setLine({ ...line, amountMinor: v }), { inputMode: 'numeric' })}
            <button
              type="button" className="le-button"
              disabled={!line.batchId || !line.payeeUserId?.trim()
                || !(Number(line.amountMinor) > 0)}
              onClick={() => run(() => api.post(
                `/admin/local-economy/settlement-batches/${line.batchId}/lines`,
                {
                  kind: line.kind,
                  payeeUserId: line.payeeUserId.trim(),
                  amountMinor: Number(line.amountMinor),
                  idempotencyKey: `line:${Date.now()}`,
                },
              ))}
            >
              {t('localEconomy.addLine')}
            </button>
          </div>
        )}
      </section>

    </main>
  );
}
