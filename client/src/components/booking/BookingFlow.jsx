import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import BookingCalendar from './BookingCalendar';
import BookingConfirmation from './BookingConfirmation';
import BookingRequestCard from './BookingRequestCard';
import api from '../../api/axios';
import { createBookingRequest, fetchBookingPrefillForJob } from '../../api/bookings';
import { X, ChevronLeft, AlertCircle } from 'lucide-react';
import './BookingFlow.css';
import { currencyExponent, fromMinor, toMinor } from '../../shared/money.js';

/** Draft shape for the calendar step (service details + picked date). */
const EMPTY_CALENDAR_DRAFT = {
  serviceName: '',
  serviceLocation: '',
  description: '',
  serviceId: '',
  customService: false,
  fallbackChoice: 'post',
  selectedDateStr: '',
  // UI gaps item 6: the picked slot and the agreement checkbox, so a
  // guest who confirms while logged out and returns from sign-in lands
  // back on the confirmation step with both intact.
  selectedSlot: null,
  agreementAccepted: false,
  confirmation: null,
  clientRequestId: null,
};

function bookingDraftKey(helperId, businessId, userId, bookFor = '') {
  return `oxs:booking-draft:v2:${JSON.stringify([userId || 'guest', bookFor || 'self', helperId || null, businessId || null])}`;
}

// Wave 4, item 64: a household template hands its prefill to the booking
// flow through sessionStorage; the flow consumes it once, on mount.
const TEMPLATE_PREFILL_KEY = 'oxs:household-template-prefill';

function loadBookingDraft(key, serviceHint) {
  const base = { ...EMPTY_CALENDAR_DRAFT, serviceName: serviceHint || '' };
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      ...base,
      ...parsed,
      serviceName: typeof parsed.serviceName === 'string' ? parsed.serviceName : base.serviceName,
      serviceLocation: typeof parsed.serviceLocation === 'string' ? parsed.serviceLocation : '',
      description: typeof parsed.description === 'string' ? parsed.description : '',
      serviceId: typeof parsed.serviceId === 'string' ? parsed.serviceId : '',
      customService: parsed.customService === true,
      fallbackChoice: parsed.fallbackChoice === 'expire' ? 'expire' : 'post',
      selectedDateStr: typeof parsed.selectedDateStr === 'string' ? parsed.selectedDateStr : '',
      selectedSlot: parsed.selectedSlot && typeof parsed.selectedSlot === 'object' ? parsed.selectedSlot : null,
      agreementAccepted: false,
    };
  } catch {
    return base;
  }
}

function saveBookingDraft(key, draft) {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // quota / private mode: the flow still works, the draft just won't survive refresh
  }
}

function clearBookingDraft(key) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

// RB1 — One-tap "Book again": seed the calendar-step draft from a past
// booking so the booking flow opens prefilled with the previous service,
// provider, location, and description.
export function prefillBookingDraft(helperId, businessId, draft, userId) {
  if (!userId) return;
  const key = bookingDraftKey(helperId, businessId, userId);
  if (loadBookingDraft(key, '').clientRequestId) return;
  saveBookingDraft(key, {
    ...EMPTY_CALENDAR_DRAFT,
    serviceName: typeof draft?.serviceName === 'string' ? draft.serviceName : '',
    serviceLocation: typeof draft?.serviceLocation === 'string' ? draft.serviceLocation : '',
    description: typeof draft?.description === 'string' ? draft.description : '',
  });
}

/**
 * Direct booking: calendar → confirm → track status.
 * Fallback: Post Job wizard with pre-filled fields from a finished booking.
 */
export default function BookingFlow(props) {
  const { user } = useAuth();
  const {helperId, businessId} = props;
  // Route and identity changes must remount before any effect writes to storage.
  return <BookingPartyFlow key={bookingDraftKey(helperId, businessId, user?.id)} {...props} user={user} />;
}
function BookingPartyFlow(props) {
  const { user, helperId, businessId } = props;
  const [templatePrefill] = useState(() => {
    try {
      const raw = user?.id && sessionStorage.getItem(`${TEMPLATE_PREFILL_KEY}:${user.id}`);
      const parsed = raw && JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch { return null; }
  });
  const partyKey = `${bookingDraftKey(helperId, businessId, user?.id)}:party`;
  const [bookFor, setBookFor] = useState(() => {
    try { return templatePrefill?.ownerId || (user?.id ? sessionStorage.getItem(partyKey) || '' : ''); } catch { return ''; }
  });
  useEffect(() => {
    try { if (user?.id) sessionStorage.setItem(partyKey, bookFor); } catch { /* storage disabled */ }
  }, [partyKey, bookFor, user?.id]);
  useEffect(() => {
    try { if (user?.id) sessionStorage.removeItem(`${TEMPLATE_PREFILL_KEY}:${user.id}`); } catch { /* storage disabled */ }
  }, [user?.id]);
  return <ScopedBookingFlow key={bookingDraftKey(helperId, businessId, user?.id, bookFor)} {...props}
    bookFor={bookFor} setBookFor={setBookFor} templatePrefill={templatePrefill} />;
}
function ScopedBookingFlow({ helperId, helperName, businessId, businessName, onClose, onBookingCreated, user, bookFor, setBookFor, templatePrefill }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const serviceHint = searchParams.get('serviceHint') || '';

  // Calendar-step draft lifted out of BookingCalendar so going Back (which
  // unmounts it) doesn't drop the typed service details. Also mirrored to
  // sessionStorage so a refresh restores the draft. Scoped per helper/business.
  const draftKey = bookingDraftKey(helperId, businessId, user?.id, bookFor);
  const resumeToken = searchParams.get('bookingResume');
  const [resumeDraft] = useState(() => {
    if (loadBookingDraft(draftKey, serviceHint).clientRequestId || !user?.id || bookFor || !resumeToken || !/^[a-f0-9-]{36}$/i.test(resumeToken)) return null;
    try {
      const handoff = JSON.parse(sessionStorage.getItem(`oxs:booking-resume:${resumeToken}`) || 'null');
      if (handoff?.provider !== bookingDraftKey(helperId, businessId, null)) return null;
      return handoff.draft;
    } catch { return null; }
  });
  useEffect(() => {
    try { if (resumeDraft) sessionStorage.removeItem(`oxs:booking-resume:${resumeToken}`); } catch { /* storage disabled */ }
  }, [resumeDraft, resumeToken]);
  const [calendarDraft, setCalendarDraft] = useState(() => {
    const draft = resumeDraft ? {...EMPTY_CALENDAR_DRAFT, ...resumeDraft, agreementAccepted: false} : loadBookingDraft(draftKey, serviceHint);
    if (templatePrefill && (templatePrefill.ownerId || '') === bookFor) {
      if (!draft.serviceName && templatePrefill.serviceName) draft.serviceName = templatePrefill.serviceName;
      if (!draft.serviceLocation && templatePrefill.serviceLocation) draft.serviceLocation = templatePrefill.serviceLocation;
      if (!draft.description && templatePrefill.description) draft.description = templatePrefill.description;
    }
    return draft;
  });
  // Wave 4, item 51 (D-599): households the viewer may book for.
  const [heldBookDelegations, setHeldBookDelegations] = useState([]);
  // G2R-B1 (D-2007): when the selected household set a spending
  // limit, the delegate declares an estimate and, after the owner
  // approves, retries with that recorded approval.
  const [spendingEstimate, setSpendingEstimate] = useState(() => calendarDraft.spendingEstimate || '');
  const [spendingApprovals, setSpendingApprovals] = useState([]);
  const bookForDelegation = heldBookDelegations.find((d) => d.ownerId === bookFor) || null;
  const spendingLimit = bookForDelegation && bookForDelegation.spendingThresholdCents != null
    ? bookForDelegation : null;
  useEffect(() => {
    if (!bookFor || !spendingLimit) { setSpendingApprovals([]); return undefined; }
    let cancelled = false;
    api.get('/household/spending-approvals', { params: { ownerId: bookFor } })
      .then((r) => { if (!cancelled) setSpendingApprovals(Array.isArray(r.data?.approvals) ? r.data.approvals : []); })
      .catch(() => { if (!cancelled) setSpendingApprovals([]); });
    return () => { cancelled = true; };
  }, [bookFor, spendingLimit]);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api.get('/household/delegations', { params: { role: 'delegate' } })
      .then((r) => {
        if (cancelled) return;
        const held = (Array.isArray(r.data?.delegations) ? r.data.delegations : [])
          .filter((d) => d.status === 'accepted' && (d.scopes || []).includes('book'));
        setHeldBookDelegations(held);
        if (bookFor && !held.some(d => d.ownerId === bookFor)) setBookFor('');
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user, bookFor, setBookFor]);
  // UI gaps item 6: a draft carrying a picked slot restores straight onto
  // the confirmation step, so a guest returning from sign-in does not
  // have to re-pick the slot or re-check the agreement.
  const [step, setStep] = useState(() => calendarDraft.selectedSlot ? 'confirmation' : 'calendar');
  const [bookingData, setBookingData] = useState(() => calendarDraft.selectedSlot || null);
  const [bookingRequest, setBookingRequest] = useState(null);
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState(null);

  const updateCalendarDraft = useCallback(
    (patch) => setCalendarDraft((prev) => ({ ...prev, ...patch })),
    []
  );
  const updateReview = useCallback((review) => setCalendarDraft(prev => ({...prev, confirmation: review})), []);
  useEffect(() => {
    if (step !== 'status') saveBookingDraft(draftKey, calendarDraft);
  }, [draftKey, calendarDraft, step]);

  const isLoggedIn = !!user;

  const handleSelectSlot = (data) => {
    setBookingData(data);
    setCalendarDraft((prev) => ({ ...prev, selectedSlot: data, agreementAccepted: false, confirmation: null }));
    setStep('confirmation');
    setError(null);
  };

  const handleConfirmBooking = async (formData) => {
    if (!isLoggedIn) {
      // Explicit sign-in handoff: carry the selected slot once, not consent or contacts.
      const token = crypto.randomUUID();
      try {
        sessionStorage.setItem(`oxs:booking-resume:${token}`, JSON.stringify({
          provider: draftKey, draft: {...calendarDraft, selectedSlot: bookingData, agreementAccepted: false, confirmation: null, clientRequestId: null},
        }));
      } catch { /* storage unavailable: start a new draft after sign-in */ }
      const returnPath = businessId ? `/book/business/${businessId}` : `/book/${helperId}`;
      const params = new URLSearchParams({ bookingResume: token });
      if (businessName) params.set('businessName', businessName);
      if (helperName) params.set('helperName', helperName);
      navigate('/login', { state: { from: `${returnPath}?${params}` } });
      return;
    }

    if (submitting.current || (bookFor && !bookForDelegation)) return;
    submitting.current = true;
    setLoading(true);
    setError(null);

    try {
      // Persist before the network request: a lost response must replay the
      // same intent/key even after remount. A changed intent conflicts server-side.
      const clientRequestId = calendarDraft.clientRequestId || crypto.randomUUID();
      const confirmation = { ...formData };
      const nextDraft = { ...calendarDraft, clientRequestId, confirmation, spendingEstimate, agreementAccepted: false };
      saveBookingDraft(draftKey, nextDraft);
      setCalendarDraft(nextDraft);
      const bookingRow = await createBookingRequest({
        clientRequestId,
        helperId: helperId || undefined,
        businessId: businessId || undefined,
        serviceName: formData.serviceName,
        requestedDate: formData.requestedDate,
        requestedStartTime: formData.requestedStartTime,
        requestedEndTime: formData.requestedEndTime,
        serviceLocation: formData.serviceLocation,
        description: formData.description || null,
        confirmationHours: formData.confirmationHours ?? 24,
        availabilityMode: formData.availabilityMode || 'scheduled',
        autoPostOnExpiry: Boolean(formData.autoPostOnExpiry),
        serviceId: formData.serviceId || undefined,
        // G-6/G-7: recipient and site contact, when the booker supplied them.
        recipientName: formData.recipientName || undefined,
        recipientPhone: formData.recipientPhone || undefined,
        recipientEmail: formData.recipientEmail || undefined,
        siteContactName: formData.siteContactName || undefined,
        siteContactPhone: formData.siteContactPhone || undefined,
        siteContactEmail: formData.siteContactEmail || undefined,
        // Wave 4, item 51 (D-599): book on behalf of the selected household.
        onBehalfOfOwnerId: bookFor || undefined,
        // G2R-B1 (D-2007): estimate checked against the household
        // limit; an approved, unused approval covering it rides along.
        ...(spendingLimit ? (() => {
          const estimateCents = toMinor(String(spendingEstimate).trim(), spendingLimit.spendingThresholdCurrency || 'USD') ?? 0;
          const approval = spendingApprovals.find((a) => a.status === 'approved'
            && !a.consumed_at
            && Number(a.amount_cents) >= estimateCents
            && String(a.currency || '').toUpperCase() === String(spendingLimit.spendingThresholdCurrency || '').toUpperCase());
          return {
            estimatedAmountCents: Number.isFinite(estimateCents) && estimateCents > 0 ? estimateCents : undefined,
            estimatedCurrency: spendingLimit.spendingThresholdCurrency || undefined,
            spendingApprovalId: approval ? approval.id : undefined,
          };
        })() : {}),
      });

      setBookingRequest(bookingRow);
      setStep('status');
      // The draft served its purpose: the request is created, so drop it.
      clearBookingDraft(draftKey);
      setCalendarDraft({ ...EMPTY_CALENDAR_DRAFT, serviceName: serviceHint || '' });
      onBookingCreated?.(bookingRow);
    } catch (err) {
      // Validation or a required owner approval is known to be rejected
      // before a new booking exists. Permit intentional correction/retry.
      if ([400, 422].includes(err?.response?.status) || ['SPENDING_APPROVAL_REQUIRED','SPENDING_ESTIMATE_REQUIRED','SPENDING_CURRENCY_MISMATCH','SPENDING_APPROVAL_INVALID'].includes(err?.response?.data?.code)) {
        setCalendarDraft(prev => ({...prev, clientRequestId: null}));
      }
      const msg = err?.response?.data?.code === 'SPENDING_APPROVAL_REQUIRED'
        ? t('booking.spendingApprovalPending')
        : err?.response?.data?.fields &&
        typeof err.response.data.fields === 'object'
          ? Object.values(err.response.data.fields).join(' ')
          : err?.response?.data?.error ||
            err?.message ||
            'Failed to create booking request';
      setError(msg);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    if (step !== 'status' || !bookingRequest?.id) return;
    // Keep polling while the request is still actionable (pending or
    // counter-proposed). Stop at terminal states: accepted, declined,
    // expired, cancelled, completed (D-53).
    const terminal = ['accepted', 'declined', 'expired', 'cancelled', 'completed'];
    if (terminal.includes(bookingRequest.status)) return;

    const id = bookingRequest.id;
    let alive = true, generation = 0;
    const tick = async () => {
      // Cost audit 2026-11-13 P5: the 8s confirm-step poll used to run
      // with the tab hidden. It now skips hidden tabs and refreshes once
      // on return to visible. The terminal-state stop below is unchanged.
      if (document.visibilityState === 'hidden') return;
      const current = ++generation;
      try {
        const { data } = await api.get(`/bookings/${id}`);
        if (alive && current === generation && data?.success && data.data) {
          setBookingRequest(data.data);
        }
      } catch {
        /* ignore */
      }
    };

    const iv = setInterval(tick, 8000);
    const onVisible = () => { if (document.visibilityState === 'visible') void tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; clearInterval(iv); document.removeEventListener('visibilitychange', onVisible); };
  }, [step, bookingRequest?.id, bookingRequest?.status]);

  // Going back deliberately abandons the picked slot, so a later return
  // to the flow does not resurrect it onto the confirm step.
  const backToCalendar = () => {
    setStep('calendar');
    setBookingData(null);
    setCalendarDraft((prev) => ({ ...prev, selectedSlot: null, agreementAccepted: false, confirmation: null }));
  };

  const handleGoBack = () => {
    if (step === 'confirmation') {
      backToCalendar();
      setError(null);
    } else if (step === 'status') {
      setStep('calendar');
      setBookingRequest(null);
      setBookingData(null);
      setError(null);
    } else {
      onClose?.();
    }
  };

  const handleConvertToJob = useCallback(async () => {
    if (!bookingRequest?.id) return;
    try {
      const prefillPayload = await fetchBookingPrefillForJob(bookingRequest.id);
      const raw = prefillPayload?.prefill ?? prefillPayload;
      if (raw) {
        // Build the description client-side so i18n labels are in the user's language
        const parts = [];
        if (raw.serviceName) parts.push(raw.serviceName);
        if (raw.requestedDate && raw.requestedStartTime && raw.requestedEndTime) {
          parts.push(
            `${t('booking.prefillPreferredTime')}: ${raw.requestedDate} ${raw.requestedStartTime}–${raw.requestedEndTime}`
          );
        }
        if (raw.locationInput) {
          parts.push(`${t('booking.prefillLocation')}: ${raw.locationInput}`);
        }
        if (raw.description) {
          parts.push('');
          parts.push(raw.description);
        }
        const prefill = {
          ...raw,
          description: parts.join('\n'),
        };
        navigate('/post-job', { state: { bookingPrefill: prefill } });
      } else {
        navigate(`/post-job?fromBooking=${encodeURIComponent(bookingRequest.id)}`);
      }
    } catch {
      navigate(`/post-job?fromBooking=${encodeURIComponent(bookingRequest.id)}`);
    }
    onClose?.();
  }, [bookingRequest?.id, navigate, onClose, t]);

  return (
    <div className="booking-flow">
      <div className="booking-flow-header">
        {(step !== 'calendar' || onClose) && (
          <button
            type="button"
            onClick={handleGoBack}
            className="booking-flow-back-btn"
            aria-label={t('common.back')} data-track="ui.47f0b637c3.1"
          >
            <ChevronLeft size={20} />
          </button>
        )}
        <h2 className="booking-flow-title">
          {step === 'calendar' && t('booking.bookNow')}
          {step === 'confirmation' && t('booking.confirmBooking')}
          {step === 'status' && t('booking.requestStatus')}
        </h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="booking-flow-close-btn"
            aria-label={t('common.close')} data-track="ui.47f0b637c3.2"
          >
            <X size={20} />
          </button>
        )}
      </div>

      <div className="booking-flow-body">
        {error && (
          <div className="booking-error-banner">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        {templatePrefill?.serviceName && step !== 'status' && (
          <p className="booking-template-prefill-notice">{t('booking.templatePrefillNotice', { serviceName: templatePrefill.serviceName })}</p>
        )}

        {heldBookDelegations.length > 0 && step !== 'status' && (
          <label className="booking-bookfor-label">
            <span>{t('booking.bookForLabel')}</span>
            <select value={bookFor} disabled={loading} onChange={(e) => setBookFor(e.target.value)}>
              <option value="">{t('booking.bookForMyself')}</option>
              {heldBookDelegations.map((d) => (
                <option key={d.id} value={d.ownerId}>{d.ownerName || d.ownerId}</option>
              ))}
            </select>
          </label>
        )}

        {spendingLimit && step !== 'status' && (
          <label className="booking-bookfor-label">
            <span>{t('booking.spendingEstimateHint', {
              amount: fromMinor(spendingLimit.spendingThresholdCents, spendingLimit.spendingThresholdCurrency || 'USD') ?? '',
              currency: spendingLimit.spendingThresholdCurrency || '',
            })}</span>
            <span>{t('booking.spendingEstimateLabel', { currency: spendingLimit.spendingThresholdCurrency || '' })}</span>
            <input
              type="number"
              min="0"
              step={currencyExponent(spendingLimit.spendingThresholdCurrency || 'USD') === 0 ? '1' : '0.01'}
              value={spendingEstimate}
              onChange={(e) => { setSpendingEstimate(e.target.value); setCalendarDraft(prev => ({...prev, spendingEstimate: e.target.value})); }}
            />
          </label>
        )}

        {step === 'calendar' && (
          <BookingCalendar
            helperId={helperId}
            helperName={helperName}
            businessId={businessId}
            businessName={businessName}
            initialServiceName={serviceHint}
            draft={calendarDraft}
            onDraftChange={updateCalendarDraft}
            onSelectSlot={handleSelectSlot}
          />
        )}

        {step === 'confirmation' && bookingData && (
          <BookingConfirmation
            bookingData={bookingData}
            helperName={helperName}
            onConfirm={handleConfirmBooking}
            onBack={backToCalendar}
            loading={loading || Boolean(bookFor && !bookForDelegation)}
            initialRecipientName={(templatePrefill?.ownerId || '') === bookFor ? templatePrefill?.recipientName || '' : ''}
            initialRecipientPhone={(templatePrefill?.ownerId || '') === bookFor ? templatePrefill?.recipientPhone || '' : ''}
            initialConfirmation={calendarDraft.confirmation}
            responsibilityRevision={spendingEstimate}
            onReviewChange={updateReview}
            initialAgreed={false}
          />
        )}
        {/* Group 3 (item 116): what the recipient and site contact will
            see, stated before the booker confirms. They see the service,
            date, and site, never amounts or the booker's payment method. */}
        {step === 'confirmation' && (
          <p className="booking-sharing-explainer">{t('booking.sharingExplainer')}</p>
        )}

        {step === 'status' && bookingRequest && (
          <BookingRequestCard
            booking={bookingRequest}
            onConvertToJob={handleConvertToJob}
          />
        )}
      </div>
    </div>
  );
}
