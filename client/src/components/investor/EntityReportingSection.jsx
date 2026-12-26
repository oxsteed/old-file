import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import api from '../../api/axios';
import { documentVisibilityLabel } from '../../utils/invest';

// Slice 5f, item 726 (D-769): the entity summary for the investor
// reporting dashboard. One card per entity in the viewer's audience
// scope: the business identity, its live/total raises, and the viewer's
// own live stakes in it. A position holder sees exactly their audience
// entities; an admin sees the platform-wide list, labeled as such.
// The section is best-effort like the rest of the dashboard: a load
// failure shows a line, never a page error.
//
// Item 727 (D-770) lives in the same section: the authorized dataset
// list, so a holder can tell a withheld dataset from a broken one.

const BUSINESS_TYPES = ['llc', 'sole_prop', 'corp', 'partnership'];

// 730 (D-773): the reporting contact for one entity card, loaded on
// demand so the section does not fire one request per card on load.
// The contact names a person for entity questions (the business owner)
// and, for holders, the admin who granted the audience (for audience
// and dataset questions). No email is shown, and the messages link opens
// the inbox — there is no deep link to a thread with this person, so the
// card never promises one.
function EntityContact({ entityId }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [contact, setContact] = useState({ status: 'idle', data: null });

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (contact.status !== 'idle') return;
    setContact({ status: 'loading', data: null });
    api.get(`/investor/reporting/entities/${entityId}/contact`)
      .then(({ data }) => setContact({ status: 'ready', data }))
      .catch(() => setContact({ status: 'error', data: null }));
  };

  return (
    <div className="mt-3">
      <button type="button" onClick={toggle} className="text-xs text-fg-emerald hover:text-fg-emerald-strong" data-track="ui.064018e3ca.1">
        {open ? t('investorDashboard.entityReporting.contact.hide') : t('investorDashboard.entityReporting.contact.show')}
      </button>
      {open && contact.status === 'loading' && <p role="status" className="text-xs text-fg-gray-muted mt-1">{t('investorDashboard.entityReporting.contact.loading')}</p>}
      {open && contact.status === 'error' && <p role="alert" className="text-xs text-fg-red-muted mt-1">{t('investorDashboard.entityReporting.contact.loadError')}</p>}
      {open && contact.status === 'ready' && (
        <ul className="mt-2 space-y-1">
          {(contact.data?.contacts ?? []).map((c) => (
            <li key={c.kind} className="text-xs text-fg-gray-muted">
              {c.displayName && <span className="text-fg-gray-strong">{c.displayName}</span>}
              {c.displayName && ' — '}
              {t(`investorDashboard.entityReporting.contact.${c.kind === 'business_owner' ? 'ownerRole' : 'adminRole'}`)}
              {/* G14-B11 (D-856): a legacy grant has no granting admin on
                  record — the server sends the contact with a null name
                  so the holder sees the fact instead of an omission. */}
              {!c.displayName && c.kind === 'reporting_admin' && (
                <span className="text-fg-gray-strong"> — {t('investorDashboard.entityReporting.contact.noAdminOnRecord')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && contact.status === 'ready' && (
        <Link to="/messages" className="text-xs text-fg-emerald hover:text-fg-emerald-strong mt-2 inline-block">
          {t('investorDashboard.entityReporting.contact.openMessages')}
        </Link>
      )}
    </div>
  );
}

export default function EntityReportingSection() {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState({ status: 'loading', data: null });
  const [datasetsState, setDatasetsState] = useState({ status: 'loading', data: null });
  const [documentsState, setDocumentsState] = useState({ status: 'loading', data: null });
  // G14-B9 (D-850): the library pages by limit; Show more raises the
  // limit and refetches, and the total renders as "showing X of N".
  const [documentsLimit, setDocumentsLimit] = useState(50);
  // G14-B13 (D-858 server leg, client leg here): the entity list pages
  // the same way — the server already returns limit/offset/total, and
  // the client used to fetch with no params, silently capping an admin
  // at the first 50 entities. Show more raises the limit and refetches.
  const [entitiesLimit, setEntitiesLimit] = useState(50);
  // 739 (D-782): the holder's reporting access history — the audience
  // events (granted/changed/removed/suspended/reinstated/expired) with the
  // snapshot each change carried. The full application history lives in
  // Settings; this section shows only the reporting-audience changes.
  const [historyState, setHistoryState] = useState({ status: 'loading', data: null });

  useEffect(() => {
    const controller = new AbortController();
    api.get('/investor/reporting/entities', { params: { limit: entitiesLimit }, signal: controller.signal })
      .then(({ data }) => setState({ status: 'ready', data }))
      .catch((err) => {
        if (controller.signal.aborted || err?.name === 'CanceledError') return;
        setState({ status: 'error', data: null });
      });
    return () => controller.abort();
  }, [entitiesLimit]);

  useEffect(() => {
    const controller = new AbortController();
    api.get('/investor/reporting/datasets', { signal: controller.signal })
      .then(({ data }) => setDatasetsState({ status: 'ready', data }))
      .catch((err) => {
        if (controller.signal.aborted || err?.name === 'CanceledError') return;
        setDatasetsState({ status: 'error', data: null });
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setDocumentsState({ status: 'loading', data: null });
    api.get('/investor/reporting/documents', { params: { limit: documentsLimit }, signal: controller.signal })
      .then(({ data }) => setDocumentsState({ status: 'ready', data }))
      .catch((err) => {
        if (controller.signal.aborted || err?.name === 'CanceledError') return;
        setDocumentsState({ status: 'error', data: null });
      });
    return () => controller.abort();
  }, [documentsLimit]);

  useEffect(() => {
    const controller = new AbortController();
    api.get('/me/access-history', { signal: controller.signal })
      .then(({ data }) => setHistoryState({ status: 'ready', data: data?.events || [] }))
      .catch((err) => {
        if (controller.signal.aborted || err?.name === 'CanceledError') return;
        setHistoryState({ status: 'error', data: null });
      });
    return () => controller.abort();
  }, []);

  const count = (n) => new Intl.NumberFormat(i18n.language).format(Number(n ?? 0));
  const date = (v) => (v ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(new Date(v)) : null);
  const data = state.data;
  const entities = data?.entities ?? [];
  const audience = data?.audience ?? null;
  const platformWide = data?.scope?.type === 'platform_wide';

  return (
    <section className="rounded-2xl border border-line-gray-800 bg-surf-gray-900 p-5" aria-labelledby="entity-reporting-title">
      <div className="flex items-center justify-between mb-2">
        <h2 id="entity-reporting-title" className="font-semibold text-sm text-fg-gray-strong">{t('investorDashboard.entityReporting.title')}</h2>
        <Building2 size={15} className="text-fg-gray-muted" aria-hidden="true" />
      </div>
      <p className="text-xs text-fg-gray-muted mb-3">{t('investorDashboard.entityReporting.help')}</p>
      {platformWide && (
        <p className="text-xs text-fg-gray-muted mb-3">{t('investorDashboard.scope.platformWide')}</p>
      )}
      {audience && (
        <p className="text-xs text-fg-gray-muted mb-3">
          {t('investorDashboard.entityReporting.audienceKey', { key: audience.key || '—' })}
          {' · '}
          {audience.expiresAt
            ? t('investorDashboard.entityReporting.audienceExpires', { date: date(audience.expiresAt) })
            : t('investorDashboard.entityReporting.audienceNoExpiry')}
        </p>
      )}
      {state.status === 'loading' && <p role="status" className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.loading')}</p>}
      {state.status === 'error' && <p role="alert" className="text-xs text-fg-red-muted">{t('investorDashboard.entityReporting.loadError')}</p>}
      {state.status === 'ready' && entities.length === 0 && (
        <p className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.empty')}</p>
      )}
      {state.status === 'ready' && entities.length > 0 && (
        <>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {entities.map((entity) => (
            <li key={entity.entityId} className="rounded-xl bg-surf-gray-800/50 border border-line-gray-800 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold text-fg-white">{entity.businessName}</p>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${entity.isActive ? 'bg-emerald-500/15 text-fg-emerald' : 'bg-surf-gray-700 text-fg-gray-muted'}`}>
                  {entity.isActive ? t('investorDashboard.entityReporting.active') : t('investorDashboard.entityReporting.inactive')}
                </span>
              </div>
              <p className="text-xs text-fg-gray-muted mt-0.5">
                {entity.businessType && BUSINESS_TYPES.includes(entity.businessType)
                  ? t(`investorDashboard.entityReporting.types.${entity.businessType}`)
                  : t('investorDashboard.entityReporting.types.unknown')}
              </p>
              <p className="text-xs text-fg-gray-muted mt-2">
                {t('investorDashboard.entityReporting.opportunities', {
                  live: count(entity.opportunities?.live),
                  total: count(entity.opportunities?.total),
                })}
              </p>
              <p className="text-xs text-fg-gray-muted mt-1">
                {t('investorDashboard.entityReporting.stakesPositions', { count: Number(entity.stakes?.positions ?? 0) })}
                {' · '}
                {t('investorDashboard.entityReporting.stakesCommitments', { count: Number(entity.stakes?.commitments ?? 0) })}
                {' · '}
                {t('investorDashboard.entityReporting.stakesApplications', { count: Number(entity.stakes?.applications ?? 0) })}
              </p>
              <EntityContact entityId={entity.entityId} />
            </li>
          ))}
        </ul>
        {/* G14-B13: the total and the page window, with more on demand —
            the same shape as the documents list below. */}
        {(data?.total ?? 0) > entities.length && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.showing', { shown: entities.length, total: data?.total ?? 0 })}</p>
            <button type="button" onClick={() => setEntitiesLimit((current) => current + 50)} className="text-xs text-fg-emerald hover:text-fg-emerald-strong" data-track="ui.064018e3ca.3">
              {t('investorDashboard.entityReporting.showMore')}
            </button>
          </div>
        )}
        </>
      )}

      {/* ── 727: authorized datasets ─────────────────────────────── */}
      <h3 className="font-semibold text-sm text-fg-gray-strong mt-5 mb-2">{t('investorDashboard.entityReporting.datasets.title')}</h3>
      <p className="text-xs text-fg-gray-muted mb-3">{t('investorDashboard.entityReporting.datasets.help')}</p>
      {datasetsState.status === 'loading' && <p role="status" className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.datasets.loading')}</p>}
      {datasetsState.status === 'error' && <p role="alert" className="text-xs text-fg-red-muted">{t('investorDashboard.entityReporting.datasets.loadError')}</p>}
      {datasetsState.status === 'ready' && (
        <ul className="space-y-2">
          {(datasetsState.data?.datasets ?? []).map((dataset) => (
            <li key={dataset.id} className="flex items-start justify-between gap-3 rounded-xl bg-surf-gray-800/50 border border-line-gray-800 px-3 py-2">
              <div>
                <p className="text-sm text-fg-gray-strong">{t(`investorDashboard.entityReporting.datasets.labels.${dataset.id}`)}</p>
                <p className="text-xs text-fg-gray-muted mt-0.5">
                  {dataset.apiRoute
                    ? dataset.apiRoute
                    : t('investorDashboard.entityReporting.datasets.noRoute')}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${dataset.granted ? 'bg-emerald-500/15 text-fg-emerald' : 'bg-surf-gray-700 text-fg-gray-muted'}`}>
                {dataset.granted
                  ? t('investorDashboard.entityReporting.datasets.granted')
                  : t('investorDashboard.entityReporting.datasets.withheld')}
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* ── 728: reporting document library ──────────────────────── */}
      <h3 className="font-semibold text-sm text-fg-gray-strong mt-5 mb-2">{t('investorDashboard.entityReporting.documents.title')}</h3>
      <p className="text-xs text-fg-gray-muted mb-3">{t('investorDashboard.entityReporting.documents.help')}</p>
      {documentsState.status === 'loading' && <p role="status" className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.documents.loading')}</p>}
      {documentsState.status === 'error' && <p role="alert" className="text-xs text-fg-red-muted">{t('investorDashboard.entityReporting.documents.loadError')}</p>}
      {documentsState.status === 'ready' && (documentsState.data?.documents ?? []).length === 0 && (
        <p className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.documents.empty')}</p>
      )}
      {documentsState.status === 'ready' && (documentsState.data?.documents ?? []).length > 0 && (
        <>
        <ul className="space-y-2">
          {(documentsState.data.documents).map((doc) => (
            <li key={`${doc.kind}:${doc.id}`} className="rounded-xl bg-surf-gray-800/50 border border-line-gray-800 px-3 py-2">
              <Link to={doc.url} className="text-sm text-fg-emerald hover:text-fg-emerald-strong">
                {doc.kind === 'evidence_share'
                  ? doc.title
                  : doc.kind === 'opportunity_document'
                    ? doc.title
                    : t('investorDashboard.entityReporting.documents.exportTitle', {
                      product: t(`investorDashboard.entityReporting.documents.products.${doc.product}`),
                      format: doc.format,
                    })}
              </Link>
              <p className="text-xs text-fg-gray-muted mt-0.5">
                {doc.kind === 'evidence_share'
                  ? t('investorDashboard.entityReporting.documents.shareExpires', { date: date(doc.expiresAt) })
                  : doc.kind === 'opportunity_document'
                    // G14-B10 follow-up: the entity · visibility line is
                    // punctuation around two already-localized values, not
                    // prose — it lives in JSX, not a locale template (a
                    // placeholder-only template trips the still-English
                    // gate in every non-English locale).
                    ? <>{doc.entityName} · {documentVisibilityLabel(doc.visibility, t)}</>
                    : t(`investorDashboard.entityReporting.documents.exportStates.${doc.state}`, { date: date(doc.state === 'cancelled' ? (doc.cancelledAt || doc.completedAt || doc.createdAt) : (doc.completedAt || doc.createdAt)) })}
              </p>
              {/* G14-B3: a confidential opportunity document says so, as
                  on the opportunity detail page. */}
              {doc.kind === 'opportunity_document' && doc.confidential && (
                <p className="text-xs text-fg-amber mt-0.5">
                  {t('investorDashboard.entityReporting.documents.opportunityConfidential')}
                </p>
              )}
              {/* 738 (D-781): an in-flight export with a cancellation
                  request says so; a cancelled job's date above is the
                  cancellation date, not its creation date. */}
              {doc.kind === 'export' && doc.cancelRequested && doc.state !== 'cancelled' && (
                <p className="text-xs text-fg-gray-muted mt-0.5">
                  {t('investorDashboard.entityReporting.documents.cancelRequested', { date: date(doc.cancelRequestedAt) })}
                </p>
              )}
            </li>
          ))}
        </ul>
        {/* G14-B9: the total and the page window, with more on demand. */}
        {(documentsState.data?.total ?? 0) > (documentsState.data?.documents ?? []).length && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.documents.showing', { shown: (documentsState.data?.documents ?? []).length, total: documentsState.data?.total ?? 0 })}</p>
            <button type="button" onClick={() => setDocumentsLimit((current) => current + 50)} className="text-xs text-fg-emerald hover:text-fg-emerald-strong" data-track="ui.064018e3ca.2">
              {t('investorDashboard.entityReporting.documents.showMore')}
            </button>
          </div>
        )}
        </> 
      )}
      {/* ── 739: reporting access history ──────────────────────────── */}
      <h3 className="font-semibold text-sm text-fg-gray-strong mt-5 mb-2">{t('investorDashboard.entityReporting.accessHistory.title')}</h3>
      <p className="text-xs text-fg-gray-muted mb-3">{t('investorDashboard.entityReporting.accessHistory.help')}</p>
      {historyState.status === 'loading' && <p role="status" className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.accessHistory.loading')}</p>}
      {historyState.status === 'error' && <p role="alert" className="text-xs text-fg-red-muted">{t('investorDashboard.entityReporting.accessHistory.loadError')}</p>}
      {historyState.status === 'ready' && (() => {
        const audienceEvents = (historyState.data || []).filter((event) => event.kind === 'audience');
        return (
          <>
            {audienceEvents.length === 0 && <p className="text-xs text-fg-gray-muted">{t('investorDashboard.entityReporting.accessHistory.empty')}</p>}
            {audienceEvents.length > 0 && (
              <ul className="space-y-2">
                {audienceEvents.map((event, index) => {
                  const datasetList = (event.datasets || []).map((id) => t(`investorDashboard.entityReporting.datasets.labels.${id}`)).join(', ');
                  return (
                    <li key={`${event.grantId}-${event.at}-${index}`} className="rounded-xl bg-surf-gray-800/50 border border-line-gray-800 px-3 py-2">
                      <p className="text-sm text-fg-gray-strong">{t(`investorDashboard.entityReporting.accessHistory.actions.${event.action}`)}</p>
                      <p className="text-xs text-fg-gray-muted mt-0.5">
                        {date(event.at)}
                        {datasetList ? ` · ${t('investorDashboard.entityReporting.accessHistory.datasets', { list: datasetList })}` : ''}
                        {` · ${t('investorDashboard.entityReporting.accessHistory.entities', { count: event.entityIds?.length ?? 0 })}`}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
            <Link to="/settings/applications" className="text-xs text-fg-emerald hover:text-fg-emerald-strong mt-2 inline-block">
              {t('investorDashboard.entityReporting.accessHistory.viewFull')}
            </Link>
          </>
        );
      })()}
    </section>
  );
}
