import React, { useCallback, useEffect, useState, useId, useRef } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import useJobs from '../hooks/useJobs';
import useAuth from '../hooks/useAuth';
import api from '../api/axios';
import toast from 'react-hot-toast';
import '../styles/JobDetailPage.css';
import PageMeta from '../components/PageMeta';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PreferredHelperBanner from '../components/PreferredHelperBanner';
import ReviewModal from '../components/reviews/ReviewModal';
import BidAcceptanceModal from '../components/BidAcceptanceModal';
import DisputeSubmissionModal from '../components/DisputeSubmissionModal';
import JobCancellationConfirmation from '../components/JobCancellationConfirmation';
import HelperCancellationConfirmation from '../components/HelperCancellationConfirmation';
import CancellationStats from '../components/CancellationStats';
import UserReputationCard from '../components/UserReputationCard';
import ReportModal from '../components/ReportModal';
import JobMaterialsPanel from '../components/JobMaterialsPanel';
import ApprovedJobMaterials from '../components/ApprovedJobMaterials';
import DiyKitPicker from '../components/DiyKitPicker';
import DirectPaymentRecordModal from '../components/DirectPaymentRecordModal';
import JobAutoExpiryWarning from '../components/JobAutoExpiryWarning';
import { useTranslation } from 'react-i18next';
import { analytics } from '../utils/analytics';
import { bidPrice, bidPriceLabel } from '../utils/bidMoney.mjs';
import { normalizeCurrency, currencyExponent } from '../shared/money.js';
import { detectLocale, formatDate, formatDateTime, formatMoney } from '../lib/format';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';

import JobImageViewer from '../components/JobImageViewer';
import { useJobDetailBids } from '../hooks/useJobDetailBids';
import { buildJobTimeline, buildJobWarranty, jobDetailView, jobList, jobMediaType, matchingHelpersPath, samePartyId } from '../utils/jobDetailModel';
import { bidNeedingReconfirm, canEditJob } from '../utils/jobEditModel';
import PaymentReauthorizationBanner from '../components/PaymentReauthorizationBanner';
import JobPaymentLayersPanel, { JobCashbackReceipt } from '../components/paymentLayers/JobPaymentLayersPanel';
import JobQuoteWorkspace from '../components/JobQuoteWorkspace';
import JobSuitabilityPreview from '../components/JobSuitabilityPreview';
import JobPortfolioConsent from '../components/JobPortfolioConsent';
import { JobWorkRecord } from '../components/HelperWorkPanel';
import HelperJobSupport from '../components/HelperJobSupport';
import { buildBookingSupportHandoff } from '../components/helperProfile/chat/supportEscalationHandoff';
import JobRescheduleProposals from '../components/JobRescheduleProposals';
import JobHandback from '../components/JobHandback';
import JobChangeRequests from '../components/JobChangeRequests';
import JobExceptions from '../components/JobExceptions';
import JobSkillEndorsements from '../components/JobSkillEndorsements';
import JobRevisionHistory from '../components/JobRevisionHistory';

// ─── Helpers ──────────────────────────────────────────────────────────────────
import { listManagedBusinesses, requestJobRefund, listJobRefundRequests } from '../api/businesses';
import { requestCustomerJobRefund, listCustomerJobRefundRequests } from '../api/jobs';
import { BidSnippets, postedBudget } from '../components/quick/QuickBidHelpers';
import SectionLoadError from '../components/SectionLoadError';

function formatBudget(job, t) {
  if (!job) return '-';
  if (job.budget_type === 'open' || (!job.budget_min && !job.budget_max)) return t('jobDetail.openToBids');
  const currency = normalizeCurrency(job.currency_code || job.settlement_currency);
  if (!currency) return '—';
  const moneyOptions = { currency, minimumFractionDigits: 0, maximumFractionDigits: currencyExponent(currency) };
  if (job.budget_type === 'hourly') {
    return t('jobDetail.hourlyRate', { amount: formatMoney(job.budget_min ?? job.budget_max, moneyOptions) });
  }
  const lo = formatMoney(job.budget_min ?? job.budget_max, moneyOptions);
  const hi = formatMoney(job.budget_max ?? job.budget_min, moneyOptions);
  if (lo === hi) return lo;
  return `${lo} – ${hi}`;
}

function timeAgo(dateStr) {
  if (!dateStr || !Number.isFinite(new Date(dateStr).getTime())) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  const relative = new Intl.RelativeTimeFormat(detectLocale(), { numeric: 'auto' });
  if (mins < 60) return relative.format(-Math.max(0, mins), 'minute');
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return relative.format(-hrs, 'hour');
  const days = Math.floor(hrs / 24);
  if (days < 7) return relative.format(-days, 'day');
  return formatDate(dateStr, { year: undefined });
}

function initials(name) {
  if (!name?.trim()) return '?';
  const parts = name.trim().split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

// Format name for privacy: "FirstName L." (first name + last initial only)
function formatNameForPrivacy(fullName) {
  if (!fullName?.trim()) return '';
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  // Return first name + last initial of last part
  const lastName = parts[parts.length - 1];
  const lastInitial = lastName[0]?.toUpperCase() || '';
  return `${parts[0]} ${lastInitial}.`;
}

function calendarDate(value) {
  const localDate = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value;
  return formatDate(localDate, { month: 'long' });
}

function daysUntil(dateStr) {
  if (!dateStr || !Number.isFinite(new Date(dateStr).getTime())) return null;
  const diff = new Date(dateStr).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86400000));
}

// ─── Component ────────────────────────────────────────────────────────────────
// Statuses where work is agreed or done, so a dispute is meaningful.
const DISPUTABLE_JOB_STATUSES = ['accepted', 'in_progress', 'pending_completion', 'completed', 'closed'];

// G-20: business-initiated refund requests. The owner asks for a refund on
// a paid job; the request always queues for platform-admin approval and the
// requester can never execute it. The business is the owner's business
// (jobs carry no business_id; the job belongs to the business via its client).
// G1-B8: a plain customer with no managed business files the same kind of
// request through the customer endpoint instead (POST /jobs/:id/
// refund-request), which queues the identical job_refund movement. The
// customer path is the default; the business path applies only when the
// owner has a managed business with refunds.request.
function JobRefundRequestSection({ job, fieldId }) {
  const { t } = useTranslation();
  // Static keys only: verify-i18n cannot resolve a concatenated key, and the
  // money-approval status domain is closed (pending/approved/rejected/
  // executed/failed per migration 865), so the lookup is exhaustive.
  const refundStatusLabels = {
    pending: t('jobDetail.refundStatus.pending'),
    approved: t('jobDetail.refundStatus.approved'),
    rejected: t('jobDetail.refundStatus.rejected'),
    executed: t('jobDetail.refundStatus.executed'),
    failed: t('jobDetail.refundStatus.failed'),
  };
  const [businessId, setBusinessId] = useState(null);
  const [requests, setRequests] = useState([]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [requestsError, setRequestsError] = useState(false);
  const [requestsRetry, setRequestsRetry] = useState(0);

  useEffect(() => {
    let current = true;
    const loadCustomerRequests = () => {
      listCustomerJobRefundRequests(job.id).then((rows) => { if (current) { setRequests(rows); setRequestsError(false); } }).catch(() => { if (current) setRequestsError(true); });
    };
    listManagedBusinesses()
      .then((businesses) => {
        if (!current) return;
        const owned = businesses.find((b) => b.role === 'owner')
          || businesses.find((b) => (b.permissions || []).includes('refunds.request'));
        if (owned) {
          setBusinessId(owned.id);
          listJobRefundRequests(owned.id, job.id).then((rows) => { if (current) { setRequests(rows); setRequestsError(false); } }).catch(() => { if (current) setRequestsError(true); });
        } else {
          loadCustomerRequests();
        }
      })
      .catch(() => { if (current) loadCustomerRequests(); });
    return () => { current = false; };
  }, [job.id, requestsRetry]);

  const submit = async () => {
    if (submitting) return;
    const cleanReason = reason.trim();
    if (!cleanReason) { setError(t('jobDetail.refundReasonRequired')); return; }
    const parsed = amount.trim() === '' ? null : Number(amount);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed <= 0)) { setError(t('jobDetail.refundAmountInvalid')); return; }
    setError(null);
    setSubmitting(true);
    try {
      const payload = { reason: cleanReason, idempotencyKey: `job-refund-${job.id}-${Date.now()}` };
      if (parsed === null) payload.fullRefund = true;
      else payload.amount_cents = Math.round(parsed * 100);
      if (businessId) {
        await requestJobRefund(businessId, job.id, payload);
      } else {
        await requestCustomerJobRefund(job.id, payload);
      }
      toast.success(t('jobDetail.refundRequestQueued'));
      setAmount(''); setReason('');
      if (businessId) {
        listJobRefundRequests(businessId, job.id)
          .then((rows) => { setRequests(rows); setRequestsError(false); })
          .catch(() => setRequestsError(true));
      } else {
        listCustomerJobRefundRequests(job.id)
          .then((rows) => { setRequests(rows); setRequestsError(false); })
          .catch(() => setRequestsError(true));
      }
    } catch (err) {
      setError(t('jobDetail.refundRequestFailed'));
    } finally { setSubmitting(false); }
  };

  return (
    <section className="jdp-card" aria-labelledby={`${fieldId}-refund`}>
      <h2 id={`${fieldId}-refund`} className="jdp-section-title">{t('jobDetail.refundTitle')}</h2>
      <p className="jdp-count">{t('jobDetail.refundHelp')}</p>
      {requestsError && (
        <div className="mb-3">
          <SectionLoadError compact onRetry={() => setRequestsRetry((n) => n + 1)} />
        </div>
      )}
      <>
        <label htmlFor={`${fieldId}-refund-amount`}>{t('jobDetail.refundAmountLabel')}</label>
        <div className="jdp-input-prefix">
          <span>{job.currency_code || job.settlement_currency || '—'}</span>
          <input id={`${fieldId}-refund-amount`} type="number" min="0" step="0.01" inputMode="decimal"
            placeholder={t('jobDetail.refundAmountPlaceholder')} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <label htmlFor={`${fieldId}-refund-reason`}>{t('jobDetail.refundReasonLabel')}</label>
        <textarea id={`${fieldId}-refund-reason`} className="jdp-modal-textarea" rows={3}
          placeholder={t('jobDetail.refundReasonPlaceholder')} value={reason} onChange={(e) => setReason(e.target.value)} />
        {error && <p role="alert" className="jdp-error">{error}</p>}
        <button type="button" className="jdp-btn-ghost" onClick={submit} disabled={submitting} data-track="ui.573dfef74b.18">
          {submitting ? t('jobDetail.refundSubmitting') : t('jobDetail.requestRefund')}
        </button>
      </>
      {requests.length > 0 && <div className="jdp-refund-list">
        <h3 className="jdp-small-heading">{t('jobDetail.refundRequestsHeading')}</h3>
        {requests.map((r) => (
          <div key={r.id} className="jdp-refund-row">
            <span>{formatMoney(r.amountCents / 100, { currency: r.currencyCode || 'USD' })}</span>
            <span>{refundStatusLabels[r.status] || r.status}</span>
            <span className="jdp-count">{r.reason}</span>
          </div>
        ))}
      </div>}
    </section>
  );
}

// D-1862 (G5-R19): internal team notes on the job itself, for the
// assigned helper and linked business members only. The client never
// sees this section (A2, 2026-12-12 Group 6 audit); the server 404s
// anyone else, and the section hides itself then.
function JobTeamNotes({ jobId }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const { data: result } = await api.get(`/jobs/${encodeURIComponent(jobId)}/team-notes`);
      setData(result);
    } catch {
      setData({ denied: true });
    }
  }, [jobId]);
  useEffect(() => { load(); }, [load]);
  if (!data || data.denied) return null;
  return (
    <section className="jdp-card" aria-labelledby={`job-team-notes-${jobId}`}>
      <h2 id={`job-team-notes-${jobId}`} className="jdp-section-title">{t('jobDetail.teamNotes.title')}</h2>
      {!(data.notes || []).length ? <p>{t('jobDetail.teamNotes.empty')}</p> : (
        <ul className="g56-list">{data.notes.map((n) => (
          <li key={n.id}>{n.content} · {n.author || ''} · {new Date(n.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</li>
        ))}</ul>
      )}
      <div className="jdp-modal-actions">
        <label className="grow">{t('jobDetail.teamNotes.noteLabel')} <input value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} /></label>
        <button type="button" className="jdp-btn-ghost" disabled={busy || !text.trim()} onClick={async () => { setBusy(true); try { await api.post(`/jobs/${encodeURIComponent(jobId)}/team-notes`, { content: text.trim() }); setText(''); await load(); } catch { /* error surfaces on reload */ } finally { setBusy(false); } }} data-track="ui.573dfef74b.36">{t('jobDetail.teamNotes.post')}</button>
      </div>
    </section>
  );
}

export default function JobDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  // Reset job data, bid checks and dialogs immediately on job/account changes.
  return <JobDetailContent key={`${id}:${user?.id ?? 'guest'}`} />;
}

function JobDetailContent() {
  const { t } = useTranslation();
  const { t: accessT } = useTranslation('common');

  const URGENCY_MAP = {
    asap:       { label: t('jobDetail.urgencyASAP'), color: 'var(--color-error)', bg: 'var(--color-error-bg)' },
    this_week:  { label: t('jobDetail.urgencyWeek'),  color: 'var(--color-warning)', bg: 'var(--color-warning-bg)' },
    this_month: { label: t('jobDetail.urgencyMonth'), color: 'var(--color-warning)', bg: 'var(--color-warning-bg)' },
    flexible:   { label: t('jobDetail.urgencyFlexible'),   color: 'var(--color-success)', bg: 'var(--color-success-bg)' },
  };
  const JOB_TYPE_MAP = {
    one_time: t('jobDetail.oneTime'),
    recurring: t('jobDetail.recurring'),
    tier1_intro: t('jobDetail.oneTime'),
    tier2_standard: t('jobDetail.standard'),
    tier3_escrow: LAUNCH_VISIBILITY.jobEscrowLabels ? t('jobDetail.escrowProtected') : t('jobDetail.standard'),
  };
  const REQ_META = {
    license: { label: t('jobDetail.licensed'), icon: '🪪' },
    insurance: { label: t('jobDetail.insured'), icon: '🛡️' },
    skillLevel: { label: t('jobDetail.skilled'), icon: '⭐' },
    backgroundCheck: { label: t('jobDetail.backgroundCheck'), icon: '✅' },
    ownTools: { label: t('jobDetail.ownTools'), icon: '🔧' },
    crewSize: { label: t('jobDetail.crewRequired'), icon: '👥' },
  };
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, canApplyToJobs, needsOnboarding, hasHelperAccess } = useAuth();
  const { fetchJob, job, loading, error, createBid, getJobBids, assignHelper, startJob, completeJob, cancelJob, reconfirmBid, getJobRevisions } = useJobs();
  const [reconfirmLoading, setReconfirmLoading] = useState(false);

  const { bids, status: bidsStatus, loadBids } = useJobDetailBids(id, user?.id, getJobBids);
  const fieldId = useId();
  const cancelDialog = useRef(null);
  const [bidForm, setBidForm] = useState({ amount: '', message: '', eta_hours: '' });
  const [bidError, setBidError] = useState(null);
  const [bidLoading, setBidLoading] = useState(false);
  const [mediaIndex, setMediaIndex] = useState(null); // lightbox index
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelModal, setShowCancelModal] = useState(false);
  // G-15/G-16: arrival, no-show, and rework prompts.
  const [showNoShowPanel, setShowNoShowPanel] = useState(false);
  const [noShowReason, setNoShowReason] = useState('');
  const [whoNoShowed, setWhoNoShowed] = useState('other');
  const [noShowPending, setNoShowPending] = useState(false);
  // Group 1, item 20: aftercare instructions the helper leaves on completion.
  const [showAftercarePanel, setShowAftercarePanel] = useState(false);
  const [aftercareText, setAftercareText] = useState('');
  const [showChangesPanel, setShowChangesPanel] = useState(false);
  const [changesReason, setChangesReason] = useState('');
  const [showJobCancellationModal, setShowJobCancellationModal] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [reviewEligible, setReviewEligible] = useState(false);
  const [paymentRecordOpen, setPaymentRecordOpen] = useState(false);
  const [chatOpening, setChatOpening] = useState(false);

  // P1-136: open (or create) the job-scoped conversation instead of the bare inbox.
  async function openJobChat() {
    setChatOpening(true);
    try {
      const { data } = await api.post(`/messages/jobs/${id}/conversation`);
      const base = samePartyId(user?.id, job?.assigned_helper_id) ? '/helper/messages' : '/messages';
      navigate(data?.id ? `${base}/${data.id}` : base);
    } catch {
      toast.error(t('jobDetail.openChatFailed'));
    } finally {
      setChatOpening(false);
    }
  }
  // Bid acceptance scheduling modal
  const acceptingJobVersion = useRef(null);
  const [acceptingBid, setAcceptingBid] = useState(null); // bid object being accepted
  const [helperPolicies, setHelperPolicies] = useState(null); // cancellation policies for helper
  const [loadingPolicies, setLoadingPolicies] = useState(false);

  useEffect(() => { void fetchJob(id); }, [id, fetchJob]);

  useEffect(() => {
    let current = true;
    setReviewEligible(false);
    const involved = user && (samePartyId(user.id, job?.client_id) || samePartyId(user.id, job?.assigned_helper_id));
    if (involved && ['completed', 'closed'].includes(job?.status)) {
      api.get(`/reviews/jobs/${id}/eligibility`)
        .then(r => { if (current) setReviewEligible(r.data.eligible === true); })
        .catch(() => { if (current) setReviewEligible(false); });
    }
    return () => { current = false; };
  }, [job?.status, job?.client_id, job?.assigned_helper_id, user?.id, id]);

  // Work agreement entry point (review P1 area 3): parties of an assigned job
  // can open the existing agreement or start one.
  const [agreementInfo, setAgreementInfo] = useState(null);
  useEffect(() => {
    let current = true;
    setAgreementInfo(null);
    const involved = user && job?.assigned_helper_id
      && (samePartyId(user.id, job?.client_id) || samePartyId(user.id, job?.assigned_helper_id));
    if (involved && !['cancelled', 'draft'].includes(job?.status)) {
      api.get(`/work-agreements/by-job/${id}`)
        .then((r) => {
          if (!current) return;
          const a = r.data?.agreement;
          const mine = r.data?.myRole && (r.data?.signatures || []).some((sig) => sig.signer_role === r.data.myRole);
          // G1-A3: carry the agreement's warranty fields for the summary
          // card; without an agreement the card shows the platform default.
          setAgreementInfo(a ? { id: a.id, status: a.status, needsMySignature: a.status === 'pending_signatures' && !mine, warrantyMonths: a.warranty_months, warrantyTerms: a.warranty_terms, reimbursementTerms: a.reimbursement_terms } : { id: null });
        })
        .catch(() => { if (current) setAgreementInfo(null); });
    }
    return () => { current = false; };
  }, [job?.status, job?.client_id, job?.assigned_helper_id, user?.id, id]);

  useEffect(() => {
    if (!showCancelModal) return;
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cancelDialog.current?.querySelector('textarea')?.focus();
    const keydown = event => {
      if (event.key === 'Escape' && !actionLoading) setShowCancelModal(false);
      if (event.key === 'Tab') {
        const controls = [...cancelDialog.current.querySelectorAll('textarea, button:not(:disabled)')];
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); document.body.style.overflow = overflow; if (opener?.isConnected) opener.focus(); };
  }, [showCancelModal, actionLoading]);

  async function handleBidSubmit(e) {
    e.preventDefault();
    const bidCurrency = normalizeCurrency(job?.settlement_currency || job?.currency_code);
    if (!bidCurrency || !jobDetailView({ job, user, bids, bidsStatus, canApplyToJobs, hasHelperAccess }).canSubmitBid) return;
    setBidLoading(true);
    setBidError(null);
    try {
      await createBid({
        job_id: id,
        amount: parseFloat(bidForm.amount),
        currency_code: bidCurrency,
        message: bidForm.message,
        estimated_hours: parseInt(bidForm.eta_hours, 10),
        // The job terms this bid is priced against; the server refuses a bid
        // on a stale revision so the helper reviews the latest details first.
        ...(job?.revision != null ? { job_revision: job.revision } : {}),
      });
      analytics.bidPlaced(id, parseFloat(bidForm.amount));
      setBidForm({ amount: '', message: '', eta_hours: '' });
      loadBids();
      fetchJob(id);
    } catch (err) {
      if (err.response?.data?.code === 'job_changed') {
        setBidError(t('jobEdit.bidJobChanged'));
        fetchJob(id);
      } else if (err.response?.data?.code === 'access_required') {
        // Progressive access (WP-026): bidding needs an approved helper application.
        setBidError('access_required');
      } else {
        setBidError(err.response?.data?.error || t('jobDetail.bidFailed'));
      }
    } finally {
      setBidLoading(false);
    }
  }

  // P1-134: a quote accepted in chat lands here as ?acceptBid=<id>; open the normal
  // acceptance flow so payment + assignment go through the bid path.
  const [searchParams, setSearchParams] = useSearchParams();
  const acceptBidParam = searchParams.get('acceptBid');
  useEffect(() => {
    if (!acceptBidParam || !Array.isArray(bids) || !samePartyId(user?.id, job?.client_id)) return;
    const target = bids.find(b => String(b.id) === String(acceptBidParam) && b.status === 'pending');
    if (!target) return;
    const next = new URLSearchParams(searchParams);
    next.delete('acceptBid');
    setSearchParams(next, { replace: true });
    void handleAcceptClick(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acceptBidParam, bids, job?.client_id, user?.id]);

  // Opens the BidAcceptanceModal (payment method selection step) before calling assignHelper.
  async function handleAcceptClick(bid) {
    if (!bidPrice(bid) || !bid.updated_at) {toast.error(t('jobDetail.retryBids'));loadBids();return;}
    acceptingJobVersion.current = job?.version ?? null;
    setLoadingPolicies(true);
    try {
      // Fetch helper's cancellation policies (path must NOT include /api/ prefix)
      const { data } = await api.get('/helper-settings/policies', {
        params: { helper_id: bid.helper_id }
      });
      setHelperPolicies(data.data);
    } catch (err) {
      // Policies are informational — don't block the modal from opening
      console.error('Failed to fetch helper policies (non-blocking):', err);
      setHelperPolicies(null);
    } finally {
      setLoadingPolicies(false);
      // Always open the modal — policies are optional
      setAcceptingBid(bid);
    }
  }

  // Called by BidAcceptanceModal once the customer selects a payment method.
  async function handleAssign(bidId, paymentMethod, scheduledStart = null, scheduledEnd = null) {
    setAcceptingBid(null);
    setHelperPolicies(null);
    setActionLoading(true);
    try {
      const reviewed = bidPrice(acceptingBid);
      if (!reviewed || !acceptingBid.updated_at) throw new Error('Bid review unavailable; reload the bid');
      await assignHelper(bidId, paymentMethod, scheduledStart, scheduledEnd, acceptingJobVersion.current, {
        expected_bid_amount_cents: reviewed.amount, expected_bid_currency: reviewed.currency,
        expected_bid_updated_at: acceptingBid.updated_at,
      });
      fetchJob(id);
      loadBids();
      toast.success(t('jobDetail.helperAssigned'));
    } catch (err) {
      const errorMsg = getErrorMessage(err);
      toast.error(errorMsg);
      if (err.response?.data?.code==='bid_changed') {fetchJob(id);loadBids();}
      if (err.code === 'AUTH_EXPIRED' || err.code === 'NO_TOKEN') {
        setTimeout(() => navigate('/login'), 2000);
      }
    } finally {
      setActionLoading(false);
    }
  }

  async function handleClose() {
    setActionLoading(true);
    try {
      await api.post(`/jobs/${id}/close`);
      fetchJob(id);
      toast.success(t('jobDetail.jobClosed'));
    } catch (err) {
      const code = err.response?.data?.code;
      toast.error(code === 'dispute_open' ? t('jobDetail.closeBlockedDispute')
        : code === 'pending_payments' ? t('jobDetail.closeBlockedPayment')
        : getErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  }

  async function handleStart() {
    setActionLoading(true);
    try {
      await startJob(id);
      fetchJob(id);
      toast.success(t('jobDetail.jobStarted'));
    } catch (err) {
      const errorMsg = err?.response?.data?.code === 'customer_confirmation_required'
        ? t('jobDetail.customerConfirmsEscrow')
        : getErrorMessage(err);
      toast.error(errorMsg);
      // Handle auth errors - redirect to login
      if (err.code === 'AUTH_EXPIRED' || err.code === 'NO_TOKEN') {
        setTimeout(() => navigate('/login'), 2000);
      }
    } finally {
      setActionLoading(false);
    }
  }

  async function handleComplete() {
    setActionLoading(true);
    try {
      const result = await completeJob(id, aftercareText.trim() ? { aftercare_instructions: aftercareText.trim() } : undefined);
      setShowAftercarePanel(false);
      setAftercareText('');
      fetchJob(id);
      toast.success(t(result?.pending_confirmation ? 'jobDetail.completionRequested' : 'jobDetail.jobCompleted'));
    } catch (err) {
      const errorMsg = getErrorMessage(err);
      toast.error(errorMsg);
      // Handle auth errors - redirect to login
      if (err.code === 'AUTH_EXPIRED' || err.code === 'NO_TOKEN') {
        setTimeout(() => navigate('/login'), 2000);
      }
    } finally {
      setActionLoading(false);
    }
  }

  // G-15: the assigned helper marks arrival; the customer is notified.
  async function handleArrive() {
    setActionLoading(true);
    try {
      const { data } = await api.post(`/jobs/${id}/arrive`);
      fetchJob(id);
      // G4R-B4 (D-2018): a late arrival is flagged, not hidden.
      toast.success(data?.arrival?.late
        ? t('helperG4.timeGuards.arrivalLate', { minutes: data.arrival.late_by_minutes })
        : t('jobDetail.arrivedRecorded'));
    } catch (err) {
      const code = err?.response?.data?.code;
      toast.error(code === 'arrival_too_early' ? t('helperG4.timeGuards.arrivalTooEarly')
        : code === 'arrival_window_passed' ? t('helperG4.timeGuards.arrivalWindowPassed')
        : getErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  }

  // D-451 (270, G5-4): the assigned helper confirms attendance; the exact
  // address is only revealed after this stamp exists (see serializeJob).
  async function handleConfirmAttendance() {
    setActionLoading(true);
    try {
      await api.post(`/jobs/${id}/attendance`);
      fetchJob(id);
      toast.success(t('jobDetail.attendanceConfirmed'));
    } catch (err) {
      toast.error(err?.response?.data?.code === 'attendance_window_passed'
        ? t('helperG4.errorCodes.attendance_window_passed') : getErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  }

  // D-1855 (G5-R23): the client confirms the helper showed up, upgrading
  // a self-attested stamp to customer_confirmed. Optional, never a gate.
  async function handleCustomerConfirmAttendance() {
    setActionLoading(true);
    try {
      await api.post(`/jobs/${id}/attendance/customer-confirm`);
      fetchJob(id);
      toast.success(t('jobDetail.attendanceCustomerConfirmed'));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  }

  // G-15: either party marks a no-show (terminal). A reason is required.
  async function handleNoShow() {
    if (!noShowReason.trim()) {
      toast.error(t('jobDetail.noShowReasonRequired'));
      return;
    }
    setActionLoading(true);
    try {
      const res = await api.post(`/jobs/${id}/no-show`, { reason: noShowReason.trim(), who_no_showed: whoNoShowed });
      setShowNoShowPanel(false);
      setNoShowReason('');
      fetchJob(id);
      // Self-report waits for the other party to confirm (202).
      if (res.status === 202 || whoNoShowed === 'self') {
        setNoShowPending(true);
        toast.success(t('helperG4.noShow.pending'));
      } else {
        toast.success(t('jobDetail.noShowRecorded'));
      }
    } catch (err) {
      const code = err?.response?.data?.code;
      const known = ['no_show_too_early', 'attendance_window_passed', 'no_show_subject_invalid',
        'no_show_self_confirm_forbidden', 'no_show_report_not_found', 'no_show_report_closed',
        'business_capacity_reached', 'business_daily_limit'];
      toast.error(known.includes(code) ? t(`helperG4.errorCodes.${code}`) : getErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  }

  async function handleNoShowConfirm(action) {
    setActionLoading(true);
    try {
      await api.post(`/jobs/${id}/no-show/confirm`, { action });
      setNoShowPending(false);
      fetchJob(id);
      toast.success(t(action === 'confirm' ? 'helperG4.noShow.confirmed' : 'helperG4.noShow.rejected'));
    } catch (err) {
      const code = err?.response?.data?.code;
      const known = ['no_show_self_confirm_forbidden', 'no_show_report_not_found', 'no_show_report_closed'];
      toast.error(known.includes(code) ? t(`helperG4.errorCodes.${code}`) : getErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  }

  // G-16: the customer asks for changes on a completion request instead of
  // opening a dispute. The job returns to in progress and the 72h
  // auto-confirm clock pauses.
  async function handleRequestChanges() {
    if (!changesReason.trim()) {
      toast.error(t('jobDetail.changesReasonRequired'));
      return;
    }
    setActionLoading(true);
    try {
      await api.post(`/jobs/${id}/request-changes`, { reason: changesReason.trim() });
      setShowChangesPanel(false);
      setChangesReason('');
      fetchJob(id);
      toast.success(t('jobDetail.changesRequested'));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  }

  // G-15: rebook after a no-show by opening the post-job flow prefilled
  // from this job.
  function handleRebook() {
    navigate('/post-job', {
      state: {
        bookingPrefill: {
          serviceName: job?.title || '',
          description: job?.description || '',
          locationInput: job?.location_address || '',
        },
      },
    });
  }

  async function handleCancel() {
    setActionLoading(true);
    try {
      await cancelJob(id, cancelReason.trim() || null);
      fetchJob(id);
      setShowCancelModal(false);
      toast.success(t('jobDetail.jobCancelled'));
    } catch (err) {
      const errorMsg = getErrorMessage(err);
      toast.error(errorMsg);
      // Handle auth errors - redirect to login
      if (err.code === 'AUTH_EXPIRED' || err.code === 'NO_TOKEN') {
        setTimeout(() => navigate('/login'), 2000);
      }
    } finally {
      setActionLoading(false);
    }
  }

  async function handleReconfirm(bid) {
    setReconfirmLoading(true);
    try {
      await reconfirmBid(bid.id, { job_revision: job?.revision });
      toast.success(t('jobEdit.reconfirmed'));
      loadBids();
      fetchJob(id);
    } catch (err) {
      toast.error(err.response?.data?.code === 'bid_expired' ? t('jobEdit.acceptBidExpired') : getErrorMessage(err));
    } finally {
      setReconfirmLoading(false);
    }
  }

  async function handleJobCancellation(feeData) {
    // Called after JobCancellationModal confirms cancellation
    setShowJobCancellationModal(false);
    fetchJob(id);
    loadBids();
  }

  // Helper function to extract error message
  function getErrorMessage(err) {
    const capacityCode = err.response?.data?.code;
    if (['helper_daily_capacity','helper_travel_conflict'].includes(capacityCode)) return t(`helperCapacity.${capacityCode}`);
    if (capacityCode === 'helper_unavailable') return t('helperCapacity.helper_unavailable');
    if (err.code === 'NO_TOKEN') {
      return t('jobDetail.sessionExpired');
    }
    if (err.code === 'AUTH_EXPIRED') {
      return t('jobDetail.sessionRedirect');
    }
    if (err.code === 'DISPUTE_OPEN') {
      return t('jobDetail.disputeOpen');
    }
    const serverCode = err.response?.data?.code;
    if (serverCode === 'bid_needs_reconfirm') return t('jobEdit.acceptNeedsReconfirm');
    if (serverCode === 'bid_expired') return t('jobEdit.acceptBidExpired');
    if (serverCode === 'payment_reauthorization_required') return t('jobPaymentReauth.blockedComplete');
    if (serverCode === 'attendance_required') return t('jobDetail.attendanceRequired');
    if (serverCode === 'precondition_failed' || serverCode === 'version_conflict') {
      fetchJob(id);
      return t('jobEdit.acceptJobChanged');
    }
    return err.message || err.response?.data?.error || t('jobDetail.operationFailed');
  }

  if (!job || error) return (
    <><Navbar /><main className="jdp-page jdp-state" aria-busy={loading || (!job && !error)}>
      {error ? <><h1>{t('jobDetail.loadFailed')}</h1><p>{t('jobDetail.loadFailedHelp')}</p>
        <button className="jdp-btn-primary" onClick={() => fetchJob(id)} disabled={loading} data-track="ui.573dfef74b.1">{t('jobDetail.retry')}</button>
        <Link className="jdp-btn-ghost" to="/jobs">{t('jobDetail.browseJobs')}</Link></>
        : <p role="status">{t('jobDetail.loadingJob')}</p>}
    </main><Footer /></>
  );

  const view = jobDetailView({ job, user, bids, bidsStatus, canApplyToJobs, needsOnboarding, reviewEligible, hasHelperAccess });
  const { isOwner, isHelper, isAssignedHelper, visibleBids, totalBids, action } = view;
  const partialBids = isOwner && bidsStatus === 'success' && totalBids > visibleBids.length;
  const acceptedBid = visibleBids.find(bid => bid.status === 'accepted');
  const acceptedPrice = bidPrice(acceptedBid);
  // G1-A4: chronological status timeline from the timestamps the job
  // payload already carries plus the earliest visible bid. Events that
  // have not happened yet are omitted, never fabricated.
  const timeline = buildJobTimeline(job, visibleBids);
  // G1-A3: warranty summary from the by-job agreement fetch. Null until
  // the fetch resolves and for viewers who are not a party, so the card
  // below never renders for strangers or on a failed read.
  const warranty = buildJobWarranty(agreementInfo, job.status);
  const timelineLabels = {
    posted: t('jobDetail.timelinePosted'),
    bidsReceived: t('jobDetail.timelineBidsReceived'),
    accepted: t('jobDetail.timelineAccepted'),
    started: t('jobDetail.timelineStarted'),
    attendanceConfirmed: t('jobDetail.timelineAttendanceConfirmed'),
    changeOrderProposed: t('jobDetail.timelineChangeOrderProposed'),
    changeOrderApproved: t('jobDetail.timelineChangeOrderApproved'),
    changeOrderRejected: t('jobDetail.timelineChangeOrderRejected'),
    rescheduled: t('jobDetail.timelineRescheduled'),
    disputeOpened: t('jobDetail.timelineDisputeOpened'),
    completionRequested: t('jobDetail.timelineCompletionRequested'),
    noShow: t('jobDetail.timelineNoShow'),
    refundRequested: t('jobDetail.timelineRefundRequested'),
    refundIssued: t('jobDetail.timelineRefundIssued'),
    completed: t('jobDetail.timelineCompleted'),
    cancelled: t('jobDetail.timelineCancelled'),
    expired: t('jobDetail.postingExpired'),
  };
  const ownBidToReconfirm = !isOwner && isHelper ? bidNeedingReconfirm(visibleBids, user, job) : null;
  const showRevisions = Number(job.revision) > 1 || Number(job.version) > 1;
  const canSeeRevisions = showRevisions && (isOwner || isAssignedHelper || Boolean(visibleBids.length));
  const visibleRequirements = jobList(job.requirements).filter(requirement => typeof requirement === 'object' &&
    (requirement.type !== 'backgroundCheck' || LAUNCH_VISIBILITY.backgroundChecks));
  const requiredSkills = jobList(job.required_skills).filter(skill => typeof skill === 'object' && skill.name);
  const mediaUrls = jobList(job.media_urls).filter(url => typeof url === 'string' && url.trim());
  const imageUrls = mediaUrls.filter(url => jobMediaType(url) === 'image');
  const urgencyMeta = URGENCY_MAP[job.is_urgent ? 'asap' : job.urgency];
  const jobTypeLabel = JOB_TYPE_MAP[job.job_type_label] || JOB_TYPE_MAP[job.job_type] || job.job_type_label;
  const location = [job.location_city, job.location_state].filter(Boolean).join(', ');
  const daysLeft = daysUntil(job.expires_at);
  // Item 23: status comes from the one derived posting truth, so an
  // expired posting never reads Accepting Bids beside Posting expired.
  const statusLabel = t(`jobDetail.${view.statusKey}`);
  const focusSection = target => { const node = document.getElementById(`${fieldId}-${target}`); node?.focus(); node?.scrollIntoView({ behavior: 'auto', block: 'start' }); };
  const actionLabels = { reviewBids: 'reviewBids', findHelpers: 'findHelpers', bid: 'placeBid', onboarding: 'completeProfile', manageBid: 'manageBid', start: 'startJob', messages: 'openMessages', payment: 'recordDirectPayment', complete: 'markComplete', signIn: 'signInToBid', retry: 'retryBids', repost: 'repostJob' };
  const actionHelp = { reviewBids: 'reviewBidsHelp', findHelpers: 'findHelpersHelp', bid: 'placeBidHelp', onboarding: 'completeProfileHelp', manageBid: 'manageBidHelp', start: 'chosenHelp', messages: 'messagesHelp', payment: 'directPaymentHelp', complete: 'completeHelp', signIn: 'signInHelp', retry: 'bidsFailed', repost: 'repostJobHelp' };
  function runNextStep() {
    if (action === 'reviewBids') focusSection('bids');
    else if (action === 'bid') focusSection('bid-form');
    else if (action === 'findHelpers') navigate(matchingHelpersPath(job.required_skills));
    else if (action === 'onboarding') navigate('/dashboard');
    else if (action === 'manageBid') navigate('/my-bids');
    else if (action === 'messages') void openJobChat();
    else if (action === 'signIn') navigate(`/login?next=${encodeURIComponent(`/jobs/${id}`)}`);
    else if (action === 'start') handleStart();
    else if (action === 'complete') handleComplete();
    else if (action === 'payment' && acceptedPrice) setPaymentRecordOpen(true);
    else if (action === 'retry') loadBids();
    else if (action === 'repost') navigate(`/post-job?flow=quick&repost=${encodeURIComponent(id)}`);
  }
  const requirementsCard = (visibleRequirements.length > 0 || requiredSkills.length > 0) && (
    <section className="jdp-card" aria-labelledby={`${fieldId}-requirements`}>
      <h2 id={`${fieldId}-requirements`} className="jdp-section-title">{t('jobDetail.requirements')}</h2>
      {visibleRequirements.length > 0 && <><p className="jdp-req-note">{t('jobDetail.requirementsHelp')}</p>
              <div className="jdp-req-grid">
                {visibleRequirements.map((r, i) => {
                  const meta = REQ_META[r.type] || { label: r.type, icon: '📌' };
                  return (
                    <div key={i} className="jdp-req-chip">
                      <span className="jdp-req-icon">{meta.icon}</span>
                      <div>
                        <div className="jdp-req-label">{meta.label}</div>
                        {r.detail?.licenseType && <div className="jdp-req-detail">{r.detail.licenseType}</div>}
                        {r.detail?.minCoverage  && <div className="jdp-req-detail">{t('jobDetail.coverage', { amount: r.detail.minCoverage })}</div>}
                        {r.detail?.minLevel     && <div className="jdp-req-detail">{t('jobDetail.skillLevelValue', { level: r.detail.minLevel })}</div>}
                        {r.detail?.minCrew      && <div className="jdp-req-detail">{t('jobDetail.minimumCrew', { count: r.detail.minCrew })}</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
      </>}
      {requiredSkills.length > 0 && <><h3 className="jdp-small-heading">{t('jobDetail.requiredSkills')}</h3>
        <div className="jdp-skills">{requiredSkills.map((skill, index) => <span className="jdp-meta-pill" key={skill.id ?? index}>{skill.name}</span>)}</div></>}
    </section>
  );
  const bidsCard = (isOwner || isHelper || visibleBids.length > 0) && (
    <section className="jdp-card" aria-labelledby={`${fieldId}-bids`} aria-busy={bidsStatus === 'loading'}>
      <h2 id={`${fieldId}-bids`} tabIndex={-1} className="jdp-section-title">{isOwner ? t('jobDetail.bidsHeading') : t('jobDetail.ownBidHeading')}</h2>
      {isOwner && totalBids !== null && <p className="jdp-count">{t('jobDetail.bidCount', { count: totalBids })}</p>}
      {partialBids && <p className="jdp-count">{t('jobDetail.partialBids', { visible: visibleBids.length, total: totalBids })}</p>}
      {bidsStatus === 'loading' && <p role="status">{t('jobDetail.loadingBids')}</p>}
      {bidsStatus === 'error' && <div role="alert"><p>{t('jobDetail.bidsFailed')}</p>
        <button type="button" className="jdp-btn-ghost" onClick={loadBids} data-track="ui.573dfef74b.2">{t('jobDetail.retry')}</button></div>}
      {bidsStatus === 'success' && (visibleBids.length === 0 ? <p className="jdp-empty-bids">{t(`jobDetail.${!isOwner ? 'noOwnBid' : totalBids > 0 ? 'noVisibleBids' : view.biddable && job.status === 'published' ? 'noBidsOpen' : 'noBidsClosed'}`)}</p> : (
                <div className="jdp-bids-list">
                  {visibleBids.map(bid => (
                    <div key={bid.id} className={`jdp-bid-card ${bid.status}`}>
                      <div className="jdp-bid-helper">
                        {bid.helper_avatar
                          ? <img src={bid.helper_avatar} alt="" className="jdp-bid-avatar" />
                          : <div className="jdp-bid-avatar jdp-bid-avatar-initials">{initials(bid.helper_name)}</div>
                        }
                        <div className="jdp-bid-helper-info">
                          <span className="jdp-bid-helper-name">{formatNameForPrivacy(bid.helper_name)}</span>
                          <div className="jdp-bid-helper-stats">
                            {bid.helper_rating && (
                              <span>⭐ {Number(bid.helper_rating).toFixed(1)}</span>
                            )}
                            {bid.jobs_completed > 0 && (
                              <span>✓ {t('jobDetail.jobsDone', { count: bid.jobs_completed })}</span>
                            )}
                          </div>
                        </div>
                        <div className="jdp-bid-right">
                          <div className="jdp-bid-amount">{bidPriceLabel(bid, detectLocale(), t('myBids.noAmount'))}</div>
                          <div className="jdp-bid-eta">⏱ {t('jobDetail.hoursEstimated', { hours: bid.eta_hours ?? bid.estimated_hours })}</div>
                          <span className={`jdp-bid-status ${bid.status}`}>{t(`jobDetail.bidStatus.${bid.status}`, { defaultValue: bid.status })}</span>
                          {bid.status === 'pending' && bid.needs_reconfirm && <span className="jdp-bid-status pending">{t('jobEdit.awaitingReconfirm')}</span>}
                        </div>
                      </div>
                      {bid.message && <p className="jdp-bid-message">"{bid.message}"</p>}
                      {/* Helper's proposed available times (from BidAvailability) */}
                      {Array.isArray(bid.available_times) && bid.available_times.length > 0 && (
                        <div className="jdp-bid-availability">
                          <span className="jdp-bid-avail-label">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                            {t('jobDetail.helperAvailability')}
                          </span>
                          {bid.available_times.slice(0, 3).map((slot, i) => (
                            <span key={i} className="jdp-bid-avail-pill">
                              {formatDate(`${slot.date}T12:00:00`, { weekday: 'short', year: undefined })}
                              {slot.start ? ` · ${slot.start}` : ''}
                            </span>
                          ))}
                          {bid.availability_note && (
                            <span className="jdp-bid-avail-note">{bid.availability_note}</span>
                          )}
                        </div>
                      )}
                      <div className="jdp-bid-footer">
                        <span className="jdp-bid-date">{timeAgo(bid.created_at)}</span>
                        {isOwner && view.biddable && bid.status === 'pending' && (
                          <button
                            className="jdp-btn-accept"
                            onClick={() => handleAcceptClick(bid)}
                            disabled={actionLoading || loading || loadingPolicies || !bidPrice(bid) || Boolean(bid.needs_reconfirm)}
                            title={bid.needs_reconfirm ? t('jobEdit.acceptNeedsReconfirm') : undefined} data-track="ui.573dfef74b.3"
                          >
                            {t('jobDetail.acceptBid')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
      ))}
    </section>
  );

  return (
    <><Navbar /><main className="jdp-page" aria-busy={loading}>
      <PageMeta title={job.title || t('jobDetail.details')} description={job.description?.slice(0, 155) || t('jobDetail.metaDescription')} url={`https://oxsteed.com/jobs/${id}`} noIndex />
      <div className="jdp-topbar"><Link className="jdp-back" to="/jobs">‹ {t('jobDetail.backToJobs')}</Link>
        <span className="jdp-id">JOB-{String(id).slice(0, 8).toUpperCase()}</span></div>
      <section className="jdp-card jdp-summary" aria-labelledby={`${fieldId}-title`}>
        <div className="jdp-summary-content"><div className="jdp-hero-chips">
          {job.category_name && <span className="jdp-chip jdp-chip-cat">{job.category_name}</span>}
          <span className="jdp-chip jdp-status" data-status={view.effectiveStatus}>{statusLabel}</span></div>
          <h1 id={`${fieldId}-title`} className="jdp-title">{job.title || t('jobDetail.details')}</h1>
          <dl className="jdp-meta-strip">
            {location && <div><dt>{t('jobs.location')}</dt><dd>{location}</dd></div>}
            {urgencyMeta && <div><dt>{t('jobs.urgency')}</dt><dd style={{ color: urgencyMeta.color }}>{urgencyMeta.label}</dd></div>}
            {jobTypeLabel && <div><dt>{t('jobDetail.jobType')}</dt><dd>{jobTypeLabel}</dd></div>}
          </dl><p className="jdp-description">{job.description}</p>
          {Number(job.revision) > 1 && <p className="jdp-count">{t('jobEdit.updatedNotice', { revision: job.revision })}</p>}
        </div>
        <div className="jdp-budget"><h2>{t('jobDetail.budgetLabel')}</h2><p className="jdp-budget-value">{formatBudget(job, t)}</p>{job.settlement_currency && job.settlement_currency !== job.currency_code && <p>{t('activity.currency')}: {job.settlement_currency}</p>}
          {job.budget_type === 'open' && <p>{t('jobDetail.openBudgetHelp')}</p>}
          {job.budget_type === 'hourly' && <p>{t('jobDetail.hourlyBudgetHelp')}</p>}
        </div>
      </section>
      {view.postingExpired && (
        <section className="jdp-card jdp-expired" aria-labelledby={`${fieldId}-expired`}>
          <h2 id={`${fieldId}-expired`} className="jdp-section-title">{t('jobDetail.postingExpired')}</h2>
          <p>{t('jobDetail.postingExpiredHelp')}</p>
          <div className="jdp-expired-actions">
            {isOwner
              ? <Link className="jdp-btn-primary" to={`/post-job?flow=quick&repost=${encodeURIComponent(id)}`}>{t('jobDetail.repostJob')}</Link>
              : <Link className="jdp-btn-primary" to="/jobs">{t('jobDetail.browseJobs')}</Link>}
            {isOwner && canEditJob(job, user) && <Link className="jdp-btn-ghost" to={`/jobs/${id}/edit`}>{t('jobEdit.editJob')}</Link>}
          </div>
        </section>
      )}
      <div className="jdp-layout">
        <section className="jdp-card jdp-next-step" aria-labelledby={`${fieldId}-next-step`}>
          <h2 id={`${fieldId}-next-step`} className="jdp-section-title">{t('jobDetail.nextStep')}</h2>
          {action ? <><p>{t(`jobDetail.${actionHelp[action] || 'reviewHelp'}`)}</p>
            {action === 'review' ? <ReviewModal jobId={id} revieweeName={isOwner ? (formatNameForPrivacy(job.helper_name) || t('jobDetail.yourHelper')) : (formatNameForPrivacy(job.client_name) || t('jobDetail.yourCustomer'))} onComplete={() => setReviewEligible(false)} />
              : <button type="button" className="jdp-btn-primary" onClick={runNextStep} disabled={actionLoading || loading || (action === 'payment' && !acceptedPrice)} data-track="ui.573dfef74b.4">{actionLoading ? t('jobDetail.processing') : t(`jobDetail.${actionLabels[action]}`)}</button>}
          </> : <p role="status">{t(`jobDetail.${['loading', 'idle'].includes(bidsStatus) && user && view.biddable ? 'checkingBids' : 'noNextStep'}`)}</p>}
          {view.expiryDaysLeft !== null && <JobAutoExpiryWarning status={job.status} acceptedAt={job.accepted_at} daysUntilExpiry={view.expiryDaysLeft} />}
          {view.completionPending && <p role="status" className="jdp-completion-pending">
            {isOwner
              ? t('jobDetail.completionPendingOwner', { date: job.completion_auto_confirm_at ? formatDate(job.completion_auto_confirm_at, { locale: detectLocale() }) : '' })
              : t('jobDetail.completionPendingHelper')}
          </p>}
          {isOwner && job.status === 'accepted' && <Link className="jdp-btn-ghost" to="/messages">{t('jobDetail.openMessages')}</Link>}
          {agreementInfo && (agreementInfo.id
            ? <Link className={agreementInfo.needsMySignature ? 'jdp-btn-primary' : 'jdp-btn-ghost'} to={`/agreements/${agreementInfo.id}`}>
                {agreementInfo.needsMySignature ? t('jobDetail.signWorkAgreement') : t('jobDetail.viewWorkAgreement')}
              </Link>
            : <Link className="jdp-btn-ghost" to={`/agreements/new?jobId=${encodeURIComponent(id)}`}>{t('jobDetail.createWorkAgreement')}</Link>)}
          {isOwner && canEditJob(job, user) && <Link className="jdp-btn-ghost" to={`/jobs/${id}/edit`}>{t('jobEdit.editJob')}</Link>}
          {(isOwner || isAssignedHelper || job.can_message_job) && job.assigned_helper_id && action !== 'messages' && <button type="button" className="jdp-btn-ghost" onClick={openJobChat} disabled={chatOpening} data-track="ui.573dfef74b.5">{t('jobDetail.openJobChat')}</button>}
          {(view.canCancelBeforeAcceptance || view.canCancelAfterAcceptance) && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-danger" onClick={() => view.canCancelBeforeAcceptance ? setShowCancelModal(true) : setShowJobCancellationModal(true)} disabled={actionLoading || loading || (view.canCancelAfterAcceptance && !acceptedBid)} data-track="ui.573dfef74b.6">{t('jobDetail.cancelJob')}</button>
            {view.canCancelAfterAcceptance && !acceptedBid && bidsStatus === 'error' && <button type="button" className="jdp-btn-ghost" onClick={loadBids} data-track="ui.573dfef74b.7">{t('jobDetail.retryBids')}</button>}
          </div>}
          {view.canHelperComplete && <div className="jdp-secondary-action jdp-helper-complete-action">
            <button type="button" className="jdp-btn-ghost" onClick={() => setShowAftercarePanel((v) => !v)} disabled={actionLoading || loading} data-track="ui.573dfef74b.8">{t('jobDetail.helperMarkDone')}</button>
          </div>}
          {/* Group 1, item 20: the helper leaves aftercare instructions with
              the completed work; the customer reads them below. */}
          {showAftercarePanel && <div className="jdp-card" role="group" aria-label={t('jobDetail.helperMarkDone')}>
            <label htmlFor={`${fieldId}-aftercare`}>{t('jobDetail.aftercareLabel')}</label>
            <textarea id={`${fieldId}-aftercare`} rows={3} maxLength={2000} value={aftercareText}
              onChange={(e) => setAftercareText(e.target.value)} placeholder={t('jobDetail.aftercarePlaceholder')} />
            <p className="jd-aftercare-hint">{t('jobDetail.aftercareHint')}</p>
            <div className="jdp-modal-actions">
              <button type="button" className="jdp-btn-primary" onClick={handleComplete} disabled={actionLoading} data-track="ui.573dfef74b.26">{t('jobDetail.confirmComplete')}</button>
              <button type="button" className="jdp-btn-ghost" onClick={() => setShowAftercarePanel(false)} data-track="ui.573dfef74b.27">{t('common.cancel')}</button>
            </div>
          </div>}
          {job.status === 'completed' && job.aftercare_instructions && <div className="jdp-card" role="region" aria-label={t('jobDetail.aftercareTitle')}>
            <h3>{t('jobDetail.aftercareTitle')}</h3>
            <p className="jd-aftercare-text">{job.aftercare_instructions}</p>
          </div>}
          {/* Group 1, item 25: the owner's private notes. The server
              strips private_notes for every other viewer (jobSerializer
              OWNER_ONLY), so this block is owner-only by construction;
              it never renders for helpers, recipients, or the public. */}
          {isOwner && job.private_notes && <div className="jdp-card" role="region" aria-label={t('jobDetail.privateNotesTitle')}>
            <h3>{t('jobDetail.privateNotesTitle')}</h3>
            <p className="jd-aftercare-text">{job.private_notes}</p>
            <p className="jd-aftercare-hint">{t('jobDetail.privateNotesOnlyYou')}</p>
            {canEditJob(job, user) && <Link className="jdp-btn-ghost" to={`/jobs/${id}/edit`}>{t('jobDetail.privateNotesEdit')}</Link>}
          </div>}
          {/* G1-A3: warranty summary. Agreement terms when one exists (the
              View agreement link already sits in the actions above; filing
              happens on the agreement page), the 6-month platform default
              when none does, with the claim routed to support through the
              booking-linked Get help flow. */}
          {warranty && <div className="jdp-card" role="region" aria-label={t('jobDetail.warrantyTitle')}>
            <h3>{t('jobDetail.warrantyTitle')}</h3>
            <p><strong>{t('jobDetail.warrantyMonths')}:</strong>{' '}<span dir="ltr">{warranty.months}</span></p>
            {warranty.source === 'agreement' ? (<>
              {warranty.terms
                ? <p><strong>{t('jobDetail.warrantyTerms')}:</strong>{' '}{warranty.terms}</p>
                : <p className="jd-aftercare-hint">{t('jobDetail.warrantyNoTerms')}</p>}
              {warranty.reimbursementTerms && <p><strong>{t('jobDetail.warrantyReimbursement')}:</strong>{' '}{warranty.reimbursementTerms}</p>}
              <p className="jd-aftercare-hint">{t('jobDetail.warrantyPlatformNote')}</p>
              <div className="jdp-modal-actions">
                <Link className="jdp-btn-primary" to={`/agreements/${warranty.agreementId}`}>{t('jobDetail.warrantyFileClaim')}</Link>
              </div>
            </>) : (<>
              <p>{t('jobDetail.warrantyPlatformDefault')}</p>
              <p className="jd-aftercare-hint">{t('jobDetail.warrantyPlatformNote')}</p>
              <div className="jdp-modal-actions">
                <button type="button" className="jdp-btn-ghost" onClick={() => navigate(buildBookingSupportHandoff({ jobId: id, bookingLabel: job.title || null, returnTo: `/jobs/${id}` }))} data-track="ui.573dfef74b.34">{t('jobDetail.getHelp')}</button>
              </div>
            </>)}
          </div>}
          {/* D-451 (270, G5-4): the assigned helper confirms attendance; the
              exact address stays hidden until this stamp exists. */}
          {isAssignedHelper && ['accepted', 'in_progress'].includes(job.status) && !job.attendance_confirmed_at && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-ghost" onClick={handleConfirmAttendance} disabled={actionLoading || loading} data-track="ui.573dfef74b.28">{t('jobDetail.confirmAttendance')}</button>
          </div>}
          {isAssignedHelper && job.attendance_confirmed_at && <p role="status" className="jdp-completion-pending">
            {t('jobDetail.attendanceConfirmedAt', { time: new Date(job.attendance_confirmed_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}
          </p>}
          {(isOwner || isAssignedHelper) && job.attendance_confirmed_at && <p role="status" className="jdp-completion-pending">
            {job.attestation_method === 'customer_confirmed' ? t('jobDetail.attendanceCustomerConfirmedNote') : t('jobDetail.attendanceSelfAttestedNote')}
          </p>}
          {/* D-1855 (G5-R23): the client confirms the helper showed up. */}
          {isOwner && job.attendance_confirmed_at && job.attestation_method !== 'customer_confirmed' && ['accepted', 'in_progress'].includes(job.status) && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-ghost" onClick={handleCustomerConfirmAttendance} disabled={actionLoading || loading} data-track="ui.573dfef74b.35">{t('jobDetail.confirmAttendanceAsCustomer')}</button>
          </div>}
          {/* G-15: the assigned helper marks arrival; the customer sees it. */}
          {isAssignedHelper && ['accepted', 'in_progress'].includes(job.status) && !job.arrived_at && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-ghost" onClick={handleArrive} disabled={actionLoading || loading} data-track="ui.573dfef74b.18">{t('jobDetail.markArrived')}</button>
          </div>}
          {job.arrived_at && <p role="status" className="jdp-completion-pending">
            {t('jobDetail.arrivedAt', { time: new Date(job.arrived_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}
          </p>}
          {/* G-15: either party marks a no-show; the owner gets a rebook prompt. */}
          {(isOwner || isAssignedHelper) && ['accepted', 'in_progress'].includes(job.status) && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-ghost" onClick={() => setShowNoShowPanel((v) => !v)} disabled={actionLoading || loading} data-track="ui.573dfef74b.19">{t('jobDetail.markNoShow')}</button>
          </div>}
          {showNoShowPanel && <div className="jdp-card" role="group" aria-label={t('jobDetail.markNoShow')}>
            <label htmlFor={`${fieldId}-noshow-who`}>{t('helperG4.noShow.whoLabel')}</label>
            <select id={`${fieldId}-noshow-who`} value={whoNoShowed} onChange={(e) => setWhoNoShowed(e.target.value)}>
              <option value="other">{t('helperG4.noShow.whoOther')}</option>
              <option value="self">{t('helperG4.noShow.whoSelf')}</option>
            </select>
            <label htmlFor={`${fieldId}-noshow-reason`}>{t('jobDetail.noShowReasonLabel')}</label>
            <textarea id={`${fieldId}-noshow-reason`} rows={3} maxLength={500} value={noShowReason}
              onChange={(e) => setNoShowReason(e.target.value)} placeholder={t('jobDetail.noShowReasonPlaceholder')} />
            <div className="jdp-modal-actions">
              <button type="button" className="jdp-btn-primary" onClick={handleNoShow} disabled={actionLoading} data-track="ui.573dfef74b.20">{t('jobDetail.confirmNoShow')}</button>
              <button type="button" className="jdp-btn-ghost" onClick={() => setShowNoShowPanel(false)} data-track="ui.573dfef74b.21">{t('common.cancel')}</button>
            </div>
          </div>}
          {noShowPending && <p role="status" className="jdp-completion-pending">{t('helperG4.noShow.pending')}</p>}
          {(job.no_show_pending_report || job.pending_no_show_report || job.no_show_report?.status === 'pending') && (isOwner || isAssignedHelper) && <div className="jdp-card" role="group" aria-label={t('helperG4.noShow.confirmTitle')}>
            <p>{t('helperG4.noShow.confirmBody')}</p>
            <div className="jdp-modal-actions">
              <button type="button" className="jdp-btn-primary" onClick={() => handleNoShowConfirm('confirm')} disabled={actionLoading} data-track="ui.helperG4.noShow.confirm">{t('helperG4.noShow.confirm')}</button>
              <button type="button" className="jdp-btn-ghost" onClick={() => handleNoShowConfirm('reject')} disabled={actionLoading} data-track="ui.helperG4.noShow.reject">{t('helperG4.noShow.reject')}</button>
            </div>
          </div>}
          {job.status === 'no_show' && <p role="status" className="jdp-completion-pending">
            {t('jobDetail.noShowNotice', { reason: job.no_show_reason || '' })}
          </p>}
          {isOwner && ['no_show', 'completed'].includes(job.status) && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-primary" onClick={handleRebook} data-track="ui.573dfef74b.22">{t('jobDetail.rebookJob')}</button>
          </div>}
          {/* G-16: the customer asks for changes on a completion request
              instead of opening a dispute. */}
          {isOwner && job.status === 'in_progress' && job.completion_requested_at && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-ghost" onClick={() => setShowChangesPanel((v) => !v)} disabled={actionLoading || loading} data-track="ui.573dfef74b.23">{t('jobDetail.requestChanges')}</button>
          </div>}
          {showChangesPanel && <div className="jdp-card" role="group" aria-label={t('jobDetail.requestChanges')}>
            <label htmlFor={`${fieldId}-changes-reason`}>{t('jobDetail.changesReasonLabel')}</label>
            <textarea id={`${fieldId}-changes-reason`} rows={3} maxLength={2000} value={changesReason}
              onChange={(e) => setChangesReason(e.target.value)} placeholder={t('jobDetail.changesReasonPlaceholder')} />
            <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>{t('jobDetail.changesHint')}</p>
            <div className="jdp-modal-actions">
              <button type="button" className="jdp-btn-primary" onClick={handleRequestChanges} disabled={actionLoading} data-track="ui.573dfef74b.24">{t('jobDetail.sendChangesRequest')}</button>
              <button type="button" className="jdp-btn-ghost" onClick={() => setShowChangesPanel(false)} data-track="ui.573dfef74b.25">{t('common.cancel')}</button>
            </div>
          </div>}
          {job.change_request_reason && job.status === 'in_progress' && <p role="status" className="jdp-completion-pending">
            {t('jobDetail.changesRequestedNotice', { reason: job.change_request_reason })}
          </p>}
          {view.canClose && <div className="jdp-secondary-action jdp-close-action">
            <button type="button" className="jdp-btn-ghost" onClick={handleClose} disabled={actionLoading || loading} data-track="ui.573dfef74b.9">{t('jobDetail.closeJob')}</button>
          </div>}
          {/* P3-818: either party to an assigned job can open a dispute. */}
          {(isOwner || isAssignedHelper) && job.assigned_helper_id && DISPUTABLE_JOB_STATUSES.includes(job.status) && <div className="jdp-secondary-action jdp-dispute-action">
            <button type="button" className="jdp-btn-ghost" onClick={() => setDisputeModalOpen(true)} data-track="ui.573dfef74b.10">{t('jobDetail.openDispute')}</button>
          </div>}
        </section>
        <div className="jdp-main">
          <PreferredHelperBanner job={job} onChanged={()=>fetchJob(id)} />
          {(isOwner || isAssignedHelper) && job.assigned_helper_id && ['accepted', 'in_progress', 'completed', 'closed'].includes(job.status) && <JobWorkRecord jobId={id} />}
          {(isOwner || isAssignedHelper) && job.assigned_helper_id && <JobRescheduleProposals jobId={id} userId={user?.id} canPropose={job.status === 'accepted'} onChanged={() => fetchJob(id)} />}
          {(isOwner || isAssignedHelper) && job.assigned_helper_id && <JobChangeRequests jobId={id} userId={user?.id} isHelper={isAssignedHelper} canWrite={['accepted', 'in_progress'].includes(job.status)} currency={job.currency_code || 'USD'} onChanged={() => fetchJob(id)} />}
          {/* D-1864 (G5-R25): the exceptions section renders for any
              signed-in viewer; the component hides itself when the server
              does not admit them (client, helper, or linked member). */}
          {user && job.assigned_helper_id && <JobExceptions jobId={id} canRaise={['accepted', 'in_progress'].includes(job.status)} />}
          {user && !isOwner && job.assigned_helper_id && <JobTeamNotes jobId={id} />}
          {isAssignedHelper && job.status === 'accepted' && !job.arrived_at && <JobHandback jobId={id} onDone={(msg) => { toast.success(msg); navigate('/dashboard'); }} />}
          {isAssignedHelper && <HelperJobSupport jobId={id} />}
          {/* G1-B7: the customer files booking-linked support from the job
              detail. The helper-only entry above is unchanged. The server
              derives the booking from the job, so only the job id travels. */}
          {isOwner && <div className="jdp-secondary-action">
            <button type="button" className="jdp-btn-ghost" onClick={() => navigate(buildBookingSupportHandoff({ jobId: id, bookingLabel: job.title || null, returnTo: `/jobs/${id}` }))} data-track="ui.573dfef74b.29">{t('jobDetail.getHelp')}</button>
          </div>}
          {isOwner && job.assigned_helper_id && ['completed', 'closed'].includes(job.status) && <JobSkillEndorsements jobId={id} />}
          {(isOwner || (user && String(job.assigned_helper_id) === String(user.id))) && <PaymentReauthorizationBanner jobId={id} job={job} onResolved={() => fetchJob(id)} />}
          <JobPaymentLayersPanel job={job} isOwner={isOwner} isAssignedHelper={isAssignedHelper} onChanged={() => fetchJob(id)} />
          {isOwner && ['completed', 'closed'].includes(job.status) && <JobCashbackReceipt job={job} />}
          {ownBidToReconfirm && <section className="jdp-card jdp-reconfirm" role="status" aria-labelledby={`${fieldId}-reconfirm`}>
            <h2 id={`${fieldId}-reconfirm`} className="jdp-section-title">{t('jobEdit.reconfirmTitle')}</h2>
            <p>{t('jobEdit.reconfirmHelp')}</p>
            {ownBidToReconfirm.expires_at && <p className="jdp-count">{t('jobEdit.reconfirmBy', { date: formatDate(ownBidToReconfirm.expires_at, { month: 'long', hour: 'numeric', minute: '2-digit' }) })}</p>}
            <div className="jdp-modal-actions">
              <button type="button" className="jdp-btn-primary" onClick={() => handleReconfirm(ownBidToReconfirm)} disabled={reconfirmLoading} data-track="ui.573dfef74b.11">
                {reconfirmLoading ? t('jobDetail.processing') : t('jobEdit.reconfirmButton')}</button>
              <Link className="jdp-btn-ghost" to="/my-bids">{t('jobEdit.reviseBid')}</Link>
            </div>
          </section>}
          {isOwner && bidsCard}
          <JobQuoteWorkspace jobId={id} isOwner={isOwner} />
          {!isOwner && <JobSuitabilityPreview jobId={id} />}
          {(isOwner || isAssignedHelper) && job.assigned_helper_id && ['completed', 'closed'].includes(job.status) && <JobPortfolioConsent jobId={id} />}
          {isOwner && ['accepted', 'in_progress', 'completed', 'closed', 'no_show', 'cancelled'].includes(job.status) && <JobRefundRequestSection job={job} fieldId={fieldId} />}
          {timeline.length > 0 && <section className="jdp-card" aria-labelledby={`${fieldId}-timeline`}>
            <h2 id={`${fieldId}-timeline`} className="jdp-section-title">{t('jobDetail.timelineHeading')}</h2>
            <ol className="jdp-timeline">
              {timeline.map(event => (
                <li key={event.key} className="jdp-timeline-item" data-event={event.key}>
                  <span className="jdp-timeline-dot" aria-hidden="true" />
                  <span className="jdp-timeline-label">{timelineLabels[event.key]}</span>
                  <time dateTime={event.at} className="jdp-timeline-time">{formatDateTime(event.at, { month: 'long' })}</time>
                </li>
              ))}
            </ol>
          </section>}
          {requirementsCard}
          {view.canSubmitBid && <section className="jdp-card jdp-bid-form-card" aria-labelledby={`${fieldId}-bid-form`}>
            <h2 id={`${fieldId}-bid-form`} className="jdp-section-title" tabIndex={-1}>{t('jobDetail.submitYourBid')}</h2>
            {bidError === 'access_required' ? (
              <p className="jdp-bid-error" role="alert">
                {accessT('progressiveAccess.accessRequired')}{' '}
                <Link to="/settings/applications" data-track="ui.access.bid.apply">{accessT('progressiveAccess.openApplications')}</Link>
              </p>
            ) : bidError && <p className="jdp-bid-error" role="alert">{bidError}</p>}
              <form onSubmit={handleBidSubmit} className="jdp-bid-form" data-track="ui.573dfef74b.12">
                <div className="jdp-bid-form-row">
                  <div className="jdp-field">
                    <label htmlFor={`${fieldId}-amount`}>{t('jobDetail.bidPrice')}</label>
                    <div className="jdp-input-prefix">
                      <span>{job.settlement_currency || job.currency_code || '—'}</span>
                      <input id={`${fieldId}-amount`} type="number" step={10 ** -currencyExponent(job.settlement_currency || job.currency_code)} min={10 ** -currencyExponent(job.settlement_currency || job.currency_code)} required
                        value={bidForm.amount}
                        onChange={e => setBidForm(p => ({ ...p, amount: e.target.value }))}
                        placeholder="0.00" />
                    </div>
                    {postedBudget(job) != null && String(postedBudget(job)) !== String(bidForm.amount) && (
                      <button type="button" className="qc-linkish qc-tap" onClick={() => setBidForm((p) => ({ ...p, amount: String(postedBudget(job)) }))} data-track="ui.573dfef74b.35">
                        {t('quickBid.bidPosted', { amount: postedBudget(job) })}
                      </button>
                    )}
                  </div>
                  <div className="jdp-field">
                    <label htmlFor={`${fieldId}-hours`}>{t('jobDetail.estimatedHours')}</label>
                    <div className="jdp-input-prefix">
                      <span>⏱</span>
                      <input id={`${fieldId}-hours`} type="number" min="1" required
                        value={bidForm.eta_hours}
                        onChange={e => setBidForm(p => ({ ...p, eta_hours: e.target.value }))}
                        placeholder={t('jobDetail.estimatedHoursPlaceholder')} />
                    </div>
                  </div>
                </div>
                <div className="jdp-field">
                  <label htmlFor={`${fieldId}-message`}>{t('jobDetail.bidMessageLabel')}</label>
                  <textarea id={`${fieldId}-message`} rows={4} required maxLength={500}
                    value={bidForm.message}
                    onChange={e => setBidForm(p => ({ ...p, message: e.target.value }))}
                    placeholder={t('jobDetail.bidMessagePlaceholder')} />
                  <span className="jdp-char-count">{bidForm.message.length} / 500</span>
                  <BidSnippets userId={user?.id} message={bidForm.message} onUse={(snippet) => setBidForm((p) => ({ ...p, message: snippet.slice(0, 500) }))} />
                </div>
                <button type="submit" className="jdp-btn-primary jdp-bid-submit" disabled={bidLoading} data-track="ui.573dfef74b.13">
                  {bidLoading ? t('jobDetail.submittingBid') : `💼 ${t('jobDetail.submitBid')}`}
                </button>
              </form>
          </section>}
          {!isOwner && bidsCard}
          {canSeeRevisions && <JobRevisionHistory jobId={id} revision={job.revision} version={job.version} load={getJobRevisions} />}
          {mediaUrls.length > 0 && <section className="jdp-card" aria-labelledby={`${fieldId}-media`}>
            <h2 id={`${fieldId}-media`} className="jdp-section-title">{t('jobDetail.photosMedia', { count: mediaUrls.length })}</h2>
            <div className="jdp-media-grid">{mediaUrls.map((url, i) => jobMediaType(url) === 'audio' ?
              <audio key={i} src={url} controls aria-label={t('jobDetail.jobMedia', { number: i + 1 })} /> : jobMediaType(url) === 'video' ?
              <div key={i} className="jdp-video-media"><video src={url} controls playsInline aria-label={t('jobDetail.jobMedia', { number: i + 1 })} />
                <a className="jdp-btn-ghost" href={url} download target="_blank" rel="noopener noreferrer" data-track-private>{t('msgMedia.download', { name: t('jobDetail.jobMedia', { number: i + 1 }) })}</a></div> :
              <button key={i} type="button" className="jdp-media-thumb" onClick={() => setMediaIndex(imageUrls.indexOf(url))} aria-label={t('jobDetail.viewImage', { number: i + 1 })} data-track="ui.573dfef74b.14">
                <img src={url} alt={t('jobDetail.jobMedia', { number: i + 1 })} loading="lazy" /></button>)}</div>
          </section>}
        </div>
        <aside className="jdp-supporting">
          <section className="jdp-card" aria-labelledby={`${fieldId}-details`}>
            <h2 id={`${fieldId}-details`} className="jdp-section-title">{t('jobDetail.details')}</h2>
            <dl className="jdp-detail-rows">
              {job.created_at && <div><dt>{t('jobDetail.posted')}</dt><dd>{formatDate(job.created_at, { month: 'long' })}</dd></div>}
              {daysLeft !== null && <div><dt>{t('jobDetail.expires')}</dt><dd>{view.postingExpired ? `${t('jobDetail.postingExpired')} · ${calendarDate(job.expires_at)}` : calendarDate(job.expires_at)}</dd></div>}
              {(job.scheduled_date || job.scheduled_time) && <div><dt>{t('jobDetail.scheduled')}</dt><dd>{job.scheduled_date && calendarDate(job.scheduled_date)}{job.scheduled_date && job.scheduled_time && ` ${t('jobDetail.at')} `}{job.scheduled_time && String(job.scheduled_time).substring(0, 5)}</dd></div>}
              {job.location_address && <div><dt>{t('jobDetail.addressLabel')}</dt><dd>{job.location_address}</dd></div>}
              {isAssignedHelper && !job.location_address && !job.attendance_confirmed_at && ['accepted', 'in_progress'].includes(job.status) && <div><dt>{t('jobDetail.addressLabel')}</dt><dd>{t('jobDetail.addressHiddenUntilAttendance')}</dd></div>}
            </dl>
            {job.client_name && <div className="jdp-participant"><h3 className="jdp-small-heading">{t('jobDetail.postedBy')}</h3><div className="jdp-client-row"><span className="jdp-client-avatar" aria-hidden="true">{initials(job.client_name)}</span><p>{formatNameForPrivacy(job.client_name)}</p></div></div>}
            {job.helper_name && job.assigned_helper_id && <div className="jdp-participant"><h3 className="jdp-small-heading">{t('jobDetail.assignedHelper')}</h3><div className="jdp-client-row"><span className="jdp-client-avatar" aria-hidden="true">{initials(job.helper_name)}</span><p>{formatNameForPrivacy(job.helper_name)}</p></div></div>}
          </section>
          {job.client_id && !isOwner && <CancellationStats userId={job.client_id} type="customer" showDetails={false} />}
          {job.assigned_helper_id && <><UserReputationCard userId={job.assigned_helper_id} />
            {user && !isOwner && <button className="jdp-btn-danger" onClick={() => setReportModalOpen(true)} data-track="ui.573dfef74b.15">{t('jobDetail.reportHelper')}</button>}</>}
          {(isOwner||isAssignedHelper)&&job.assigned_helper_id&&<ApprovedJobMaterials key={`${user?.id}:${id}`} jobId={id}/>}
          {LAUNCH_VISIBILITY.jobMaterialsLogistics && isHelper && job.category_name && <JobMaterialsPanel category={job.category_name} jobId={id} />}
          {/* Group 1, item 31: the customer sees the DIY kits matching
              this job's category on the job itself, not only on the
              marketplace page. */}
          {isOwner && job.category_name && <DiyKitPicker signedIn={!!user} category={job.category_name} />}
        </aside>
      </div>
      {mediaIndex !== null && <JobImageViewer images={imageUrls} index={mediaIndex} onIndexChange={setMediaIndex} onClose={() => setMediaIndex(null)} />}
      {/* ── Cancel modal ─────────────────────────────────────────────── */}
      {showCancelModal && (
        <div className="jdp-modal-overlay" onClick={() => setShowCancelModal(false)}>
          <div ref={cancelDialog} className="jdp-modal" role="dialog" aria-modal="true" aria-labelledby={`${fieldId}-cancel-title`} onClick={e => e.stopPropagation()}>
            <h3 id={`${fieldId}-cancel-title`}>{t('jobDetail.cancelTitle')}</h3>
            <p>{t('jobDetail.cancelHelp')}</p>
            <label htmlFor={`${fieldId}-cancel-reason`}>{t('jobDetail.cancelReasonLabel')}</label>
            <textarea id={`${fieldId}-cancel-reason`}
              className="jdp-modal-textarea"
              rows={3}
              placeholder={t('jobDetail.cancelPlaceholder')}
              value={cancelReason}
              onChange={e => setCancelReason(e.target.value)}
            />
            <div className="jdp-modal-actions">
              <button className="jdp-btn-ghost" onClick={() => setShowCancelModal(false)} data-track="ui.573dfef74b.16">{t('jobDetail.keepJob')}</button>
              <button className="jdp-btn-danger" onClick={handleCancel} disabled={actionLoading} data-track="ui.573dfef74b.17">
                {actionLoading ? t('jobDetail.cancelling') : t('jobDetail.cancelJob')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Bid Acceptance Modal (Payment Method Selection) ─────────── */}
      {acceptingBid && (
        <BidAcceptanceModal
          bid={acceptingBid}
          helperPolicies={helperPolicies}
          onCancel={() => {
            setAcceptingBid(null);
            setHelperPolicies(null);
          }}
          onConfirm={(bidData) => {
            // bidData should contain payment_method
            // Legacy: { payment_method }. Rail engine: the full selection.
            handleAssign(acceptingBid.id, bidData.payment_rail ? bidData : bidData.payment_method);
          }}
        />
      )}

      {/* ── Job Cancellation Modals (role-aware Phase 2) ────────────── */}
      {showJobCancellationModal && job && acceptedBid && isOwner && (
        /* Customer sees: helper name+avatar, blocked time, fee, acknowledge */
        <JobCancellationConfirmation
          job={job}
          bid={acceptedBid}
          helperName={job.helper_name ? formatNameForPrivacy(job.helper_name) : null}
          helperAvatar={job.helper_avatar || null}
          onCancel={() => setShowJobCancellationModal(false)}
          onConfirm={handleJobCancellation}
        />
      )}
      {showJobCancellationModal && job && acceptedBid && isAssignedHelper && (
        /* Helper sees: customer reliability, own pattern, no fee, acknowledge */
        <HelperCancellationConfirmation
          job={job}
          customerName={job.client_name ? formatNameForPrivacy(job.client_name) : null}
          customerAvatar={job.client_avatar || null}
          helperId={user?.id}
          onCancel={() => setShowJobCancellationModal(false)}
          onConfirm={handleJobCancellation}
        />
      )}

      {/* ── Report Helper Modal ──────────────────────────────── */}
      {disputeModalOpen && <DisputeSubmissionModal jobId={id} isOpen={disputeModalOpen} onClose={() => setDisputeModalOpen(false)}
        onSuccess={() => { setDisputeModalOpen(false); toast.success(t('jobDetail.disputeOpened')); navigate('/disputes'); }} />}
      {reportModalOpen && job?.assigned_helper_id && (
        <ReportModal
          reportedUserId={job.assigned_helper_id}
          reportedName={job.helper_name ? formatNameForPrivacy(job.helper_name) : t('jobDetail.theHelper')}
          onClose={() => setReportModalOpen(false)}
        />
      )}

      {/* ── Direct Payment Record Modal ─────────────────────────── */}
      {acceptedPrice && <DirectPaymentRecordModal
        isOpen={paymentRecordOpen}
        title={t('jobDetail.recordDirectPaymentTitle')}
        subtitle={t('jobDetail.recordDirectPaymentSubtitle')}
        sourceType="job"
        sourceId={job?.id}
        sourceLabel={job?.title ? t('jobDetail.jobPaymentFor', { title: job.title }) : t('jobDetail.jobPayment')}
        amountCents={acceptedPrice.amount}
        currencyCode={acceptedPrice.currency}
        payerId={job?.client_id}
        payeeId={job?.assigned_helper_id}
        onClose={() => setPaymentRecordOpen(false)}
        onSuccess={() => {
          fetchJob(id);
        }}
      />}

    </main><Footer /></>
  );
}
