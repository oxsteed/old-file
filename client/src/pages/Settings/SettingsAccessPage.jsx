// Settings Access: the one authenticated Access surface. It absorbs
// Settings Applications (inbox, editor, invitations, provisioning, history)
// and adds the identity row, Needs your attention, Almost ready, and the
// Ready / Apply area groups. /access stays the public guest front door and
// /settings/applications redirects here preserving ?apply= / ?request=.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, BadgeCheck, ChevronDown } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import ApplicationsPage from './ApplicationsPage';
import api from '../../api/axios';
import { accessAPI } from '../../api/access';
import { fetchAccessAreas } from '../../api/accessControl';
import { useAuth } from '../../context/AuthContext';
import { ACCESS_CHANGED_EVENT } from '../../hooks/useAccessProjection';
import {
  accessActionKey, accessBadge, almostReadyModel, approvedDateBySector, groupAccessAreas,
  attentionNextStep, businessOpenRows, identityModel, needsAttentionModel,
  safeAccessHref,
} from '../../utils/accessAreas';
import '../AccessPage.css';
import './SettingsAccessPage.css';

// A missing activation requirement names the place that satisfies it
// (mirrors REQUIREMENT_LINKS on the applications surface).
const REQUIREMENT_LINKS = Object.freeze({
  identity_verified: '/verify-identity',
  helper_terms: '/jobs',
  payout_setup: '/helper/payouts',
});

const formatDate = (value, language) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(language || 'en', { dateStyle: 'medium' }).format(date);
};

function useAreaCopy() {
  const { t } = useTranslation();
  return (sector) => ({
    title: t(`access.areas.${sector}.title`),
    body: t(`access.areas.${sector}.body`),
  });
}

function IdentityRow({ user }) {
  const { t } = useTranslation();
  const identity = identityModel(user);
  if (!identity) return null;
  return (
    <div className="settings-access-identity" data-testid="settings-access-identity">
      {identity.email ? <span className="settings-access-email" dir="ltr">{identity.email}</span> : null}
      {identity.verified ? (
        <span className="settings-access-verified">
          <BadgeCheck size={16} aria-hidden="true" /> {t('nav.identityVerified')}
        </span>
      ) : (
        <span className="settings-access-unverified">
          {t('access.settings.identityNotVerified')}{' '}
          <Link to="/verify-identity">{t('access.settings.verifyIdentity')}</Link>
        </span>
      )}
    </div>
  );
}

function AttentionRow({ item, counted, onContinue }) {
  const { t, i18n } = useTranslation();
  const copy = useAreaCopy();
  const title = item.title || (item.sector ? copy(item.sector).title : t('nav.myApplications'));
  const step = attentionNextStep(item);
  const stepDate = step ? formatDate(step.date, i18n.resolvedLanguage) : null;
  const statusKey = item.status === 'invited'
    ? 'applications.status.invited'
    : `progressiveAccess.status.${item.status}`;
  return (
    <li className="settings-access-row" data-status={item.status} data-counted={counted || undefined}>
      <div className="settings-access-row-main">
        <strong>{title}</strong>
        <span className="access-badge wait">
          {item.status === 'invited' ? t(statusKey) : t(statusKey, { ns: 'common' })}
        </span>
        {step ? (
          <p className="settings-access-next">
            {stepDate
              ? t(step.due ? 'access.settings.nextStepDue' : 'access.settings.nextStepOn', {
                step: t(step.key), date: stepDate,
              })
              : t(step.key)}
          </p>
        ) : null}
        {item.reviewerPrompt ? <p className="settings-access-prompt" dir="auto">{item.reviewerPrompt}</p> : null}
      </div>
      <button
        type="button"
        className="access-cta ghost"
        onClick={() => onContinue(item)}
        data-track="ui.access.settings.attention_continue"
      >
        {t(item.status === 'invited' ? 'access.settings.viewInvitation' : 'access.action.continue')}
      </button>
    </li>
  );
}

function AreaCard({ area, approvedDate }) {
  const { t, i18n } = useTranslation();
  const copy = useAreaCopy()(area.sector);
  const badge = accessBadge(area);
  const actionKey = accessActionKey(area);
  const href = safeAccessHref(area.href);
  const businesses = businessOpenRows(area);
  const approvedOn = formatDate(approvedDate, i18n.resolvedLanguage);
  return (
    <article className="access-card" data-sector={area.sector} data-status={area.status}>
      <div className="access-copy">
        <h3>{copy.title}</h3>
        {copy.body ? <p>{copy.body}</p> : null}
        {businesses.length ? (
          <p className="settings-access-next">
            {t('access.settings.ownershipHolds', { count: businesses.length })}
          </p>
        ) : approvedOn ? (
          <p className="settings-access-next">{t('access.settings.approvedOn', { date: approvedOn })}</p>
        ) : null}
        {businesses.length ? (
          <ul className="settings-access-businesses">
            {businesses.map((business) => (
              <li key={business.id}>
                <span dir="auto">{business.name}</span>
                <Link
                  className="access-cta ghost"
                  to={business.href}
                  aria-label={`${t('access.action.open')}: ${business.name}`}
                >
                  {t('access.action.open')}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="access-actions">
        {badge ? <span className={`access-badge ${badge.tone}`}>{t(badge.key)}</span> : null}
        {!businesses.length && actionKey && href ? (
          <Link className="access-cta ghost" to={href} aria-label={`${t(actionKey)}: ${copy.title}`}>
            {t(actionKey)}
          </Link>
        ) : null}
      </div>
    </article>
  );
}

function CollapsibleSection({ id, title, count, open, onToggle, children }) {
  return (
    <section className="access-section settings-access-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>
        <button
          type="button"
          className="settings-access-toggle"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={onToggle}
          data-track={`ui.access.settings.toggle_${id}`}
        >
          <span>{title}</span>
          {typeof count === 'number' ? <span className="settings-access-count">{count}</span> : null}
          <ChevronDown size={18} aria-hidden="true" className={open ? 'settings-access-chevron open' : 'settings-access-chevron'} />
        </button>
      </h2>
      {open ? <div id={`${id}-body`}>{children}</div> : null}
    </section>
  );
}

export default function SettingsAccessPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [payload, setPayload] = useState(null);
  const [areas, setAreas] = useState(null);
  const [access, setAccess] = useState(null);
  const [error, setError] = useState(false);
  // SWEEP-0800-1: the access projection feeds Almost ready. Its failure
  // used to collapse to null, so those rows vanished with no sign
  // anything was wrong. Track it separately from a full-page failure.
  const [accessError, setAccessError] = useState(false);
  // Collapsed single-open sections by default. A deep link into an
  // application (?request= / ?apply=) opens the applications section so the
  // editor is visible on arrival.
  const [openSection, setOpenSection] = useState(
    () => (params.get('request') || params.get('apply') ? 'applications' : null),
  );
  const applicationsRef = useRef(null);

  const load = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [apps, areaData, accessResult] = await Promise.all([
        api.get('/me/applications').then((res) => res.data),
        fetchAccessAreas(),
        accessAPI.getAccess(user.id)
          .then((d) => ({ access: d.access, failed: false }))
          .catch(() => ({ access: null, failed: true })),
      ]);
      setPayload(apps);
      setAreas(areaData);
      setAccess(accessResult.access);
      setAccessError(accessResult.failed);
      setError(false);
    } catch {
      setError(true);
    }
  }, [user?.id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const refresh = () => { load(); };
    window.addEventListener('focus', refresh);
    window.addEventListener(ACCESS_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener(ACCESS_CHANGED_EVENT, refresh);
    };
  }, [load]);

  const attention = useMemo(() => needsAttentionModel(payload), [payload]);
  const almostReady = useMemo(() => almostReadyModel(access), [access]);
  const approvedDates = useMemo(() => approvedDateBySector(payload?.items), [payload]);
  const approvedByCapability = useMemo(() => {
    const dates = {};
    for (const item of payload?.items || []) {
      if (item?.status === 'approved' && item.capability && item.decidedAt && !dates[item.capability]) {
        dates[item.capability] = item.decidedAt;
      }
    }
    return dates;
  }, [payload]);

  // D-2009: state drives the section, so a held area never sits under Apply.
  const grouped = groupAccessAreas(areas);
  const ready = grouped.ready;
  // In-progress areas live in Needs your attention, not in Apply.
  const apply = grouped.apply.filter((area) => area.status === 'none');
  const invited = grouped.invited;

  const toggle = (id) => setOpenSection((current) => (current === id ? null : id));

  const openApplications = useCallback(() => {
    setOpenSection('applications');
    window.requestAnimationFrame(() => {
      applicationsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const continueItem = (item) => {
    const next = new URLSearchParams(params);
    if (item.source === 'access_request') next.set('request', item.sourceId);
    else if (item.source === 'signup_resume' && item.capability) next.set('apply', item.capability);
    else if (item.href && safeAccessHref(item.href) && !item.href.startsWith('/settings/access')) {
      window.location.assign(item.href);
      return;
    }
    setParams(next, { replace: true });
    openApplications();
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-bg)] text-content">
      <Navbar />
      <main className="flex-1 px-4 py-10">
        <div className="mx-auto max-w-4xl">
          <Link to="/settings" className="mb-8 inline-flex items-center gap-2 text-sm text-muted transition hover:text-content" data-track="ui.access.settings.back">
            <ArrowLeft size={16} className="rtl:rotate-180" aria-hidden="true" /> {t('progressiveAccess.backToSettings', { ns: 'common' })}
          </Link>
          <div className="access-page settings-access-page" data-testid="settings-access-page">
            <h1>{t('access.title')}</h1>
            <IdentityRow user={user} />
            <p className="access-lead">{t('access.lead')}</p>

            {error ? (
              <div role="alert" className="access-error">
                <p>{t('access.unavailable')}</p>
                <button type="button" className="access-cta ghost" onClick={load}>{t('access.retry')}</button>
              </div>
            ) : null}

            {accessError && !error ? (
              <div role="alert" className="access-error" data-testid="settings-access-partial-error">
                <p>{t('access.settings.partialLoadError')}</p>
                <button type="button" className="access-cta ghost" onClick={load} data-track="ui.access.settings.partial_retry">{t('access.retry')}</button>
              </div>
            ) : null}

            {invited.length ? (
              <div className="access-invited">
                {invited.map((area) => (
                  <AreaCard key={area.sector} area={area} approvedDate={approvedDates[area.sector]} />
                ))}
              </div>
            ) : null}

            {payload ? (
              <section className="access-section" aria-labelledby="settings-access-attention-title">
                <h2 id="settings-access-attention-title">
                  {t('applications.group.action')}
                  <span className="settings-access-count" data-testid="settings-access-attention-count">
                    {attention.count}
                  </span>
                </h2>
                <p className="settings-access-note">
                  {t('access.settings.badgeNote', { count: attention.count })}
                </p>
                {attention.rows.length ? (
                  <ul className="settings-access-rows">
                    {attention.rows.map((item) => (
                      <AttentionRow
                        key={item.id}
                        item={item}
                        counted={attention.countedIds.has(item.id)}
                        onContinue={continueItem}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="access-empty">{t('access.settings.attentionEmpty')}</p>
                )}
              </section>
            ) : null}

            {almostReady.length ? (
              <section className="access-section" aria-labelledby="settings-access-almost-title">
                <h2 id="settings-access-almost-title">
                  {t('access.settings.almostReadyTitle')}
                  <span className="settings-access-count">{almostReady.length}</span>
                </h2>
                <p className="settings-access-note">{t('access.settings.almostReadyLead')}</p>
                <ul className="settings-access-rows">
                  {almostReady.map(({ capability, missing }) => (
                    <li key={capability} className="settings-access-row" data-capability={capability}>
                      <div className="settings-access-row-main">
                        <strong>{t(`progressiveAccess.capabilities.${capability}`, { ns: 'common' })}</strong>
                        <span className="access-badge review">{t('access.settings.almostReadyBadge')}</span>
                        {approvedByCapability[capability] ? (
                          <p className="settings-access-next">
                            {t('access.settings.approvedOn', {
                              date: formatDate(approvedByCapability[capability], i18n.resolvedLanguage),
                            })}
                          </p>
                        ) : null}
                        <ul className="settings-access-missing">
                          {missing.map((requirement) => {
                            const to = REQUIREMENT_LINKS[requirement];
                            const label = t(`progressiveAccess.activationRequirements.${requirement}`, { ns: 'common' });
                            return (
                              <li key={requirement}>
                                <span>{t('access.settings.whatNeeded', { step: label })}</span>
                                {to ? (
                                  <Link className="access-cta ghost" to={to} aria-label={`${label}: ${t(`progressiveAccess.capabilities.${capability}`, { ns: 'common' })}`}>
                                    {label}
                                  </Link>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <CollapsibleSection
              id="settings-access-ready"
              title={t('access.readyTitle')}
              count={ready.length}
              open={openSection === 'ready'}
              onToggle={() => toggle('ready')}
            >
              {ready.length ? (
                <div className="access-cards">
                  {ready.map((area) => (
                    <AreaCard key={area.sector} area={area} approvedDate={approvedDates[area.sector]} />
                  ))}
                </div>
              ) : <p className="access-empty">{t('access.emptyReady')}</p>}
            </CollapsibleSection>

            <CollapsibleSection
              id="settings-access-apply"
              title={t('access.applyTitle')}
              count={apply.length}
              open={openSection === 'apply'}
              onToggle={() => toggle('apply')}
            >
              {apply.length ? (
                <div className="access-cards">
                  {apply.map((area) => (
                    <AreaCard key={area.sector} area={area} approvedDate={approvedDates[area.sector]} />
                  ))}
                </div>
              ) : <p className="access-empty">{t('access.emptyApply')}</p>}
            </CollapsibleSection>

            <div ref={applicationsRef}>
              <CollapsibleSection
                id="settings-access-applications"
                title={t('nav.myApplications')}
                open={openSection === 'applications'}
                onToggle={() => toggle('applications')}
              >
                <ApplicationsPage embedded />
              </CollapsibleSection>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
