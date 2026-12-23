import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, AlertTriangle, Clock, Loader2, XCircle } from 'lucide-react';
import { getCsrfToken } from '../api/csrfToken';
import api from '../api/axios';
import CreditDomainRecoveryLinks from '../components/credit/CreditDomainRecoveryLinks';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import { listBusinesses } from '../api/businesses';
import SectionLoadError from '../components/SectionLoadError';

const SURFACE_OPTIONS = ['food_online', 'food_pos', 'chat', 'jobs', 'direct', 'qr', 'subscriptions', 'delivery', 'consulting', 'invoices', 'products', 'rentals', 'logistics'];

// G-25: participant status labels, keyed by the server status. The keys
// exist in the credit catalog; the lookup is dynamic so the static-key
// gate skips it, but every value resolves.
const STATUS_KEY = {
  pending: 'creditApplyStatusPending',
  active: 'creditApplyStatusActive',
  suspended: 'creditApplyStatusSuspended',
  revoked: 'creditApplyStatusRevoked',
};

// Slice C item 18 (BO-16): participant type labels for the status list.
// The old code labeled every non-helper participant "Business", including
// logistics and merchant types enrolled by an admin. Same map shape as
// BusinessHubPage's credit revenue section; every key exists in the
// credit catalog (adminParticipantTypeLogistics was added with this fix).
const PARTICIPANT_TYPE_KEY = {
  restaurant: 'adminParticipantTypeRestaurant',
  business: 'adminParticipantTypeBusiness',
  helper: 'adminParticipantTypeHelper',
  subscription_merchant: 'adminParticipantTypeSubscriptionMerchant',
  qr_merchant: 'adminParticipantTypeQrMerchant',
  delivery_merchant: 'adminParticipantTypeDeliveryMerchant',
  consulting_seller: 'adminParticipantTypeConsultingSeller',
  invoice_seller: 'adminParticipantTypeInvoiceSeller',
  product_seller: 'adminParticipantTypeProductSeller',
  rental_seller: 'adminParticipantTypeRentalSeller',
  logistics: 'adminParticipantTypeLogistics',
};

// Slice C item 18 (BO-16): server error codes from the apply endpoint
// map to localized messages. Unknown codes (including the migration 488
// provenance failure on a first self-serve apply, held for Emile's call)
// fall back to the generic creditApplyFailed message, never to the
// server's English text or a transport error string.
const APPLY_ERROR_KEY = {
  credit_apply_auth_required: 'creditApplyErrorAuthRequired',
  credit_apply_type_invalid: 'creditApplyErrorTypeInvalid',
  credit_apply_business_required: 'creditApplyErrorBusinessRequired',
  credit_apply_business_not_found: 'creditApplyErrorBusinessNotFound',
  credit_apply_not_owner: 'creditApplyErrorNotOwner',
  credit_apply_helper_required: 'creditApplyErrorHelperRequired',
  credit_apply_business_suspended: 'creditApplyErrorBusinessSuspended',
  credit_apply_business_unpublished: 'creditApplyErrorBusinessUnpublished',
  credit_currency_not_supported: 'creditApplyErrorCurrencyNotSupported',
};

// Group 13 (655, D-359): activation checklist. The server derives each
// step's state from the participant record (`GET /participants/me`
// returns `activationChecklist` per participant); the fallback below
// mirrors the same rules for a payload without the field, and the
// no-application checklist is the same three steps before a record
// exists. Read-only: it never changes activation state.
const CHECKLIST_STEP_KEY = {
  application: 'creditApplyChecklistStepApplication',
  identity: 'creditApplyChecklistStepIdentity',
  approval: 'creditApplyChecklistStepApproval',
};
const CHECKLIST_STATE_KEY = {
  done: 'creditApplyChecklistDone',
  pending: 'creditApplyChecklistPending',
  blocked: 'creditApplyChecklistBlocked',
};
const CHECKLIST_DETAIL_KEY = {
  submitted: 'creditApplyChecklistDetailSubmitted',
  not_submitted: 'creditApplyChecklistDetailNotSubmitted',
  verified: 'creditApplyChecklistDetailVerified',
  awaiting_verification: 'creditApplyChecklistDetailAwaitingVerification',
  approved: 'creditApplyChecklistDetailApproved',
  approval_requested: 'creditApplyChecklistDetailApprovalRequested',
  awaiting_review: 'creditApplyChecklistDetailAwaitingReview',
  needs_verification: 'creditApplyChecklistDetailNeedsVerification',
  needs_application: 'creditApplyChecklistDetailNeedsApplication',
  closed: 'creditApplyChecklistDetailClosed',
};
const CHECKLIST_STATE_ICON = {
  done: CheckCircle2,
  pending: Clock,
  blocked: XCircle,
};
const CHECKLIST_STATE_CLASS = {
  done: 'text-fg-emerald-muted',
  pending: 'text-fg-amber-muted',
  blocked: 'text-fg-red-muted',
};
const EMPTY_CHECKLIST = [
  { id: 'application', state: 'pending', detail: 'not_submitted' },
  { id: 'identity', state: 'pending', detail: 'awaiting_verification' },
  { id: 'approval', state: 'blocked', detail: 'needs_application' },
];

function fallbackChecklist(participant) {
  const status = participant?.status || 'pending';
  const diditVerified = participant?.diditVerified === true;
  const closed = status === 'suspended' || status === 'revoked';
  return [
    { id: 'application', state: 'done', detail: 'submitted' },
    closed
      ? { id: 'identity', state: 'blocked', detail: 'closed' }
      : diditVerified
        ? { id: 'identity', state: 'done', detail: 'verified' }
        : { id: 'identity', state: 'pending', detail: 'awaiting_verification' },
    status === 'active'
      ? { id: 'approval', state: 'done', detail: 'approved' }
      : closed
        ? { id: 'approval', state: 'blocked', detail: 'closed' }
        : !diditVerified
          ? { id: 'approval', state: 'blocked', detail: 'needs_verification' }
          : { id: 'approval', state: 'pending', detail: 'awaiting_review' },
  ];
}

function ActivationChecklist({ participant }) {
  const { t } = useTranslation('credit');
  const steps = !participant
    ? EMPTY_CHECKLIST
    : Array.isArray(participant.activationChecklist) && participant.activationChecklist.length === 3
      ? participant.activationChecklist
      : fallbackChecklist(participant);
  return (
    <div>
      <p className="text-sm font-semibold text-fg-white">{t('creditApplyChecklistTitle')}</p>
      <p className="mt-1 text-sm text-fg-gray-muted">{t('creditApplyChecklistIntro')}</p>
      <ol className="mt-3 space-y-2">
        {steps.map((step) => {
          const Icon = CHECKLIST_STATE_ICON[step.state] || Clock;
          const stateClass = CHECKLIST_STATE_CLASS[step.state] || 'text-fg-gray-muted';
          return (
            <li key={step.id} className="flex items-start gap-3 rounded-xl border border-line-gray-800 bg-surf-gray-950/40 px-3 py-3">
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${stateClass}`} />
              <div>
                <p className="text-sm font-semibold text-fg-white">
                  {t(CHECKLIST_STEP_KEY[step.id] || 'creditApplyChecklistStepApplication')}
                  {' · '}
                  <span className={stateClass}>{t(CHECKLIST_STATE_KEY[step.state] || 'creditApplyChecklistPending')}</span>
                </p>
                <p className="mt-0.5 text-sm text-fg-gray-muted">{t(CHECKLIST_DETAIL_KEY[step.detail] || 'creditApplyChecklistDetailAwaitingReview')}</p>
                {step.id === 'identity' && step.state !== 'done' && (
                  <Link to="/verify-identity" className="mt-2 inline-block text-sm font-semibold text-fg-orange-muted hover:text-fg-orange">
                    {t('creditApplyVerifyIdentityLink')}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Credit Everywhere Phase 1 — self-serve participant apply.
 * A business owner or helper applies for their business/profile to accept
 * OxSteed Credit. The application lands in the admin pending queue;
 * activation needs a second admin plus Didit verification.
 */
export default function CreditApplyPage() {
  const { t, i18n } = useTranslation('credit');
  const [participantType, setParticipantType] = useState('business');
  const [businessId, setBusinessId] = useState('');
  const [notes, setNotes] = useState('');
  const [surfaces, setSurfaces] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [participants, setParticipants] = useState([]);
  const [participantsError, setParticipantsError] = useState(false);
  const [ownedBusinesses, setOwnedBusinesses] = useState([]);
  const [businessesError, setBusinessesError] = useState(false);

  // G-25: show the caller's real application status instead of a static
  // "submitted". A pending or active participant has no form to re-file.
  // Returns the localized message for a known server error code, or null
  // so the caller can use its own fallback. Never returns server text.
  const applyErrorMessage = (data) => {
    const key = APPLY_ERROR_KEY[data?.code];
    return key ? t(key) : null;
  };

  // Secondary reads fail named with exact-fetch retry (D-3011): stale
  // rows stay, and a failed status read never renders as no application
  // or opens the apply form blind.
  const loadParticipants = () => api.get('/oxsteed-credit/participants/me')
    .then((res) => {
      setParticipants(res.data?.participants || []);
      setParticipantsError(false);
    })
    .catch(() => setParticipantsError(true));
  const loadBusinesses = () => listBusinesses()
    .then((rows) => { setOwnedBusinesses(rows || []); setBusinessesError(false); })
    .catch(() => setBusinessesError(true));

  useEffect(() => {
    loadParticipants();
    loadBusinesses();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasOpenApplication = participants.some((p) => p.status === 'pending' || p.status === 'active');

  const toggleSurface = (surface) => {
    setSurfaces((current) =>
      current.includes(surface) ? current.filter((s) => s !== surface) : [...current, surface]
    );
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      // Pentest fix: this raw fetch bypasses the shared axios instance,
      // so it must attach the CSRF token itself for cookie sessions.
      const csrfToken = getCsrfToken();
      const response = await fetch('/api/oxsteed-credit/participants/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) },
        credentials: 'include',
        body: JSON.stringify({
          participantType,
          businessId: businessId || undefined,
          notes: notes || undefined,
          allowedSurfaces: surfaces,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(applyErrorMessage(data) || t('creditApplyFailed'));
        return;
      }
      setDone(true);
      loadParticipants();
    } catch {
      // Transport failure: no server code to map, so the generic message.
      setError(t('creditApplyFailed'));
    } finally {
      setBusy(false);
    }
  };

  const surfaceLabel = (surface) => t(`creditApplySurface_${surface}`);

  return (
    <PageShell>
      <PageMeta title={t('creditApplyTitle')} description={t('creditApplyDescription')} />
      <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-10">
      <header>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('creditApplyEyebrow')}</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-fg-white sm:text-3xl">{t('creditApplyTitle')}</h1>
        <p className="mt-2 text-sm leading-6 text-fg-gray-muted">{t('creditApplyDescription')}</p>
        <p className="mt-2 text-sm leading-6 text-fg-gray-muted">{t('creditApplyCustomerNote')}</p>
      </header>
      {participantsError && <SectionLoadError onRetry={loadParticipants} />}
      {participants.length > 0 && (
        <div className="space-y-2 rounded-xl border border-line-gray-800 bg-surf-gray-950/40 px-4 py-4">
          <p className="text-sm font-semibold text-fg-white">{t('creditApplyMyStatus')}</p>
          <ul className="space-y-1">
            {participants.map((participant) => (
              <li key={participant.participantId} className="text-sm text-fg-gray">
                {t(PARTICIPANT_TYPE_KEY[participant.participantType] || 'adminParticipantTypeBusiness')}
                {' · '}
                {t(STATUS_KEY[participant.status] || 'creditApplyStatusPending')}
                {/* G13-C1: a directly-suspended/revoked participant sees
                    its own reason + date, from the latest participant
                    transition audit event — mirroring the D-576 partner
                    block below. */}
                {(participant.status === 'suspended' || participant.status === 'revoked') && (
                  <>
                    {participant.statusReason && ` · ${t('creditApplyParticipantStatusReason', { reason: participant.statusReason })}`}
                    {participant.statusChangedAt && ` · ${t('creditApplyParticipantStatusChangedAt', { date: new Date(participant.statusChangedAt).toLocaleDateString(i18n.language) })}`}
                  </>
                )}
                {(participant.partnerStatus === 'suspended' || participant.partnerStatus === 'terminated') && (
                  <>
                    {' · '}
                    {t(participant.partnerStatus === 'suspended' ? 'creditApplyPartnerSuspended' : 'creditApplyPartnerTerminated')}
                    {participant.partnerStatusReason && ` · ${t('creditApplyPartnerStatusReason', { reason: participant.partnerStatusReason })}`}
                    {participant.partnerStatusChangedAt && ` · ${t('creditApplyPartnerStatusChangedAt', { date: new Date(participant.partnerStatusChangedAt).toLocaleDateString(i18n.language) })}`}
                  </>
                )}
              </li>
            ))}
          </ul>
          {participants.map((participant) => (
            <div key={participant.participantId} className="border-t border-line-gray-800 pt-3">
              <ActivationChecklist participant={participant} />
            </div>
          ))}
        </div>
      )}
      {/* Wave 3 (700, D-576): the recovery links also show when the
          participant's own record is fine but its partner is suspended or
          terminated — the removal was partner-side, and the reason + date
          above come from the partner transition audit event. */}
      {participants.some((participant) => participant.status === 'suspended' || participant.status === 'revoked' || participant.partnerStatus === 'suspended' || participant.partnerStatus === 'terminated') && (
        <CreditDomainRecoveryLinks />
      )}
      {participants.length === 0 && !participantsError && (
        <div className="space-y-2 rounded-xl border border-line-gray-800 bg-surf-gray-950/40 px-4 py-4">
          <ActivationChecklist participant={null} />
        </div>
      )}
      {done ? (
        <div className="flex items-start gap-3 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-4 text-sm text-fg-emerald">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">{t('creditApplySubmitted')}</p>
            <p className="mt-1 text-fg-emerald-muted/80">{t('creditApplySubmittedDetail')}</p>
          </div>
        </div>
      ) : hasOpenApplication || participantsError ? null : (
        <form onSubmit={submit} className="space-y-5 rounded-2xl border border-line-gray-800 bg-surf-gray-950/40 p-5">
          {error && <div role="alert" className="flex items-center gap-2 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</div>}
          <div>
            <span className="mb-2 block text-xs font-semibold text-fg-gray-muted">{t('creditApplyType')}</span>
            <div className="flex gap-3">
              {['business', 'helper'].map((type) => (
                <label key={type} className="flex items-center gap-2 rounded-xl border border-line-gray-700 px-4 py-3 text-sm text-fg-gray-strong cursor-pointer hover:border-line-orange-400">
                  <input type="radio" name="participantType" value={type} checked={participantType === type} onChange={() => setParticipantType(type)} className="accent-orange-500" />
                  {t(type === 'business' ? 'adminParticipantTypeBusiness' : 'adminParticipantTypeHelper')}
                </label>
              ))}
            </div>
          </div>
          {participantType === 'business' && (
            <div>
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('creditApplyBusinessId')}</span>
              {businessesError && <div className="mb-2"><SectionLoadError compact onRetry={loadBusinesses} /></div>}
              {ownedBusinesses.length > 0 ? (
                <select
                  required
                  value={businessId}
                  onChange={(event) => setBusinessId(event.target.value)}
                  className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-950 px-3 py-3 text-sm text-fg-white outline-none focus:border-line-orange-400"
                >
                  <option value="">{t('creditApplyBusinessChoose')}</option>
                  {ownedBusinesses.map((biz) => (
                    <option key={biz.id} value={String(biz.id)}>{biz.business_name || biz.name || `#${biz.id}`}</option>
                  ))}
                </select>
              ) : businessesError ? null : (
                <input required value={businessId} onChange={(event) => setBusinessId(event.target.value)} inputMode="numeric" placeholder={t('adminBusinessIdPlaceholder')} className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-950 px-3 py-3 text-sm text-fg-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" />
              )}
            </div>
          )}
          <div>
            <span className="mb-2 block text-xs font-semibold text-fg-gray-muted">{t('creditApplySurfaces')}</span>
            <div className="flex flex-wrap gap-2">
              {SURFACE_OPTIONS.map((surface) => (
                <button key={surface} type="button" onClick={() => toggleSurface(surface)} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${surfaces.includes(surface) ? 'border-line-orange-400 bg-orange-500/15 text-fg-orange' : 'border-line-gray-700 text-fg-gray-muted hover:border-gray-500'}`}>
                  {surfaceLabel(surface)}
                </button>
              ))}
            </div>
          </div>
          <label>
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('creditApplyNotes')}</span>
            <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} placeholder={t('creditApplyNotesPlaceholder')} className="w-full resize-y rounded-xl border border-line-gray-700 bg-surf-gray-950 px-3 py-3 text-sm text-fg-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" />
          </label>
          <button disabled={busy} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t('creditApplySubmit')}
          </button>
        </form>
      )}
      </div>
    </PageShell>
  );
}
