// client/src/pages/ConsultingFullPortal.jsx
//
// Customer-facing consulting portal — mounted at /consulting/portal.
// Single cohesive view (no tabs) that reads the user's active engagement(s)
// and surfaces what they actually need to act on:
//
//   - Hero: current phase progress + next scheduled session
//   - Active engagement card with consultant info + meeting CTA
//   - Action items (across all sessions, grouped by urgency)
//   - Upcoming sessions list
//   - Past sessions / history
//   - Consultant card with contact
//   - "Need more help?" recommendations
//
// Empty state (no engagement): hero with "Start your consulting journey" +
// package picker pulled from /consulting/packages.
//
// Data sources (all existing):
//   GET /consulting/portal/dashboard            → { sessions, purchases }
//   GET /consulting/sessions/:id/action-items   → per-session items (lazy)
//   GET /consulting/packages                    → for the empty-state CTA

import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../api/axios';
import { schedulingApi } from '../api/scheduling';
import { formatSessionDateTime, sessionStartHasPassed } from '../utils/consultingSessionTime';
import { deliverablesApi } from '../api/consultantDeliverables';
import { confidentialityApi, downloadEngagementRecord } from '../api/consultantConfidentiality';
import { useAuth } from '../context/AuthContext';
import ConsultantScheduleSelector from '../components/ConsultantScheduleSelector';
import ConsultantRescheduleDialog from '../components/ConsultantRescheduleDialog';
import ConsultantCancelSessionDialog from '../components/ConsultantCancelSessionDialog';
import ConsultingPaymentModal from '../components/ConsultingPaymentModal';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import SectionLoadError from '../components/SectionLoadError';
import AccessibleModal from '../components/AccessibleModal';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { moneyMinor } from '../lib/moneyExact';
import '../styles/ConsultingExperience.css';
import './ConsultingFullPortal.css';
import {
  CalendarClock, CheckCircle2, Circle, AlertTriangle, FileText, User, ArrowRight,
  Sparkles, Clock, Video, Award, MessageSquare, Package, Loader2, Plus,
  ChevronRight, Target, Compass, ClipboardCheck, ShieldCheck, TrendingUp,
} from 'lucide-react';

// ── small primitives ────────────────────────────────────────────────────────

function Spinner() {
  return (
    <div role="status" className="co-state min-h-48 flex items-center justify-center" style={{ background: 'var(--color-bg, #06080d)' }}>
      <Loader2 size={24} className="animate-spin text-fg-orange-muted" />
    </div>
  );
}

function Card({ children, padding = 5, className = '', style = {} }) {
  const padMap = { 3: 'p-3', 4: 'p-4', 5: 'p-5', 6: 'p-6' };
  return (
    <section
      className={`co-card rounded-xl border ${padMap[padding] || 'p-5'} ${className}`}
      style={{ borderColor: 'var(--color-border, #1f2937)', background: 'var(--color-surface, rgba(17,24,39,0.6))', ...style }}
    >
      {children}
    </section>
  );
}

function fmtDate(value, opts = {}) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric',
      ...(opts.includeTime !== false ? { hour: 'numeric', minute: '2-digit' } : {}),
    });
  } catch { return '—'; }
}

function classifyDue(dueDate) {
  if (!dueDate) return 'none';
  const ms = new Date(dueDate).getTime() - Date.now();
  if (ms < 0) return 'overdue';
  const days = ms / (24 * 60 * 60 * 1000);
  if (days < 3) return 'soon';
  if (days < 14) return 'upcoming';
  return 'later';
}

// ── visual: phase progress ring ─────────────────────────────────────────────

function PhaseRing({ pct }) {
  const radius = 36;
  const stroke = 6;
  const c = 2 * Math.PI * radius;
  const known = pct !== null && Number.isFinite(pct);
  const offset = c - (known ? Math.max(0, Math.min(100, pct)) / 100 : 0) * c;
  return (
    <div className="relative" style={{ width: 96, height: 96 }}>
      <svg width="96" height="96" viewBox="0 0 96 96">
        <circle cx="48" cy="48" r={radius} stroke="rgba(148,163,184,0.2)" strokeWidth={stroke} fill="none" />
        <circle
          cx="48" cy="48" r={radius}
          stroke="#F97316" strokeWidth={stroke} fill="none"
          strokeDasharray={c} strokeDashoffset={offset}
          strokeLinecap="round" transform="rotate(-90 48 48)"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-2xl font-bold" style={{ color: 'var(--color-text, #f3f4f6)' }}>{known ? Math.round(pct) + '%' : '—'}</span>
      </div>
    </div>
  );
}

// ── phase timeline (4 generic phases) ───────────────────────────────────────

const PHASE_DEFS = [
  { key: 1, labelKey: 'consultingPortal.phases.discover',  label: 'Discover' },
  { key: 2, labelKey: 'consultingPortal.phases.plan',      label: 'Plan' },
  { key: 3, labelKey: 'consultingPortal.phases.execute',   label: 'Execute' },
  { key: 4, labelKey: 'consultingPortal.phases.handoff',   label: 'Handoff' },
];

function PhaseTimeline({ currentPhase, t }) {
  return (
    <ol className="co-portal-phases">
      {PHASE_DEFS.map((p, i) => {
        const isPast = currentPhase > p.key;
        const isActive = currentPhase === p.key;
        const color = isPast ? '#10B981' : isActive ? '#F97316' : '#4B5563';
        return (
          <li key={p.key} className="flex items-center gap-2 flex-shrink-0" aria-current={isActive ? 'step' : undefined}>
            <div
              className="flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold"
              style={{ background: `${color}1A`, color, border: `1px solid ${color}55` }}
            >
              {isPast ? <CheckCircle2 size={14} /> : p.key}
            </div>
            <span className="text-xs whitespace-nowrap" style={{ color: isActive ? 'var(--color-text)' : 'var(--color-text-muted, #94a3b8)', fontWeight: isActive ? 600 : 400 }}>
              {t(p.labelKey, { defaultValue: p.label })}
            </span>
            {i < PHASE_DEFS.length - 1 && (
              <ChevronRight size={14} className="opacity-30" />
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ── action items ────────────────────────────────────────────────────────────

function ActionItemRow({ item, t }) {
  const due = classifyDue(item.due_date);
  const dueColor = due === 'overdue' ? '#EF4444' : due === 'soon' ? '#F97316' : 'var(--color-text-muted)';
  const isDone = item.status === 'completed';
  return (
    <li className="py-2.5 flex items-start gap-3">
      {isDone
        ? <CheckCircle2 size={16} className="text-fg-green-muted mt-0.5 flex-shrink-0" />
        : <Circle size={16} className="text-fg-gray-muted mt-0.5 flex-shrink-0" />}
      <div className="flex-1 min-w-0">
        <div className={`text-sm ${isDone ? 'line-through opacity-60' : ''}`} style={{ color: 'var(--color-text)' }}>
          {item.title}
        </div>
        {item.description && (
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-muted)' }}>
            {item.description}
          </div>
        )}
        {item.due_date && (
          <div className="text-[11px] mt-0.5 flex items-center gap-1" style={{ color: dueColor }}>
            <Clock size={10} />
            {due === 'overdue'
              ? t('consultingPortal.dueOverdue') + fmtDate(item.due_date, { includeTime: false })
              : t('consultingPortal.due') + fmtDate(item.due_date, { includeTime: false })}
          </div>
        )}
      </div>
      {item.priority && item.priority >= 3 && !isDone && (
        <span className="text-[10px] px-1.5 py-0.5 rounded-md font-bold uppercase tracking-wider" style={{ background: 'rgba(239,68,68,0.12)', color: '#fca5a5' }}>
          {t('consultingPortal.priorityHigh')}
        </span>
      )}
    </li>
  );
}

// ── session card (active engagement) ────────────────────────────────────────

function ActiveSessionHero({ session, t, onBookReschedule, onScheduleSession, schedulingBusy }) {
  const pct = session.progress_pct == null ? null : Number(session.progress_pct);
  const phase = session.current_phase == null ? null : Number(session.current_phase);
  const canSchedule = ['pending', 'scheduled'].includes(session.status);
  // A pending_confirmation scheduled row carries only the 1970-01-01 sentinel
  // date (its date/time columns are NOT NULL), so it must never render as a
  // real appointment. Only confirmed/completed rows show a next session;
  // sessions with no scheduled row fall back to the legacy scheduled_at.
  const hasScheduledRow = session.scheduled_id != null;
  const isConfirmedSchedule = session.scheduled_status === 'confirmed';
  // G10-12: the stored date/time is a wall clock in the stored zone, so
  // the instant is computed in that zone and rendered in the viewer's
  // local zone (the 517 slot-picker convention), with the stored zone
  // named next to it — never the wall clock read as local time. A
  // session with no scheduled row falls back to the legacy scheduled_at
  // instant, which is absolute and renders locally as before.
  // nextSessionLabel is already a display string in the wall-clock case,
  // so the render site must not re-parse it.
  const nextSessionLabel = isConfirmedSchedule && session.scheduled_date
    ? formatSessionDateTime(session.scheduled_date, session.scheduled_time, session.timezone, undefined)
      + (session.timezone ? ` · ${session.timezone}` : '')
    : (!hasScheduledRow && session.status === 'scheduled' && session.scheduled_at ? fmtDate(session.scheduled_at) : null);

  return (
    <Card padding={6} className="overflow-hidden" style={{ background: 'radial-gradient(circle at top left, rgba(249,115,22,0.18), transparent 35%), radial-gradient(circle at top right, rgba(56,189,248,0.12), transparent 30%), var(--color-surface)' }}>
      <div className="co-portal-hero-layout">
        <div className="flex-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider mb-3" style={{ background: 'rgba(249,115,22,0.15)', color: '#fdba74' }}>
            <Sparkles size={11} />
            {session.service_tier ? session.service_tier.toUpperCase() : t('consultingPortal.heroEyebrow')}
          </div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight" style={{ color: 'var(--color-text, #f3f4f6)' }}>
            {session.business_name || t('consultingPortal.yourJourney')}
          </h1>
          {Array.isArray(session.areas_of_help) && session.areas_of_help.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              {session.areas_of_help.slice(0, 6).map((a) => (
                <span key={a} className="text-[11px] px-2 py-0.5 rounded-md" style={{ background: 'rgba(148,163,184,0.1)', color: 'var(--color-text-muted)' }}>
                  {a}
                </span>
              ))}
            </div>
          )}
          <div className="mt-5">
            <PhaseTimeline currentPhase={phase} t={t} />
          </div>
        </div>
        <div className="co-portal-next co-stack">
          <PhaseRing pct={pct} />
          {nextSessionLabel && (
            <div className="rounded-lg border px-3 py-2 text-right" style={{ borderColor: 'rgba(148,163,184,0.2)' }}>
              <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--color-text-muted)' }}>
                {t('consultingPortal.nextSession')}
              </div>
              <div className="text-sm font-semibold mt-0.5">{nextSessionLabel}</div>
              {session.meeting_link ? (
                <a
                  href={session.meeting_link}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.719d896ad2.1"
                >
                  <Video size={11} /> {t('consultingPortal.joinMeeting')}
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => toast(t('consultingPortal.meetingLinkSoon'))}
                  className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.719d896ad2.1"
                >
                  <Video size={11} /> {t('consultingPortal.joinMeeting')}
                </button>
              )}
            </div>
          )}
          {canSchedule && session.scheduled_id && session.consultant_assigned_id && ['confirmed', 'pending_confirmation'].includes(session.scheduled_status) && (
            <button
              type="button"
              onClick={onBookReschedule}
              disabled={schedulingBusy}
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 co-primary" data-track="ui.719d896ad2.2"
            >
              <CalendarClock size={12} /> {t('consultingPortal.bookReschedule')}
            </button>
          )}
          {canSchedule && !session.scheduled_id && (
            <button
              type="button"
              onClick={onScheduleSession}
              disabled={schedulingBusy}
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 co-primary disabled:opacity-85" data-track="ui.719d896ad2.3"
            >
              <CalendarClock size={12} /> {t('consultingPortal.scheduleSession')}
            </button>
          )}
        </div>
      </div>
    </Card>
  );
}

// ── session schedule panel (Group 10 Slice C, 518-520) ────────────────────
// Pending reschedule proposals for one appointment, the client's own
// attendance confirmation once the start has passed, and cancellation.
// Rendered under the hero for the active session; returns null when there
// is nothing to act on.
function SchedulePanel({ session, detail, detailError, detailLoading, onRetryDetail, t, onChanged, onReschedule, onCancel }) {
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const mounted = useRef(true);
  const epoch = useRef(currentAuthEpoch()).current;
  const current = () => mounted.current && isCurrentAuthEpoch(epoch);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const blocked = !!busy || detailError || detailLoading;
  if (detailLoading && !detail) return <p className="co-state" role="status">{t('consultingPortal.redesign.loadingSchedule')}</p>;
  if (!session?.scheduled_id) return null;
  // D-3061: an unread appointment warns with retry instead of hiding
  // proposals, attendance, and cancellation as if none existed.
  if (!detail) return detailError ? <SectionLoadError compact onRetry={onRetryDetail} /> : null;
  const scheduled = detail.scheduled || {};
  const proposals = (detail.proposals || []).filter((p) => p.status === 'proposed');
  const attendance = detail.attendance || [];
  const clientConfirmed = attendance.some((a) => a.role === 'client');
  const consultantConfirmed = attendance.some((a) => a.role === 'consultant');
  const startPassed = scheduled.scheduled_date
    ? sessionStartHasPassed(scheduled.scheduled_date, scheduled.scheduled_time, scheduled.timezone)
    : false;
  const cancellable = ['confirmed', 'pending_confirmation'].includes(scheduled.status);
  const canConfirmAttendance = startPassed && !clientConfirmed && ['confirmed', 'completed'].includes(scheduled.status);
  if (!detailError && proposals.length === 0 && !canConfirmAttendance && !cancellable && !clientConfirmed && !consultantConfirmed) return null;

  const runAction = async (key, fn, successKey) => {
    if (blocked || lock.current || !current()) return;
    lock.current = true;
    setBusy(key);
    try {
      await fn();
      if (!current()) return;
      if (successKey) toast.success(t(successKey));
      await onChanged?.();
    } catch {
      toast.error(t('common.errorUpdating'));
    } finally {
      lock.current = false;
      if (current()) setBusy('');
    }
  };

  return (
    <Card>
      {detailError && (
        <div className="mb-3"><SectionLoadError compact onRetry={onRetryDetail} /></div>
      )}
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-3">
        <CalendarClock size={16} className="text-fg-orange-muted" />
        {t('consultingPortal.schedulePanelTitle')}
      </h3>

      {proposals.length > 0 && (
        <div className="mb-4 rounded-lg border border-line-amber-500/75 bg-amber-500/5 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider mb-2 text-fg-amber">
            {t('consultingPortal.pendingProposals')}
          </div>
          <ul className="flex flex-col gap-2">
            {proposals.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs">
                  <span className="font-semibold">
                    {formatSessionDateTime(p.proposed_date, p.proposed_time, scheduled.timezone, undefined)}
                  </span>
                  {' · '}
                  {p.proposed_by_role === 'client'
                    ? t('consultingPortal.proposedByYou')
                    : p.proposed_by_role === 'consultant'
                      ? t('consultingPortal.proposedByConsultant')
                      : t('consultingPortal.proposedByOxsteed')}
                  {p.reason ? ` · ${p.reason}` : ''}
                </div>
                <div className="flex gap-1.5">
                  {p.proposed_by_role === 'client' ? (
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() => runAction(`withdraw-${p.id}`, () => schedulingApi.withdrawReschedule(session.scheduled_id, p.id), 'scheduling.rescheduleWithdrawn')}
                      className="text-xs font-semibold px-2.5 py-1.5 rounded-md border border-line-gray-700 disabled:opacity-85" data-track="ui.719d896ad2.5"
                    >
                      {t('scheduling.withdraw')}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={blocked}
                        onClick={() => runAction(`accept-${p.id}`, () => schedulingApi.acceptReschedule(session.scheduled_id, p.id), 'scheduling.rescheduleAccepted')}
                        className="text-xs font-semibold px-2.5 py-1.5 co-primary disabled:opacity-85" data-track="ui.719d896ad2.6"
                      >
                        {t('scheduling.accept')}
                      </button>
                      <button
                        type="button"
                        disabled={blocked}
                        onClick={() => runAction(`decline-${p.id}`, () => schedulingApi.declineReschedule(session.scheduled_id, p.id), 'scheduling.rescheduleDeclined')}
                        className="text-xs font-semibold px-2.5 py-1.5 rounded-md border border-line-gray-700 disabled:opacity-85" data-track="ui.719d896ad2.7"
                      >
                        {t('scheduling.decline')}
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        {canConfirmAttendance && (
          <button
            type="button"
            disabled={blocked}
            onClick={() => runAction('attend', () => schedulingApi.confirmAttendance(session.scheduled_id), 'scheduling.attendanceConfirmed')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 co-primary disabled:opacity-85" data-track="ui.719d896ad2.8"
          >
            <CheckCircle2 size={12} /> {t('scheduling.confirmAttendance')}
          </button>
        )}
        {clientConfirmed && (
          <span className="inline-flex items-center gap-1 text-xs text-fg-emerald-muted">
            <CheckCircle2 size={12} /> {t('scheduling.attendanceConfirmedByYou')}
          </span>
        )}
        {consultantConfirmed && (
          <span className="inline-flex items-center gap-1 text-xs text-fg-gray-muted">
            <CheckCircle2 size={12} /> {t('scheduling.attendanceConfirmedByConsultant')}
          </span>
        )}
        {cancellable && (
          <>
            {scheduled.status === 'confirmed' && session.consultant_assigned_id && <button
              type="button"
              onClick={onReschedule}
              disabled={blocked}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 co-primary" data-track="ui.719d896ad2.9"
            >
              <CalendarClock size={12} /> {t('scheduling.proposeNewTime')}
            </button>}
            <button
              type="button"
              onClick={onCancel}
              disabled={blocked}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md border border-line-red-700 text-fg-red hover:bg-red-600/10" data-track="ui.719d896ad2.10"
            >
              {t('scheduling.cancelSession')}
            </button>
          </>
        )}
      </div>
    </Card>
  );
}

// ── consultant card ─────────────────────────────────────────────────────────

function ConsultantCard({ session, t }) {
  if (!session.consultant_assigned_id) {
    return (
      <Card>
        <h3 className="text-sm font-semibold flex items-center gap-2 mb-2">
          <User size={16} className="text-fg-orange-muted" />
          {t('consultingPortal.yourConsultant')}
        </h3>
        <div className="text-xs flex items-start gap-2" style={{ color: 'var(--color-text-muted)' }}>
          <Clock size={14} className="text-fg-orange-muted mt-0.5 flex-shrink-0" />
          <span>{t('consultingPortal.consultantPending')}</span>
        </div>
      </Card>
    );
  }
  return (
    <Card>
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-3">
        <User size={16} className="text-fg-orange-muted" />
        {t('consultingPortal.yourConsultant')}
      </h3>
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold" style={{ background: 'rgba(249,115,22,0.15)', color: '#fdba74' }}>
          {(session.consultant_name || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold truncate">{session.consultant_name || t('consultingPortal.consultantAssigned')}</div>
          {session.consultant_email && (
            <div className="text-[11px] truncate" style={{ color: 'var(--color-text-muted)' }}>{session.consultant_email}</div>
          )}
        </div>
      </div>
      <Link
        to="/messages"
        className="inline-flex items-center gap-1.5 text-xs mt-3 text-fg-orange-muted hover:text-fg-orange font-semibold"
      >
        <MessageSquare size={12} /> {t('consultingPortal.openConversation')}
      </Link>
    </Card>
  );
}

// ── packages (empty-state CTA) ──────────────────────────────────────────────

function PackageGrid({ packages, t, locale }) {
  if (!packages.length) return null;
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {packages.map((p) => (
        <Card key={p.id}>
          <div className="text-[10px] font-bold uppercase tracking-wider text-fg-orange-muted">{p.service_tier || p.tier}</div>
          <h3 className="text-lg font-semibold mt-1">{p.package_name || p.name}</h3>
          <p className="text-xs mt-1 text-[var(--color-text-muted)]">{p.description}</p>
          <div className="text-2xl font-bold mt-3">
            {p.currency ? moneyMinor(p.base_price ?? p.price_cents, p.currency, locale) : '—'}
          </div>
          <Link
            to="/consulting-intake"
            className="inline-flex items-center gap-1.5 mt-3 text-xs font-semibold text-fg-orange-muted hover:text-fg-orange"
          >
            {t('consultingPortal.startWith')} <ArrowRight size={12} />
          </Link>
        </Card>
      ))}
    </div>
  );
}

// Group 10 Slice G (536-540): engagements the signed-in user
// participates in as a site contact or observer. The participant reads
// the milestone board and the documents shared with them, acknowledges
// confidentiality for themselves, and exports the engagement record.
// Participants never mutate: no file, decide, accept, upload, or pause.
function ParticipatingEngagements({ user }) {
  const { t } = useTranslation();
  const [engagements, setEngagements] = useState([]);
  const [details, setDetails] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [listError, setListError] = useState(false);
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const sequence = useRef(0);
  const mounted = useRef(true);
  const epoch = useRef(currentAuthEpoch()).current;
  const current = () => mounted.current && isCurrentAuthEpoch(epoch);

  // D-3061: participating reads fail named. A failed list keeps stale
  // engagements and warns with retry instead of disappearing; a failed
  // per-engagement confidentiality or deliverables read keeps its stale
  // rows, suppresses the all-acknowledged claim, and blocks blind
  // acknowledgment.
  const load = async () => {
    const seq = ++sequence.current;
    setLoaded(false);
    try {
      const { data } = await confidentialityApi.listParticipatingSessions();
      if (!Array.isArray(data?.engagements)) throw new Error('Malformed engagements');
      if (!current() || seq !== sequence.current) return;
      const list = data.engagements;
      setEngagements(list);
      setListError(false);
      const entries = await Promise.all(list.map(async (item) => {
        const [confRes, boardRes] = await Promise.all([
          confidentialityApi.getClientConfidentiality(item.id)
            .then((res) => ({ ok: true, data: res.data }))
            .catch(() => ({ ok: false, data: null })),
          deliverablesApi.listClientDeliverables(item.id)
            .then((res) => ({ ok: true, data: res.data }))
            .catch(() => ({ ok: false, data: null })),
        ]);
        return [item.id, confRes, boardRes];
      }));
      if (!current() || seq !== sequence.current) return;
      setDetails((prev) => {
        const next = {};
        for (const [id, confRes, boardRes] of entries) {
          const stale = prev[id] || {};
          next[id] = {
            confidentiality: confRes.ok ? (confRes.data || null) : (stale.confidentiality || null),
            confidentialityError: !confRes.ok || !Array.isArray(confRes.data?.parties),
            deliverables: boardRes.ok
              ? (Array.isArray(boardRes.data?.deliverables) ? boardRes.data.deliverables : [])
              : (stale.deliverables || []),
            deliverablesError: !boardRes.ok || !Array.isArray(boardRes.data?.deliverables),
          };
        }
        return next;
      });
    } catch {
      if (current() && seq === sequence.current) setListError(true);
    } finally {
      if (current() && seq === sequence.current) setLoaded(true);
    }
  };

  useEffect(() => { mounted.current = true; load(); return () => { mounted.current = false; sequence.current++; }; }, []);

  if (!loaded) return <p className="co-state" role="status">{t('consultingPortal.redesign.loadingEngagements')}</p>;
  if (engagements.length === 0 && !listError) return null;

  const acknowledge = async (sessionId) => {
    if (lock.current || !current() || listError || !details[sessionId]?.confidentiality || details[sessionId]?.confidentialityError) return;
    lock.current = true;
    setBusy(`ack-${sessionId}`);
    try {
      await confidentialityApi.acknowledgeClientConfidentiality(sessionId);
      if (!current()) return;
      toast.success(t('consultantConfidentiality.acknowledged'));
      await load();
    } catch {
      toast.error(t('common.errorUpdating'));
    } finally {
      lock.current = false;
      if (current()) setBusy('');
    }
  };

  const exportRecord = async (sessionId) => {
    if (lock.current || !current() || listError) return;
    lock.current = true;
    setBusy(`export-${sessionId}`);
    try {
      const { data } = await confidentialityApi.exportClientRecord(sessionId);
      if (!current()) return;
      downloadEngagementRecord(data, sessionId);
      toast.success(t('consultantConfidentiality.exported'));
    } catch {
      toast.error(t('consultantConfidentiality.exportError'));
    } finally {
      lock.current = false;
      if (current()) setBusy('');
    }
  };

  const downloadDocument = async (doc) => {
    if (!current() || listError || doc.expired) return;
    try {
      const { data } = await deliverablesApi.downloadClientDocument(doc.id);
      if (current() && data?.url) window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch {
      toast.error(t('consultantDeliverable.downloadError'));
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold flex items-center gap-2">
        <ShieldCheck size={18} className="text-fg-orange-muted" />
        {t('consultantConfidentiality.participatingTitle')}
      </h2>
      {listError && <SectionLoadError compact onRetry={load} />}
      {engagements.map((item) => {
        const detail = details[item.id] || {};
        const parties = detail.confidentiality?.parties || [];
        const myAck = parties.find((party) => String(party.userId) === String(user?.id)) || null;
        const pending = parties.filter((party) => !party.acknowledgedAt);
        return (
          <Card key={item.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">{item.businessName || item.business_name || 'Engagement'}</h3>
                <p className="text-xs mt-1 text-[var(--color-text-muted)]">
                  {t(`consultantConfidentiality.roles.${item.participantRole}`, { defaultValue: (item.participantRole || 'observer').replace(/_/g, ' ') })}
                  {' • '}
                  {item.status}
                  {item.status === 'archived' && (
                    <>
                      {' • '}
                      <span className="font-semibold">{t('consultantCloseout.archived')}</span>
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => exportRecord(item.id)}
                disabled={Boolean(busy) || listError}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border text-xs font-semibold transition hover:border-line-orange-400 hover:text-fg-orange disabled:opacity-85 border-[rgba(148,163,184,0.22)] text-[var(--color-text)]" data-track="ui.719d896ad2.12"
              >
                {t('consultantConfidentiality.export')}
              </button>
            </div>
            {(detail.confidentialityError || detail.deliverablesError) && (
              <div className="mt-3"><SectionLoadError compact onRetry={load} /></div>
            )}
            {pending.length === 0 && !listError && !detail.confidentialityError && Array.isArray(detail.confidentiality?.parties) && parties.length > 0 ? (
              <p className="text-xs mt-3 text-fg-emerald">
                {t('consultantConfidentiality.ackDone')}
              </p>
            ) : pending.length === 0 ? null : (
              <p className="text-xs mt-3 text-[var(--color-text-muted)]">
                {pending.map((party) => t('consultantConfidentiality.ackPending', { defaultValue: 'Still waiting on {{name}}.', name: [party.firstName, party.lastName].filter(Boolean).join(' ') || party.email || party.userId })).join(' ')}
              </p>
            )}
            {!detail.confidentialityError && (!myAck || !myAck.acknowledgedAt) && (
              <div className="mt-3 flex flex-col gap-2">
                <p className="text-xs text-[var(--color-text-muted)]">
                  {t('consultantConfidentiality.ackStatement')}
                </p>
                <div>
                  <button
                    type="button"
                    onClick={() => acknowledge(item.id)}
                    disabled={Boolean(busy) || listError || detail.confidentialityError}
                    className="inline-flex items-center gap-2 px-4 py-2 co-primary text-xs font-semibold transition disabled:opacity-85" data-track="ui.719d896ad2.13"
                  >
                    {t('consultantConfidentiality.acknowledge')}
                  </button>
                </div>
              </div>
            )}
            {myAck?.acknowledgedAt && (
              <p className="text-xs mt-3 text-fg-emerald">
                {t('consultantConfidentiality.ackYou')}
              </p>
            )}
            {(detail.deliverables || []).length > 0 && (
              <div className="mt-4 grid gap-2">
                {detail.deliverables.map((deliverable) => (
                  <div key={deliverable.id} className="rounded-xl border p-3 border-[rgba(148,163,184,0.16)] bg-[rgba(255,255,255,0.03)]">
                    <div className="text-sm font-semibold">{deliverable.name}</div>
                    <div className="text-xs mt-1 text-[var(--color-text-muted)]">
                      {t(`consultantDeliverable.status.${deliverable.status}`, { defaultValue: (deliverable.status || '').replace(/_/g, ' ') })}
                    </div>
                    {(deliverable.documents || []).length > 0 && (
                      <ul className="mt-2 grid gap-1">
                        {deliverable.documents.map((doc) => (
                          <li key={doc.id} className="flex items-center gap-2 text-xs">
                            <span className="flex-1 min-w-0 truncate">{doc.originalName}</span>
                            {doc.expired ? (
                              <span className="text-fg-red">{t('consultantConfidentiality.docExpired')}</span>
                            ) : doc.expiresAt ? (
                              <span className="text-[var(--color-text-muted)]">{t('consultantConfidentiality.docExpiry', { defaultValue: 'Access until {{date}}', date: String(doc.expiresAt).slice(0, 10) })}</span>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => downloadDocument(doc)} disabled={listError || detail.deliverablesError || doc.expired}
                              className="font-semibold text-fg-indigo hover:text-fg-indigo-strong" data-track="ui.719d896ad2.14"
                            >
                              {t('consultantDeliverable.download')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        );
      })}
    </section>
  );
}

// ── main page ───────────────────────────────────────────────────────────────

export default function ConsultingFullPortal() {
  const { user } = useAuth();
  return <ConsultingPortalContent key={JSON.stringify([user?.id ?? null, currentAuthEpoch()])} user={user} />;
}
function ConsultingPortalContent({ user }) {
  const { t, i18n } = useTranslation();
  const epoch = useRef(currentAuthEpoch()).current;
  const mounted = useRef(true);
  const dashboardSeq = useRef(0);
  const packageSeq = useRef(0);
  const detailSeq = useRef(0);
  const creatingLock = useRef(false);
  const current = () => mounted.current && isCurrentAuthEpoch(epoch);

  const [sessions, setSessions] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [packages, setPackages] = useState([]);
  const [actionItems, setActionItems] = useState({});  // sessionId -> []
  const [schedulingSession, setSchedulingSession] = useState(null); // session open in the booking widget
  const closeScheduling = useCallback(() => setSchedulingSession(null), []);
  const [paymentSession, setPaymentSession] = useState(null); // session open in the payment modal
  const [paymentReturnsToWidget, setPaymentReturnsToWidget] = useState(false);
  const [creatingSchedule, setCreatingSchedule] = useState(false);
  // Group 10 Slice C (518-520): per-appointment detail (proposals +
  // attendance) keyed by scheduled_id, plus the open dialogs.
  const [sessionDetails, setSessionDetails] = useState({});
  const [rescheduleSession, setRescheduleSession] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [loaded, setLoaded] = useState(false);
  // D-3061: dashboard, packages, action-item, and appointment-detail
  // reads fail named, keep stale rows, and never render as an empty
  // portal, missing packages, false zeros, or a missing schedule panel.
  const [dashboardError, setDashboardError] = useState(false);
  const [packagesError, setPackagesError] = useState(false);
  const [actionItemsError, setActionItemsError] = useState(false);
  const [actionItemsLoading, setActionItemsLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(true);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [actionItemsRetry, setActionItemsRetry] = useState(0);
  const [sessionDetailsError, setSessionDetailsError] = useState(false);

  // Dashboard and catalog have independent generations. A stale response
  // cannot reopen payment/scheduling or overwrite the current account.
  const fetchDashboardSessions = async () => {
    const seq = ++dashboardSeq.current;
    setDashboardLoading(true);
    try {
      const d = await api.get('/consulting/portal/dashboard').then(r => r.data);
      if (!Array.isArray(d?.sessions) || !Array.isArray(d?.purchases)) throw new Error('Malformed dashboard');
      if (!current() || seq !== dashboardSeq.current) return null;
      setSessions(d.sessions);
      setPurchases(d.purchases);
      setDashboardError(false);
      return d.sessions;
    } catch {
      if (current() && seq === dashboardSeq.current) setDashboardError(true);
      return null;
    } finally {
      if (current() && seq === dashboardSeq.current) setDashboardLoading(false);
    }
  };

  const loadPackages = async () => {
    const seq = ++packageSeq.current;
    try {
      const { data } = await api.get('/consulting/packages');
      if (!Array.isArray(data)) throw new Error('Malformed package catalog');
      if (!current() || seq !== packageSeq.current) return;
      setPackages(data);
      setPackagesError(false);
    } catch {
      if (current() && seq === packageSeq.current) setPackagesError(true);
    }
  };
  const loadPortal = async () => {
    await Promise.all([fetchDashboardSessions(), loadPackages()]);
    if (current()) setLoaded(true);
  };
  useEffect(() => {
    mounted.current = true;
    loadPortal();
    return () => { mounted.current = false; dashboardSeq.current++; packageSeq.current++; detailSeq.current++; };
  }, []);

  // 2. Load action items only for the current session set.
  useEffect(() => {
    const targets = sessions.filter(s => ['pending', 'scheduled'].includes(s.status));
    if (!targets.length) {
      setActionItems({});
      setActionItemsError(false);
      setActionItemsLoading(false);
      return;
    }
    let cancelled = false;
    setActionItemsLoading(true);
    Promise.all(targets.map(s =>
      api.get(`/consulting/sessions/${s.id}/action-items`)
        .then(r => ({ id: s.id, ok: Array.isArray(r.data), items: r.data }))
        .catch(() => ({ id: s.id, ok: false, items: [] }))
    )).then((all) => {
      if (cancelled || !current()) return;
      setActionItemsError(all.some(entry => !entry.ok));
      setActionItems(prev => Object.fromEntries(all.map(({ id, ok, items }) => [id, ok ? items : prev[id] || []])));
      setActionItemsLoading(false);
    });
    return () => { cancelled = true; };
  }, [sessions, actionItemsRetry]);

  // Slice B wiring: a session with no scheduled row gets one created, then
  // proceeds to payment (the new row is unpaid by construction) and, once
  // paid, to the booking widget when a consultant is assigned.
  const handleScheduleSession = async (session) => {
    if (!session || creatingLock.current || dashboardError || dashboardLoading || !current()) return;
    creatingLock.current = true;
    setCreatingSchedule(true);
    try {
      const { data } = await schedulingApi.createScheduledSession(session.id, session.consultant_assigned_id || null);
      if (!current()) return;
      // Creation can replay an existing paid or confirmed appointment.
      // Never synthesize an unpaid row; require the current dashboard state.
      const fresh = await fetchDashboardSessions();
      if (!current() || !fresh) return;
      const updated = fresh.find(s => String(s.id) === String(session.id) && String(s.scheduled_id) === String(data?.id));
      if (!updated || !['pending_confirmation', 'confirmed'].includes(updated.scheduled_status)) return;
      if (updated.scheduled_status === 'confirmed' && updated.consultant_assigned_id) {
        setRescheduleSession(updated);
      } else if (updated.is_paid === false) {
        setPaymentReturnsToWidget(true);
        setPaymentSession(updated);
      } else if (updated.is_paid === true && updated.consultant_assigned_id) {
        setSchedulingSession(updated);
      } else if (updated.is_paid === true) {
        toast(t('consultingPortal.consultantPending'));
      }
    } catch {
      if (current()) toast.error(t('common.errorUpdating'));
    } finally {
      creatingLock.current = false;
      if (current()) setCreatingSchedule(false);
    }
  };

  // Payment success: close the modal, refresh, then reopen the booking
  // widget for the same session when a consultant is assigned so the user
  // can book immediately instead of hunting for the button again.
  const handlePaymentSuccess = async () => {
    const paidSession = paymentSession;
    const returnToWidget = paymentReturnsToWidget;
    setPaymentSession(null);
    setPaymentReturnsToWidget(false);
    if (!paidSession || !returnToWidget) return;
    const fresh = await fetchDashboardSessions();
    if (!current() || !fresh) return;
    const updated = fresh.find(s => String(s.id) === String(paidSession.id) && String(s.scheduled_id) === String(paidSession.scheduled_id));
    if (!updated || updated.is_paid !== true || updated.scheduled_status !== 'pending_confirmation') return;
    if (updated.consultant_assigned_id) setSchedulingSession(updated);
    else toast(t('consultingPortal.consultantPending'));
  };

  // Slice C wiring: load each appointment's proposals and attendance once
  // the dashboard sessions are known, and refresh them after any schedule
  // action (proposal answer, attendance, cancellation).
  const loadSessionDetails = async (list) => {
    const withRows = (list || []).filter((s) => s.scheduled_id);
    const seq = ++detailSeq.current;
    setDetailsLoading(true);
    if (!withRows.length) { setSessionDetails({}); setSessionDetailsError(false); setDetailsLoading(false); return; }
    const entries = await Promise.all(
      withRows.map((s) =>
        schedulingApi.getSessionDetail(s.scheduled_id)
          .then((r) => r.data?.scheduled && Array.isArray(r.data?.proposals) && Array.isArray(r.data?.attendance) ? [s.scheduled_id, r.data] : null)
          .catch(() => null),
      ),
    );
    if (!current() || seq !== detailSeq.current) return;
    setDetailsLoading(false);
    setSessionDetailsError(entries.some((entry) => !entry));
    setSessionDetails((prev) => {
      const next = {};
      for (const session of withRows) if (prev[session.scheduled_id]) next[session.scheduled_id] = prev[session.scheduled_id];
      for (const entry of entries) if (entry) next[entry[0]] = entry[1];
      return next;
    });
  };

  useEffect(() => {
    loadSessionDetails(sessions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions]);

  const refreshSchedule = async () => {
    const fresh = await fetchDashboardSessions();
    if (fresh) await loadSessionDetails(fresh);
  };

  // Open booking for any session row: create the row first when missing,
  // open the widget when a consultant is assigned, otherwise explain why
  // booking cannot start yet. A confirmed appointment opens the
  // reschedule dialog instead: the booking widget 409s on confirmed rows.
  const openBookingFor = (session) => {
    if (!session || dashboardLoading || dashboardError || creatingLock.current || !current()) return;
    if (!session.scheduled_id) { handleScheduleSession(session); return; }
    if (!session.consultant_assigned_id) { toast(t('consultingPortal.consultantPending')); return; }
    if (session.scheduled_status === 'confirmed') { setRescheduleSession(session); return; }
    setSchedulingSession(session);
  };

  const activeSession = useMemo(
    () => sessions.find(s => ['pending', 'scheduled'].includes(s.status)) || sessions[0] || null,
    [sessions],
  );
  const upcomingSessions = useMemo(
    () => sessions.filter(s => s.status === 'scheduled' && s !== activeSession && (!s.scheduled_id || ['confirmed', 'pending_confirmation'].includes(s.scheduled_status))).slice(0, 5),
    [sessions, activeSession],
  );
  const pastSessions = useMemo(
    () => sessions.filter(s => s.status === 'completed').slice(0, 5),
    [sessions],
  );

  // Flatten + sort action items across all sessions.
  const flatActionItems = useMemo(() => {
    const all = [];
    for (const list of Object.values(actionItems)) {
      for (const it of list || []) {
        if (it.client_visible === false) continue;
        all.push(it);
      }
    }
    return all.sort((a, b) => {
      const dA = a.due_date ? new Date(a.due_date).getTime() : Infinity;
      const dB = b.due_date ? new Date(b.due_date).getTime() : Infinity;
      return dA - dB;
    });
  }, [actionItems]);

  const openItems   = flatActionItems.filter(i => i.status !== 'completed');
  const overdueOpen = openItems.filter(i => classifyDue(i.due_date) === 'overdue');
  const dueSoon     = openItems.filter(i => classifyDue(i.due_date) === 'soon');
  const otherOpen   = openItems.filter(i => !overdueOpen.includes(i) && !dueSoon.includes(i));
  const recentDone  = flatActionItems.filter(i => i.status === 'completed').slice(0, 4);

  if (!loaded) return <div className="min-h-screen flex flex-col"><PageMeta title={t('consultingPortal.title')} /><Navbar /><main className="consulting-experience co-portal co-shell" aria-busy="true"><p className="co-state" role="status">{t('consultingPortal.redesign.loadingPortal')}</p><Spinner /></main><Footer /></div>;

  // ── EMPTY STATE ─────────────────────────────────────────────────────────
  if (sessions.length === 0) {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #06080d)', color: 'var(--color-text, #f3f4f6)' }}>
        <PageMeta title={t('consultingPortal.title')} />
        <Navbar />
        <main className="consulting-experience co-portal co-shell flex-1 max-w-6xl w-full mx-auto flex flex-col gap-6">
          {dashboardError && <SectionLoadError onRetry={loadPortal} />}
          {!dashboardError && (<>
          <section
            className="co-portal-empty co-card overflow-hidden"
            style={{
              borderColor: 'rgba(249,115,22,0.18)',
              background:
                'radial-gradient(circle at top left, rgba(249,115,22,0.18), transparent 28%), radial-gradient(circle at top right, rgba(56,189,248,0.12), transparent 24%), linear-gradient(180deg, rgba(17,24,39,0.88), rgba(9,12,18,0.96))',
            }}
          >
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.3fr)_340px] gap-6 items-start">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider" style={{ background: 'rgba(249,115,22,0.15)', color: '#fdba74' }}>
                  <Sparkles size={12} />
                  {t('consultingPortal.emptyEyebrow')}
                </div>
                <h1 className="text-3xl md:text-5xl font-bold tracking-tight mt-4 max-w-3xl">
                  {t('consultingPortal.emptyTitle')}
                </h1>
                <p className="text-base md:text-lg mt-4 max-w-2xl" style={{ color: 'var(--color-text-muted)' }}>
                  {t('consultingPortal.emptySubtitle')}
                </p>

                <div className="flex flex-wrap gap-3 mt-6">
                  <Link
                    to="/consulting-intake"
                    className="inline-flex items-center gap-2 px-5 py-3 co-primary text-sm font-semibold transition"
                  >
                    {t('consultingPortal.bookIntake')} <ArrowRight size={16} />
                  </Link>
                  <Link
                    to="/business-launch-status"
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border text-sm font-semibold transition hover:border-line-orange-400 hover:text-fg-orange"
                    style={{ borderColor: 'rgba(148,163,184,0.22)', color: 'var(--color-text)' }}
                  >
                    {t('consultingPortal.viewLaunchStatus')}
                  </Link>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-8">
                  <Card padding={4} style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
                      <Compass size={11} /> {t('consultingPortal.emptyStat1Label')}
                    </div>
                    <div className="text-sm font-semibold mt-2">{t('consultingPortal.emptyStat1Value')}</div>
                  </Card>
                  <Card padding={4} style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
                      <ClipboardCheck size={11} /> {t('consultingPortal.emptyStat2Label')}
                    </div>
                    <div className="text-sm font-semibold mt-2">{t('consultingPortal.emptyStat2Value')}</div>
                  </Card>
                  <Card padding={4} style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
                      <ShieldCheck size={11} /> {t('consultingPortal.emptyStat3Label')}
                    </div>
                    <div className="text-sm font-semibold mt-2">{t('consultingPortal.emptyStat3Value')}</div>
                  </Card>
                </div>
              </div>

              <Card
                padding={5}
                style={{
                  background: 'rgba(6,8,13,0.56)',
                  borderColor: 'rgba(148,163,184,0.18)',
                }}
              >
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <TrendingUp size={16} className="text-fg-orange-muted" />
                  {t('consultingPortal.emptyPreviewTitle')}
                </h2>
                <div className="mt-4 grid gap-3">
                  <div className="rounded-xl border p-3" style={{ borderColor: 'rgba(148,163,184,0.16)', background: 'rgba(255,255,255,0.03)' }}>
                    <div className="text-xs font-semibold">{t('consultingPortal.redesign.phaseTitle')}</div>
                    <div className="text-[11px] mt-1" style={{ color: 'var(--color-text-muted)' }}>
                      {t('consultingPortal.redesign.phaseBody')}
                    </div>
                  </div>
                  <div className="rounded-xl border p-3" style={{ borderColor: 'rgba(148,163,184,0.16)', background: 'rgba(255,255,255,0.03)' }}>
                    <div className="text-xs font-semibold">{t('consultingPortal.redesign.itemsTitle')}</div>
                    <div className="text-[11px] mt-1" style={{ color: 'var(--color-text-muted)' }}>
                      {t('consultingPortal.redesign.itemsBody')}
                    </div>
                  </div>
                  <div className="rounded-xl border p-3" style={{ borderColor: 'rgba(148,163,184,0.16)', background: 'rgba(255,255,255,0.03)' }}>
                    <div className="text-xs font-semibold">{t('consultingPortal.redesign.filesTitle')}</div>
                    <div className="text-[11px] mt-1" style={{ color: 'var(--color-text-muted)' }}>
                      {t('consultingPortal.redesign.filesBody')}
                    </div>
                  </div>
                </div>
              </Card>
            </div>
          </section>

          </>)}
          <ParticipatingEngagements user={user} />

          {!dashboardError && (
            <section className="flex flex-col gap-4">
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <Package size={18} className="text-fg-orange-muted" />
                {t('consultingPortal.packagesTitle')}
              </h2>
              {packagesError && <SectionLoadError compact onRetry={loadPackages} />}
              {!packagesError && packages.length === 0 && <p className="co-state">{t('consultingPortal.redesign.noPackages')}</p>}
              <PackageGrid packages={packages} t={t} locale={i18n.language} />
            </section>
          )}

          {!dashboardError && (
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card padding={5}>
              <div className="text-[10px] uppercase tracking-wider mb-2" style={{ color: 'var(--color-text-muted)' }}>
                {t('consultingPortal.redesign.intakeLabel')}
              </div>
              <h3 className="text-base font-semibold mb-2">{t('consultingPortal.redesign.intakeTitle')}</h3>
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
                {t('consultingPortal.redesign.intakeBody')}
              </p>
            </Card>
            <Card padding={5}>
              <div className="text-[10px] uppercase tracking-wider mb-2" style={{ color: 'var(--color-text-muted)' }}>
                {t('consultingPortal.redesign.strategyLabel')}
              </div>
              <h3 className="text-base font-semibold mb-2">{t('consultingPortal.redesign.strategyTitle')}</h3>
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
                {t('consultingPortal.redesign.strategyBody')}
              </p>
            </Card>
            <Card padding={5}>
              <div className="text-[10px] uppercase tracking-wider mb-2" style={{ color: 'var(--color-text-muted)' }}>
                {t('consultingPortal.redesign.executionLabel')}
              </div>
              <h3 className="text-base font-semibold mb-2">{t('consultingPortal.redesign.executionTitle')}</h3>
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
                {t('consultingPortal.redesign.executionBody')}
              </p>
            </Card>
          </section>
          )}
        </main>
        <Footer />
      </div>
    );
  }

  // ── ACTIVE PORTAL ──────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #06080d)', color: 'var(--color-text, #f3f4f6)' }}>
      <PageMeta title={t('consultingPortal.title')} />
      <Navbar />

      <main className="consulting-experience co-portal co-shell flex-1 max-w-6xl w-full mx-auto flex flex-col gap-6">
        {dashboardError && <SectionLoadError compact onRetry={loadPortal} />}
        {activeSession && (
          <ActiveSessionHero
            session={activeSession}
            t={t}
            onBookReschedule={() => openBookingFor(activeSession)}
            onScheduleSession={() => handleScheduleSession(activeSession)}
            schedulingBusy={creatingSchedule || dashboardLoading || dashboardError}
          />
        )}

        {/* Group 10 Slice C (518-520): proposals, attendance, cancellation
            for the active appointment. */}
        {activeSession?.scheduled_id && (
          <SchedulePanel
            key={activeSession.scheduled_id}
            session={activeSession}
            detail={sessionDetails[activeSession.scheduled_id]}
            detailError={sessionDetailsError || dashboardError}
            detailLoading={detailsLoading || dashboardLoading}
            onRetryDetail={() => loadSessionDetails(sessions)}
            t={t}
            onChanged={refreshSchedule}
            onReschedule={() => setRescheduleSession(activeSession)}
            onCancel={() => setCancelTarget(activeSession)}
          />
        )}

        {/* Group 10 Slice G (536-540): engagements the user participates
            in as a site contact or observer. */}
        <ParticipatingEngagements user={user} />

        {/* Stats strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card padding={4}>
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
              <Target size={11} /> {t('consultingPortal.openItems')}
            </div>
            <div className="text-2xl font-bold mt-1">{actionItemsError || actionItemsLoading || dashboardLoading || dashboardError ? '—' : openItems.length}</div>
          </Card>
          <Card padding={4} style={overdueOpen.length > 0 ? { borderColor: 'rgba(239,68,68,0.4)', background: 'rgba(239,68,68,0.06)' } : {}}>
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: overdueOpen.length > 0 ? '#fca5a5' : 'var(--color-text-muted)' }}>
              <AlertTriangle size={11} /> {t('consultingPortal.overdue')}
            </div>
            <div className="text-2xl font-bold mt-1">{actionItemsError || actionItemsLoading || dashboardLoading || dashboardError ? '—' : overdueOpen.length}</div>
          </Card>
          <Card padding={4}>
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
              <CalendarClock size={11} /> {t('consultingPortal.upcoming')}
            </div>
            <div className="text-2xl font-bold mt-1">{dashboardError || dashboardLoading ? '—' : sessions.filter(s => s.status === 'scheduled' && (!s.scheduled_id || s.scheduled_status === 'confirmed')).length}</div>
          </Card>
          <Card padding={4}>
            <div className="text-[10px] uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--color-text-muted)' }}>
              <Award size={11} /> {t('consultingPortal.completed')}
            </div>
            <div className="text-2xl font-bold mt-1">{dashboardError || dashboardLoading ? '—' : sessions.filter(s => s.status === 'completed').length}</div>
          </Card>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* LEFT: action items + sessions */}
          <div className="lg:col-span-2 flex flex-col gap-4">
            <Card>
              <header className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Target size={16} className="text-fg-orange-muted" />
                  {t('consultingPortal.actionItems')}
                </h3>
                {openItems.length > 0 && !actionItemsLoading && !actionItemsError && !dashboardError && !dashboardLoading && (
                  <span className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                    {t('consultingPortal.openItemsCount', { count: openItems.length, defaultValue: `${openItems.length} open` })}
                  </span>
                )}
              </header>

              {actionItemsError && (
                <div className="mb-3"><SectionLoadError compact onRetry={() => setActionItemsRetry((n) => n + 1)} /></div>
              )}
              {actionItemsLoading && <p role="status" className="co-muted">{t('consultingPortal.redesign.loadingItems')}</p>}
              {openItems.length === 0 && recentDone.length === 0 && !actionItemsError && !actionItemsLoading && !dashboardError && !dashboardLoading ? (
                <div className="text-xs py-2" style={{ color: 'var(--color-text-muted)' }}>
                  {t('consultingPortal.noActionItems')}
                </div>
              ) : openItems.length === 0 && recentDone.length === 0 ? null : (
                <>
                  {overdueOpen.length > 0 && (
                    <div className="mb-4">
                      <div className="text-[10px] uppercase tracking-wider mb-1 font-semibold" style={{ color: '#fca5a5' }}>
                        {t('consultingPortal.sectionOverdue')}
                      </div>
                      <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                        {overdueOpen.map(i => <ActionItemRow key={i.id} item={i} t={t} />)}
                      </ul>
                    </div>
                  )}
                  {dueSoon.length > 0 && (
                    <div className="mb-4">
                      <div className="text-[10px] uppercase tracking-wider mb-1 font-semibold" style={{ color: '#fdba74' }}>
                        {t('consultingPortal.sectionDueSoon')}
                      </div>
                      <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                        {dueSoon.map(i => <ActionItemRow key={i.id} item={i} t={t} />)}
                      </ul>
                    </div>
                  )}
                  {otherOpen.length > 0 && (
                    <div className="mb-4">
                      <div className="text-[10px] uppercase tracking-wider mb-1 font-semibold" style={{ color: 'var(--color-text-muted)' }}>
                        {t('consultingPortal.sectionLater')}
                      </div>
                      <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                        {otherOpen.map(i => <ActionItemRow key={i.id} item={i} t={t} />)}
                      </ul>
                    </div>
                  )}
                  {recentDone.length > 0 && (
                    <details className="mt-2">
                      <summary className="text-[11px] cursor-pointer" style={{ color: 'var(--color-text-muted)' }}>
                        {t('consultingPortal.recentlyDone', { count: recentDone.length, defaultValue: `Recently completed (${recentDone.length})` })}
                      </summary>
                      <ul className="divide-y mt-2" style={{ borderColor: 'var(--color-border)' }}>
                        {recentDone.map(i => <ActionItemRow key={i.id} item={i} t={t} />)}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </Card>

            {upcomingSessions.length > 0 && (
              <Card>
                <header className="flex items-center gap-2 mb-3">
                  <CalendarClock size={16} className="text-fg-orange-muted" />
                  <h3 className="text-sm font-semibold">{t('consultingPortal.upcomingSessionsTitle')}</h3>
                </header>
                <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                  {upcomingSessions.map(s => (
                    <li key={s.id} className="co-portal-session-row py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium break-words">
                          {s.service_tier ? `${s.service_tier} · ` : ''}{s.business_name || `Session #${s.id}`}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                          {s.scheduled_id && !['confirmed', 'completed'].includes(s.scheduled_status)
                            ? t('consultingPortal.tba')
                            : (s.scheduled_date
                              ? formatSessionDateTime(s.scheduled_date, s.scheduled_time, s.timezone, undefined)
                                + (s.timezone ? ` · ${s.timezone}` : '')
                              : (s.scheduled_at ? fmtDate(s.scheduled_at) : t('consultingPortal.tba')))}
                        </div>
                      </div>
                      {/* Was a dead link to /consulting/:id (no such route):
                          it now opens booking for that session in place. A
                          confirmed appointment opens the reschedule dialog;
                          cancellation has its own dialog (Slice C). */}
                      <div className="flex items-center gap-3 flex-shrink-0">
                        {['confirmed', 'pending_confirmation'].includes(s.scheduled_status) && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(s)} disabled={dashboardLoading || dashboardError}
                            className="text-xs text-fg-red-muted hover:text-fg-red inline-flex items-center gap-1" data-track="ui.719d896ad2.11"
                          >
                            {t('scheduling.cancelSession')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openBookingFor(s)} disabled={dashboardLoading || dashboardError || creatingSchedule}
                          className="text-xs text-fg-orange-muted hover:text-fg-orange inline-flex items-center gap-1 flex-shrink-0" data-track="ui.719d896ad2.4"
                        >
                          {t('consultingPortal.reschedule')} <ArrowRight size={11} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            {pastSessions.length > 0 && (
              <Card>
                <header className="flex items-center gap-2 mb-3">
                  <Award size={16} className="text-fg-orange-muted" />
                  <h3 className="text-sm font-semibold">{t('consultingPortal.pastSessionsTitle')}</h3>
                </header>
                <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                  {pastSessions.map(s => (
                    <li key={s.id} className="co-portal-session-row py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium break-words">
                          {s.service_tier ? `${s.service_tier} · ` : ''}{s.business_name || `Session #${s.id}`}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                          {t('consultingPortal.completedOn')} {fmtDate(s.completed_at || s.updated_at, { includeTime: false })}
                        </div>
                      </div>
                      {/* Dead link to /consulting/:id/feedback removed: the only
                          feedback route is /consulting/feedback/:sessionId/:token,
                          reached from the token link emailed after a session. */}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>

          {/* RIGHT: consultant card + purchases + CTAs */}
          <div className="flex flex-col gap-4">
            {activeSession && <ConsultantCard session={activeSession} t={t} />}

            {purchases.length > 0 && (
              <Card>
                <header className="flex items-center gap-2 mb-3">
                  <FileText size={16} className="text-fg-orange-muted" />
                  <h3 className="text-sm font-semibold">{t('consultingPortal.activePackages')}</h3>
                </header>
                <ul className="flex flex-col gap-2">
                  {purchases.map(p => (
                    <li key={p.id} className="text-sm">
                      <div className="font-medium">{p.name}</div>
                      <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                        {p.tier && <span className="uppercase tracking-wider mr-1">{p.tier}</span>}
                        {p.completed_at ? `· ${t('consultingPortal.completedOn')} ${fmtDate(p.completed_at, { includeTime: false })}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            <Card style={{ background: 'rgba(249,115,22,0.06)', borderColor: 'rgba(249,115,22,0.25)' }}>
              <h3 className="text-sm font-semibold">{t('consultingPortal.bookMoreTitle')}</h3>
              <p className="text-xs mt-1 text-[var(--color-text-muted)]">
                {t('consultingPortal.bookMoreHint')}
              </p>
              <div className="flex flex-col gap-2 mt-3">
                <Link
                  to="/consulting-intake"
                  className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 co-primary"
                >
                  <Plus size={12} /> {t('consultingPortal.addPackage')}
                </Link>
                <Link
                  to="/messages"
                  className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md border hover:bg-veil/5"
                  style={{ borderColor: 'var(--color-border)' }}
                >
                  <MessageSquare size={12} /> {t('consultingPortal.messageConsultant')}
                </Link>
              </div>
            </Card>
          </div>
        </div>
      </main>

      {/* Booking widget modal: no new route, mounted inside the portal. */}
      {schedulingSession && schedulingSession.scheduled_id && schedulingSession.consultant_assigned_id && (
        <div className="consulting-experience co-portal-modal">
          <AccessibleModal isOpen onClose={closeScheduling} labelledBy="consulting-booking-title" maxWidth={580}>
            <h2 id="consulting-booking-title" className="sr-only">{t('consultingPortal.bookReschedule')}</h2>
            <ConsultantScheduleSelector
              consultantId={schedulingSession.consultant_assigned_id}
              sessionId={schedulingSession.scheduled_id}
              onScheduleConfirmed={() => { if (current()) { closeScheduling(); fetchDashboardSessions(); } }}
              onCancel={closeScheduling}
              onPaymentRequired={() => {
                if (!current()) return;
                closeScheduling();
                setPaymentReturnsToWidget(true);
                setPaymentSession(schedulingSession);
              }}
            />
          </AccessibleModal>
        </div>
      )}

      {/* Group 10 Slice C (518-519): reschedule and cancel dialogs. */}
      {rescheduleSession && (
        <ConsultantRescheduleDialog
          consultantId={rescheduleSession.consultant_assigned_id}
          scheduledSession={rescheduleSession}
          onClose={() => setRescheduleSession(null)}
          onDone={() => { setRescheduleSession(null); refreshSchedule(); }}
        />
      )}
      {cancelTarget && (
        <ConsultantCancelSessionDialog
          scheduledSession={cancelTarget}
          canRequestRefund
          onClose={() => setCancelTarget(null)}
          onDone={() => { setCancelTarget(null); refreshSchedule(); }}
        />
      )}

      {/* Existing payment modal: on 402 from the widget, and after a
          Schedule-session row creation, payment happens here; on success
          the widget reopens so booking can be retried immediately. */}
      <ConsultingPaymentModal
        sessionId={paymentSession?.id}
        isOpen={!!paymentSession}
        onClose={() => { setPaymentSession(null); setPaymentReturnsToWidget(false); }}
        onSuccess={handlePaymentSuccess}
      />

      <Footer />
    </div>
  );
}
