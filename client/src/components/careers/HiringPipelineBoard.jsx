import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCareerApplication, getCareerSettings, listEmployerOpenings } from '../../api/careers';
import { formatPayRange } from '../../features/careers/careersModel';
import { Empty, Loading, LoadError, Notice, Tabs, useLoad, CurrentCareerReads } from './ui';
import SectionLoadError from '../SectionLoadError';
import OpeningEditor from './employer/OpeningEditor';
import Pipeline from './employer/Pipeline';
import TalentPanel from './employer/TalentPanel';
import SettingsPanel from './employer/SettingsPanel';
import PaidPanel from './employer/PaidPanel';
import ReportsPanel from './employer/ReportsPanel';
import TeamInboxPanel from './marketplace/TeamInboxPanel';
import SchedulingPanel from './marketplace/SchedulingPanel';
import AnalyticsPanel from './marketplace/AnalyticsPanel';
import SourcingPanel from './marketplace/SourcingPanel';
import CompanyPagePanel from './marketplace/CompanyPagePanel';
import PlanPanel from './marketplace/PlanPanel';
import AgencyPanel from './marketplace/AgencyPanel';
import '../../styles/CareerSystem.css';

/**
 * Employer hiring workspace. employerType="business" (Business Hub) or
 * "platform" (OxSteed HR in admin; same endpoints with employer=platform).
 */
const HIRE_TABS = ['openings', 'pipeline', 'inbox', 'scheduling', 'analytics', 'talent', 'sourcing', 'company', 'paid', 'plan', 'agencies', 'reports', 'settings'];

export default function HiringPipelineBoard(props) {
  return <CurrentCareerReads.Provider value={true}><HiringWorkspace key={JSON.stringify([props.employerType, props.businessId])} {...props}/></CurrentCareerReads.Provider>;
}

function HiringWorkspace({ employerType = 'business', businessId = null }) {
  const { t, i18n } = useTranslation();
  const ctx = useMemo(() => ({ employerType, businessId }), [employerType, businessId]);
  const platform = employerType === 'platform';
  // Dec 1 audit batch (A4, CAR-X4): notification links deep-link here with
  // ?application=<id> (and ?offer=<id> for offer notices) or ?hire_tab=.
  // A deep-linked application opens the pipeline tab with its card
  // selected; the opening is resolved via the application endpoint.
  // An ?offer= without an application falls back to the pipeline tab
  // with no selection (notifications always send both ids).
  const [deepLink, setDeepLink] = useState(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const applicationId = params.get('application');
    const offerId = params.get('offer');
    if (!applicationId && !offerId) return null;
    return { applicationId: applicationId ? Number(applicationId) || null : null, offerId: offerId ? Number(offerId) || null : null };
  });
  const [linkedOpening, setLinkedOpening] = useState(null);
  const [linkResolved, setLinkResolved] = useState(() => !deepLink?.applicationId);
  const [deepLinkError, setDeepLinkError] = useState(false);
  const [deepLinkRetry, setDeepLinkRetry] = useState(0);
  const [tab, setTab] = useState(() => {
    const wanted = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('hire_tab') : null;
    if (deepLink?.applicationId || deepLink?.offerId) return 'pipeline';
    return HIRE_TABS.includes(wanted) ? wanted : 'openings';
  });
  const [editing, setEditing] = useState(null); // null | 'new' | id
  const [pipelineFor, setPipelineFor] = useState(null);
  useEffect(() => {
    if (!deepLink?.applicationId) return undefined;
    let cancelled = false;
    setDeepLinkError(false);
    getCareerApplication(deepLink.applicationId)
      .then((card) => {
        if (cancelled) return;
        if (!card?.opening_id) throw new Error('Application not found');
        setLinkedOpening(Number(card.opening_id));
        setPipelineFor(Number(card.opening_id));
        setLinkResolved(true);
      })
      .catch(() => {
        // D-3141: a failed deep-link lookup is named, never silently
        // dropped onto the default opening.
        if (cancelled) return;
        setDeepLinkError(true);
        setLinkResolved(true);
      });
    return () => { cancelled = true; };
  }, [deepLink?.applicationId, deepLinkRetry]);
  const list = useLoad(() => listEmployerOpenings(ctx), [employerType, businessId]);
  const settings = useLoad(() => (platform ? Promise.resolve(null) : getCareerSettings(businessId)), [platform, businessId]);
  const openings = list.data?.openings || [];
  const locations = list.data?.locations || [];
  const access = list.data?.access || {};
  const attention = openings.reduce((n, o) => n + (o.offers_expiring || 0) + (o.onboarding_attention || 0), 0);
  const pipelineOpening = pipelineFor != null ? openings.find((o) => Number(o.id) === Number(pipelineFor)) : deepLink?.applicationId ? null : openings.find((o) => o.status === 'open') || openings[0];
  const selectOpening = (id) => { setDeepLink(null); setLinkedOpening(null); setDeepLinkError(false); setLinkResolved(true); setPipelineFor(Number(id)); };

  const tabs = [
    { id: 'openings', label: t('careers.employer.tabs.openings') },
    { id: 'pipeline', label: t('careers.employer.tabs.pipeline'), badge: attention || null },
    { id: 'inbox', label: t('careers.mk.employerTabs.inbox') },
    { id: 'scheduling', label: t('careers.mk.employerTabs.scheduling') },
    { id: 'analytics', label: t('careers.mk.employerTabs.analytics') },
    ...(platform ? [] : [
      { id: 'talent', label: t('careers.employer.tabs.talent') },
      { id: 'sourcing', label: t('careers.mk.employerTabs.sourcing') },
      { id: 'company', label: t('careers.mk.employerTabs.company') },
      { id: 'paid', label: t('careers.employer.tabs.paid') },
      { id: 'plan', label: t('careers.mk.employerTabs.plan') },
      { id: 'agencies', label: t('careers.mk.employerTabs.agencies') },
      { id: 'reports', label: t('careers.employer.tabs.reports') },
      { id: 'settings', label: t('careers.employer.tabs.settings') },
    ]),
  ];

  if (list.loading && !list.data) return <div className="ox-careers"><Loading /></div>;
  if (list.error) return <div className="ox-careers"><LoadError error={list.error} onRetry={list.reload} /></div>;

  return (
    <div className="ox-careers">
      <h2>{platform ? t('careers.employer.platformTitle') : t('careers.employer.title')}</h2>
      {access.scope?.mode && !platform && !access.is_owner ? <p className="ox-careers-subtle">{t(`careers.employer.scopeMode.${access.scope.mode}`)}</p> : null}
      <Tabs tabs={tabs.filter(x => ['openings','pipeline','inbox','scheduling'].includes(x.id))} active={tab} onChange={setTab} label={t('careers.employer.title')} />
      <label className="ox-careers-filters">
        <span>{t('businessHub.people.otherHiringTools')}</span>
        <select aria-label={t('businessHub.people.otherHiringTools')} value={tabs.some(x => x.id===tab && !['openings','pipeline','inbox','scheduling'].includes(x.id)) ? tab : ''} onChange={e=> e.target.value && setTab(e.target.value)}>
          <option value="">{t('businessHub.people.otherHiringTools')}</option>
          {tabs.filter(x => !['openings','pipeline','inbox','scheduling'].includes(x.id)).map(x=><option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      </label>
      {deepLinkError ? <SectionLoadError compact onRetry={() => { setLinkResolved(false); setDeepLinkRetry((n) => n + 1); }} /> : null}
      {settings.error ? <SectionLoadError compact onRetry={settings.reload} /> : null}

      {tab === 'openings' ? (
        editing ? (
          <OpeningEditor
            ctx={ctx}
            openingId={editing === 'new' || String(editing).startsWith('copy:') ? null : editing}
            duplicateFromId={String(editing).startsWith('copy:') ? String(editing).slice(5) : null}
            locations={locations}
            onSaved={() => { setEditing(null); list.reload(); }}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <div className="ox-careers-grid">
            <div className="ox-careers-actions">
              <button type="button" className="ox-careers-btn primary" onClick={() => setEditing('new')} data-track="ui.79490ac5e0.1">{t('careers.employer.newOpening')}</button>
            </div>
            {!openings.length ? <Empty>{t('careers.employer.noOpenings')}</Empty> : openings.map((o) => {
              const total = Object.values(o.stage_counts || {}).reduce((a, b) => a + b, 0);
              return (
                <article key={o.id} className="ox-careers-panel">
                  <div className="ox-careers-row">
                    <div>
                      <h3>{o.title}</h3>
                      <p className="ox-careers-subtle">{formatPayRange(o, i18n.language)} {t(`careers.period.${o.compensation_period}`)} · {t(`careers.openingStatus.${o.status}`)}{o.moderation_status && o.moderation_status !== 'ok' ? ` · ${t(`careers.moderation.${o.moderation_status}`)}` : ''}</p>
                    </div>
                    <span className="ox-careers-chip">{t('careers.employer.applicantCount', { count: total })}</span>
                  </div>
                  {o.removed_reason ? <Notice tone="error">{t('careers.employer.removedReason', { reason: o.removed_reason })}</Notice> : null}
                  {o.offers_expiring ? <Notice tone="warn">{t('careers.employer.offersExpiring', { count: o.offers_expiring })}</Notice> : null}
                  {o.onboarding_attention ? <Notice tone="warn">{t('careers.employer.onboardingAttention', { count: o.onboarding_attention })}</Notice> : null}
                  <div className="ox-careers-actions">
                    <button type="button" className="ox-careers-btn" onClick={() => setEditing(o.id)} data-track="ui.79490ac5e0.2">{t('careers.employer.edit')}</button>
                    <button type="button" className="ox-careers-btn" onClick={() => setEditing(`copy:${o.id}`)} data-track="ui.79490ac5e0.4">{t('quickOpening.duplicate')}</button>
                    <button type="button" className="ox-careers-btn" onClick={() => { selectOpening(o.id); setTab('pipeline'); }} data-track="ui.79490ac5e0.3">{t('careers.employer.viewApplicants')}</button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : null}

      {tab === 'pipeline' ? (
        !linkResolved ? (
          <Loading />
        ) : pipelineOpening ? (
          <>
            <div className="ox-careers-filters">
              <select aria-label={t('careers.talent.opening')} value={pipelineOpening.id} onChange={(e) => selectOpening(e.target.value)}>
                {openings.map((o) => <option key={o.id} value={o.id}>{o.title} · {t(`careers.openingStatus.${o.status}`)}</option>)}
              </select>
            </div>
            <Pipeline key={pipelineOpening.id} ctx={ctx} opening={pipelineOpening} locations={locations} canApprove={access.can_approve_above_range} onChanged={list.reload} initialSelectedId={linkedOpening === Number(pipelineOpening.id) ? deepLink?.applicationId || null : null} />
          </>
        ) : <><Empty>{t('careers.employer.noOpenings')}</Empty>{openings.length > 0 && <button type="button" className="ox-careers-btn" onClick={() => selectOpening(openings[0].id)} data-track-private>{t('careers.employer.tabs.openings')}</button>}</>
      ) : null}
      {tab === 'talent' ? <TalentPanel ctx={ctx} openings={openings} locations={locations} /> : null}
      {tab === 'paid' && !settings.error ? <PaidPanel ctx={ctx} openings={openings} locations={locations} billing={settings.data?.providers?.billing} /> : null}
      {tab === 'inbox' ? <TeamInboxPanel ctx={ctx} /> : null}
      {tab === 'scheduling' ? <SchedulingPanel ctx={ctx} /> : null}
      {tab === 'analytics' ? <AnalyticsPanel ctx={ctx} /> : null}
      {tab === 'sourcing' ? <SourcingPanel ctx={ctx} openings={openings} locations={locations} scope={access.scope} /> : null}
      {tab === 'company' ? <CompanyPagePanel ctx={ctx} /> : null}
      {tab === 'plan' ? <PlanPanel ctx={ctx} /> : null}
      {tab === 'agencies' ? <AgencyPanel ctx={ctx} /> : null}
      {tab === 'reports' ? <ReportsPanel ctx={ctx} /> : null}
      {tab === 'settings' ? <SettingsPanel ctx={ctx} /> : null}
    </div>
  );
}
