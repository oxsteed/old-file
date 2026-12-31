import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getCareerEeo, saveCareerEeo, withdrawCareerApplication } from '../../../api/careers';
import { ACTIVE_STAGES, eeoPayload, formatDate, formatWhen } from '../../../features/careers/careersModel';
import { ActionButton, ErrorNotice, Loading, LoadError, Notice, StageChip, useLoad } from '../ui';
import EeoForm from '../EeoForm';
import OfferCard from './OfferCard';
import OnboardingStatus from './OnboardingStatus';
import DashboardEmptyState from './DashboardEmptyState';
import CandidateInterviews from '../marketplace/CandidateInterviews';
import MessageThread from '../marketplace/MessageThread';

function EeoSection({ application }) {
  const { t } = useTranslation();
  const status = useLoad(() => getCareerEeo(application.id), [application.id]);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState({});
  const [error, setError] = useState(null);
  if (status.error) return <LoadError error={status.error} onRetry={status.reload} />;
  if (!status.data?.offered) return null;
  if (status.data.submitted && !open) {
    return <p className="ox-careers-subtle">{t('careers.eeo.submitted')}</p>;
  }
  if (!open) {
    return <button type="button" className="ox-careers-btn" onClick={() => setOpen(true)} data-track="ui.deeb3cde69.1">{t('careers.eeo.add')}</button>;
  }
  return (
    <div>
      <EeoForm value={value} onChange={setValue} idPrefix={`eeo-${application.id}`} />
      <ErrorNotice error={error} />
      <div className="ox-careers-actions">
        <ActionButton
          primary
          disabled={!eeoPayload(value)}
          onClick={async () => {
            setError(null);
            try { await saveCareerEeo(application.id, eeoPayload(value)); setOpen(false); status.reload(); } catch (err) { setError(err); }
          }}
        >
          {t('careers.eeo.save')}
        </ActionButton>
        <button type="button" className="ox-careers-btn" onClick={() => setOpen(false)} data-track="ui.deeb3cde69.2">{t('careers.common.cancel')}</button>
      </div>
    </div>
  );
}

function ApplicationCard({ app, onChanged, open, onToggle, trackerRow, tracker }) {
  const { t, i18n } = useTranslation();
  const [error, setError] = useState(null);
  const active = ACTIVE_STAGES.includes(app.stage);
  // The paged applications read is authoritative even when the older
  // application's compact tracker entry is outside its 200-row summary.
  const interviewRow=trackerRow||{id:app.id,next_interview:(app.interviews||[])
    .filter(i=>i.status==='scheduled'&&new Date(i.scheduled_at).getTime()>Date.now()-7200000)
    .sort((a,b)=>new Date(a.scheduled_at)-new Date(b.scheduled_at))[0]||null};
  return (
    <article className="ox-careers-panel">
      <div className="ox-careers-row">
        <div>
          <p className="ox-careers-kicker">{app.employer_name}</p>
          <h2 className="ox-careers-card-title"><Link to={`/careers/${app.opening_id}`}>{app.title}</Link></h2>
        </div>
        <StageChip stage={app.stage} />
      </div>
      <p className="ox-careers-subtle">{t('careers.applied', { date: formatDate(app.created_at, i18n.language) })}{app.is_guest ? ` · ${t('careers.guestApplication')}` : ''}</p>
      {app.stage === 'rejected' && app.rejection_reason_code ? (
        <Notice>
          {t('careers.rejectionShown', { reason: t(`careers.rejection.${app.rejection_reason_code}`) })}
          {app.rejection_requirement ? ` ${t('careers.rejectionRequirement', { requirement: app.rejection_requirement })}` : ''}
          {app.rejection_fact_type ? ` ${t('careers.rejectionFact', { fact: t(`careers.facts.${app.rejection_fact_type}`) })}` : ''}
        </Notice>
      ) : null}
      {(app.interviews || []).filter((i) => i.status !== 'cancelled').map((i) => (
        <div key={i.id} className="ox-careers-app">
          <p><strong>{t('careers.interview.heading', { mode: t(`careers.interview.mode.${i.mode}`) })}</strong></p>
          <p>{formatWhen(i.scheduled_at, i.timezone || app.timezone, i18n.language)} · {t('careers.interview.minutes', { count: i.duration_minutes || 30 })}</p>
          {i.location ? <p>{i.location}</p> : null}
        </div>
      ))}
      {(app.offers || []).map((offer) => (
        <OfferCard key={offer.id} offer={offer} timezone={app.timezone} onDecided={onChanged} />
      ))}
      {app.onboarding_run_id ? <OnboardingStatus runId={app.onboarding_run_id} /> : null}
      {/* Slice E (D-1729, D-1730): the tracker tab's per-application messages
          and interview proposals live here now, so the tracker tab could go.
          Counts come from the tracker row when it has loaded; the buttons
          still work without it. */}
      <div className="ox-careers-actions">
        <button type="button" className="ox-careers-btn" aria-expanded={open === `${app.id}:messages`} onClick={() => onToggle(`${app.id}:messages`)} data-track="ui.deeb3cde69.3">
          {t('careers.mk.messages.open')}{trackerRow?.unread_messages ? ` (${trackerRow.unread_messages})` : ''}
        </button>
        <button type="button" className="ox-careers-btn" aria-expanded={open === `${app.id}:interviews`} onClick={() => onToggle(`${app.id}:interviews`)} data-track="ui.deeb3cde69.4">
          {t('careers.mk.interviews.title')}{trackerRow?.open_proposals ? ` (${trackerRow.open_proposals})` : ''}
        </button>
      </div>
      {open === `${app.id}:messages` ? <MessageThread applicationId={app.id} side="candidate" /> : null}
      {open === `${app.id}:interviews` ? <CandidateInterviews application={interviewRow} onChanged={onChanged} /> : null}
      {app.timeline?.length ? (
        <details className="ox-careers-section">
          <summary>{t('careers.timeline')}</summary>
          <ul className="ox-careers-steps">
            {app.timeline.map((e, idx) => (
              <li key={`${e.to_stage}-${idx}`}><span>{t(`careers.stage.${e.to_stage}`)}</span><span className="ox-careers-subtle">{formatDate(e.created_at, i18n.language)}</span></li>
            ))}
          </ul>
        </details>
      ) : null}
      {active && !app.is_guest ? <EeoSection application={app} /> : null}
      <ErrorNotice error={error} />
      {active ? (
        <div className="ox-careers-actions">
          <ActionButton
            danger
            confirm={t('careers.withdrawConfirm')}
            onClick={async () => {
              setError(null);
              try { await withdrawCareerApplication(app.id); onChanged?.(); } catch (err) { setError(err); }
            }}
          >
            {t('careers.withdraw')}
          </ActionButton>
        </div>
      ) : null}
    </article>
  );
}

export default function ApplicationsTab({ onCompleteProfile, apps, tracker }) {
  const { t } = useTranslation();
  const { data, loading, error, reload } = apps;
  const refresh = () => { reload(); tracker.reload(); };
  const [searchParams] = useSearchParams();
  // Slice E (D-1730): interview reminders and employer-message notifications
  // deep-link here with ?application=<id>; expand that application's
  // interviews on mount, or its messages when section=messages.
  const [open, setOpen] = useState(() => {
    const appId = searchParams.get('application');
    if (!appId) return null;
    return `${appId}:${searchParams.get('section') === 'messages' ? 'messages' : 'interviews'}`;
  });
  const deepId=searchParams.get('application'),deepSection=searchParams.get('section');
  useEffect(() => { if (deepId) setOpen(`${deepId}:${deepSection === 'messages' ? 'messages' : 'interviews'}`); }, [deepId,deepSection]);
  const toggle = (key) => setOpen((cur) => (cur === key ? null : key));
  const trackerById = new Map((tracker.data?.applied || []).map((a) => [String(a.id), a]));
  if (loading && !data) return <Loading />;
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data?.length) {
    return (
      <DashboardEmptyState title={t('careers.my.empty.noApplicationsTitle')} body={t('careers.my.empty.noApplicationsBody')}>
        <button type="button" className="ox-careers-btn" onClick={onCompleteProfile} data-track="ui.deeb3cde69.5">{t('careers.my.empty.completeProfile')}</button>
      </DashboardEmptyState>
    );
  }
  return <div className="ox-careers-grid"><LoadError error={tracker.error} onRetry={tracker.reload} />{data.map((app) => <ApplicationCard key={app.id} app={app} onChanged={refresh} open={open} onToggle={toggle} tracker={tracker} trackerRow={trackerById.get(String(app.id))} />)}</div>;
}
