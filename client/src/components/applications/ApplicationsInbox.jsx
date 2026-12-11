import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { LAUNCH_VISIBILITY } from '../../utils/launchScope';
import '../../styles/ApplicationsInbox.css';

const FILTERS = ['all', 'action', 'in_review', 'approved', 'closed'];
const GROUPS = [
  { id: 'action', labelKey: 'applications.group.action' },
  { id: 'in_review', labelKey: 'applications.group.inReview' },
  { id: 'approved', labelKey: 'applications.group.ready' },
  { id: 'closed', labelKey: 'applications.group.closed' },
];

function formatWhen(value, language) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(language || undefined, { dateStyle: 'medium' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function statusLabel(t, item) {
  if (item.sourceStatus === 'suspended') {
    return t('progressiveAccess.resumes.creditStatus.suspended', { ns: 'common', defaultValue: 'Suspended' });
  }
  if (item.status === 'invited') return t('applications.status.invited');
  return t(`progressiveAccess.status.${item.status}`, { ns: 'common', defaultValue: item.status });
}

function itemTitle(t, item) {
  if (item.title) return item.title;
  if (item.titleKey) {
    const label = t(item.titleKey, { defaultValue: '' });
    if (label) return label;
  }
  if (item.capability) {
    const label = t(`progressiveAccess.capabilities.${item.capability}`, { ns: 'common', defaultValue: '' });
    if (label) return label;
  }
  return t('nav.myApplications');
}

// G1-D10: a revoked grant's public reason, when the server surfaced one.
// Grant-specific codes translate under progressiveAccess.grantReasons,
// request-decision codes under progressiveAccess.reasons; an unknown
// code renders nothing (the server already filters internal codes to
// null, this is the second fail-closed layer).
// G17-A4: a templated reviewer question renders from its key in the
// applicant's language; the stored text is the fallback.
function reviewerPromptText(t, item) {
  if (!item.reviewerPrompt) return '';
  if (item.reviewerPromptTemplateKey) {
    return t(`progressiveAccess.questionTemplates.${item.reviewerPromptTemplateKey}.body`, { ns: 'common', defaultValue: item.reviewerPrompt });
  }
  return item.reviewerPrompt;
}

function grantReasonText(t, item) {
  if (item.source !== 'access_grant' || !item.publicReasonCode) return '';
  const grantText = t(`progressiveAccess.grantReasons.${item.publicReasonCode}`, { ns: 'common', defaultValue: '' });
  if (grantText) return grantText;
  return t(`progressiveAccess.reasons.${item.publicReasonCode}`, { ns: 'common', defaultValue: '' });
}

export default function ApplicationsInbox({
  refreshKey = 0,
  accountId = null,
  onContinue,
  onDetails,
  onAccept,
  onDecline,
  onApplyAgain,
  detailItem = null,
  onCloseDetail,
  hideHeader = false,
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const [filter, setFilter] = useState('all');
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [localDetail, setLocalDetail] = useState(null);
  const returnFocusRef = useRef(null);
  const selected = detailItem || localDetail;

  const load = () => {
    setLoading(true);
    setError(false);
    api.get('/me/applications')
      .then((res) => {
        setPayload(res.data || { items: [], counts: {}, badgeCount: 0 });
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [refreshKey]);

  const items = payload?.items || [];
  const counts = payload?.counts || {};
  const visible = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((item) => item.group === filter);
  }, [items, filter]);

  const openDetail = (item) => {
    returnFocusRef.current = document.activeElement;
    setLocalDetail(item);
    onDetails?.(item);
  };
  const closeDetail = () => {
    const trigger = returnFocusRef.current;
    returnFocusRef.current = null;
    setLocalDetail(null);
    onCloseDetail?.();
    // A modal drawer gives focus back to the row that opened it.
    if (trigger && document.contains(trigger)) trigger.focus();
  };

  const groups = filter === 'all'
    ? GROUPS.map((group) => ({ ...group, rows: visible.filter((item) => item.group === group.id) })).filter((group) => group.rows.length)
    : [{ id: filter, labelKey: GROUPS.find((g) => g.id === filter)?.labelKey || 'applications.filter.all', rows: visible }];

  return (
    <div className="ox-apps">
      {!hideHeader && (
        <header className="ox-apps-head">
          <h1>{t('nav.myApplications')}</h1>
          <p>{t('applications.lead')}</p>
        </header>
      )}

      <div className="ox-apps-filters" role="tablist" aria-label={t('nav.myApplications')}>
        {FILTERS.map((id) => {
          const count = id === 'all' ? (counts.all ?? items.length) : (counts[id] ?? 0);
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`ox-apps-filter${filter === id ? ' is-active' : ''}`}
              onClick={() => setFilter(id)}
            >
              {t(`applications.filter.${id === 'in_review' ? 'inReview' : id}`)}
              <span className="ox-apps-filter-count">{count}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <p className="ox-apps-state" role="status">{t('progressiveAccess.loading', { ns: 'common' })}</p>
      ) : error ? (
        <div className="ox-apps-state" role="alert">
          <p>{t('applications.loadError')}</p>
          <button type="button" className="ox-apps-btn" onClick={load}>{t('progressiveAccess.actions.retry', { ns: 'common' })}</button>
        </div>
      ) : items.length === 0 ? (
        <div className="ox-apps-empty">
          <h2>{t('applications.emptyTitle')}</h2>
          <p>{t('applications.emptyLead')}</p>
          <Link to="/access" className="ox-apps-btn ox-apps-btn--primary">{t('applications.emptyCta')}</Link>
        </div>
      ) : visible.length === 0 ? (
        <p className="ox-apps-state">{t('applications.emptyFilter')}</p>
      ) : (
        <div className="ox-apps-groups">
          {payload?.partial && <p className="ox-apps-partial" role="status">{t('applications.partialError')}</p>}
          {groups.map((group) => (
            <section key={group.id} className="ox-apps-group" aria-labelledby={`apps-group-${group.id}`}>
              <h2 id={`apps-group-${group.id}`}>{t(group.labelKey)}</h2>
              <ul>
                {group.rows.map((item) => (
                  <ApplicationRow
                    key={item.id}
                    item={item}
                    t={t}
                    language={language}
                    accountId={accountId}
                    onContinue={onContinue}
                    onDetails={() => openDetail(item)}
                    onAccept={onAccept}
                    onDecline={onDecline}
                    onApplyAgain={onApplyAgain}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {selected && (
        <DetailDrawer item={selected} t={t} language={language} onClose={closeDetail} onContinue={onContinue} />
      )}
    </div>
  );
}

function ApplicationRow({ item, t, language, accountId, onContinue, onDetails, onAccept, onDecline, onApplyAgain }) {
  const title = itemTitle(t, item);
  const grantReason = grantReasonText(t, item);
  const showNeeded = item.needsAction && (item.status === 'draft' || item.status === 'needs_information' || item.status === 'invited');
  const reapplyBlocked = item.status === 'declined' && item.reapplyAfter && new Date(item.reapplyAfter).getTime() > Date.now();
  // A new-business owner application can start the linked Business Launch
  // intake from the row; once started, the intake keeps its own status.
  const canStartBusinessLaunch = item.source === 'access_request'
    && item.capability === 'business.own'
    && ['draft', 'submitted', 'in_review', 'needs_information'].includes(item.status)
    && !item.businessLaunch
    && item.subjectType === 'business_proposal'
    && LAUNCH_VISIBILITY.consulting
    && accountId != null;
  return (
    <li className="ox-apps-row">
      <div className="ox-apps-row-main">
        <div className="ox-apps-row-title">
          <strong>{title}</strong>
          <span className={`ox-apps-badge ox-apps-badge--${item.status}`}>{statusLabel(t, item)}</span>
        </div>
        {showNeeded && (
          <p className="ox-apps-needed">
            <span>{t('applications.whatNeeded')}</span>{' '}
            {reviewerPromptText(t, item) || (item.status === 'invited' ? t('applications.status.invited') : t('progressiveAccess.actions.continue', { ns: 'common' }))}
          </p>
        )}
        <p className="ox-apps-meta">{formatWhen(item.updatedAt || item.createdAt, language)}</p>
        {grantReason && (
          <p className="ox-apps-meta">{grantReason}</p>
        )}
        {item.businessLaunch && (
          <p className="ox-apps-meta">
            {t('businessLaunchStatus.businessLaunchRequest')} · {t(`businessLaunchStatus.status_${item.businessLaunch.status}`)}
          </p>
        )}
        {reapplyBlocked && (
          <p className="ox-apps-meta">{t('applications.reapplyAfter', { date: formatWhen(item.reapplyAfter, language) })}</p>
        )}
      </div>
      <div className="ox-apps-actions">
        {canStartBusinessLaunch && (
          <Link
            to="/consulting-intake"
            state={{ accessRequestId: item.sourceId, accessAccountId: String(accountId) }}
            className="ox-apps-btn"
            data-track="ui.access.applications.business-launch"
          >
            {t('network.businessLaunch.title')}
          </Link>
        )}
        {(item.status === 'draft') && (
          <button type="button" className="ox-apps-btn ox-apps-btn--primary" onClick={(event) => onContinue?.(item, event)}>
            {t('progressiveAccess.actions.continue', { ns: 'common' })}
          </button>
        )}
        {item.status === 'needs_information' && (
          <button type="button" className="ox-apps-btn ox-apps-btn--primary" onClick={(event) => onContinue?.(item, event)}>
            {t('applications.cta.upload')}
          </button>
        )}
        {item.status === 'invited' && (
          <>
            <button type="button" className="ox-apps-btn ox-apps-btn--primary" onClick={() => onAccept?.(item)}>
              {t('progressiveAccess.invitations.accept', { ns: 'common' })}
            </button>
            <button type="button" className="ox-apps-btn" onClick={() => onDecline?.(item)}>
              {t('progressiveAccess.invitations.decline', { ns: 'common' })}
            </button>
          </>
        )}
        {item.status === 'approved' && item.openHref && (
          <Link to={item.openHref} className="ox-apps-btn ox-apps-btn--primary">{t('applications.cta.openSector')}</Link>
        )}
        {item.status === 'declined' && item.canReapply && !reapplyBlocked && (
          <button type="button" className="ox-apps-btn ox-apps-btn--primary" onClick={() => onApplyAgain?.(item)}>
            {t('progressiveAccess.actions.applyAgain', { ns: 'common' })}
          </button>
        )}
        <button type="button" className="ox-apps-btn" onClick={onDetails}>{t('applications.cta.details')}</button>
      </div>
    </li>
  );
}

function DetailDrawer({ item, t, language, onClose, onContinue }) {
  const steps = item.timeline?.length ? item.timeline : [
    { key: 'start', at: item.createdAt },
    { key: 'submit', at: item.submittedAt },
    { key: 'review' },
    { key: item.status === 'needs_information' ? 'needs' : 'decision', at: item.decidedAt },
  ];
  return (
    <div className="ox-apps-drawer-wrap">
      <button type="button" className="ox-apps-drawer-scrim" aria-label={t('progressiveAccess.actions.close', { ns: 'common' })} onClick={onClose} />
      <aside className="ox-apps-drawer" role="dialog" aria-modal="true" aria-labelledby="ox-apps-detail-title">
        <div className="ox-apps-drawer-head">
          <h2 id="ox-apps-detail-title">{itemTitle(t, item)}</h2>
          <button type="button" className="ox-apps-btn" onClick={onClose}>{t('progressiveAccess.actions.close', { ns: 'common' })}</button>
        </div>
        <span className={`ox-apps-badge ox-apps-badge--${item.status}`}>{statusLabel(t, item)}</span>
        <ol className="ox-apps-timeline">
          {steps.map((step) => (
            <li key={step.key} className={step.current ? 'is-current' : ''}>
              <span>{t(`applications.steps.${step.key}`)}</span>
              {step.at ? <time>{formatWhen(step.at, language)}</time> : null}
            </li>
          ))}
        </ol>
        {item.status === 'needs_information' && (
          <div className="ox-apps-prompt">
            <strong>{reviewerPromptText(t, item) || t('applications.proofTitle')}</strong>
            <p>{item.reviewerPrompt ? '' : t('applications.proofBody')}</p>
            {item.responseDueAt && <p>{t('applications.responseDue', { date: formatWhen(item.responseDueAt, language) })}</p>}
            <p className="ox-apps-drop">{t('applications.noFiles')}</p>
            <button type="button" className="ox-apps-btn ox-apps-btn--primary" onClick={(event) => onContinue?.(item, event)}>
              {t('applications.cta.upload')}
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
