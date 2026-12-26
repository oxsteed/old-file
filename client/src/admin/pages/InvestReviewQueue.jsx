// Admin → Invest review queue (OxSteed Invest, Track 4).
//
// Capability-scoped review over /api/invest/review-queue: participation
// applications, opportunity publish reviews, closing approvals, and
// proceeds release. The server scopes every queue to the caller's own
// review permissions and refuses self-approval and stale versions; this
// page only renders what it is given, sends the version it rendered, and
// surfaces the server's 403/409 clearly. Close, proceeds release, and
// distributions render inert with a gate notice while the live
// commitment gate (INVEST_COMMITMENTS_ENABLED) is off. Flags come from
// GET /api/me/access through investAccessFromProjection only; no role
// or mode is read here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { useAuth } from '../../hooks/useAuth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import { parseCreditMajorAmount } from '../../lib/creditCurrency';
import { formatAdminMinor } from '../lib/creditAdminAmounts';
import { createStableIdempotencyKeyStore } from './super/creditIdempotency';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';
import '../../styles/InvestorExperience.css';
import {
  getReviewQueue, getOpportunity, reviewApplication, reviewOpportunity,
  publishOpportunity, approveClosingConditions, recordClosingApproval,
  closeOpportunity, releaseProceeds, recordDistribution, reviewAmendment,
  failCloseOpportunity, recordPartnerEscrowConfirmation,
} from '../../api/invest';
import { investAccessFromProjection, fundingProgress, opportunityStatusLabel, applicationStatusLabel, amendmentStatusLabel, reviewQueueTabLabel, opportunityDetailFieldLabel } from '../../utils/invest';

function formatDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

const errorCode = (err) => err?.response?.data?.code || null;
const errorMessage = (err) => err?.response?.data?.error || err?.message || null;

const SELF_CODES = new Set([
  'invest_application_self_review',
  'invest_opportunity_self_review',
  'invest_opportunity_self_publish',
  'invest_close_self_approval',
  'invest_proceeds_self_release',
  'invest_close_same_approver',
  'invest_close_executor_mismatch',
  'invest_fail_close_self_approval',
  'invest_amendment_self_review',
]);
const VERSION_CODES = new Set([
  'invest_application_version_conflict',
  'invest_opportunity_version_conflict',
]);

function errorKey(code) {
  if (SELF_CODES.has(code)) return 'invest.review.errors.selfApproval';
  if (VERSION_CODES.has(code)) return 'invest.review.errors.versionConflict';
  if (code === 'invest_proceeds_blocked') return 'invest.review.errors.proceedsBlocked';
  if (code === 'invest_review_not_permitted') return 'invest.review.errors.notPermitted';
  if (code === 'invest_opportunity_no_agreement') return 'invest.review.errors.noAgreement';
  if (code === 'invest_opportunity_transition_invalid') return 'invest.review.errors.transitionInvalid';
  if (code === 'invest_fail_close_status_invalid') return 'invest.review.errors.transitionInvalid';
  if (code === 'invest_amendment_review_invalid') return 'invest.review.errors.transitionInvalid';
  if (code === 'invest_amendment_reconfirmation_pending') return 'invest.review.errors.reconfirmationPending';
  if (code === 'invest_escrow_nothing_pending') return 'invest.review.errors.escrowNothingPending';
  return null;
}

const selectCls = 'mt-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';
const inputCls = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';
const primaryBtn = 'investor-primary text-sm';
const dangerBtn = 'rounded-lg bg-solid-red px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85';
const secondaryBtn = 'investor-secondary text-sm';

function ApplicationDetail({ t, item, onDecided, actorId, scopeValid, confirmAction, canAct }) {
  const [identityVerified, setIdentityVerified] = useState(!!item.identityVerified);
  const [authorityVerified, setAuthorityVerified] = useState(!!item.authorityVerified);
  const [note, setNote] = useState(item.reviewNote || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const actionLock=useRef(false);
  const own=String(item.userId)===String(actorId);
  const decide = async (decision) => {
    if(own||actionLock.current||!scopeValid())return;
    if (decision === 'needs_information' && !note.trim()) {
      setError(t('invest.review.application.noteRequired'));
      return;
    }
    if (decision === 'approved' && (!identityVerified || !authorityVerified || !item.agreementAcceptedAt || !item.agreementVersionId)) {
      setError(t('invest.review.application.verifyRequired'));
      return;
    }
    actionLock.current=true;setBusy(true);setError(null);
    try {
      if(!await confirmAction(t(decision==='approved'?'invest.review.actions.approve':decision==='declined'?'invest.review.actions.decline':'invest.review.actions.needsInformation'),item.opportunityTitle)||!scopeValid())return;
      await reviewApplication(item.id, {
        decision,
        identityVerified,
        authorityVerified,
        reviewNote: note.trim() || null,
        expectedVersion: item.expectedVersion,
      });
      if(scopeValid())onDecided();
    } catch (err) {
      const key = errorKey(errorCode(err));
      setError(key ? t(key) : (errorMessage(err) || t('invest.review.errors.generic')));
      if (VERSION_CODES.has(errorCode(err))) onDecided();
    } finally {
      actionLock.current=false;setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{item.opportunityTitle}</h2>
        <p className="text-sm text-fg-gray dark:text-gray-300">
          {applicationStatusLabel(item.status, t)}
          {item.createdAt ? ` · ${formatDate(item.createdAt)}` : ''}
        </p>
      </header>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <dt className="text-fg-gray-muted">{t('invest.review.application.applicant')}</dt>
        <dd className="break-all text-gray-900 dark:text-gray-100">{item.userId}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.application.identity')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{t(item.identityVerified ? 'invest.common.yes' : 'invest.review.application.no')}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.application.authority')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{t(item.authorityVerified ? 'invest.common.yes' : 'invest.review.application.no')}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.application.agreementAccepted')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{item.agreementAcceptedAt ? formatDate(item.agreementAcceptedAt) : t('invest.review.application.no')}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.application.version')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{item.expectedVersion}</dd>
      </dl>
      {item.eligibility && Object.keys(item.eligibility).length > 0 ? (
        <section>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.application.eligibility')}</h3>
          <dl className="mt-1 space-y-1 text-sm">
            {Object.entries(item.eligibility).map(([key, value]) => (
              <div key={key} className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                <dt className="text-fg-gray-muted">{key}</dt>
                <dd className="break-words text-gray-900 dark:text-gray-100 sm:col-span-2">{String(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {item.reviewNote ? (
        <p className="text-sm text-amber-700 dark:text-amber-200">{item.reviewNote}</p>
      ) : null}
      {own && <p role="note">{t('invest.review.errors.selfApproval')}</p>}
      <section className="space-y-3">
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
          <input type="checkbox" checked={identityVerified} onChange={(e) => setIdentityVerified(e.target.checked)} />
          {t('invest.review.application.confirmIdentity')}
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
          <input type="checkbox" checked={authorityVerified} onChange={(e) => setAuthorityVerified(e.target.checked)} />
          {t('invest.review.application.confirmAuthority')}
        </label>
        <label className="block text-sm text-gray-700 dark:text-gray-200">
          {t('invest.review.application.note')}
          <textarea className={inputCls} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {error ? <p className="text-sm text-red-600 dark:text-red-300" role="alert">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!canAct || busy || own || !item.agreementAcceptedAt || !item.agreementVersionId || !identityVerified || !authorityVerified} onClick={() => decide('approved')} className={primaryBtn}>{t('invest.review.actions.approve')}</button>
          <button type="button" disabled={!canAct || busy || own} onClick={() => decide('declined')} className={dangerBtn}>{t('invest.review.actions.decline')}</button>
          <button type="button" disabled={!canAct || busy || own} onClick={() => decide('needs_information')} className={secondaryBtn}>{t('invest.review.actions.needsInformation')}</button>
        </div>
      </section>
    </div>
  );
}

function AmendmentDetail({ t, item, onDecided, scopeValid, confirmAction, canAct }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reconfirmation = item.reconfirmation || null;
  const changes = item.changes && typeof item.changes === 'object' ? item.changes : {};

  const actionLock=useRef(false);
  const decide = async (decision) => {
    if(actionLock.current||!scopeValid())return;
    actionLock.current=true;setBusy(true);
    setError(null);
    try {
      if(!await confirmAction(t(decision==='effective'?'invest.review.amendments.makeEffective':'invest.review.amendments.reject'),item.opportunityTitle)||!scopeValid())return;
      await reviewAmendment(item.id, decision, {
        note: note.trim() || null,
        expectedVersion: item.expectedVersion,
      });
      if(scopeValid())onDecided();
    } catch (err) {
      const key = errorKey(errorCode(err));
      setError(key ? t(key) : (errorMessage(err) || t('invest.review.errors.generic')));
      if (VERSION_CODES.has(errorCode(err))) onDecided();
    } finally {
      actionLock.current=false;setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{item.opportunityTitle}</h2>
        <p className="text-sm text-fg-gray dark:text-gray-300">
          {amendmentStatusLabel(item.status, t)}
          {item.noticeSentAt ? ` · ${formatDate(item.noticeSentAt)}` : ''}
        </p>
      </header>
      {Object.keys(changes).length > 0 ? (
        <section>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.amendments.changes')}</h3>
          <dl className="mt-1 space-y-1 text-sm">
            {Object.entries(changes).map(([key, value]) => (
              <div key={key} className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                <dt className="text-fg-gray-muted">{key}</dt>
                <dd className="break-words text-gray-900 dark:text-gray-100 sm:col-span-2">{String(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      <section>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.amendments.reconfirmationTitle')}</h3>
        {reconfirmation ? (
          <p className="mt-1 text-sm text-fg-gray dark:text-gray-300">
            {t('invest.review.amendments.reconfirmation', {
              reconfirmed: reconfirmation.reconfirmed,
              total: reconfirmation.total,
              pending: reconfirmation.pending,
            })}
          </p>
        ) : (
          <p className="mt-1 text-sm text-fg-gray dark:text-gray-300">{t('invest.review.amendments.reconfirmationNone')}</p>
        )}
        {reconfirmation?.pendingUserIds?.length > 0 ? (
          <div className="mt-2">
            <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{t('invest.review.amendments.reconfirmationPendingUsers')}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-fg-gray dark:text-gray-300">
              {reconfirmation.pendingUserIds.map((userId) => (
                <li key={userId} className="break-all">{userId}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {item.reconfirmationDeadlineAt ? (
          <p className="mt-1 text-sm text-fg-gray dark:text-gray-300">
            {t('invest.review.amendments.deadline', { date: formatDate(item.reconfirmationDeadlineAt) || '' })}
          </p>
        ) : null}
      </section>
      <section className="space-y-3">
        <label className="block text-sm text-gray-700 dark:text-gray-200">
          {t('invest.review.amendments.note')}
          <textarea className={inputCls} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {error ? <p className="text-sm text-red-600 dark:text-red-300" role="alert">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!canAct || busy} onClick={() => decide('effective')} className={primaryBtn}>{t('invest.review.amendments.makeEffective')}</button>
          <button type="button" disabled={!canAct || busy} onClick={() => decide('rejected')} className={dangerBtn}>{t('invest.review.amendments.reject')}</button>
        </div>
        <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('invest.review.amendments.effectiveNote')}</p>
      </section>
    </div>
  );
}

function OpportunityDetail({ t, item, detail, gateOn, onDecided, scopeValid, confirmAction, actorId, permissions, distributionKeys, canAct }) {
  const [note, setNote] = useState('');
  const [verifiedItems, setVerifiedItems] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [closingNote, setClosingNote] = useState('');
  const [failCloseReason, setFailCloseReason] = useState('');
  const [distribution, setDistribution] = useState({ positionId: '', amount: '' });
  const [distributionNotice, setDistributionNotice] = useState(null);
  const [escrow, setEscrow] = useState({ positionId: '', partnerRef: '', note: '' });
  const [escrowNotice, setEscrowNotice] = useState(null);

  const opportunity = detail.opportunity;
  const actionLock=useRef(false);
  const funding = detail?.funding || {};
  const progress = fundingProgress(funding.targetCents ?? opportunity.targetCents, funding.reservedCents, funding.completedCents);
  const approvals = detail?.closingApprovals || [];
  const reviewApproval = approvals.find((a) => a.stage === 'review' && a.decision === 'approved');
  const executionApproval = approvals.find((a) => a.stage === 'execution' && a.decision === 'approved');
  const positions = Array.isArray(detail.positions)?detail.positions:[];
  const distributionPositions=positions.filter(p=>p.status==='active'&&p.currencyCode==='USD');
  const details = opportunity.details || {};

  const act = async (fn, { reload = true, label=t('invest.review.title'), description=opportunity.title } = {}) => {
    if(actionLock.current||!scopeValid())return;
    actionLock.current=true;setBusy(true);
    setError(null);
    try {
      if(!await confirmAction(label,description)||!scopeValid())return;
      await fn();
      if (reload && scopeValid()) onDecided();
    } catch (err) {
      const key = errorKey(errorCode(err));
      setError(key ? t(key) : (errorMessage(err) || t('invest.review.errors.generic')));
      if (VERSION_CODES.has(errorCode(err)) && reload) onDecided();
    } finally {
      actionLock.current=false;setBusy(false);
    }
  };

  const review = (action) => act(() => reviewOpportunity(opportunity.id, {
    action,
    note: note.trim() || null,
    verificationSummary: action === 'approve' && verifiedItems.trim()
      ? { verifiedItems: verifiedItems.split('\n').map((s) => s.trim()).filter(Boolean) }
      : null,
    expectedVersion: opportunity.expectedVersion,
  }),{label:t(action==='claim'?'invest.review.actions.claim':action==='approve'?'invest.review.actions.approve':'invest.review.actions.decline')});

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{opportunity.title}</h2>
        <p className="text-sm text-fg-gray dark:text-gray-300">
          {opportunityStatusLabel(opportunity.status, t)}
          {opportunity.deadlineAt ? ` · ${formatDate(opportunity.deadlineAt)}` : ''}
        </p>
      </header>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <dt className="text-fg-gray-muted">{t('invest.review.opportunity.target')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{formatAdminMinor(opportunity.targetCents, 'USD')}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.opportunity.minimum')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{formatAdminMinor(opportunity.minimumCents, 'USD')}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.opportunity.committed')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">
          {formatAdminMinor(progress.reservedCents, 'USD')}
          {` · ${t('invest.review.opportunity.progress', { percent: progress.percent })}`}
        </dd>
        <dt className="text-fg-gray-muted">{t('invest.review.opportunity.purpose')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{opportunity.purpose}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.opportunity.valuation')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{opportunity.valuationRule || t('invest.common.notSet')}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.opportunity.useOfProceeds')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{opportunity.useOfProceeds || t('invest.common.notSet')}</dd>
        <dt className="text-fg-gray-muted">{t('invest.review.opportunity.version')}</dt>
        <dd className="text-gray-900 dark:text-gray-100">{opportunity.expectedVersion}</dd>
      </dl>
      {details.legalDetails || details.financials || details.ownership || details.risks || details.relatedParties ? (
        <section>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.opportunity.details')}</h3>
          <dl className="mt-1 space-y-2 text-sm">
            {['legalDetails', 'financials', 'ownership', 'risks', 'relatedParties'].map((key) => (details[key] ? (
              <div key={key}>
                <dt className="text-fg-gray-muted">{opportunityDetailFieldLabel(key, t)}</dt>
                <dd className="break-words text-gray-900 dark:text-gray-100">{details[key]}</dd>
              </div>
            ) : null))}
          </dl>
        </section>
      ) : null}
      {opportunity.verificationSummary?.reviewNote ? (
        <p className="text-sm text-amber-700 dark:text-amber-200">{opportunity.verificationSummary.reviewNote}</p>
      ) : null}

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.opportunity.decideTitle')}</h3>
        <label className="block text-sm text-gray-700 dark:text-gray-200">
          {t('invest.review.opportunity.note')}
          <textarea className={inputCls} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {permissions.includes('opportunities') && opportunity.status === 'under_review' ? (
          <label className="block text-sm text-gray-700 dark:text-gray-200">
            {t('invest.review.opportunity.verifiedItems')}
            <textarea className={inputCls} rows={3} value={verifiedItems} onChange={(e) => setVerifiedItems(e.target.value)} />
          </label>
        ) : null}
        {error ? <p className="text-sm text-red-600 dark:text-red-300" role="alert">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          {permissions.includes('opportunities') && opportunity.status === 'submitted' ? (
            <button type="button" disabled={!canAct || busy} onClick={() => review('claim')} className={secondaryBtn}>{t('invest.review.actions.claim')}</button>
          ) : null}
          {permissions.includes('opportunities') && opportunity.status === 'under_review' ? (
            <>
              <button type="button" disabled={!canAct || busy} onClick={() => review('approve')} className={primaryBtn}>{t('invest.review.actions.approve')}</button>
              <button type="button" disabled={!canAct || busy} onClick={() => review('decline')} className={dangerBtn}>{t('invest.review.actions.decline')}</button>
            </>
          ) : null}
          {permissions.includes('opportunities') && opportunity.status === 'approved' ? (
            <button type="button" disabled={!canAct || busy} onClick={() => act(() => publishOpportunity(opportunity.id, opportunity.expectedVersion),{label:t('invest.review.actions.publish')})} className={primaryBtn}>
              {t('invest.review.actions.publish')}
            </button>
          ) : null}
        </div>
        <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('invest.review.opportunity.publishNote')}</p>
      </section>

      {permissions.includes('closing') && ['published', 'closing', 'closed'].includes(opportunity.status) ? (
        <section className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.closing.title')}</h3>
          <p className="text-sm text-fg-gray dark:text-gray-300">
            {opportunity.closingConditionsApprovedAt
              ? t('invest.review.closing.conditionsApproved', { date: formatDate(opportunity.closingConditionsApprovedAt) || '' })
              : t('invest.review.closing.conditionsPending')}
          </p>
          <p className="text-sm text-fg-gray dark:text-gray-300">
            {reviewApproval
              ? t('invest.review.closing.reviewApproved', { approver: reviewApproval.approverUserId })
              : t('invest.review.closing.reviewPending')}
          </p>
          <p className="text-sm text-fg-gray dark:text-gray-300">
            {executionApproval
              ? t('invest.review.closing.executionApproved', { approver: executionApproval.approverUserId })
              : t('invest.review.closing.executionPending')}
          </p>
          {!gateOn ? (
            <p className="rounded-lg border border-line-amber-500/75 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-200" role="note">
              {t('invest.review.closing.gateOff')}
            </p>
          ) : null}
          <label className="block text-sm text-gray-700 dark:text-gray-200">
            {t('invest.review.closing.note')}
            <textarea className={inputCls} rows={2} maxLength={2000} value={closingNote} onChange={(e) => setClosingNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            {!opportunity.closingConditionsApprovedAt ? (
              <button type="button" disabled={!canAct || busy} onClick={() => act(() => approveClosingConditions(opportunity.id))} className={secondaryBtn}>
                {t('invest.review.closing.approveConditions')}
              </button>
            ) : null}
            {!reviewApproval ? (
              <button type="button" disabled={!canAct || busy} onClick={() => act(() => recordClosingApproval(opportunity.id, { stage: 'review', decision: 'approved', note: closingNote.trim() || null }))} className={secondaryBtn}>
                {t('invest.review.closing.approveReview')}
              </button>
            ) : null}
            {reviewApproval && !executionApproval && String(reviewApproval.approverUserId)!==String(actorId) ? (
              <button type="button" disabled={!canAct || busy} onClick={() => act(() => recordClosingApproval(opportunity.id, { stage: 'execution', decision: 'approved', note: closingNote.trim() || null }))} className={secondaryBtn}>
                {t('invest.review.closing.approveExecution')}
              </button>
            ) : null}
            {opportunity.status !== 'closed' ? (
              <button type="button" disabled={!canAct || busy || !gateOn || !opportunity.closingConditionsApprovedAt || !reviewApproval || !executionApproval} onClick={() => act(() => closeOpportunity(opportunity.id),{label:t('invest.review.closing.close')})} className={primaryBtn} title={gateOn ? undefined : t('invest.review.closing.gateOff')}>
                {t('invest.review.closing.close')}
              </button>
            ) : null}
          </div>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('invest.review.closing.separateApprovers')}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('invest.review.closing.currentVersionOnly')}</p>
        </section>
      ) : null}

      {permissions.includes('closing') && ['published', 'paused', 'closing'].includes(opportunity.status) ? (
        <section className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.failClose.title')}</h3>
          <p className="text-sm text-fg-gray dark:text-gray-300">{t('invest.review.failClose.copy')}</p>
          <label className="block text-sm text-gray-700 dark:text-gray-200">
            {t('invest.review.failClose.reason')}
            <textarea className={inputCls} rows={2} maxLength={2000} value={failCloseReason} onChange={(e) => setFailCloseReason(e.target.value)} />
          </label>
          {error ? <p className="text-sm text-red-600 dark:text-red-300" role="alert">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!canAct || busy} onClick={() => act(() => failCloseOpportunity(opportunity.id, failCloseReason.trim() || null),{label:t('invest.review.failClose.button')})} className={dangerBtn}>
              {t('invest.review.failClose.button')}
            </button>
          </div>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('invest.review.failClose.note')}</p>
        </section>
      ) : null}

      {permissions.includes('proceeds') && opportunity.status === 'closed' ? (
        <section className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.proceeds.title')}</h3>
          {!gateOn ? (
            <p className="rounded-lg border border-line-amber-500/75 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-200" role="note">
              {t('invest.review.closing.gateOff')}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!canAct || busy || !gateOn} onClick={() => act(() => releaseProceeds(opportunity.id),{label:t('invest.review.proceeds.release')})} className={primaryBtn} title={gateOn ? undefined : t('invest.review.closing.gateOff')}>
              {t('invest.review.proceeds.release')}
            </button>
          </div>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('invest.review.proceeds.blockedNote')}</p>
          {distributionPositions.length > 0 ? (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const cents = /^\d+(?:\.\d{1,2})?$/.test(distribution.amount.trim())?parseCreditMajorAmount(distribution.amount.trim(),'USD'):null;
                if(!gateOn || !scopeValid())return;
                if (!distribution.positionId || !cents) {
                  setError(t('invest.review.distributions.required'));
                  return;
                }
                const position = distributionPositions.find((p) => String(p.id) === String(distribution.positionId));
                if (!position) {
                  setError(t('invest.review.distributions.required'));
                  return;
                }
                act(async () => {
                  const intent={opportunityId:opportunity.id,positionId:position.id,userId:position.userId,amountCents:cents,currencyCode:'USD'};
                  const result = await recordDistribution(opportunity.id, { positionId: position.id, userId: position.userId, amountCents: cents,currencyCode:'USD' }, distributionKeys.current.get('invest-distribution',intent));
                  if (result?.queued && result?.approval?.id) {
                    distributionKeys.current.clear('invest-distribution',intent);
                    setDistributionNotice(t('invest.review.distributions.queued'));
                    setDistribution((p) => ({ ...p, amount: '' }));
                  } else throw Error(t('invest.review.errors.generic'));
                }, { reload: false,label:t('invest.review.distributions.submit'),description:[opportunity.title,position.userId,formatAdminMinor(cents,'USD')].join(' · ') });
              }}
            >
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('invest.review.distributions.position')}
                <select className={selectCls} value={distribution.positionId} onChange={(e) => setDistribution((p) => ({ ...p, positionId: e.target.value }))}>
                  <option value="">{t('invest.review.distributions.choosePosition')}</option>
                  {distributionPositions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {`${formatAdminMinor(p.amountCents, p.currencyCode)} · ${p.userId}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('invest.review.distributions.amount')} (USD)
                <input type="text" inputMode="decimal" className={inputCls} value={distribution.amount} onChange={(e) => setDistribution((p) => ({ ...p, amount: e.target.value }))} />
              </label>
              <div>
                <button type="submit" disabled={!canAct || busy || !gateOn} className={secondaryBtn}>
                  {t('invest.review.distributions.submit')}
                </button>
              </div>
              {distributionNotice ? <p className="text-sm text-emerald-700 dark:text-emerald-300" role="status">{distributionNotice}</p> : null}
              <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('invest.review.distributions.dualApprovalNote')}</p>
            </form>
          ) : (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('invest.review.distributions.empty')}</p>
          )}
          {positions.length > 0 ? (
            <form
              className="flex flex-col gap-3 border-t border-gray-200 pt-3 dark:border-gray-700"
              onSubmit={(event) => {
                event.preventDefault();
                if(!gateOn || !scopeValid())return;
                const position = positions.find((p) => String(p.id) === String(escrow.positionId));
                if (!position || !escrow.partnerRef.trim()) {
                  setError(t('invest.review.escrow.partnerRefRequired'));
                  return;
                }
                act(async () => {
                  await recordPartnerEscrowConfirmation(position.commitmentId, {
                    partnerRef: escrow.partnerRef.trim(),
                    note: escrow.note.trim() || null,
                  });
                  setEscrowNotice(t('invest.review.escrow.confirmed'));
                  setEscrow({ positionId: '', partnerRef: '', note: '' });
                }, { reload: false,label:t('invest.review.escrow.confirm'),description:[opportunity.title,position.userId,escrow.partnerRef.trim()].join(' · ') });
              }}
            >
              <h4 className="text-sm font-semibold text-gray-900 dark:text-white">{t('invest.review.escrow.title')}</h4>
              <p className="text-sm text-fg-gray dark:text-gray-300">{t('invest.review.escrow.copy')}</p>
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('invest.review.escrow.position')}
                <select className={selectCls} value={escrow.positionId} onChange={(e) => setEscrow((p) => ({ ...p, positionId: e.target.value }))}>
                  <option value="">{t('invest.review.escrow.choosePosition')}</option>
                  {positions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {`${formatAdminMinor(p.amountCents, p.currencyCode)} · ${p.userId}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('invest.review.escrow.partnerRefLabel')}
                <input type="text" className={inputCls} value={escrow.partnerRef} maxLength={160} placeholder={t('invest.review.escrow.partnerRefPlaceholder')} onChange={(e) => setEscrow((p) => ({ ...p, partnerRef: e.target.value }))} />
              </label>
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('invest.review.escrow.noteLabel')}
                <input type="text" className={inputCls} value={escrow.note} maxLength={2000} onChange={(e) => setEscrow((p) => ({ ...p, note: e.target.value }))} />
              </label>
              <div>
                <button type="submit" disabled={!canAct || busy || !gateOn} className={secondaryBtn}>
                  {t('invest.review.escrow.confirm')}
                </button>
              </div>
              {escrowNotice ? <p className="text-sm text-emerald-700 dark:text-emerald-300" role="status">{escrowNotice}</p> : null}
            </form>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export default function InvestReviewQueue(){
  const {user}=useAuth();
  return <ReviewWorkspace key={JSON.stringify([user?.id,currentAuthEpoch()])} actorId={user?.id}/>;
}
function ReviewWorkspace({actorId}) {
  const { t } = useTranslation();
  const [queue, setQueue] = useState(null);
  const [type, setType] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [notPermitted, setNotPermitted] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError,setDetailError]=useState(false);
  const [accessState,setAccessState]=useState('loading');
  const [access, setAccess] = useState({ investEnabled: false, investCommitmentsEnabled: false, investPilot: false, canParticipate: false });
  const generation=useRef(0),detailGeneration=useRef(0),accessGeneration=useRef(0);
  const scope=useRef({current:null,ready:false});
  const distributionKeys=useRef(createStableIdempotencyKeyStore());
  const {confirmDestructive,dialog}=useDestructiveConfirm();
  const confirmAction=(title,description)=>confirmDestructive({title,description,confirmLabel:title});

  const loadAccess = useCallback(async () => {
    const mine=++accessGeneration.current,epoch=currentAuthEpoch();
    setAccessState('loading');
    try {
      const { data } = await api.get('/me/access');
      if (mine!==accessGeneration.current||!isCurrentAuthEpoch(epoch))return;
      setAccess(investAccessFromProjection(data));setAccessState('ready');
    } catch {
      if(mine!==accessGeneration.current||!isCurrentAuthEpoch(epoch))return;
      setAccessState('error');
      setAccess({ investEnabled: false, investCommitmentsEnabled: false, investPilot: false, canParticipate: false });
    }
  }, []);

  const load = useCallback(async () => {
    const mine=++generation.current,epoch=currentAuthEpoch();
    ++detailGeneration.current;scope.current={current:null,ready:false};
    setLoading(true);setQueue(null);setSelectedId(null);setDetail(null);setDetailError(false);
    setFailed(false);setNotPermitted(false);
    try {
      const data = await getReviewQueue();
      if(mine!==generation.current||!isCurrentAuthEpoch(epoch))return;
      if(!Array.isArray(data?.queues)||data.queues.some(key=>!Array.isArray(data[key])))throw Error('Invalid review queue');
      setQueue(data);
      setType(old=>data.queues.includes(old)?old:data.queues[0]||null);
    } catch (err) {
      if(mine!==generation.current||!isCurrentAuthEpoch(epoch))return;
      if (errorCode(err) === 'invest_review_not_permitted') setNotPermitted(true);
      else setFailed(true);
    } finally { if(mine===generation.current&&isCurrentAuthEpoch(epoch))setLoading(false); }
  }, []);

  useEffect(() => { loadAccess(); load(); return()=>{++generation.current;++detailGeneration.current;++accessGeneration.current;scope.current={ready:false};}; }, [loadAccess, load]);

  const items = queue && type ? (queue[type] || []) : [];
  const selected = items.find((row) => String(row.id) === String(selectedId)) || null;
  const selectedKey=selected?JSON.stringify([type,selected.id,selected.expectedVersion,generation.current,detailGeneration.current]):null;
  const ready=!!selected&&!loading&&!failed&&!notPermitted&&!detailLoading&&!detailError&&accessState==='ready'&&access.investEnabled;
  scope.current={current:selectedKey,ready};
  const selectionEpoch=currentAuthEpoch();
  const scopeValid=()=>scope.current.ready&&scope.current.current===selectedKey&&isCurrentAuthEpoch(selectionEpoch);

  const openDetail = useCallback(async (row) => {
    const mine=++detailGeneration.current,epoch=currentAuthEpoch();
    scope.current={ready:false};setSelectedId(row.id);setDetail(null);setDetailError(false);
    if (type === 'applications' || type === 'amendments') {setDetailLoading(false);return;}
    setDetailLoading(true);
    try {
      const id=type==='proceeds'?row.opportunityId:row.id;
      const response=await getOpportunity(id);
      if(mine!==detailGeneration.current||!isCurrentAuthEpoch(epoch))return;
      if(String(response?.opportunity?.id)!==String(id))throw Error('Invalid opportunity scope');
      setDetail(response);
    } catch {
      if(mine===detailGeneration.current&&isCurrentAuthEpoch(epoch))setDetailError(true);
    } finally {
      if(mine===detailGeneration.current&&isCurrentAuthEpoch(epoch))setDetailLoading(false);
    }
  }, [type]);

  const reloadAndReselect = useCallback(async () => {await load();await loadAccess();}, [load,loadAccess]);

  return (
    <div className="investor-experience investor-review-admin p-4 sm:p-6">
      {dialog}
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('invest.review.title')}</h1>
      <p className="mb-4 text-sm text-fg-gray dark:text-gray-300">{t('invest.review.intro')}</p>

      {accessState==='error' ? <p role="alert" className="investor-error">{t('invest.review.errors.loadFailed')} <button type="button" className="investor-secondary" onClick={loadAccess}>{t('invest.common.retry')}</button></p> : accessState==='ready' && !access.investCommitmentsEnabled ? (
        <p className="mb-4 rounded-lg border border-line-amber-500/75 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-200" role="note">
          {t('invest.review.closing.gateOff')}
        </p>
      ) : null}

      {loading ? <p role="status" className="investor-note">{t('invest.common.loading')}</p> : failed ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t('invest.review.errors.loadFailed')}</p>
          <button type="button" onClick={load} className="rounded-lg border border-gray-300 px-3 py-1.5">{t('invest.common.retry')}</button>
        </div>
      ) : notPermitted ? (
        <p className="text-sm text-fg-gray dark:text-gray-300">{t('invest.review.errors.notPermitted')}</p>
      ) : (
        <div>
          <div className="investor-periods mb-4 flex flex-wrap gap-2" role="tablist" aria-label={t('invest.review.title')}>
            {(queue?.queues || []).map((queueType) => (
              <button
                key={queueType}
                type="button"
                role="tab"
                aria-selected={type === queueType} tabIndex={type===queueType?0:-1} onKeyDown={event=>{const tabs=queue?.queues||[];let next=tabs.indexOf(queueType);if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else if(event.key==='ArrowRight')next=(next+(document.dir==='rtl'?-1:1)+tabs.length)%tabs.length;else if(event.key==='ArrowLeft')next=(next+(document.dir==='rtl'?1:-1)+tabs.length)%tabs.length;else return;event.preventDefault();event.currentTarget.parentElement?.querySelectorAll('[role=tab]')[next]?.focus();event.currentTarget.parentElement?.querySelectorAll('[role=tab]')[next]?.click();}}
                onClick={() => { ++detailGeneration.current; scope.current={ready:false}; setType(queueType); setSelectedId(null); setDetail(null); setDetailLoading(false);setDetailError(false); }}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${type === queueType ? 'bg-solid-orange text-on-solid' : 'border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-gray-100'}`}
              >
                {reviewQueueTabLabel(queueType, t)}
              </button>
            ))}
          </div>

          {(queue?.queues || []).length === 0 && !loading ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('invest.review.empty')}</p>
          ) : null}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <div className="investor-panel p-3 lg:col-span-2">
              {items.length === 0 && !loading ? (
                <p className="text-sm text-fg-gray dark:text-gray-300">{t('invest.review.emptyType')}</p>
              ) : (
                <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700" aria-busy={loading}>
                  {items.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => openDetail(row)}
                        aria-current={selectedId === row.id ? 'true' : undefined}
                        className={`w-full px-3 py-2 text-start text-sm hover:bg-gray-50 dark:hover:bg-gray-800 ${selectedId === row.id ? 'bg-gray-100 dark:bg-gray-800' : ''}`}
                      >
                        <span className="block font-medium text-gray-900 dark:text-white">
                          {row.opportunityTitle || row.title || row.id}
                        </span>
                        {type === 'proceeds' ? (
                          <span className="block text-xs text-fg-gray dark:text-gray-300">
                            {row.createdAt ? formatDate(row.createdAt) : ''}
                          </span>
                        ) : (
                          <span className="block text-xs text-fg-gray dark:text-gray-300">
                            {type === 'applications' ? applicationStatusLabel(row.status, t)
                              : type === 'amendments' ? amendmentStatusLabel(row.status, t)
                                : opportunityStatusLabel(row.status, t)}
                            {row.createdAt ? ` · ${formatDate(row.createdAt)}` : ''}
                          </span>
                        )}
                        {type === 'proceeds' ? (
                          <span className="block text-xs text-fg-gray dark:text-gray-300">
                            {formatAdminMinor(row.amountCents, row.currencyCode)}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="investor-panel p-4 sm:p-6 lg:col-span-3">
              {!selected ? (
                <p className="text-sm text-fg-gray dark:text-gray-300">{t('invest.review.select')}</p>
              ) : type === 'applications' ? (
                <ApplicationDetail key={`${selected.id}:${selected.expectedVersion}`} t={t} item={selected} onDecided={reloadAndReselect} actorId={actorId} scopeValid={scopeValid} confirmAction={confirmAction} canAct={ready} />
              ) : type === 'amendments' ? (
                <AmendmentDetail key={`${selected.id}:${selected.expectedVersion}`} t={t} item={selected} onDecided={reloadAndReselect} actorId={actorId} scopeValid={scopeValid} confirmAction={confirmAction} canAct={ready} />
              ) : detailLoading ? (
                <p className="text-sm text-fg-gray" role="status">{t('invest.common.loading')}</p>
              ) : detailError || !detail ? <div role="alert" className="investor-error">{t('invest.review.errors.loadFailed')} <button type="button" className="investor-secondary" onClick={()=>openDetail(selected)}>{t('invest.common.retry')}</button></div> : (
                <OpportunityDetail
                  key={`${selected.id}:${selected.expectedVersion}`}
                  t={t}
                  item={selected}
                  detail={detail}
                  gateOn={accessState==='ready' && access.investCommitmentsEnabled}
                  actorId={actorId} permissions={queue.queues} scopeValid={scopeValid} confirmAction={confirmAction} distributionKeys={distributionKeys} canAct={ready}
                  onDecided={reloadAndReselect}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
