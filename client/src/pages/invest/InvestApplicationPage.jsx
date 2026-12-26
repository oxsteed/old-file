// OxSteed Invest participation application ("Request investor access").
//
// The five sections are kept distinct by design:
//   1. Identity and organization authority (reviewer findings, read-only here)
//   2. Participation eligibility (the applicant's own attestations)
//   3. Opportunity-specific requirements
//   4. Confidential-document access
//   5. Agreement acceptance (its own endpoint, separate from the rest)
//
// Drafts can be saved and resumed. Applying changes nothing else about the
// account: it sets no global gate and never blocks hiring help, ordering
// food, messaging, or any other ordinary customer activity.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import EmptyState from '../../components/EmptyState';
import { SearchX } from 'lucide-react';
import {
  listOpportunities, getOpportunity, listApplications, createApplication,
  updateApplication, submitApplication, withdrawApplication, acceptAgreement,
  listDocuments, listAgreementVersions, newIdempotencyKey,
} from '../../api/invest';
import { investAccessFromProjection } from '../../utils/invest';
import { applicationStatusLabel, documentVisibilityLabel, InvestPageScope, useInvestLifecycle, investList, investRecord, projectionPending, formatInvestCents, InvestError, InvestLoading, InvestNotice, InvestSection, InvestField, formatInvestDate, investButtonClassName, investInputClassName, investSecondaryButtonClassName } from './InvestShared';

const EMPTY_ELIGIBILITY = {
  usResident: false,
  adult: false,
  actingAs: 'self',
  organizationName: '',
  creditOnlyAck: false,
  riskAck: false,
  opportunityRequirementsAck: false,
};

function CheckRow({ id, checked, onChange, label, disabled }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm text-fg-gray-strong">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} className="mt-0.5 h-4 w-4 accent-orange-500" />
      <span>{label}</span>
    </label>
  );
}

export default function InvestApplicationPage() {
  return <InvestPageScope Content={InvestApplicationPageContent} />;
}
function InvestApplicationPageContent() {
  const life = useInvestLifecycle();
  const { user } = useAuth();
  const { t } = useTranslation();
  const projection = useAccessProjection(user);
  const access = investAccessFromProjection(projection);
  const [searchParams] = useSearchParams();
  const opportunityId = searchParams.get('opportunityId');

  const [chooser, setChooser] = useState(null);
  const [opportunity, setOpportunity] = useState(null);
  const [application, setApplication] = useState(null);
  const [eligibility, setEligibility] = useState(EMPTY_ELIGIBILITY);
  const [documents, setDocuments] = useState([]);
  const [agreementVersions, setAgreementVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [documentsError, setDocumentsError] = useState(false);
  const [agreementError, setAgreementError] = useState(false);
  const [agreementSeen, setAgreementSeen] = useState(false);
  const createKey = useRef(null);
  const latestAccess = useRef(access); latestAccess.current = access;

  const load = useCallback(async () => {
    const token = life.readStart();
    setLoading(true); setError(null); setOpportunity(null); setChooser(null); setApplication(null);
    setEligibility(EMPTY_ELIGIBILITY); setDocuments([]); setAgreementVersions([]); setAgreementSeen(false); setDocumentsError(false); setAgreementError(false);
    const current = () => life.readCurrent(token);
    try {
      if (!opportunityId) {
        const data = await listOpportunities('publication_date');
        if (current()) setChooser(investList(data?.opportunities));
        return;
      }
      const data = await getOpportunity(opportunityId);
      if (!current()) return;
      setOpportunity(investRecord(data?.opportunity, opportunityId));
      const apps = await listApplications();
      if (!current()) return;
      const mine = investList(apps?.applications).find(a => String(a.opportunityId) === String(opportunityId));
      setApplication(mine || null);
      setEligibility({ ...EMPTY_ELIGIBILITY, ...(mine?.eligibility || {}) });
      try {
        const docs = await listDocuments(opportunityId);
        if (current()) setDocuments(investList(docs?.documents));
      } catch { if (current()) setDocumentsError(true); }
      if (mine) {
        try {
          const versions = await listAgreementVersions(opportunityId);
          if (current()) setAgreementVersions(investList(versions?.agreementVersions).filter(v => String(v.opportunityId) === String(opportunityId)));
        } catch { if (current()) setAgreementError(true); }
      }
    } catch (e) {
      if (current()) setError(e?.response?.data?.error || e.message || t('invest.application.error.loadFailed'));
    } finally { if (current()) setLoading(false); }
  }, [opportunityId, t, life]);
  useEffect(() => {
    if (access.investEnabled) load();
    else if (!projectionPending(projection)) setLoading(false);
    return () => life.invalidate();
  }, [load, access.investEnabled, projection, life]);

  const editable = application && ['draft', 'needs_information'].includes(application.status);
  const currentVersion = agreementVersions.find(v => String(v.id) === String(opportunity?.currentAgreementVersionId)) || null;
  const agreementAccepted = Boolean(application?.agreementAcceptedAt && currentVersion && String(application.agreementVersionId) === String(currentVersion.id));
  // The current legacy endpoint returns only metadata/hash. Without actual
  // controlling text and an exact version binding, acceptance is unavailable.
  const reviewableVersion = currentVersion && typeof currentVersion.body === 'string' && currentVersion.body.trim() && currentVersion.contentHash && currentVersion.acceptanceVersionBound === true;
  const validScope = () => latestAccess.current.investEnabled && !loading && !!opportunity && String(opportunity.id) === String(opportunityId);
  const action = async (fn, fallback) => {
    if (!validScope()) return;
    const token = life.actionStart(); if (!token) return;
    setSaving(true); setNotice(null); setActionError(null);
    const current = () => life.actionCurrent(token) && latestAccess.current.investEnabled;
    try { await fn(current); }
    catch (e) { if (current()) setActionError(e?.response?.data?.error || e.message || t(fallback)); }
    finally { life.actionFinish(token); if (life.alive()) setSaving(false); }
  };

  const saveDraft = () => action(async current => {
    if (application && !editable) return;
    let app = application;
    if (!app) {
      if (opportunity.status !== 'published') return;
      if (!createKey.current) createKey.current = newIdempotencyKey();
      const created = await createApplication(opportunityId, opportunity.currentAgreementVersionId || undefined, createKey.current);
      if (!current()) return;
      app = investRecord(created?.application);
      if (String(app.opportunityId) !== String(opportunityId) || String(app.userId) !== String(user.id)) throw new Error('Application scope mismatch');
      setApplication(app);
    }
    const updated = await updateApplication(app.id, eligibility);
    if (!current()) return;
    const next = investRecord(updated?.application, app.id);
    if (String(next.opportunityId) !== String(opportunityId)) throw new Error('Application scope mismatch');
    setApplication(next); setEligibility({ ...EMPTY_ELIGIBILITY, ...(next.eligibility || {}) });
    setNotice(t('invest.application.draftSaved'));
    // A newly created application is now a related investor; read the
    // access-filtered agreement metadata and applicant documents.
    try {
      const versions = await listAgreementVersions(opportunityId);
      if (current()) { setAgreementVersions(investList(versions?.agreementVersions).filter(v => String(v.opportunityId) === String(opportunityId))); setAgreementError(false); }
    } catch { if (current()) setAgreementError(true); }
    try {
      const docs = await listDocuments(opportunityId);
      if (current()) { setDocuments(investList(docs?.documents)); setDocumentsError(false); }
    } catch { if (current()) setDocumentsError(true); }
  }, 'invest.application.error.saveFailed');

  const dirty = !!application && JSON.stringify({ ...EMPTY_ELIGIBILITY, ...(application.eligibility || {}) }) !== JSON.stringify(eligibility);
  const submit = () => action(async current => {
    if (!editable || dirty) { setActionError(t('invest.application.error.saveFirst')); return; }
    const updated = await submitApplication(application.id);
    if (!current()) return;
    const next = investRecord(updated?.application, application.id);
    if (next.status !== 'submitted') throw new Error('Application was not submitted');
    setApplication(next); setNotice(t('invest.application.submitted'));
  }, 'invest.application.error.submitFailed');

  const withdraw = () => action(async current => {
    if (!application || !['draft','submitted','under_review','needs_information','approved'].includes(application.status)) return;
    const updated = await withdrawApplication(application.id);
    if (!current()) return;
    const next = investRecord(updated?.application, application.id);
    if (next.status !== 'withdrawn') throw new Error('Application was not withdrawn');
    setApplication(next); setNotice(t('invest.application.withdrawn'));
  }, 'invest.application.error.withdrawFailed');

  const accept = () => action(async current => {
    if (!application || !reviewableVersion || !agreementSeen || !['draft','submitted','under_review','needs_information'].includes(application.status)) return;
    // Recheck the exact version before sending a version-bound acceptance.
    const latest = await getOpportunity(opportunityId);
    if (!current()) return;
    if (String(latest?.opportunity?.currentAgreementVersionId) !== String(currentVersion.id)) { setAgreementSeen(false); setActionError(t('invest.common.agreementUnavailable')); return; }
    const updated = await acceptAgreement(application.id, currentVersion.id);
    if (!current()) return;
    const next = investRecord(updated?.application, application.id);
    if (!next.agreementAcceptedAt || String(next.agreementVersionId) !== String(currentVersion.id)) throw new Error('Agreement acceptance version mismatch');
    setApplication(next); setNotice(t('invest.application.agreementAccepted'));
  }, 'invest.application.error.acceptFailed');

  return (
    <PageShell>
      <div className="invest-experience mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-fg-white">{t('invest.application.title')}</h1>
        <p className="mt-2 text-sm text-fg-gray-muted leading-relaxed">{t('invest.application.intro')}</p>
        <div className="mt-4">
          <InvestNotice>{t('invest.application.noBlockNotice')}</InvestNotice>
        </div>

        {(loading || projectionPending(projection)) ? <InvestLoading label={t('invest.common.loading')} /> : null}
        {!projectionPending(projection) && !access.investEnabled ? (
          <div className="mt-6">
            <InvestNotice tone="warn">{t('invest.common.notAvailable')}</InvestNotice>
          </div>
        ) : null}
        {error ? <div className="mt-6"><InvestError message={error} retryLabel={t('invest.common.retry')} onRetry={load} /></div> : null}
        {actionError && <div className="mt-4"><InvestError message={actionError} /></div>}
        {notice ? <div className="mt-6"><InvestNotice tone="ok">{notice}</InvestNotice></div> : null}

        {!loading && !error && access.investEnabled && !opportunityId ? (
          <div className="mt-6 flex flex-col gap-4">
            <h2 className="text-base font-semibold text-fg-white">{t('invest.application.choose.title')}</h2>
            {!chooser || chooser.length === 0 ? (
              <EmptyState icon={SearchX} title={t('invest.directory.empty.title')} copy={t('invest.directory.empty.copy')} />
            ) : (
              <ul className="flex flex-col gap-3">
                {chooser.map((opp) => (
                  <li key={opp.id} className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-4">
                    <Link to={`/invest/apply?opportunityId=${opp.id}`} className="text-base font-semibold text-fg-white hover:text-fg-orange">
                      {opp.title}
                    </Link>
                    <p className="mt-1 text-sm text-fg-gray-muted">
                      {opp.entityName || t('invest.directory.entityUnknown')}
                      {opp.entityLocation ? ` - ${opp.entityLocation}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {!loading && !error && access.investEnabled && opportunityId && opportunity ? (
          <div className="mt-6 flex flex-col gap-6">
            <div>
              <Link to={`/invest/opportunities/${opportunity.id}`} className="text-sm text-fg-orange-muted hover:text-fg-orange">
                {opportunity.title}
              </Link>
              {application ? (
                <p className="mt-2 text-sm text-fg-gray">
                  {t('invest.application.currentStatus', { status: applicationStatusLabel(application.status, t) })}
                </p>
              ) : (
                <p className="mt-2 text-sm text-fg-gray">{t('invest.application.noApplicationYet')}</p>
              )}
              {application?.reviewNote ? (
                <p className="mt-2 text-sm text-fg-amber-strong leading-relaxed">{application.reviewNote}</p>
              ) : null}
            </div>

            <InvestSection title={t('invest.application.sections.identity.title')} hint={t('invest.application.sections.identity.hint')}>
              <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-fg-gray-muted">{t('invest.application.sections.identity.identityVerified')}</dt>
                  <dd className="mt-1 font-semibold text-fg-white">
                    {application?.identityVerified ? t('invest.common.yes') : t('invest.common.notYet')}
                  </dd>
                </div>
                <div>
                  <dt className="text-fg-gray-muted">{t('invest.application.sections.identity.authorityVerified')}</dt>
                  <dd className="mt-1 font-semibold text-fg-white">
                    {application?.authorityVerified ? t('invest.common.yes') : t('invest.common.notYet')}
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-fg-gray-muted leading-relaxed">{t('invest.application.sections.identity.note')}</p>
            </InvestSection>

            <InvestSection title={t('invest.application.sections.eligibility.title')} hint={t('invest.application.sections.eligibility.hint')}>
              <CheckRow
                id="invest-elig-us"
                checked={!!eligibility.usResident}
                onChange={(v) => setEligibility((c) => ({ ...c, usResident: v }))}
                label={t('invest.application.sections.eligibility.usResident')}
                disabled={saving || (!editable && !!application)}
              />
              <CheckRow
                id="invest-elig-adult"
                checked={!!eligibility.adult}
                onChange={(v) => setEligibility((c) => ({ ...c, adult: v }))}
                label={t('invest.application.sections.eligibility.adult')}
                disabled={saving || (!editable && !!application)}
              />
              <InvestField label={t('invest.application.sections.eligibility.actingAs')}>
                <select
                  value={eligibility.actingAs || 'self'}
                  onChange={(e) => setEligibility((c) => ({ ...c, actingAs: e.target.value }))}
                  disabled={saving || (!editable && !!application)}
                  className={investInputClassName}
                >
                  <option value="self">{t('invest.application.sections.eligibility.actingAsSelf')}</option>
                  <option value="organization">{t('invest.application.sections.eligibility.actingAsOrganization')}</option>
                </select>
              </InvestField>
              {eligibility.actingAs === 'organization' ? (
                <InvestField label={t('invest.application.sections.eligibility.organizationName')}>
                  <input
                    type="text"
                    value={eligibility.organizationName || ''}
                    onChange={(e) => setEligibility((c) => ({ ...c, organizationName: e.target.value }))}
                    disabled={saving || (!editable && !!application)}
                    className={investInputClassName}
                  />
                </InvestField>
              ) : null}
              <CheckRow
                id="invest-elig-credit"
                checked={!!eligibility.creditOnlyAck}
                onChange={(v) => setEligibility((c) => ({ ...c, creditOnlyAck: v }))}
                label={t('invest.application.sections.eligibility.creditOnlyAck')}
                disabled={saving || (!editable && !!application)}
              />
              <CheckRow
                id="invest-elig-risk"
                checked={!!eligibility.riskAck}
                onChange={(v) => setEligibility((c) => ({ ...c, riskAck: v }))}
                label={t('invest.application.sections.eligibility.riskAck')}
                disabled={saving || (!editable && !!application)}
              />
            </InvestSection>

            <InvestSection title={t('invest.application.sections.requirements.title')} hint={t('invest.application.sections.requirements.hint')}>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-fg-gray-muted">{t('invest.directory.card.minimum')}</dt>
                  <dd className="mt-1 font-semibold text-fg-white">{formatInvestCents(opportunity.minimumCents, 'USD')}</dd>
                </div>
                <div>
                  <dt className="text-fg-gray-muted">{t('invest.directory.card.target')}</dt>
                  <dd className="mt-1 font-semibold text-fg-white">{formatInvestCents(opportunity.targetCents, 'USD')}</dd>
                </div>
                <div>
                  <dt className="text-fg-gray-muted">{t('invest.directory.card.deadline')}</dt>
                  <dd className="mt-1 font-semibold text-fg-white">{formatInvestDate(opportunity.deadlineAt) || t('invest.common.notSet')}</dd>
                </div>
                <div>
                  <dt className="text-fg-gray-muted">{t('invest.directory.card.structure')}</dt>
                  <dd className="mt-1 font-semibold text-fg-white">{t('invest.common.structure.revenueShare')}</dd>
                </div>
              </dl>
              <CheckRow
                id="invest-elig-opp"
                checked={!!eligibility.opportunityRequirementsAck}
                onChange={(v) => setEligibility((c) => ({ ...c, opportunityRequirementsAck: v }))}
                label={t('invest.application.sections.requirements.ack')}
                disabled={saving || (!editable && !!application)}
              />
            </InvestSection>

            <InvestSection title={t('invest.application.sections.documents.title')} hint={t('invest.application.sections.documents.hint')}>
              {documentsError ? <InvestError message={t('invest.common.sectionLoadFailed')} retryLabel={t('invest.common.retry')} onRetry={load} /> : documents.length === 0 ? (
                <p className="text-sm text-fg-gray-muted">{t('invest.detail.documents.empty.copy')}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {documents.map((doc) => (
                    <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-gray-800 bg-surf-gray-800/50 px-4 py-3">
                      <span className="text-sm font-medium text-fg-white">{doc.title}</span>
                      <span className="text-xs text-fg-gray-muted">{documentVisibilityLabel(doc.visibility, t)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </InvestSection>

            <InvestSection title={t('invest.application.sections.agreement.title')} hint={t('invest.application.sections.agreement.hint')}>
              {agreementError ? <InvestError message={t('invest.common.sectionLoadFailed')} retryLabel={t('invest.common.retry')} onRetry={load} /> : currentVersion ? (
                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.application.sections.agreement.version')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{currentVersion.versionNumber}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-fg-gray-muted">{t('invest.application.sections.agreement.hash')}</dt>
                    <dd className="mt-1 break-all font-mono text-xs text-fg-gray">{currentVersion.contentHash}</dd>
                  </div>
                </dl>
              ) : (
                <p className="text-sm text-fg-gray-muted">{t('invest.application.sections.agreement.none')}</p>
              )}
              <p className="text-sm text-fg-gray-muted leading-relaxed">
                {agreementAccepted
                  ? t('invest.application.sections.agreement.acceptedAt', { date: formatInvestDate(application.agreementAcceptedAt) || application.agreementAcceptedAt })
                  : t('invest.application.sections.agreement.notAccepted')}
              </p>
              {application?.status === 'approved' && !agreementAccepted && <InvestNotice tone="warn">{t('invest.common.agreementReapply')}</InvestNotice>}
              {reviewableVersion ? <><pre className="whitespace-pre-wrap text-sm">{currentVersion.body}</pre><CheckRow id="invest-agreement-seen" checked={agreementSeen} onChange={setAgreementSeen} label={t('invest.common.agreementRead')} disabled={saving} /></> : !agreementAccepted && <InvestNotice tone="warn">{t('invest.common.agreementUnavailable')}</InvestNotice>}
              {application && !agreementAccepted && ['draft','submitted','under_review','needs_information'].includes(application.status) ? (
                <div>
                  <button type="button" onClick={accept} disabled={saving || !reviewableVersion || !agreementSeen} className={investButtonClassName}>
                    {t('invest.application.sections.agreement.acceptButton')}
                  </button>
                </div>
              ) : null}
            </InvestSection>

            <div className="flex flex-wrap gap-3">
              {application && ['withdrawn','declined'].includes(application.status) && opportunity.status === 'published' ? <button type="button" disabled={saving} className={investButtonClassName} onClick={() => { createKey.current = null; setApplication(null); setEligibility(EMPTY_ELIGIBILITY); setAgreementSeen(false); setNotice(null); setActionError(null); }}>{t('invest.application.reapply')}</button> : null}
              <button type="button" onClick={saveDraft} disabled={saving || (!!application && !editable) || (!application && opportunity.status !== 'published')} className={investButtonClassName}>
                {t('invest.application.saveDraft')}
              </button>
              {editable ? (
                <button type="button" onClick={submit} disabled={saving || dirty} className={investSecondaryButtonClassName}>
                  {t('invest.application.submit')}
                </button>
              ) : null}
              {application && ['draft','submitted','under_review','needs_information','approved'].includes(application.status) ? (
                <button type="button" onClick={withdraw} disabled={saving} className={investSecondaryButtonClassName}>
                  {t('invest.application.withdraw')}
                </button>
              ) : null}
              <Link to="/invest/my-investments" className={investSecondaryButtonClassName}>
                {t('invest.directory.myInvestments')}
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
