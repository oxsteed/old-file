// OxSteed Invest opportunity detail.
//
// Answers the eight spec questions from the API detail response, with
// provenance kept explicit (entity-provided vs checked). The verification
// badge describes only what a reviewer recorded at approval and never
// implies a guarantee. Funding totals label reserved commitments as
// pending, never as completed funding. Documents are the access-filtered
// list from the API; Q and A is visible to related investors only.
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import EmptyState from '../../components/EmptyState';
import { FileText, MessageSquare } from 'lucide-react';
import { getOpportunity, listQuestions, askQuestion, listApplications } from '../../api/invest';
import { investAccessFromProjection } from '../../utils/invest';
import { opportunityStatusLabel, documentVisibilityLabel, applicationStatusLabel, InvestPageScope, useInvestLifecycle, investList, investRecord, projectionPending, formatInvestCents, fundingProgress, InvestAnswers, InvestError, InvestLoading, InvestNotice, InvestSection, InvestVerificationNote, formatInvestDate, investButtonClassName, investInputClassName, investSecondaryButtonClassName } from './InvestShared';

export default function InvestOpportunityPage() {
  return <InvestPageScope Content={InvestOpportunityPageContent} />;
}
function InvestOpportunityPageContent() {
  const life = useInvestLifecycle();
  const { id } = useParams();
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const projection = useAccessProjection(user);
  const access = investAccessFromProjection(projection);
  const [detail, setDetail] = useState(null);
  const [questions, setQuestions] = useState(null);
  const [myApplication, setMyApplication] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [questionText, setQuestionText] = useState('');
  const [questionNotice, setQuestionNotice] = useState(null);
  const [questionError, setQuestionError] = useState(null);
  const [questionBusy, setQuestionBusy] = useState(false);
  const [applicationError, setApplicationError] = useState(false);
  const [questionsError, setQuestionsError] = useState(false);

  const load = useCallback(async () => {
    const token = life.readStart();
    setLoading(true); setError(null); setDetail(null); setQuestions(null); setMyApplication(null); setApplicationError(false); setQuestionsError(false);
    const current = () => life.readCurrent(token);
    try {
      const data = await getOpportunity(id);
      if (!current()) return;
      investRecord(data?.opportunity, id); investList(data.documents); investList(data.answers);
      setDetail(data);
      try {
        const apps = await listApplications();
        if (current()) setMyApplication(investList(apps?.applications).find(a => String(a.opportunityId) === String(id)) || null);
      } catch { if (current()) setApplicationError(true); }
      if (!current()) return;
      try {
        const q = await listQuestions(id);
        if (current()) setQuestions(investList(q?.questions));
      } catch (e) { if (current() && ![403,404].includes(e?.response?.status)) setQuestionsError(true); }
    } catch (e) { if (current()) setError(e?.response?.data?.error || e.message || t('invest.detail.error.loadFailed')); }
    finally { if (current()) setLoading(false); }
  }, [id, t, life]);
  useEffect(() => {
    if (access.investEnabled) load();
    else if (!projectionPending(projection)) setLoading(false);
    return () => life.invalidate();
  }, [load, access.investEnabled, projection, life]);

  const submitQuestion = async (event) => {
    event.preventDefault();
    if (!canAsk || loading || questionsError || !access.investEnabled) return;
    setQuestionError(null); setQuestionNotice(null);
    if (!questionText.trim()) { setQuestionError(t('invest.detail.qa.questionRequired')); return; }
    const token = life.actionStart(); if (!token) return;
    setQuestionBusy(true);
    try {
      const created = await askQuestion(id, questionText.trim());
      if (!life.actionCurrent(token)) return;
      const question = investRecord(created?.question);
      if (String(question.opportunityId) !== String(id)) throw new Error('Question scope mismatch');
      setQuestions(current => current ? [question, ...current] : [question]);
      setQuestionText(''); setQuestionNotice(t('invest.detail.qa.asked'));
    } catch (e) { if (life.actionCurrent(token)) setQuestionError(e?.response?.data?.error || e.message || t('invest.detail.qa.askFailed')); }
    finally { life.actionFinish(token); if (life.alive()) setQuestionBusy(false); }
  };

  const opportunity = detail?.opportunity || null;
  const progress = detail?.funding
    ? fundingProgress(detail.funding.targetCents, detail.funding.reservedCents, detail.funding.completedCents)
    : null;
  const verification = detail?.verification || null;
  const canAsk = !applicationError && Array.isArray(questions) && !!myApplication && ['draft', 'submitted', 'under_review', 'needs_information', 'approved'].includes(myApplication.status);

  return (
    <PageShell>
      <div className="invest-experience mx-auto max-w-5xl px-4 py-8">
        {!projectionPending(projection) && !access.investEnabled && <InvestNotice tone="warn">{t('invest.common.notAvailable')}</InvestNotice>}
        {(loading || projectionPending(projection)) ? <InvestLoading label={t('invest.common.loading')} /> : null}
        {error ? <InvestError message={error} retryLabel={t('invest.common.retry')} onRetry={load} /> : null}

        {!loading && !error && access.investEnabled && opportunity ? (
          <div className="flex flex-col gap-6">
            <div>
              <Link to="/invest" className="text-sm text-fg-orange-muted hover:text-fg-orange">
                {t('invest.detail.backToDirectory')}
              </Link>
              <h1 className="mt-2 text-2xl font-bold text-fg-white">{opportunity.title}</h1>
              <p className="mt-1 text-sm text-fg-gray">
                {opportunity.entityName || t('invest.directory.entityUnknown')}
                {opportunity.entityActivity ? ` (${opportunity.entityActivity})` : ''}
                {opportunity.entityLocation ? ` - ${opportunity.entityLocation}` : ''}
              </p>
              <p className="mt-2 text-sm text-fg-gray-muted leading-relaxed">{opportunity.purpose}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-surf-gray-800 px-3 py-1 text-xs font-semibold text-fg-gray-strong">
                  {opportunityStatusLabel(opportunity.status, t)}
                </span>
                <span className="rounded-full bg-surf-gray-800 px-3 py-1 text-xs font-semibold text-fg-gray-strong">
                  {t('invest.common.structure.revenueShare')}
                </span>
                <span className="rounded-full bg-surf-gray-800 px-3 py-1 text-xs font-semibold text-fg-gray-strong">
                  {t('invest.common.country.usOnly')}
                </span>
              </div>
            </div>

            {verification ? (
              <div className={`rounded-2xl border p-4 ${verification.status === 'verified_items' ? 'border-line-emerald-500/75 bg-emerald-500/10' : 'border-line-amber-500/75 bg-amber-500/10'}`}>
                <p className="text-sm font-semibold text-fg-white">
                  {verification.status === 'verified_items'
                    ? t('invest.detail.verification.verifiedTitle')
                    : t('invest.detail.verification.notVerifiedTitle')}
                </p>
                {verification.verifiedItems && verification.verifiedItems.length > 0 ? (
                  <ul className="mt-2 list-disc pl-5 text-sm text-fg-gray">
                    {verification.verifiedItems.map((item, index) => (
                      <li key={index}>{typeof item === 'string' ? item : JSON.stringify(item)}</li>
                    ))}
                  </ul>
                ) : null}
                <InvestVerificationNote verification={verification} />
              </div>
            ) : null}

            {progress ? (
              <InvestSection title={t('invest.detail.funding.title')}>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.directory.card.target')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{formatInvestCents(progress.targetCents, 'USD', i18n.language)}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.detail.funding.reserved')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{formatInvestCents(progress.reservedCents, 'USD', i18n.language)}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.detail.funding.completed')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{formatInvestCents(progress.completedCents, 'USD', i18n.language)}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.directory.card.deadline')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{formatInvestDate(opportunity.deadlineAt, i18n.language) || t('invest.common.notSet')}</dd>
                  </div>
                </dl>
                <div className="h-2 w-full overflow-hidden rounded-full bg-surf-gray-800" aria-hidden="true">
                  <div className="h-2 rounded-full bg-orange-500" style={{ width: progress.percent === null ? '0%' : `${progress.percent}%` }} />
                </div>
                <p className="text-xs text-fg-gray-muted">{t('invest.detail.funding.pendingNote')}</p>
                <p className="text-xs text-fg-amber-strong/90 leading-relaxed">{t('invest.common.riskNotice')}</p>
              </InvestSection>
            ) : null}

            <InvestSection title={t('invest.detail.answers.title')} hint={t('invest.detail.answers.hint')}>
              <InvestAnswers answers={detail.answers || []} boxed />
            </InvestSection>

            <InvestSection title={t('invest.detail.exit.title')} hint={t('invest.detail.exit.hint')}>
              <p className="text-sm text-fg-gray leading-relaxed">{t('invest.detail.exit.cancellation')}</p>
              <p className="text-sm text-fg-gray leading-relaxed">{t('invest.detail.exit.distributions')}</p>
              <p className="text-sm text-fg-gray leading-relaxed">{t('invest.detail.exit.transfer')}</p>
            </InvestSection>

            <InvestSection title={t('invest.detail.documents.title')} hint={t('invest.detail.documents.hint')}>
              {!detail.documents || detail.documents.length === 0 ? (
                <EmptyState icon={FileText} title={t('invest.detail.documents.empty.title')} copy={t('invest.detail.documents.empty.copy')} />
              ) : (
                <ul className="flex flex-col gap-2">
                  {detail.documents.map((doc) => (
                    <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-gray-800 bg-surf-gray-800/50 px-4 py-3">
                      <span className="text-sm font-medium text-fg-white">{doc.title}</span>
                      <span className="flex items-center gap-2 text-xs text-fg-gray-muted">
                        {doc.confidential ? <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-fg-amber">{t('invest.detail.documents.confidential')}</span> : null}
                        <span>{documentVisibilityLabel(doc.visibility, t)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </InvestSection>

            <InvestSection title={t('invest.detail.qa.title')} hint={t('invest.detail.qa.hint')}>
              {questionsError ? <InvestError message={t('invest.common.sectionLoadFailed')} retryLabel={t('invest.common.retry')} onRetry={load} /> : questions === null ? (
                <p className="text-sm text-fg-gray-muted leading-relaxed">{t('invest.detail.qa.notAvailable')}</p>
              ) : questions.length === 0 ? (
                <EmptyState icon={MessageSquare} title={t('invest.detail.qa.empty.title')} copy={t('invest.detail.qa.empty.copy')} />
              ) : (
                <ul className="flex flex-col gap-3">
                  {questions.map((q) => (
                    <li key={q.id} className="rounded-xl border border-line-gray-800 bg-surf-gray-800/50 p-4">
                      <p className="text-sm font-medium text-fg-white">{q.question}</p>
                      {q.answer ? (
                        <p className="mt-2 text-sm text-fg-gray leading-relaxed">{q.answer}</p>
                      ) : (
                        <p className="mt-2 text-sm text-fg-gray-muted">{t('invest.detail.qa.unanswered')}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canAsk ? (
                <form onSubmit={submitQuestion} className="mt-2 flex flex-col gap-2">
                  <label htmlFor="invest-question" className="text-sm font-medium text-fg-gray-strong">{t('invest.detail.qa.askLabel')}</label>
                  <textarea
                    id="invest-question"
                    value={questionText}
                    disabled={questionBusy}
                    onChange={(event) => setQuestionText(event.target.value)}
                    rows={3}
                    className={investInputClassName}
                  />
                  {questionError ? <p className="text-sm text-fg-red" role="alert">{questionError}</p> : null}
                  {questionNotice ? <p className="text-sm text-fg-emerald" role="status">{questionNotice}</p> : null}
                  <div>
                    <button type="submit" disabled={questionBusy || !questionText.trim()} className={investButtonClassName}>{t('invest.detail.qa.askButton')}</button>
                  </div>
                </form>
              ) : null}
            </InvestSection>

            <div className="flex flex-wrap gap-3">
              {access.investEnabled && access.investCommitmentsEnabled && access.canParticipate && myApplication?.status === 'approved' && myApplication.agreementAcceptedAt && String(myApplication.agreementVersionId) === String(opportunity.currentAgreementVersionId) && opportunity.status === 'published' ? (
                <Link to={`/invest/opportunities/${opportunity.id}/commit`} className={investButtonClassName}>
                  {t('invest.detail.actions.commit')}
                </Link>
              ) : null}
              {access.investEnabled && !applicationError && (myApplication || opportunity.status === 'published') ? (
                <Link to={`/invest/apply?opportunityId=${opportunity.id}`} className={investSecondaryButtonClassName}>
                  {myApplication ? t('invest.detail.actions.viewApplication') : t('invest.detail.actions.apply')}
                </Link>
              ) : null}
              <Link to="/invest/my-investments" className={investSecondaryButtonClassName}>
                {t('invest.directory.myInvestments')}
              </Link>
            </div>
            {applicationError && <InvestError message={t('invest.common.sectionLoadFailed')} retryLabel={t('invest.common.retry')} onRetry={load} />}
            {myApplication ? (
              <p className="text-sm text-fg-gray-muted">
                {t('invest.detail.applicationStatus', { status: applicationStatusLabel(myApplication.status,t) })}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
