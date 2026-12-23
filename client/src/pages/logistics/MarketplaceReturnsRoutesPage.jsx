import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  listMarketplaceListings, listReturnCases, createReturnCase,
  listRecurringRoutes, createRecurringRoute, updateRecurringRouteStatus,
} from '../../api/logistics';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import SectionLoadError from '../../components/SectionLoadError';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';

/**
 * Supplier bulk marketplace + returns/restock + recurring routes checkpoint.
 * Listings are approved-only (server enforced). Returns show custody state;
 * restock happens only after operator inspection. Recurring routes are
 * schedule templates: no dispatch and no payment happens from this page.
 */
export default function MarketplaceReturnsRoutesPage() {
  const { t } = useTranslation();
  const [listings, setListings] = useState([]);
  const [returns, setReturns] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [error, setError] = useState(false);
  const [routeForm, setRouteForm] = useState({ title: '', origin_label: '', destination_label: '', weekday: '1' });
  const [returnReason, setReturnReason] = useState('damaged');

  // D-3082: listings, returns, and routes settle independently.
  // Failure is named with retry and keeps stale rows; it never
  // renders as an empty marketplace, no returns, or no routes.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: false }));
  const loadListings = useCallback(async () => {
    try { const r = await listMarketplaceListings({ limit: 50 }); setListings(r.data || []); clearSectionError('listings'); }
    catch { markSectionError('listings'); }
  }, []);
  const loadReturns = useCallback(async () => {
    try { const r = await listReturnCases(); setReturns(r.data || []); clearSectionError('returns'); }
    catch { markSectionError('returns'); }
  }, []);
  const loadRoutes = useCallback(async () => {
    try { const r = await listRecurringRoutes(); setRoutes(r.data || []); clearSectionError('routes'); }
    catch { markSectionError('routes'); }
  }, []);
  const load = useCallback(() => { loadListings(); loadReturns(); loadRoutes(); },
    [loadListings, loadReturns, loadRoutes]);
  useEffect(() => { load(); }, [load]);

  const submitRoute = async (e) => {
    e.preventDefault();
    try {
      await createRecurringRoute({ ...routeForm, cadence: 'weekly', weekday: Number(routeForm.weekday) });
      setRouteForm({ title: '', origin_label: '', destination_label: '', weekday: '1' });
      load();
    } catch { setError(true); }
  };
  const submitReturn = async (e) => {
    e.preventDefault();
    try { await createReturnCase({ reason: returnReason, quantity: 1 }); load(); }
    catch { setError(true); }
  };

  return (
    <LogisticsLayout>
      <h1>{t('logistics.marketplace.title')}</h1>
      <p className="lx-page-sub">{t('logistics.marketplace.subtitle')}</p>
      {error && <p role="alert">{t('logistics.marketplace.error')}</p>}

      <h2>{t('logistics.marketplace.listings')}</h2>
      {sectionErrors.listings && <SectionLoadError compact onRetry={loadListings} />}
      {listings.length === 0 && !sectionErrors.listings
        ? <p>{t('logistics.marketplace.listingsEmpty')}</p>
        : (
          <ul>
            {listings.map((l) => (
              <li key={l.id}>
                <strong>{l.title}</strong>{' — '}{l.supplier_name} ({l.supplier_country})
                {' · '}{t('logistics.marketplace.moq')} {l.moq} {l.moq_unit}
              </li>
            ))}
          </ul>
        )}

      <h2>{t('logistics.marketplace.returns')}</h2>
      <p>{t('logistics.marketplace.returnsHint')}</p>
      {sectionErrors.returns && <SectionLoadError compact onRetry={loadReturns} />}
      {returns.length === 0 && !sectionErrors.returns
        ? <p>{t('logistics.marketplace.returnsEmpty')}</p>
        : (
          <ul>
            {returns.map((r) => (
              <li key={r.id}>{r.reference} — {r.status}{r.disposition ? ` · ${r.disposition}` : ''}</li>
            ))}
          </ul>
        )}
      <form onSubmit={submitReturn}>
        <label>
          {t('logistics.marketplace.returnReason')}
          <select value={returnReason} onChange={(e) => setReturnReason(e.target.value)}>
            {['damaged', 'wrong_item', 'quality', 'changed_mind', 'other'].map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </label>
        <button type="submit">{t('logistics.marketplace.startReturn')}</button>
      </form>

      <h2>{t('logistics.marketplace.routes')}</h2>
      <p>{t('logistics.marketplace.routesHint')}</p>
      {sectionErrors.routes && <SectionLoadError compact onRetry={loadRoutes} />}
      {routes.length === 0 && !sectionErrors.routes
        ? <p>{t('logistics.marketplace.routesEmpty')}</p>
        : (
          <ul>
            {routes.map((r) => (
              <li key={r.id}>
                <strong>{r.title}</strong>{' — '}{r.origin_label} → {r.destination_label}
                {' · '}{r.cadence} · {r.status}{' '}
                <button type="button" onClick={() => updateRecurringRouteStatus(r.id, r.status === 'active' ? 'paused' : 'active').then(load).catch(() => setError(true))}>
                  {r.status === 'active' ? t('logistics.marketplace.pause') : t('logistics.marketplace.resume')}
                </button>
              </li>
            ))}
          </ul>
        )}
      <form onSubmit={submitRoute}>
        <label>{t('logistics.marketplace.routeTitle')}
          <input required value={routeForm.title} onChange={(e) => setRouteForm({ ...routeForm, title: e.target.value })} /></label>
        <label>{t('logistics.marketplace.origin')}
          <input required value={routeForm.origin_label} onChange={(e) => setRouteForm({ ...routeForm, origin_label: e.target.value })} /></label>
        <label>{t('logistics.marketplace.destination')}
          <input required value={routeForm.destination_label} onChange={(e) => setRouteForm({ ...routeForm, destination_label: e.target.value })} /></label>
        <label>{t('logistics.marketplace.weekday')}
          <input required type="number" min="0" max="6" value={routeForm.weekday} onChange={(e) => setRouteForm({ ...routeForm, weekday: e.target.value })} /></label>
        <button type="submit">{t('logistics.marketplace.createRoute')}</button>
      </form>
    </LogisticsLayout>
  );
}
