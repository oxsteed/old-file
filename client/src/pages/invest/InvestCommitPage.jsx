// OxSteed Invest commit flow with the §4 review screen.
//
// Before confirmation the screen shows: the exact amount of eligible
// Credit, the valuation rule and the monetary reference value rule, the
// itemized fees (no investor fees are defined, so the list is empty with
// an honest note saying so, never an invented fee), a plain-language
// rights summary linked to the controlling agreement, the
// pending-not-completed status, the cancellation conditions and deadline,
// the risk acknowledgement of possible loss, and the exact agreement
// version being accepted. The primary button copy is exactly
// "Confirm investment commitment".
//
// The commitment itself is created only when the live commitment gate is
// on (projection.invest.investCommitmentsEnabled); while the gate is off
// the flow is complete but inert and the confirm action is unavailable.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import {
  getOpportunity, listApplications, getMyInvestments, listAgreementVersions,
  createCommitment, newIdempotencyKey,
} from '../../api/invest';
import { investAccessFromProjection, commitReviewMissingRows, commitmentReferenceCents } from '../../utils/invest';
import { InvestPageScope, useInvestLifecycle, investList, investRecord, projectionPending, formatInvestCents, parseInvestUsd as parseAmountToCents, InvestError, InvestLoading, InvestNotice, InvestSection, InvestField, investButtonClassName, investInputClassName, investSecondaryButtonClassName } from './InvestShared';

export default function InvestCommitPage() {
  return <InvestPageScope Content={InvestCommitPageContent} />;
}
function InvestCommitPageContent() {
  const life = useInvestLifecycle();
  const { id } = useParams();
  const { user } = useAuth();
  const { t } = useTranslation();
  const projection = useAccessProjection(user);
  const access = investAccessFromProjection(projection);
  const [opportunity, setOpportunity] = useState(null);
  const [application, setApplication] = useState(null);
  const [eligibleCreditCents, setEligibleCreditCents] = useState(null);
  const [agreementVersion, setAgreementVersion] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [amountText, setAmountText] = useState('');
  const [amountError, setAmountError] = useState(null);
  const [riskChecked, setRiskChecked] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [confirmError, setConfirmError] = useState(null);
  const [reviewIntent, setReviewIntent] = useState(null);
  const idempotencyKeyRef = useRef(new Map());
  const latestAccess = useRef(access); latestAccess.current = access;

  const load = useCallback(async () => {
    const token = life.readStart();
    setLoading(true); setError(null); setOpportunity(null); setApplication(null); setEligibleCreditCents(null); setAgreementVersion(null); setReviewing(false); setReviewIntent(null);
    const current = () => life.readCurrent(token);
    try {
      const data = await getOpportunity(id);
      if (!current()) return;
      const opp = investRecord(data?.opportunity, id);
      setOpportunity(opp);
      const apps = await listApplications();
      if (!current()) return;
      const approved = investList(apps?.applications).find(a => String(a.opportunityId) === String(id) && String(a.userId) === String(user?.id) && a.status === 'approved');
      setApplication(approved || null);
      const me = await getMyInvestments();
      if (!current()) return;
      setEligibleCreditCents(Number.isSafeInteger(me?.eligibleCreditCents) && me.eligibleCreditCents >= 0 && !me.restrictedRead && !me.suspended ? me.eligibleCreditCents : null);
      if (approved?.agreementVersionId) {
        const versions = await listAgreementVersions(id);
        if (!current()) return;
        setAgreementVersion(investList(versions?.agreementVersions).find(v => String(v.id) === String(approved.agreementVersionId) && String(v.opportunityId) === String(id)) || null);
      }
    } catch (e) {
      if (current()) setError(e?.response?.data?.error || e.message || t('invest.commit.error.loadFailed'));
    } finally { if (current()) setLoading(false); }
  }, [id, t, life, user?.id]);
  useEffect(() => {
    if (access.investEnabled) load();
    else if (!projectionPending(projection)) setLoading(false);
    return () => life.invalidate();
  }, [load, access.investEnabled, projection, life]);

  const amountCents = parseAmountToCents(amountText);
  const acceptedVersion = Boolean(application?.agreementAcceptedAt && application?.identityVerified === true && application?.authorityVerified === true && agreementVersion?.contentHash
    && String(application.agreementVersionId) === String(opportunity?.currentAgreementVersionId) && String(agreementVersion.id) === String(application.agreementVersionId));
  const live = opportunity?.status === 'published' && (!opportunity.deadlineAt || (Number.isFinite(Date.parse(opportunity.deadlineAt)) && Date.parse(opportunity.deadlineAt) > Date.now()));
  const canReview = Boolean(!loading && !error && access.investEnabled && access.investCommitmentsEnabled && access.canParticipate && acceptedVersion && live && Number.isSafeInteger(eligibleCreditCents) && Number.isSafeInteger(opportunity?.minimumCents));
  const startReview = (event) => {
    event.preventDefault();
    setAmountError(null); setConfirmError(null);
    if (!canReview) return;
    if (amountCents === null) { setAmountError(t('invest.commit.amount.invalid')); return; }
    if (amountCents < opportunity.minimumCents) { setAmountError(t('invest.commit.amount.belowMinimum', { minimum: formatInvestCents(opportunity.minimumCents, 'USD') })); return; }
    if (amountCents > eligibleCreditCents) { setAmountError(t('invest.commit.amount.aboveEligible', { eligible: formatInvestCents(eligibleCreditCents, 'USD') })); return; }
    if (!riskChecked) { setAmountError(t('invest.commit.amount.riskRequired')); return; }
    const intent = { applicationId: application.id, amountCents, agreementVersionId: agreementVersion.id };
    const fingerprint = JSON.stringify(intent);
    if (!idempotencyKeyRef.current.has(fingerprint)) idempotencyKeyRef.current.set(fingerprint, newIdempotencyKey());
    setReviewIntent({ ...intent, idempotencyKey: idempotencyKeyRef.current.get(fingerprint) });
    setReviewing(true);
  };

  const confirm = async () => {
    if (!canReview || !reviewIntent || !riskChecked || missingReviewRows.length > 0) return;
    const token = life.actionStart(); if (!token) return;
    setConfirming(true); setConfirmError(null);
    try {
      const result = await createCommitment(id, reviewIntent);
      if (!life.actionCurrent(token) || !latestAccess.current.investEnabled) return;
      const commitment = investRecord(result?.commitment);
      if (String(commitment.opportunityId) !== String(id) || String(commitment.applicationId) !== String(reviewIntent.applicationId)
          || commitment.amountCents !== reviewIntent.amountCents || commitment.currencyCode !== 'USD'
          || String(commitment.agreementVersionId) !== String(reviewIntent.agreementVersionId)
          || !['reserved','completed','cancelled'].includes(commitment.status)) throw new Error('Commitment receipt scope mismatch');
      setReceipt(result); setReviewing(false);
    } catch (e) {
      if (life.actionCurrent(token)) setConfirmError(e?.response?.data?.error || e.message || t('invest.commit.error.confirmFailed'));
    } finally { life.actionFinish(token); if (life.alive()) setConfirming(false); }
  };

  const reviewRows = reviewing && reviewIntent ? {
    amountCents: reviewIntent.amountCents,
    currencyCode: 'USD',
    valuationRule: opportunity?.valuationRule || null,
    fees: [],
    feesTotalCents: 0,
    feesNote: t('invest.commit.review.feesNote'),
    rightsSummary: agreementVersion
      ? t('invest.commit.review.rightsSummary', { version: agreementVersion.versionNumber, hash: agreementVersion.contentHash })
      : t('invest.commit.review.rightsSummaryFallback'),
    agreementVersion: agreementVersion ? {
      id: String(agreementVersion.id),
      versionNumber: Number(agreementVersion.versionNumber),
      contentHash: agreementVersion.contentHash,
    } : null,
    status: 'pending',
    statusNote: t('invest.commit.review.statusNote'),
    cancellationTerms: t('invest.commit.review.cancellationTerms'),
    riskAcknowledged: riskChecked,
    riskNote: t('invest.commit.review.riskNote'),
  } : null;
  const missingReviewRows = reviewRows ? commitReviewMissingRows(reviewRows) : ['review'];

  const reference = receipt?.commitment ? commitmentReferenceCents(receipt.commitment.amountCents, receipt.commitment.creditReferenceRate) : null;
  const referenceCents = Number.isSafeInteger(reference) ? reference : null;

  return (
    <PageShell>
      <div className="invest-experience mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-fg-white">{t('invest.commit.title')}</h1>
        <p className="mt-2 text-sm text-fg-gray-muted leading-relaxed">{t('invest.commit.intro')}</p>

        {(loading || projectionPending(projection)) ? <InvestLoading label={t('invest.common.loading')} /> : null}
        {!projectionPending(projection) && !access.investEnabled && <InvestNotice tone="warn">{t('invest.common.notAvailable')}</InvestNotice>}
        {error ? <div className="mt-6"><InvestError message={error} retryLabel={t('invest.common.retry')} onRetry={load} /></div> : null}

        {!loading && !error && access.investEnabled && opportunity ? (
          <div className="mt-6 flex flex-col gap-6">
            <div>
              <Link to={`/invest/opportunities/${opportunity.id}`} className="text-sm text-fg-orange-muted hover:text-fg-orange">
                {opportunity.title}
              </Link>
              <p className="mt-2 text-sm text-fg-gray">
                {t('invest.commit.eligibleBalance', { amount: eligibleCreditCents === null ? t('invest.common.notSet') : formatInvestCents(eligibleCreditCents, 'USD') })}
              </p>
            </div>

            {!access.investCommitmentsEnabled ? (
              <InvestNotice tone="warn">{t('invest.commit.gateOff')}</InvestNotice>
            ) : null}

            {receipt ? (
              <InvestSection title={t('invest.commit.receipt.title')} hint={receipt.commitment.status === 'reserved' ? t('invest.commit.receipt.hint') : undefined}>
                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.amount')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{formatInvestCents(receipt.commitment.amountCents, receipt.commitment.currencyCode)}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.status')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{receipt.commitment.status === 'reserved' ? t('invest.commit.review.statusPending') : receipt.commitment.status === 'completed' ? t('invest.my.completed.status') : t('invest.common.status.cancelled')}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.referenceValue')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">
                      {referenceCents === null ? t('invest.common.notSet') : formatInvestCents(referenceCents, receipt.commitment.currencyCode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.agreementVersion')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">
                      {t('invest.commit.review.agreementVersionValue', {
                        version: receipt.commitment.agreementVersionNumber,
                        hash: (receipt.review?.agreementVersion?.contentHash || '').slice(0, 16),
                      })}
                    </dd>
                  </div>
                </dl>
                {receipt.commitment.status === 'reserved' && <p className="text-sm text-fg-gray leading-relaxed">{t('invest.commit.review.statusNote')}</p>}
                <p className="text-sm text-fg-gray leading-relaxed">{t('invest.commit.review.cancellationTerms')}</p>
                {receipt.replayed ? <p className="text-sm text-fg-gray-muted">{t('invest.commit.receipt.replayed')}</p> : null}
                <div>
                  <Link to="/invest/my-investments" className={investButtonClassName}>{t('invest.directory.myInvestments')}</Link>
                </div>
              </InvestSection>
            ) : null}

            {!receipt && !application ? (
              <InvestNotice tone="warn">
                {t('invest.commit.noApprovedApplication')}
                {' '}
                <Link to={`/invest/apply?opportunityId=${opportunity.id}`} className="font-semibold underline">
                  {t('invest.detail.actions.apply')}
                </Link>
              </InvestNotice>
            ) : null}

            {!receipt && application && !acceptedVersion && <InvestNotice tone="warn">{t('invest.common.agreementUnavailable')}</InvestNotice>}
            {!receipt && application && !reviewing ? (
              <form onSubmit={startReview} className="flex flex-col gap-6">
                <InvestSection title={t('invest.commit.amount.title')} hint={t('invest.commit.amount.hint')}>
                  <InvestField label={t('invest.commit.amount.label', { minimum: formatInvestCents(opportunity.minimumCents, 'USD') })}>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={amountText}
                      onChange={(e) => setAmountText(e.target.value)}
                      placeholder="250.00"
                      className={investInputClassName}
                    />
                  </InvestField>
                  {amountError ? <p className="text-sm text-fg-red" role="alert">{amountError}</p> : null}
                  <label htmlFor="invest-commit-risk" className="flex items-start gap-2 text-sm text-fg-gray-strong">
                    <input
                      id="invest-commit-risk"
                      type="checkbox"
                      checked={riskChecked}
                      onChange={(e) => setRiskChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-orange-500"
                    />
                    <span>{t('invest.commit.amount.riskAck')}</span>
                  </label>
                </InvestSection>
                <div>
                  <button type="submit" disabled={!canReview} className={investButtonClassName}>
                    {t('invest.commit.reviewButton')}
                  </button>
                </div>
              </form>
            ) : null}

            {!receipt && application && reviewing && reviewRows ? (
              <InvestSection title={t('invest.commit.review.title')} hint={t('invest.commit.review.hint')}>
                <dl className="flex flex-col gap-4 text-sm">
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.amount')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{formatInvestCents(reviewRows.amountCents, 'USD')}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.valuationRule')}</dt>
                    <dd className="mt-1 text-fg-gray-strong leading-relaxed">{reviewRows.valuationRule || t('invest.commit.review.valuationRuleFallback')}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.referenceValue')}</dt>
                    <dd className="mt-1 text-fg-gray-strong leading-relaxed">{t('invest.commit.review.referenceValueNote')}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.fees')}</dt>
                    <dd className="mt-1 text-fg-gray-strong leading-relaxed">
                      {reviewRows.fees.length === 0 ? t('invest.commit.review.noFees') : reviewRows.fees.map((fee) => `${fee.label}: ${formatInvestCents(fee.amountCents, 'USD')}`).join(', ')}
                    </dd>
                    <dd className="mt-1 text-fg-gray-muted leading-relaxed">{reviewRows.feesNote}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.rights')}</dt>
                    <dd className="mt-1 text-fg-gray-strong leading-relaxed">{reviewRows.rightsSummary}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.status')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">{t('invest.commit.review.statusPending')}</dd>
                    <dd className="mt-1 text-fg-gray-muted leading-relaxed">{reviewRows.statusNote}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.cancellation')}</dt>
                    <dd className="mt-1 text-fg-gray-strong leading-relaxed">{reviewRows.cancellationTerms}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.risk')}</dt>
                    <dd className="mt-1 text-fg-gray-strong leading-relaxed">{reviewRows.riskNote}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-gray-muted">{t('invest.commit.review.agreementVersion')}</dt>
                    <dd className="mt-1 font-semibold text-fg-white">
                      {reviewRows.agreementVersion
                        ? t('invest.commit.review.agreementVersionValue', { version: reviewRows.agreementVersion.versionNumber, hash: reviewRows.agreementVersion.contentHash.slice(0, 16) })
                        : t('invest.common.notSet')}
                    </dd>
                  </div>
                </dl>
                {agreementVersion?.body && <details><summary className="invest-secondary">{t('invest.commit.review.agreementVersion')}</summary><pre className="whitespace-pre-wrap text-sm mt-3">{agreementVersion.body}</pre></details>}
                {confirmError && <p role="alert" className="text-sm text-fg-red">{confirmError}</p>}
                {missingReviewRows.length > 0 ? (
                  <InvestNotice tone="warn">{t('invest.commit.review.incomplete')}</InvestNotice>
                ) : null}
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={confirm}
                    disabled={confirming || !canReview || missingReviewRows.length > 0}
                    className={investButtonClassName}
                  >
                    {t('invest.commit.confirmButton')}
                  </button>
                  <button type="button" onClick={() => setReviewing(false)} disabled={confirming} className={investSecondaryButtonClassName}>
                    {t('invest.commit.backButton')}
                  </button>
                </div>
              </InvestSection>
            ) : null}
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
