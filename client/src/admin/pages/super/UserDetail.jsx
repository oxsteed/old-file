import { useEffect, useState, useCallback, useRef } from 'react';
import { useTranslation }  from 'react-i18next';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  Ban, CheckCircle, ExternalLink, AlertCircle,
  ChevronLeft, MessageSquare, X, Loader2, Trash2, FileCheck,
  AlertTriangle, KeyRound, LogIn, Clock, StickyNote, Activity,
  ClipboardList, Phone, MapPin, Calendar, Wifi, Lock,
  RotateCcw, Edit3, Save, Plus, ChevronDown, ChevronUp, Eye,
  Pencil, ChevronRight, MoreVertical,
} from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import AdminHelperHandbacks from '../../components/AdminHelperHandbacks';
import { useAuth } from '../../../hooks/useAuth';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import { useHasGrant } from '../../lib/GrantGuard';
import { adminDate } from '../../lib/formatters';
import useDestructiveConfirm from '../../hooks/useDestructiveConfirm';

// ─── helpers ────────────────────────────────────────────────────────────────

function humanize(str) {
  if (!str) return '—';
  return String(str).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// Locale-aware dates (ht falls back to fr-HT); '—' for missing/invalid values,
// matching the previous en-US hardcoded behaviour.
function formatDate(val) {
  return adminDate(val, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatDateShort(val) {
  return adminDate(val, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Standardized status badge — consistent padding, radius, font, color system
const STATUS_I18N_KEYS = {
  active: 'status.active',
  suspended: 'status.suspended',
  banned: 'status.banned',
  restricted: 'status.restricted',
  customer: 'role.customer',
  helper: 'role.helper',
  helper_pro: 'role.helperPro',
  broker: 'role.broker',
  admin: 'role.admin',
  super_admin: 'role.superAdmin',
  verified: 'didit.verified',
  pending: 'didit.pending',
  skipped: 'didit.skipped',
  failed: 'didit.failed',
  none: 'didit.none',
  passed: 'check.passed',
  not_submitted: 'check.notSubmitted',
  open: 'ticketStatus.open',
  in_progress: 'ticketStatus.inProgress',
  resolved: 'ticketStatus.resolved',
  closed: 'ticketStatus.closed',
  high: 'priority.high',
  medium: 'priority.medium',
  low: 'priority.low',
};
function StatusBadge({ value, label }) {
  const { t } = useTranslation();
  const statusKey = String(value || '').toLowerCase();
  const i18nKey = STATUS_I18N_KEYS[statusKey];
  const display = label || (i18nKey ? t(`adminUserDetail.${i18nKey}`) : humanize(value));
  const key = statusKey;
  const colorMap = {
    active:       'bg-emerald-500/15 text-fg-emerald-muted ring-1 ring-line-emerald-500/65',
    suspended:    'bg-yellow-500/15 text-fg-yellow ring-1 ring-line-yellow-500/65',
    restricted:   'bg-orange-500/15 text-fg-orange ring-1 ring-line-orange-500/65',
    banned:       'bg-red-500/15 text-fg-red-muted ring-1 ring-line-red-500/65',
    passed:       'bg-emerald-500/15 text-fg-emerald-muted ring-1 ring-line-emerald-500/65',
    failed:       'bg-red-500/15 text-fg-red-muted ring-1 ring-line-red-500/65',
    not_submitted:'bg-gray-500/15 text-fg-gray dark:text-gray-400 ring-1 ring-gray-500/30',
    pending:      'bg-blue-500/15 text-fg-blue-muted ring-1 ring-line-blue-500/65',
    verified:     'bg-blue-500/15 text-fg-blue ring-1 ring-line-blue-500/65',
    skipped:      'bg-gray-500/15 text-fg-gray dark:text-gray-400 ring-1 ring-gray-500/30',
    none:         'bg-gray-500/15 text-fg-gray-muted ring-1 ring-gray-500/20',
    open:         'bg-blue-500/15 text-fg-blue ring-1 ring-line-blue-500/65',
    in_progress:  'bg-orange-500/15 text-fg-orange ring-1 ring-line-orange-500/65',
    resolved:     'bg-emerald-500/15 text-fg-emerald-muted ring-1 ring-line-emerald-500/65',
    closed:       'bg-gray-500/15 text-fg-gray dark:text-gray-400 ring-1 ring-gray-500/30',
    high:         'bg-red-500/15 text-fg-red-muted ring-1 ring-line-red-500/65',
    medium:       'bg-yellow-500/15 text-fg-yellow ring-1 ring-line-yellow-500/65',
    low:          'bg-gray-500/15 text-fg-gray dark:text-gray-400 ring-1 ring-gray-500/30',
    critical:     'bg-red-600/20 text-fg-red ring-1 ring-red-600/40',
  };
  const color = colorMap[key] || 'bg-gray-500/15 text-fg-gray dark:text-gray-400 ring-1 ring-gray-500/30';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${color}`}>
      {display}
    </span>
  );
}

// Legacy alias kept for internal use
function StatusPill({ value }) { return <StatusBadge value={value} />; }

const SOURCE_META = {
  admin_action:  { i18nKey: 'source.adminEdit',    color: 'text-fg-orange-muted' },
  audit_log:     { i18nKey: 'source.adminAction',  color: 'text-fg-indigo-muted' },
  login:         { i18nKey: 'source.login',        color: 'text-fg-emerald-muted' },
  impersonation: { i18nKey: 'source.impersonation', color: 'text-fg-yellow-muted' },
};

// Role color ring for avatar
const ROLE_I18N_KEYS = {
  customer: 'role.customer',
  helper: 'role.helper',
  helper_pro: 'role.helperPro',
  broker: 'role.broker',
  admin: 'role.admin',
};
function roleRingColor(role) {
  if (!role) return 'ring-line-gray-600';
  if (role === 'helper' || role === 'helper_pro' || role === 'broker') return 'ring-line-orange-500';
  if (role === 'customer') return 'ring-line-blue-500';
  if (role === 'admin' || role === 'super_admin') return 'ring-line-purple-500';
  return 'ring-line-gray-600';
}

// Compact section card with consistent header style
function SectionCard({ icon: Icon, title, subtitle, children, collapsible = false, defaultOpen = false, className = '' }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`bg-white dark:bg-[#111318] border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden ${className}`}>
      {collapsible ? (
        <button
          onClick={() => setOpen(v => !v)}
          className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-white/[0.02] transition-colors"
        >
          <div className="flex items-center gap-3">
            {Icon && <Icon size={16} className="text-fg-gray dark:text-gray-400 shrink-0" />}
            <div>
              <span className="text-sm font-semibold text-gray-900 dark:text-white">{title}</span>
              {subtitle && <span className="text-xs text-fg-gray-muted ml-2">{subtitle}</span>}
            </div>
          </div>
          <ChevronDown size={15} className={`text-fg-gray-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        </button>
      ) : (
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800">
          <div className="flex items-center gap-3">
            {Icon && <Icon size={16} className="text-fg-gray dark:text-gray-400 shrink-0" />}
            <div>
              <span className="text-sm font-semibold text-gray-900 dark:text-white">{title}</span>
              {subtitle && <span className="text-xs text-fg-gray-muted ml-2">{subtitle}</span>}
            </div>
          </div>
        </div>
      )}
      {(!collapsible || open) && (
        <div className="px-5 py-4">
          {children}
        </div>
      )}
    </div>
  );
}

// Actions dropdown component
function ActionsDropdown({ children, disabled }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function handleClick(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(v => !v)}
        disabled={disabled}
        className="flex items-center gap-1.5 px-3 py-2 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-200 rounded-lg text-xs font-semibold transition disabled:opacity-85 border border-gray-300 dark:border-gray-600"
      >
        <MoreVertical size={13} />{t('adminUserDetail.actions.title')}
        <ChevronDown size={11} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-44 bg-surf-hex-1a1d24 border border-gray-300 dark:border-gray-700 rounded-xl shadow-2xl z-50 overflow-hidden py-1">
          {children}
        </div>
      )}
    </div>
  );
}

function DropdownItem({ icon: Icon, label, onClick, danger = false, disabled = false }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium transition disabled:opacity-85 disabled:cursor-not-allowed
        ${danger
          ? 'text-fg-red-muted hover:bg-red-500/10'
          : 'text-gray-700 dark:text-gray-300 hover:bg-veil/5'
        }`}
    >
      {Icon && <Icon size={13} className="shrink-0" />}
      {label}
    </button>
  );
}

function DropdownDivider() {
  return <div className="my-1 border-t border-line-gray-700/86" />;
}

// ─── main component ──────────────────────────────────────────────────────────

// ─── TOTP step-up prompt for impersonation ────────────────────────────────
// Auth audit item 9: starting an impersonation session requires a fresh TOTP
// proof (POST /admin/super/stepup/verify, purpose 'impersonation_start').
// The dialog resolves with the entered code, or null when cancelled.
function TotpStepUpDialog({ open, verifying, error, onSubmit, onCancel, title, body, codeLabel, cancelLabel, verifyLabel }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setCode('');
      const id = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [open ]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onCancel?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50" onClick={onCancel} aria-hidden="true" />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-gray-800 rounded-lg shadow-xl overflow-hidden">
          <form onSubmit={(e) => { e.preventDefault(); if (code.trim() && !verifying) onSubmit(code.trim()); }}>
            <div className="px-6 py-5">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{title ?? t('adminUserDetail.impersonate.stepupTitle')}</h3>
              <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{body ?? t('adminUserDetail.impersonate.stepupBody')}</p>
              <label className="mt-4 block">
                <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{codeLabel ?? t('adminUserDetail.impersonate.stepupCode')}</span>
                <input
                  ref={inputRef}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  disabled={verifying}
                  className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2.5 font-mono text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
                />
              </label>
              {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
            </div>
            <div className="flex justify-end gap-3 px-6 py-4 bg-gray-50 dark:bg-gray-900">
              <button type="button" onClick={onCancel} disabled={verifying} className="rounded-lg border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{cancelLabel ?? t('adminUserDetail.impersonate.stepupCancel')}</button>
              <button type="submit" disabled={verifying || !code.trim()} className="rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85">{verifyLabel ?? t('adminUserDetail.impersonate.stepupVerify')}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

export default function UserDetail() {
  const { t }        = useTranslation();
  const { userId }   = useParams();
  const navigate     = useNavigate();
  const { user: me } = useAuth();
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const isSuper = me?.role === 'super_admin';
  const isAdmin = me?.role === 'admin' || me?.role === 'super_admin';
  // POST /admin/super/users/:id/message is grant-gated (message_users); hide
  // the button entirely for admins without the grant instead of letting the
  // submit fail with a 403.
  const { allowed: canMessage } = useHasGrant('message_users');
  const showMessageBtn = isSuper || canMessage;
  // ADM-141: the phone-verification endpoint requires the verify_users grant;
  // gate the button the same way as the message button.
  const { allowed: canVerifyUsers } = useHasGrant('verify_users');
  const showPhoneVerifyBtn = isSuper || canVerifyUsers;

  const { data: res, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get(`/admin/users/${userId}`, { signal });
    return data ?? null;
  }, [userId]);
  const data = res ?? null;
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState(null);

  const [nameForm,     setNameForm]     = useState({ first_name: '', last_name: '' });
  const [showNameEdit, setShowNameEdit] = useState(false);
  const [nameSaving,   setNameSaving]   = useState(false);

  const [showProfileEdit, setShowProfileEdit] = useState(false);
  const [profileForm,     setProfileForm]     = useState({ email: '', phone: '', bio: '', city: '', state: '', country: '' });
  const [profileSaving,   setProfileSaving]   = useState(false);

  const [showMsgModal, setShowMsgModal] = useState(false);
  const [msgText,      setMsgText]      = useState('');
  const [msgSending,   setMsgSending]   = useState(false);
  const [phoneVerificationSaving, setPhoneVerificationSaving] = useState(false);

  const [diditSaving, setDiditSaving] = useState(false);

  const [credentialModal,  setCredentialModal]  = useState(null);
  const [credentialReason, setCredentialReason] = useState('');
  const [credentialNotes,  setCredentialNotes]  = useState('');
  const [credentialSaving, setCredentialSaving] = useState(false);

  const [showPwReset, setShowPwReset] = useState(false);
  const [newPw,       setNewPw]       = useState('');
  const [confirmPw,   setConfirmPw]   = useState('');
  const [pwReason,    setPwReason]    = useState('');
  const [pwSaving,    setPwSaving]    = useState(false);

  const [impersonating, setImpersonating] = useState(false);
  // Auth audit item 9: fresh TOTP step-up before impersonation.
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpVerifying, setStepUpVerifying] = useState(false);
  const [stepUpError, setStepUpError] = useState('');
  // The dialog serves both the impersonation flow and the super-admin
  // password-set flow; the purpose travels with the prompt so the verify
  // call records the fresh-auth event the guarded route requires.
  const [stepUpPurpose, setStepUpPurpose] = useState('impersonation_start');
  const stepUpResolverRef = useRef(null);
  const promptStepUpCode = (purpose = 'impersonation_start') => new Promise((resolve) => {
    stepUpResolverRef.current = resolve;
    setStepUpError('');
    setStepUpPurpose(purpose);
    setStepUpOpen(true);
  });
  const closeStepUp = (result) => {
    setStepUpOpen(false);
    const resolve = stepUpResolverRef.current;
    stepUpResolverRef.current = null;
    if (resolve) resolve(result);
  };
  const submitStepUpCode = async (code) => {
    setStepUpVerifying(true); setStepUpError('');
    try {
      await adminApi.post('/admin/super/stepup/verify', { code, purpose: stepUpPurpose });
      closeStepUp(code);
    } catch (err) {
      setStepUpError(parseApiError(err, t(
        stepUpPurpose === 'super_admin_password_set' ? 'adminUserDetail.password.stepupFailed'
        : stepUpPurpose === 'admin_account_request' ? 'adminUserDetail.adminAccountRequest.stepupFailed'
        : stepUpPurpose === 'admin_account_change' ? 'adminUserDetail.adminAccountChange.stepupFailed'
        : stepUpPurpose === 'super_admin_delete_force' ? 'adminUserDetail.delete.stepupFailed'
        : 'adminUserDetail.impersonate.stepupFailed')));
    } finally { setStepUpVerifying(false); }
  };
  // Copy for the password-set prompt; the impersonation copy stays the default.
  const stepUpCopy = stepUpPurpose === 'super_admin_password_set'
    ? {
      title: t('adminUserDetail.password.stepupTitle'),
      body: t('adminUserDetail.password.stepupBody'),
      codeLabel: t('adminUserDetail.password.stepupCode'),
      cancelLabel: t('adminUserDetail.password.stepupCancel'),
      verifyLabel: t('adminUserDetail.password.stepupVerify'),
    }
    : stepUpPurpose === 'admin_account_request'
    ? {
      title: t('adminUserDetail.adminAccountRequest.stepupTitle'),
      body: t('adminUserDetail.adminAccountRequest.stepupBody'),
      codeLabel: t('adminUserDetail.adminAccountRequest.stepupCode'),
      cancelLabel: t('adminUserDetail.adminAccountRequest.stepupCancel'),
      verifyLabel: t('adminUserDetail.adminAccountRequest.stepupVerify'),
    }
    : stepUpPurpose === 'admin_account_change'
    ? {
      title: t('adminUserDetail.adminAccountChange.stepupTitle'),
      body: t('adminUserDetail.adminAccountChange.stepupBody'),
      codeLabel: t('adminUserDetail.adminAccountChange.stepupCode'),
      cancelLabel: t('adminUserDetail.adminAccountChange.stepupCancel'),
      verifyLabel: t('adminUserDetail.adminAccountChange.stepupVerify'),
    }
    : stepUpPurpose === 'super_admin_delete_force'
    ? {
      title: t('adminUserDetail.delete.stepupTitle'),
      body: t('adminUserDetail.delete.stepupBody'),
      codeLabel: t('adminUserDetail.delete.stepupCode'),
      cancelLabel: t('adminUserDetail.delete.stepupCancel'),
      verifyLabel: t('adminUserDetail.delete.stepupVerify'),
    }
    : {};

  const [statusModal,  setStatusModal]  = useState(null);
  const [statusReason, setStatusReason] = useState('');
  const [suspendDays,  setSuspendDays]  = useState(7);
  const [statusSaving, setStatusSaving] = useState(false);

  const [notes,       setNotes]       = useState([]);
  const [notesLoaded, setNotesLoaded] = useState(false);
  const [showNotes,   setShowNotes]   = useState(false);
  const [newNote,     setNewNote]     = useState('');
  const [noteSaving,  setNoteSaving]  = useState(false);
  const [editNote,    setEditNote]    = useState(null);

  const [activity,       setActivity]       = useState([]);
  const [activityLoaded, setActivityLoaded] = useState(false);
  const [showActivity,   setShowActivity]   = useState(false);
  const [activityTotal,  setActivityTotal]  = useState(0);

  const [tickets,       setTickets]       = useState([]);
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const [showTickets,   setShowTickets]   = useState(false);

  // ── data fetching ─────────────────────────────────────────────────────────

  // Refresh shim used by the mutation handlers below (abort-safe reload).
  const fetchUser = useCallback(() => reload(), [reload]);

  // Keep the edit forms in sync with the loaded user.
  useEffect(() => {
    const u = res?.user || {};
    setNameForm({ first_name: u.first_name ?? '', last_name: u.last_name ?? '' });
    setProfileForm({ email: u.email ?? '', phone: u.phone ?? '', bio: u.bio ?? '', city: u.city ?? '', state: u.state ?? '', country: u.country ?? 'US' });
  }, [res]);

  const lazyControllers = useRef({});
  useEffect(() => () => {
    Object.values(lazyControllers.current).forEach((c) => c.abort());
  }, []);

  const lazyGet = useCallback(async (key, url, onSuccess) => {
    lazyControllers.current[key]?.abort();
    const controller = new AbortController();
    lazyControllers.current[key] = controller;
    try {
      const { data: res } = await adminApi.get(url, { signal: controller.signal });
      onSuccess(res);
    } catch (err) {
      if (err?.code !== 'ERR_CANCELED') throw err;
    } finally {
      if (lazyControllers.current[key] === controller) delete lazyControllers.current[key];
    }
  }, []);

  const loadNotes = useCallback(async () => {
    if (notesLoaded) return;
    try {
      await lazyGet('notes', `/admin/users/${userId}/notes`, (res) => {
        setNotes(res.notes || []); setNotesLoaded(true);
      });
    } catch (_) {}
  }, [userId, notesLoaded, lazyGet]);

  const loadActivity = useCallback(async () => {
    if (activityLoaded) return;
    try {
      await lazyGet('activity', `/admin/users/${userId}/activity?limit=100`, (res) => {
        setActivity(res.events || []); setActivityTotal(res.total || 0); setActivityLoaded(true);
      });
    } catch (_) {}
  }, [userId, activityLoaded, lazyGet]);

  const loadTickets = useCallback(async () => {
    if (ticketsLoaded) return;
    try {
      await lazyGet('tickets', `/admin/users/${userId}/support-tickets`, (res) => {
        setTickets(res.tickets || []); setTicketsLoaded(true);
      });
    } catch (_) {}
  }, [userId, ticketsLoaded, lazyGet]);

  // ── helpers ───────────────────────────────────────────────────────────────

  // flash() accepts either a plain string or { title, detail, items[] }
  const flash = (type, content) => {
    const msg = typeof content === 'string' ? { title: content } : content;
    setMessage({ type, ...msg });
    setTimeout(() => setMessage(null), 8000);
  };

  // Extract a rich error object from an Axios error response
  const parseApiError = (err, fallback = t('adminUserDetail.errors.actionFailed')) => {
    const data = err?.response?.data;
    if (!data) return { title: err?.message || fallback };
    const title = data.error || fallback;
    const detail = data.detail || null;
    const items = data.activeJobs?.map(j => `${j.title} (${j.status})`)
      || data.fields
      || null;
    return { title, detail, items };
  };

  const doAction = async (endpoint, payload = {}, label = '') => {
    // E12: destructive action goes through the shared confirm dialog.
    const ok = await confirmDestructive({
      description: t('adminUserDetail.confirmAction', { label }),
      confirmLabel: label || undefined,
    });
    if (!ok) return;
    setWorking(true); setMessage(null);
    try {
      const { data: res } = await adminApi.post(`/admin/users/${userId}/${endpoint}`, payload);
      flash('success', res.message); fetchUser();
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.actionFailedWithLabel', { label: label || t('adminUserDetail.action') }))); }
    finally { setWorking(false); }
  };

  // ── impersonation ─────────────────────────────────────────────────────────

  const startImpersonation = async () => {
    const ok = await confirmDestructive({
      description: t('adminUserDetail.impersonate.confirm', { name: `${data?.user?.first_name} ${data?.user?.last_name}` }),
    });
    if (!ok) return;
    // A7 (D-1006): the server requires a purpose for every impersonation
    // session (and an optional ticket reference); the purpose rides into
    // the audit trail. Ask first, before the step-up.
    const purpose = window.prompt(t('adminUserDetail.impersonate.purposePrompt'));
    if (!purpose || !purpose.trim()) { flash('error', t('adminUserDetail.impersonate.purposeRequired')); return; }
    const ticket = window.prompt(t('adminUserDetail.impersonate.ticketPrompt')) || '';
    // Auth audit item 9: the server requires a fresh 'impersonation_start'
    // step-up (15-min TTL, fail-closed); without it the call 401s.
    const code = await promptStepUpCode();
    if (!code) return;
    setImpersonating(true);
    try {
      const { data: res } = await adminApi.post(`/admin/users/${userId}/impersonate`, { purpose: purpose.trim(), ticket: ticket.trim() || undefined });
      // H8b: prefer the one-time exchange code (the JWT never touches the
      // URL). Fall back to ?token= while the server still issues raw tokens.
      const url = res.exchangeCode
        ? `${window.location.origin}/impersonate?code=${encodeURIComponent(res.exchangeCode)}`
        : `${window.location.origin}/impersonate?token=${encodeURIComponent(res.impersonationToken)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      flash('error', parseApiError(err, t('adminUserDetail.impersonate.failed')));
    } finally { setImpersonating(false); }
  };

  // ── name save ─────────────────────────────────────────────────────────────

  const saveName = async (e) => {
    e.preventDefault(); setNameSaving(true); setMessage(null);
    try {
      const { data: res } = await adminApi.put(`/admin/users/${userId}/name`, nameForm);
      flash('success', res.message); setShowNameEdit(false); fetchUser();
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.name.saveFailed'))); }
    finally { setNameSaving(false); }
  };

  // ── profile save ──────────────────────────────────────────────────────────

  const saveProfile = async (e) => {
    e.preventDefault(); setProfileSaving(true); setMessage(null);
    try {
      const { data: res } = await adminApi.put(`/admin/users/${userId}/profile`, profileForm);
      flash('success', res.message || t('adminUserDetail.profile.updated')); setShowProfileEdit(false); fetchUser();
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.profile.saveFailed'))); }
    finally { setProfileSaving(false); }
  };

  // Phone verification is deliberately an explicit, per-user admin action.
  // The code is sent by AWS and is never returned to this screen.
  const triggerPhoneVerification = async () => {
    if (!user.phone) {
      flash('error', t('adminUserDetail.phone.missingNumber'));
      return;
    }
    const reason = window.prompt(t('adminUserDetail.phone.reasonPrompt'), t('adminUserDetail.phone.defaultReason')) ?? '';
    if (!reason.trim()) return;
    const ok = await confirmDestructive({
      description: t('adminUserDetail.phone.sendConfirm', { last4: String(user.phone).slice(-4) }),
    });
    if (!ok) return;

    setPhoneVerificationSaving(true);
    try {
      const { data: res } = await adminApi.post(`/admin/users/${userId}/phone-verification-code`, { reason: reason.trim() });
      flash('success', res.message || t('adminUserDetail.phone.sentFallback', { phone: res.data?.maskedPhone || t('adminUserDetail.phone.userPhoneFallback') }));
    } catch (err) {
      flash('error', parseApiError(err, t('adminUserDetail.phone.sendFailed')));
    } finally {
      setPhoneVerificationSaving(false);
    }
  };

  // ── role ──────────────────────────────────────────────────────────────────

  const changeRole = async (role) => {
    const ok = await confirmDestructive({
      description: t('adminUserDetail.role.changeConfirm', { role: t(`adminUserDetail.${ROLE_I18N_KEYS[role] || 'role.unknown'}`) }),
      confirmLabel: t(`adminUserDetail.${ROLE_I18N_KEYS[role] || 'role.unknown'}`),
    });
    if (!ok) return;
    // A2 (D-1001): promoting an account to admin is a two-person action.
    // The maker presents fresh step-up first; the server files the request
    // and a second super-admin approves it.
    // Dec 1 audit batch (D-1113): demoting a super-admin is a two-person
    // action too; the server files the request under the maker's
    // 'admin_account_request' step-up.
    // B6 (D-1013): every other role change (demotions of plain admins,
    // super-admin changes, non-admin role changes) needs fresh step-up
    // with purpose 'admin_account_change' before the PUT.
    const isSuperAdminDemotion = data?.user?.role === 'super_admin' && role !== 'super_admin';
    if ((role === 'admin' && !['admin', 'super_admin'].includes(data?.user?.role)) || isSuperAdminDemotion) {
      const code = await promptStepUpCode('admin_account_request');
      if (!code) return;
    } else {
      const code = await promptStepUpCode('admin_account_change');
      if (!code) return;
    }
    setWorking(true);
    try {
      const { data: res } = await adminApi.put(`/admin/users/${userId}/role`, { role });
      flash('success', res.message); fetchUser();
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.role.changeFailed'))); }
    finally { setWorking(false); }
  };

  // ── granular status ───────────────────────────────────────────────────────

  const submitStatusAction = async (e) => {
    e.preventDefault();
    if (!statusReason.trim() && statusModal?.action !== 'reactivate') return;
    setStatusSaving(true);
    try {
      const payload = { reason: statusReason.trim() };
      if (statusModal?.action === 'suspend') payload.days = parseInt(suspendDays, 10) || 0;
      const { data: res } = await adminApi.post(`/admin/users/${userId}/${statusModal.action}`, payload);
      flash('success', res.message);
      setStatusModal(null); setStatusReason(''); setSuspendDays(7); fetchUser();
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.statusAction.failed', { action: statusModal?.action ? t(`adminUserDetail.statusAction.${statusModal.action}`) : t('adminUserDetail.action') }))); }
    finally { setStatusSaving(false); }
  };

  // ── notes ─────────────────────────────────────────────────────────────────

  const addNote = async (e) => {
    e.preventDefault();
    if (!newNote.trim()) return;
    setNoteSaving(true);
    try {
      const { data: res } = await adminApi.post(`/admin/users/${userId}/notes`, { note_text: newNote.trim() });
      setNotes(prev => [{ ...res.note, author_name: `${me?.first_name ?? ''} ${me?.last_name ?? ''}`.trim(), author_email: me?.email, author_role: me?.role }, ...prev]);
      setNewNote('');
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.notes.addFailed'))); }
    finally { setNoteSaving(false); }
  };

  const saveEditNote = async (e) => {
    e.preventDefault();
    if (!editNote?.text?.trim()) return;
    try {
      await adminApi.put(`/admin/users/${userId}/notes/${editNote.id}`, { note_text: editNote.text });
      setNotes(prev => prev.map(n => n.id === editNote.id ? { ...n, note_text: editNote.text } : n));
      setEditNote(null);
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.notes.updateFailed'))); }
  };

  const deleteNote = async (noteId) => {
    const ok = await confirmDestructive({
      description: t('adminUserDetail.notes.deleteConfirm'),
    });
    if (!ok) return;
    try {
      await adminApi.delete(`/admin/users/${userId}/notes/${noteId}`);
      setNotes(prev => prev.filter(n => n.id !== noteId));
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.notes.deleteFailed'))); }
  };

  // ── didit ─────────────────────────────────────────────────────────────────

  const setDiditEnforcement = async (required) => {
    const ok = await confirmDestructive({
      description: t(required ? 'admin.diditRequireConfirm' : 'admin.diditRelaxConfirm'),
    });
    if (!ok) return;
    setDiditSaving(true);
    try {
      await adminApi.put(`/admin/users/${userId}/didit-enforcement`, { required });
      flash('success', t('admin.diditEnforcementUpdated')); fetchUser();
    } catch (err) { flash('error', parseApiError(err, t('admin.diditEnforcementFailed'))); }
    finally { setDiditSaving(false); }
  };

  // ── credential removal ────────────────────────────────────────────────────

  const removeCredential = async (e) => {
    e.preventDefault();
    if (!credentialModal?.type || !credentialReason.trim()) { flash('error', t('adminUserDetail.credentials.reasonRequired')); return; }
    setCredentialSaving(true);
    try {
      const { data: res } = await adminApi.post(`/helpers/${userId}/remove-credential`, {
        credential_type: credentialModal.type, removal_reason: credentialReason, notes: credentialNotes.trim() || undefined,
      });
      flash('success', res.message || t('adminUserDetail.credentials.removed', { type: t(`adminUserDetail.credentials.type.${credentialModal.type}`) }));
      setCredentialModal(null); setCredentialReason(''); setCredentialNotes(''); fetchUser();
    } catch (err) { flash('error', parseApiError(err, t('adminUserDetail.credentials.removeFailed'))); }
    finally { setCredentialSaving(false); }
  };

  // ── password reset ────────────────────────────────────────────────────────

  const submitSuperAdminPassword = async (e) => {
    e.preventDefault();
    if (newPw.length < 8)    { flash('error', t('admin.setPasswordTooShort')); return; }
    if (newPw !== confirmPw) { flash('error', t('admin.setPasswordMismatch'));  return; }
    // ADM-142: resetting a fellow admin's password requires a mandatory
    // reason, recorded in the audit trail.
    const targetIsAdmin = ['admin', 'super_admin'].includes(data?.user?.role);
    if (targetIsAdmin && !pwReason.trim()) {
      flash('error', t('admin.setPasswordReasonRequired'));
      return;
    }
    const ok = await confirmDestructive({
      description: t('admin.setPasswordPrompt'),
    });
    if (!ok) return;
    setPwSaving(true);
    try {
      // Audit item 1: the password route requires a fresh
      // 'super_admin_password_set' step-up; without it the call 401s.
      // Prompt first, then post; a 401 fresh_auth_required re-prompts
      // instead of failing silently (the event may have lapsed between
      // verify and post). Cancelling the prompt abandons the reset.
      const firstCode = await promptStepUpCode('super_admin_password_set');
      if (!firstCode) return;
      for (;;) {
        try {
          const { data: res } = await adminApi.post(`/admin/users/${userId}/password`, {
            password: newPw,
            ...(targetIsAdmin ? { reason: pwReason.trim() } : {}),
          });
          flash('success', res.message || t('admin.setPasswordSuccess'));
          setShowPwReset(false); setNewPw(''); setConfirmPw(''); setPwReason('');
          break;
        } catch (err) {
          if (err.response?.status === 401 && err.response?.data?.code === 'fresh_auth_required') {
            const code = await promptStepUpCode('super_admin_password_set');
            if (!code) break;
            continue;
          }
          flash('error', err.response?.data?.error || t('admin.setPasswordFailed'));
          break;
        }
      }
    } finally { setPwSaving(false); }
  };

  // ── delete (now soft-delete with 30-day window) ───────────────────────────

  const deleteUserAccount = async () => {
    const user = data?.user;
    if (!user) return;
    // E12: one dialog replaces the old confirm + type-the-email steps.
    const ok = await confirmDestructive({
      description: t('adminUserDetail.delete.scheduleConfirm', { email: user.email }),
      requireTypeText: user.email || '',
    });
    if (!ok) return;
    // Step 3: reason
    const reason = window.prompt(t('adminUserDetail.delete.reasonPrompt'), '') ?? '';
    if (!reason.trim()) { flash('error', t('adminUserDetail.delete.reasonRequired')); return; }

    setWorking(true);
    // Dec 1 audit batch (A13, D-1129): force-overriding the job/payment
    // blocks requires fresh step-up. Prompt first, then post; a 401
    // fresh_auth_required re-prompts instead of failing silently (the
    // event may have lapsed between verify and post). Cancelling the
    // prompt abandons the force delete.
    const forceDeleteAccount = async (reasonText) => {
      const firstCode = await promptStepUpCode('super_admin_delete_force');
      if (!firstCode) return;
      for (;;) {
        try {
          const { data: res2 } = await adminApi.delete(`/admin/users/${userId}`, {
            data: { reason: reasonText, force: true },
          });
          flash('success', res2.message);
          fetchUser();
          break;
        } catch (e2) {
          if (e2.response?.status === 401 && e2.response?.data?.code === 'fresh_auth_required') {
            const code = await promptStepUpCode('super_admin_delete_force');
            if (!code) break;
            continue;
          }
          flash('error', parseApiError(e2, t('adminUserDetail.delete.forceFailed')));
          break;
        }
      }
    };
    try {
      const { data: res } = await adminApi.delete(`/admin/users/${userId}`, {
        data: { reason: reason.trim() },
      });
      flash('success', res.message);
      fetchUser();
    } catch (err) {
      const serverErr = err.response?.data;
      if (serverErr?.canForce && serverErr?.activeJobs) {
        // Active jobs — ask admin to force-override, with links to the
        // affected jobs instead of a plain-text list (Dec 1 audit batch
        // C1, D-1157). The description is JSX: the lead/tail keys split
        // the old forceJobsConfirm template around the job list.
        const forceIt = await confirmDestructive({
          description: (
            <>
              {t('adminUserDetail.delete.forceJobsConfirmLead', { count: serverErr.activeJobs.length })}
              <br />
              {serverErr.activeJobs.map((j) => (
                <span key={j.id} className="block">
                  <Link to={`/admin/jobs/${j.id}`} className="text-fg-orange-muted hover:underline">
                    {j.title} ({j.status})
                  </Link>
                </span>
              ))}
              <br />
              {t('adminUserDetail.delete.forceJobsConfirmTail')}
            </>
          ),
        });
        if (forceIt) await forceDeleteAccount(reason.trim());
      } else if (serverErr?.canForce && serverErr?.pendingPaymentCount) {
        // Pending payments — same force pattern
        const forceIt = await confirmDestructive({
          description: t('adminUserDetail.delete.forcePaymentsConfirm', { count: serverErr.pendingPaymentCount }),
        });
        if (forceIt) await forceDeleteAccount(reason.trim());
      } else {
        flash('error', parseApiError(err, t('adminUserDetail.delete.scheduleFailed')));
      }
    }
    setWorking(false);
  };

  const restoreUserAccount = async () => {
    const user = data?.user;
    if (!user) return;
    const reason = window.prompt(t('adminUserDetail.restore.reasonPrompt', { email: user.email }), '') ?? '';
    if (!reason.trim()) { flash('error', { title: t('adminUserDetail.restore.reasonRequired') }); return; }
    // A2 (D-1001): restoring an admin or super-admin account is a
    // two-person action; the maker presents fresh step-up first and the
    // server files the request. Other restores stay direct.
    if (['admin', 'super_admin'].includes(user.role)) {
      const code = await promptStepUpCode('admin_account_request');
      if (!code) return;
    }
    setWorking(true);
    try {
      const { data: res } = await adminApi.post(`/admin/users/${userId}/restore`, { reason: reason.trim() });
      flash('success', res.message);
      fetchUser();
    } catch (err) {
      flash('error', parseApiError(err, t('adminUserDetail.restore.failed')));
    }
    finally { setWorking(false); }
  };

  // ── render guards ─────────────────────────────────────────────────────────

  if (loading) return (
    <div className="p-8 flex items-center justify-center min-h-48">
      <Loader2 size={20} className="animate-spin text-fg-gray-muted" />
    </div>
  );

  if (error) return (
    <div className="p-6 sm:p-8">
      <div className="flex items-start gap-3 bg-red-500/10 border border-line-red-500/65 rounded-xl p-4 text-fg-red max-w-lg">
        <AlertCircle size={18} className="shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-sm">{t('adminUserDetail.load.failedTitle')}</p>
          <p className="text-xs mt-1 text-fg-red-muted">{error?.response?.data?.error || error?.message || t('adminUserDetail.load.failed')}</p>
          <button onClick={fetchUser} className="mt-3 text-xs underline hover:no-underline">{t('adminUserDetail.load.retry')}</button>
        </div>
      </div>
    </div>
  );

  if (!data) return null;

  const { user, recentJobs = [], recentPayouts = [], billing = [] } = data;

  const accountStatus = !user.is_active
    ? (user.is_suspended ? 'suspended' : 'banned')
    : user.is_restricted ? 'restricted' : 'active';

  const profileFields = ['first_name', 'last_name', 'email', 'phone', 'bio', 'city'];
  const profilePct    = Math.round((profileFields.filter(f => !!user[f]).length / profileFields.length) * 100);

  const ringColor = roleRingColor(user.role);

  // Human-readable didit status label
  const diditStatusLabel = (() => {
    const s = (user.didit_status || 'pending').toLowerCase();
    const map = { verified: 'didit.verified', pending: 'didit.pending', skipped: 'didit.skipped', failed: 'didit.failed', none: 'didit.none' };
    return map[s] ? t(`adminUserDetail.${map[s]}`) : humanize(s);
  })();

  // ── render ────────────────────────────────────────────────────────────────

  return (
    <div className="p-4 sm:p-8 max-w-5xl space-y-6" style={{ background: 'transparent' }}>
      {confirmDialog}
      <TotpStepUpDialog
        open={stepUpOpen}
        verifying={stepUpVerifying}
        error={stepUpError}
        onSubmit={submitStepUpCode}
        onCancel={() => closeStepUp(null)}
        {...stepUpCopy}
      />

      {/* Back link */}
      <Link to="/admin/users" className="inline-flex items-center gap-1 text-xs text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300 transition">
        <ChevronLeft size={14} />{t('adminUserDetail.backToUsers')}
      </Link>

      {/* ── PROFILE HEADER CARD ─────────────────────────────────────────── */}
      <div className="bg-white dark:bg-[#111318] border border-gray-200 dark:border-gray-800 rounded-2xl p-5 sm:p-6">

        {/* Top row: avatar + info + actions */}
        <div className="flex flex-col sm:flex-row sm:items-start gap-5">

          {/* Circular avatar with role-color ring */}
          <div className="shrink-0">
            <img
              src={user.avatar_url || '/default-avatar.png'}
              alt=""
              className={`w-20 h-20 rounded-full object-cover ring-2 ${ringColor} ring-offset-2 ring-offset-[#111318]`}
            />
          </div>

          {/* Name + metadata */}
          <div className="flex-1 min-w-0">

            {/* Name row with pencil-icon inline edit */}
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white leading-tight">
                {user.first_name} {user.last_name}
              </h1>
              {isAdmin && !showNameEdit && (
                <button
                  onClick={() => { setShowNameEdit(true); setNameForm({ first_name: user.first_name || '', last_name: user.last_name || '' }); }}
                  className="p-1 rounded text-fg-gray hover:text-fg-gray dark:hover:text-gray-400 transition"
                  title={t('adminUserDetail.name.editTitle')}
                >
                  <Pencil size={14} />
                </button>
              )}
            </div>

            {/* Inline name edit form */}
            {showNameEdit && (
              <form onSubmit={saveName} className="flex flex-wrap items-center gap-2 mb-3">
                <input
                  value={nameForm.first_name}
                  onChange={e => setNameForm(f => ({ ...f, first_name: e.target.value }))}
                  placeholder={t('adminUserDetail.name.firstNamePlaceholder')}
                  required
                  className="px-2.5 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white text-sm w-32 focus:outline-none focus:border-line-orange-500"
                />
                <input
                  value={nameForm.last_name}
                  onChange={e => setNameForm(f => ({ ...f, last_name: e.target.value }))}
                  placeholder={t('adminUserDetail.name.lastNamePlaceholder')}
                  required
                  className="px-2.5 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white text-sm w-32 focus:outline-none focus:border-line-orange-500"
                />
                <button type="submit" disabled={nameSaving} className="px-3 py-1.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-xs rounded-lg font-semibold transition disabled:opacity-85">
                  {nameSaving ? t('adminUserDetail.common.saving') : t('adminUserDetail.common.save')}
                </button>
                <button type="button" onClick={() => setShowNameEdit(false)} className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 text-xs rounded-lg transition">
                  {t('adminUserDetail.common.cancel')}
                </button>
              </form>
            )}

            <p className="text-fg-gray dark:text-gray-400 text-sm">{user.email}</p>

            {/* A8 (D-1007): identifiers are masked by default for delegated
                admins; full identifiers need an active investigation grant. */}
            {data?.piiMasked && (
              <p className="mt-2 rounded-lg border border-line-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
                {t('adminUserDetail.piiMaskedNotice')}
              </p>
            )}

            {/* Contact + metadata row */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3 text-xs text-fg-gray-muted">
              {user.phone && (
                <span className="flex items-center gap-1.5">
                  <Phone size={12} className="text-fg-gray" />{user.phone}
                </span>
              )}
              {(user.city || user.state) && (
                <span className="flex items-center gap-1.5">
                  <MapPin size={12} className="text-fg-gray" />{[user.city, user.state, user.country].filter(Boolean).join(', ')}
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <Calendar size={12} className="text-fg-gray" />{t('adminUserDetail.meta.joined', { date: formatDateShort(user.created_at) })}
              </span>
              {user.last_login_at && (
                <span className="flex items-center gap-1.5">
                  <Wifi size={12} className="text-fg-gray" />{t('adminUserDetail.meta.lastLogin', { date: formatDate(user.last_login_at) })}
                  {user.last_login_ip && <span className="text-fg-gray">· {String(user.last_login_ip)}</span>}
                </span>
              )}
            </div>

            {/* Profile completion progress bar */}
            <div className="mt-4 max-w-xs">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs text-fg-gray-muted flex items-center gap-1"><Eye size={11} />{t('adminUserDetail.profile.completion')}</span>
                <span className={`text-xs font-semibold ${profilePct < 60 ? 'text-fg-yellow-muted' : 'text-fg-emerald-muted'}`}>{profilePct}%</span>
              </div>
              <div className="h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${profilePct < 60 ? 'bg-yellow-500' : 'bg-emerald-500'}`}
                  style={{ width: `${profilePct}%` }}
                />
              </div>
            </div>

            {/* Status badges */}
            <div className="flex flex-wrap items-center gap-2 mt-4">
              <StatusBadge value={user.role} />
              {user.plan_slug && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-orange-500/15 text-fg-orange ring-1 ring-line-orange-500/65 capitalize">
                  {user.plan_slug}
                </span>
              )}
              <StatusBadge value={accountStatus} />
              {user.id_verified && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-500/15 text-fg-blue ring-1 ring-line-blue-500/65">
                  <CheckCircle size={10} />{t('adminUserDetail.badges.idVerified')}
                </span>
              )}
              {user.background_check_status === 'passed' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 text-fg-emerald-muted ring-1 ring-line-emerald-500/65">
                  <CheckCircle size={10} />{t('adminUserDetail.badges.backgroundCheck')}
                </span>
              )}
              <StatusBadge
                value={user.didit_status || 'pending'}
                label={t('adminUserDetail.didit.label', { status: diditStatusLabel })}
              />
              {user.didit_enforcement_required && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-fg-amber ring-1 ring-line-amber-500/65">
                  {t('admin.diditEnforcementOn')}
                </span>
              )}
              {user.is_restricted && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-orange-500/15 text-fg-orange ring-1 ring-line-orange-500/65">
                  <AlertTriangle size={10} />{t('adminUserDetail.badges.restricted')}
                </span>
              )}
              {(user.warning_count > 0) && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-yellow-500/15 text-fg-yellow ring-1 ring-line-yellow-500/65">
                  {t('adminUserDetail.badges.warnings', { count: user.warning_count })}
                </span>
              )}
            </div>

            {/* Suspension / restriction notices */}
            {user.is_suspended && (
              <p className="text-xs text-fg-yellow-muted mt-2 bg-yellow-500/10 border border-line-yellow-500/55 rounded-lg px-3 py-2 inline-block">
                {t('adminUserDetail.suspension.until', { value: user.suspended_until ? formatDate(user.suspended_until) : t('adminUserDetail.suspension.indefinite') })}
                {user.suspension_reason && ` - ${user.suspension_reason}`}
              </p>
            )}
            {user.is_restricted && user.restriction_reason && (
              <p className="text-xs text-fg-orange-muted mt-2 bg-orange-500/10 border border-line-orange-500/55 rounded-lg px-3 py-2 inline-block">
                {t('adminUserDetail.restriction.label', { reason: user.restriction_reason })}
              </p>
            )}
          </div>

          {/* ── Action buttons: primary + secondary + dropdown ─────────── */}
          <div className="flex flex-wrap sm:flex-nowrap items-start gap-2 sm:shrink-0">

            {/* Primary: Login as User */}
            {isSuper && !['admin', 'super_admin'].includes(user.role) && (
              <button
                onClick={startImpersonation}
                disabled={impersonating || working}
                className="flex items-center gap-1.5 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg text-xs font-semibold transition disabled:opacity-85 shadow-md shadow-orange-900/30"
                title={t('adminUserDetail.actions.loginAsUserTitle')}
              >
                {impersonating ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />}
                {t('adminUserDetail.actions.loginAsUser')}
              </button>
            )}

            {/* Secondary: Message */}
            {showMessageBtn && (
              <button
                onClick={() => setShowMsgModal(true)}
                disabled={['admin', 'super_admin'].includes(user.role)}
                className="flex items-center gap-1.5 px-4 py-2 bg-transparent border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-gray-400 hover:text-gray-900 dark:hover:text-white rounded-lg text-xs font-semibold transition disabled:opacity-85 disabled:cursor-not-allowed"
              >
                <MessageSquare size={13} />{t('adminUserDetail.actions.message')}
              </button>
            )}

            {/* Customer 360 view */}
            <Link
              to={`/admin/customers/${userId}/360`}
              className="flex items-center gap-1.5 px-4 py-2 bg-transparent border border-sky-700/60 text-fg-sky hover:border-line-sky-500 hover:text-fg-sky-strong rounded-lg text-xs font-semibold transition"
            >
              <Eye size={13} />{t('adminCustomer360.open360')}
            </Link>

            {isAdmin && showPhoneVerifyBtn && (
              <button
                onClick={triggerPhoneVerification}
                disabled={phoneVerificationSaving || !user.phone || ['admin', 'super_admin'].includes(user.role)}
                className="flex items-center gap-1.5 px-4 py-2 bg-transparent border border-emerald-700/60 text-fg-emerald hover:border-line-emerald-500 hover:text-fg-emerald-strong rounded-lg text-xs font-semibold transition disabled:opacity-85 disabled:cursor-not-allowed"
                title={!user.phone ? t('adminUserDetail.phone.addFirstTitle') : t('adminUserDetail.phone.sendCodeTitle')}
              >
                {phoneVerificationSaving ? <Loader2 size={13} className="animate-spin" /> : <Phone size={13} />}
                {t('adminUserDetail.actions.verifyPhone')}
              </button>
            )}

            {/* Actions dropdown: destructive + admin actions */}
            {isSuper && (
              <ActionsDropdown disabled={working}>
                {/* Status actions */}
                {accountStatus === 'active' ? (
                  <>
                    <DropdownItem
                      icon={Clock}
                      label={t('adminUserDetail.statusAction.suspend')}
                      onClick={() => { setStatusModal({ action: 'suspend' }); setStatusReason(''); setSuspendDays(7); }}
                    />
                    <DropdownItem
                      icon={Lock}
                      label={t('adminUserDetail.statusAction.restrict')}
                      onClick={() => { setStatusModal({ action: 'restrict' }); setStatusReason(''); }}
                    />
                  </>
                ) : (
                  <DropdownItem
                    icon={RotateCcw}
                    label={t('adminUserDetail.statusAction.reactivate')}
                    onClick={() => { setStatusModal({ action: 'reactivate' }); setStatusReason(''); }}
                  />
                )}
                <DropdownItem
                  icon={AlertTriangle}
                  label={t('adminUserDetail.statusAction.warn')}
                  onClick={() => { setStatusModal({ action: 'warn' }); setStatusReason(''); }}
                />

                <DropdownDivider />

                {/* Ban / Unban */}
                <DropdownItem
                  icon={user.is_active ? Ban : CheckCircle}
                  label={user.is_active ? t('adminUserDetail.ban.banUser') : t('adminUserDetail.ban.unbanUser')}
                  onClick={() => doAction('ban', { reason: window.prompt(t('admin.optionalReason')) || '' }, user.is_active ? t('adminUserDetail.ban.confirmBan') : t('adminUserDetail.ban.confirmUnban'))}
                  danger={user.is_active}
                />

                {/* Delete / Restore — show restore for any admin-scheduled pending row (not self); type may be NULL on legacy DBs */}
                {!['admin', 'super_admin'].includes(user.role) && me?.id !== user.id && (
                  user.deletion_scheduled_at && user.deletion_type !== 'self'
                    ? (
                      <DropdownItem
                        icon={RotateCcw}
                        label={t('adminUserDetail.restore.action')}
                        onClick={restoreUserAccount}
                      />
                    ) : !user.deletion_scheduled_at && (
                      <DropdownItem
                        icon={Trash2}
                        label={t('adminUserDetail.delete.scheduleAction')}
                        onClick={deleteUserAccount}
                        danger
                      />
                    )
                )}
              </ActionsDropdown>
            )}

            {/* Role selector */}
            {isSuper && (
              <select
                onChange={e => e.target.value && changeRole(e.target.value)}
                defaultValue=""
                disabled={working}
                className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded-lg focus:outline-none focus:border-line-orange-500"
              >
                <option value="">{t('adminUserDetail.role.changeRole')}</option>
                {['customer', 'helper', 'helper_pro', 'broker', 'admin'].map(r => (
                  <option key={r} value={r} className="capitalize">{t(`adminUserDetail.${ROLE_I18N_KEYS[r]}`)}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Deletion status banner */}
        {user.deletion_scheduled_at && (
          <div className="mt-5 pt-5 border-t border-gray-200 dark:border-gray-800">
            {(() => {
              const scheduledFor = new Date(user.deletion_scheduled_at);
              const now = new Date();
              const daysLeft = Math.max(0, Math.ceil((scheduledFor - now) / (1000 * 60 * 60 * 24)));
              const expired = now >= scheduledFor;
              return (
                <div className={`rounded-xl border p-4 flex flex-wrap items-start gap-4 ${
                  expired
                    ? 'bg-red-500/10 border-line-red-500/65'
                    : 'bg-orange-500/10 border-line-orange-500/65'
                }`}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <AlertTriangle className={`w-4 h-4 shrink-0 ${expired ? 'text-fg-red-muted' : 'text-fg-orange-muted'}`} />
                      <span className={`text-sm font-semibold ${expired ? 'text-fg-red' : 'text-fg-orange'}`}>
                        {expired ? t('adminUserDetail.delete.overdue') : t('adminUserDetail.delete.scheduledFor', { count: daysLeft })}
                      </span>
                    </div>
                    <p className="text-xs text-fg-gray dark:text-gray-400 ml-6">
                      {expired
                        ? t('adminUserDetail.delete.overdueDetail', { date: formatDate(user.deletion_scheduled_at) })
                        : t('adminUserDetail.delete.scheduledDetail', { lockedDate: formatDate(user.deleted_at), deleteDate: formatDate(user.deletion_scheduled_at) })
                      }
                    </p>
                    {user.deletion_reason && (
                      <p className="text-xs text-fg-gray-muted mt-1 ml-6">{t('adminUserDetail.delete.reasonLabel', { reason: user.deletion_reason })}</p>
                    )}
                    {user.deletion_type && (
                      <p className="text-xs text-fg-gray-muted mt-0.5 ml-6">
                        {t('adminUserDetail.delete.typeLabel')}{' '}<span className="capitalize">{user.deletion_type}</span>
                        {user.was_banned_at_deletion && t('adminUserDetail.delete.bannedAtDeletion')}
                      </p>
                    )}
                  </div>
                  {isSuper && !expired && user.deletion_type === 'admin' && (
                    <button
                      onClick={restoreUserAccount}
                      disabled={working}
                      className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-solid-emerald hover:bg-solid-emerald-hover text-on-solid text-xs font-semibold rounded-lg transition disabled:opacity-85"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {t('adminUserDetail.restore.action')}
                    </button>
                  )}
                  {user.deletion_type === 'self' && (
                    <span className="shrink-0 text-xs text-fg-gray-muted italic">
                      {t('adminUserDetail.delete.selfDeleted')}
                    </span>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* ID Verification enforcement — status + toggle (not two competing buttons) */}
        {isAdmin && !['admin', 'super_admin'].includes(user.role) && (
          <div className="mt-5 pt-5 border-t border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs text-fg-gray-muted">{t('adminUserDetail.didit.enforcementTitle')}</span>
              <StatusBadge
                value={user.didit_enforcement_required ? 'active' : 'none'}
                label={t(user.didit_enforcement_required ? 'adminUserDetail.enforcement.required' : 'adminUserDetail.enforcement.optional')}
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={diditSaving || user.didit_enforcement_required}
                onClick={() => setDiditEnforcement(true)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500/10 text-fg-amber hover:bg-amber-500/20 border border-line-amber-500/65 disabled:opacity-85 disabled:cursor-not-allowed transition"
              >
                {t('adminUserDetail.didit.makeRequired')}
              </button>
              <button
                type="button"
                disabled={diditSaving || !user.didit_enforcement_required}
                onClick={() => setDiditEnforcement(false)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-200/50 dark:bg-gray-700/50 text-fg-gray dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 border border-gray-300 dark:border-gray-600 disabled:opacity-85 disabled:cursor-not-allowed transition"
              >
                {t('adminUserDetail.didit.makeOptional')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Flash message */}
      {message && (
        <div className={`rounded-xl px-4 py-3 text-sm ${
          message.type === 'success'
            ? 'bg-emerald-500/10 border border-line-emerald-500/65 text-fg-emerald'
            : 'bg-red-500/10 border border-line-red-500/65 text-fg-red'
        }`}>
          <p className="font-semibold">{message.title || message.text}</p>
          {message.detail && (
            <p className="mt-1 opacity-80 text-xs">{message.detail}</p>
          )}
          {message.items?.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-xs opacity-80">
              {message.items.map((item, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <span className="mt-0.5 shrink-0">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ── STATS GRID ─────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: t('adminUserDetail.stats.rating'),         value: user.average_rating ? `${parseFloat(user.average_rating).toFixed(1)} ★` : null, badge: null },
          { label: t('adminUserDetail.stats.jobsCompleted'), value: user.completed_jobs ?? 0, badge: null },
          { label: t('adminUserDetail.stats.totalEarnings'), value: user.earnings_total ? `$${parseFloat(user.earnings_total).toFixed(2)}` : null, badge: null },
          { label: t('adminUserDetail.stats.backgroundCheck'), value: null, badge: user.background_check_status || 'not_submitted' },
        ].map(({ label, value, badge }) => (
          <div key={label} className="bg-white dark:bg-[#111318] border border-gray-200 dark:border-gray-800 rounded-xl p-4">
            <p className="text-xs text-fg-gray-muted uppercase tracking-wider mb-2">{label}</p>
            {badge ? (
              <StatusBadge value={badge} />
            ) : (
              <p className={`font-bold text-gray-900 dark:text-white ${value === null || value === '—' ? 'text-sm text-fg-gray-muted' : 'text-xl sm:text-2xl'}`}>
                {value ?? '—'}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* ── PASSWORD RESET — compact row, not full card ─────────────────── */}
      {isSuper && (
        <div className="bg-white dark:bg-[#111318] border border-gray-200 dark:border-gray-800 rounded-2xl">
          <div className="flex items-center justify-between px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <KeyRound size={15} className="text-fg-gray dark:text-gray-400" />
              <span className="text-sm font-semibold text-gray-900 dark:text-white">{t('admin.setPasswordSectionTitle')}</span>
              <span className="text-xs text-fg-gray-muted hidden sm:inline">{t('admin.setPasswordSectionHint')}</span>
            </div>
            {!showPwReset && (
              <button
                type="button"
                onClick={() => { setShowPwReset(true); setNewPw(''); setConfirmPw(''); setPwReason(''); setMessage(null); }}
                className="px-3 py-1.5 bg-amber-500/10 text-fg-amber hover:bg-amber-500/20 border border-line-amber-500/65 rounded-lg text-xs font-semibold transition"
              >
                {t('admin.setPasswordOpen')}
              </button>
            )}
          </div>
          {showPwReset && (
            <div className="px-5 pb-5 border-t border-gray-200 dark:border-gray-800 pt-4">
              <form onSubmit={submitSuperAdminPassword} className="space-y-3 max-w-md">
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newPw}
                  onChange={e => setNewPw(e.target.value)}
                  placeholder={t('admin.setPasswordNew')}
                  required
                  minLength={8}
                  className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPw}
                  onChange={e => setConfirmPw(e.target.value)}
                  placeholder={t('admin.setPasswordRepeat')}
                  required
                  minLength={8}
                  className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500"
                />
                {['admin', 'super_admin'].includes(data?.user?.role) && (
                  <textarea
                    value={pwReason}
                    onChange={e => setPwReason(e.target.value)}
                    placeholder={t('admin.setPasswordReasonPlaceholder')}
                    required
                    rows={2}
                    maxLength={500}
                    className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500"
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={pwSaving}
                    className="px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg text-sm font-semibold transition disabled:opacity-85"
                  >
                    {pwSaving ? t('admin.setPasswordSaving') : t('admin.setPasswordSubmit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setShowPwReset(false); setNewPw(''); setConfirmPw(''); setPwReason(''); }}
                    className="px-4 py-2 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 rounded-lg text-sm transition"
                  >
                    {t('admin.setPasswordCancel')}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ── CREDENTIALS ────────────────────────────────────────────────────── */}
      {user.role && ['helper', 'helper_pro', 'broker'].includes(user.role) && (
        <SectionCard icon={FileCheck} title={t('adminUserDetail.credentials.title')}>
          <div className="space-y-3">
            {[
              { type: 'license',   label: t('adminUserDetail.credentials.license'), claimed: user.is_licensed, cls: 'text-fg-sky-muted'   },
              { type: 'insurance', label: t('adminUserDetail.credentials.insurance'), claimed: user.is_insured,  cls: 'text-fg-amber-muted' },
            ].map(({ type, label, claimed, cls }) => (
              <div key={type} className="flex items-center justify-between p-3 bg-gray-200/20 dark:bg-gray-700/20 rounded-xl border border-line-gray-700/86">
                <div className="flex items-center gap-3">
                  <FileCheck size={15} className={claimed ? cls : 'text-fg-gray'} />
                  <div>
                    <p className="text-sm text-gray-900 dark:text-white font-medium">{label}</p>
                    <p className={`text-xs mt-0.5 ${claimed ? cls : 'text-fg-gray-muted'}`}>{claimed ? t('adminUserDetail.credentials.claimed') : t('adminUserDetail.credentials.notClaimed')}</p>
                  </div>
                </div>
                {claimed && isSuper && (
                  <button
                    onClick={() => setCredentialModal({ type })}
                    disabled={credentialSaving}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-500/10 text-fg-red-muted hover:bg-red-500/20 border border-line-red-500/65 transition disabled:opacity-85 flex items-center gap-1.5"
                  >
                    <Trash2 size={12} />{t('adminUserDetail.credentials.remove')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* ── EDIT PROFILE ON BEHALF OF USER ─────────────────────────────── */}
      {isSuper && (
        <SectionCard icon={Edit3} title={t('adminUserDetail.profile.editTitle')} collapsible defaultOpen={false}>
          <form onSubmit={saveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { field: 'email',   label: t('adminUserDetail.profile.fieldEmail'),   type: 'email' },
              { field: 'phone',   label: t('adminUserDetail.profile.fieldPhone'),   type: 'tel'   },
              { field: 'city',    label: t('adminUserDetail.profile.fieldCity'),    type: 'text'  },
              { field: 'state',   label: t('adminUserDetail.profile.fieldState'),   type: 'text'  },
              { field: 'country', label: t('adminUserDetail.profile.fieldCountry'), type: 'text'  },
            ].map(({ field, label, type }) => (
              <div key={field}>
                <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">{label}</label>
                <input
                  type={type}
                  value={profileForm[field]}
                  onChange={e => setProfileForm(f => ({ ...f, [field]: e.target.value }))}
                  className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500"
                />
              </div>
            ))}
            <div className="sm:col-span-2">
              <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">{t('adminUserDetail.profile.bio')}</label>
              <textarea
                rows={3}
                value={profileForm.bio}
                onChange={e => setProfileForm(f => ({ ...f, bio: e.target.value }))}
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500 resize-none"
              />
            </div>
            <div className="sm:col-span-2 flex gap-2">
              <button
                type="submit"
                disabled={profileSaving}
                className="flex items-center gap-2 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg text-sm font-semibold transition disabled:opacity-85"
              >
                {profileSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}{t('adminUserDetail.profile.save')}
              </button>
              <button
                type="button"
                onClick={() => setShowProfileEdit(false)}
                className="px-4 py-2 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 rounded-lg text-sm transition"
              >
                {t('adminUserDetail.common.cancel')}
              </button>
            </div>
          </form>
        </SectionCard>
      )}

      {/* ── SUPPORT TICKETS ─────────────────────────────────────────────── */}
      {isAdmin && (
        <SectionCard
          icon={ClipboardList}
          title={t('adminUserDetail.tickets.title')}
          collapsible
          defaultOpen={false}
        >
          {/* Load on open */}
          {(() => {
            if (!ticketsLoaded && !showTickets) {
              return (
                <button
                  onClick={() => { setShowTickets(true); loadTickets(); }}
                  className="text-xs text-fg-indigo-muted hover:text-fg-indigo transition"
                >
                  {t('adminUserDetail.tickets.load')}
                </button>
              );
            }
            if (!ticketsLoaded) {
              return <div className="flex items-center gap-2 text-fg-gray-muted text-sm py-2"><Loader2 size={14} className="animate-spin" />{t('adminUserDetail.tickets.loading')}</div>;
            }
            if (tickets.length === 0) {
              return <p className="text-fg-gray-muted text-sm py-2">{t('adminUserDetail.tickets.empty')}</p>;
            }
            return (
              <div className="space-y-2">
                {tickets.map(ticket => (
                  <div key={ticket.id} className="flex items-center justify-between gap-3 p-3 bg-gray-200/20 dark:bg-gray-700/20 rounded-xl border border-line-gray-700/86">
                    <div className="min-w-0">
                      <p className="text-sm text-gray-900 dark:text-white truncate font-medium">{ticket.title || t('adminUserDetail.tickets.fallbackTitle', { number: ticket.ticket_number })}</p>
                      <p className="text-xs text-fg-gray-muted mt-0.5">{formatDateShort(ticket.created_at)}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusBadge value={ticket.status} />
                      <StatusBadge value={ticket.priority} />
                      <Link to={`/admin/support?ticket=${encodeURIComponent(ticket.id)}`} className="text-xs text-fg-indigo-muted hover:text-fg-indigo flex items-center gap-1 transition">
                        <ExternalLink size={12} />{t('adminUserDetail.tickets.view')}
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </SectionCard>
      )}

      {/* ── ADMIN NOTES ─────────────────────────────────────────────────── */}
      {isAdmin && (
        <SectionCard icon={StickyNote} title={t('adminUserDetail.notes.title')} subtitle={t('adminUserDetail.notes.subtitle')} collapsible defaultOpen={false}>
          <div className="space-y-4">
            <form onSubmit={addNote} className="flex flex-col gap-2">
              <textarea
                rows={2}
                value={newNote}
                onChange={e => setNewNote(e.target.value)}
                placeholder={t('adminUserDetail.notes.addPlaceholder')}
                maxLength={4000}
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500 resize-none"
              />
              <div className="flex items-center justify-between">
                <span className="text-xs text-fg-gray">{newNote.length}/4000</span>
                <button
                  type="submit"
                  disabled={noteSaving || !newNote.trim()}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-xs font-semibold rounded-lg transition disabled:opacity-85"
                >
                  {noteSaving ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}{t('adminUserDetail.notes.add')}
                </button>
              </div>
            </form>
            {!notesLoaded ? (
              <button onClick={loadNotes} className="text-xs text-fg-indigo-muted hover:text-fg-indigo transition">{t('adminUserDetail.notes.load')}</button>
            ) : notes.length === 0 ? (
              <p className="text-fg-gray-muted text-sm">{t('adminUserDetail.notes.empty')}</p>
            ) : (
              <div className="space-y-3">
                {notes.map(note => (
                  <div key={note.id} className="p-3 bg-gray-200/20 dark:bg-gray-700/20 rounded-xl border border-line-gray-700/86">
                    {editNote?.id === note.id ? (
                      <form onSubmit={saveEditNote} className="flex flex-col gap-2">
                        <textarea
                          rows={3}
                          value={editNote.text}
                          onChange={e => setEditNote(n => ({ ...n, text: e.target.value }))}
                          maxLength={4000}
                          className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500 resize-none"
                        />
                        <div className="flex gap-2">
                          <button type="submit" className="px-3 py-1 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-xs rounded-lg font-semibold transition">{t('adminUserDetail.common.save')}</button>
                          <button type="button" onClick={() => setEditNote(null)} className="px-3 py-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 text-xs rounded-lg transition">{t('adminUserDetail.common.cancel')}</button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <p className="text-sm text-gray-700 dark:text-gray-200 whitespace-pre-wrap mb-2">{note.note_text}</p>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-fg-gray-muted">{note.author_name || note.author_email} · {formatDate(note.created_at)}{note.updated_at !== note.created_at ? t('adminUserDetail.notes.edited') : ''}</p>
                          <div className="flex gap-1.5">
                            {(isSuper || note.author_email === me?.email) && (
                              <>
                                <button onClick={() => setEditNote({ id: note.id, text: note.note_text })} className="text-xs text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300 px-2 py-0.5 bg-gray-200/60 dark:bg-gray-700/60 rounded transition">{t('adminUserDetail.notes.edit')}</button>
                                <button onClick={() => deleteNote(note.id)} className="text-xs text-fg-red-muted hover:text-fg-red-muted px-2 py-0.5 bg-gray-200/60 dark:bg-gray-700/60 rounded transition">{t('adminUserDetail.notes.delete')}</button>
                              </>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {/* ── ACTIVITY LOG ─────────────────────────────────────────────────── */}
      {isAdmin && (
        <SectionCard
          icon={Activity}
          title={t('adminUserDetail.activity.title')}
          subtitle={activityTotal > 0 ? t('adminUserDetail.activity.subtitle', { count: activityTotal }) : ''}
          collapsible
          defaultOpen={false}
        >
          {!activityLoaded ? (
            <button
              onClick={() => { setShowActivity(true); loadActivity(); }}
              className="text-xs text-fg-indigo-muted hover:text-fg-indigo transition"
            >
              {t('adminUserDetail.activity.load')}
            </button>
          ) : activity.length === 0 ? (
            <p className="text-fg-gray-muted text-sm py-2">{t('adminUserDetail.activity.empty')}</p>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {activity.map((evt, i) => {
                const meta = SOURCE_META[evt.source] || { i18nKey: null, color: 'text-fg-gray-muted' };
                return (
                  <div key={evt.id || i} className="flex items-start gap-3 p-3 bg-gray-200/20 dark:bg-gray-700/20 rounded-xl border border-line-gray-700/80">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-0.5">
                        <span className={`text-xs font-semibold uppercase tracking-wide ${meta.color}`}>{meta.i18nKey ? t(`adminUserDetail.${meta.i18nKey}`) : evt.source}</span>
                        <span className="text-xs text-gray-700 dark:text-gray-300 font-medium">{humanize(evt.event_type)}</span>
                        {evt.field_name && <span className="text-xs text-fg-gray-muted">{t('adminUserDetail.activity.field')} <code className="text-fg-gray dark:text-gray-400">{evt.field_name}</code></span>}
                      </div>
                      {(evt.old_value || evt.new_value) && (
                        <p className="text-xs text-fg-gray-muted mb-0.5">
                          {evt.old_value && <span>{t('adminUserDetail.activity.from')} <em className="text-fg-gray dark:text-gray-400">{evt.old_value}</em> </span>}
                          {evt.new_value && <span>{t('adminUserDetail.activity.to')} <em className="text-gray-700 dark:text-gray-300">{evt.new_value}</em></span>}
                        </p>
                      )}
                      {evt.notes && <p className="text-xs text-fg-gray-muted italic">{evt.notes}</p>}
                      <div className="flex flex-wrap items-center gap-x-3 mt-1 text-xs text-fg-gray">
                        {evt.actor_name && <span>{evt.actor_name} ({evt.actor_role})</span>}
                        {evt.ip_address && <span>{t('adminUserDetail.activity.ip', { ip: evt.ip_address })}</span>}
                        <span>{formatDate(evt.created_at)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}

      {/* ── TWO-COLUMN ─────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">

        <SectionCard title={t('adminUserDetail.jobs.title')}>
          {recentJobs.length === 0 ? (
            <p className="text-fg-gray-muted text-sm text-center py-4">{t('adminUserDetail.jobs.empty')}</p>
          ) : (
            <div className="space-y-3">
              {recentJobs.map(job => (
                <div key={job.id} className="flex items-center justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-900 dark:text-white truncate">{job.title}</p>
                    <p className="text-xs text-fg-gray-muted mt-0.5">{formatDateShort(job.created_at)}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {job.final_price && <span className="text-xs text-fg-gray dark:text-gray-400">${parseFloat(job.final_price).toFixed(2)}</span>}
                    <StatusBadge value={job.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('helperG4.handbackAdmin.title')} collapsible defaultOpen={false}>
          <AdminHelperHandbacks userId={userId} />
        </SectionCard>

        <SectionCard title={t('adminUserDetail.billing.title')}>
          {billing.length === 0 ? (
            <p className="text-fg-gray-muted text-sm text-center py-4">{t('adminUserDetail.billing.empty')}</p>
          ) : (
            <div className="space-y-3">
              {billing.map((item, i) => (
                <div key={i} className="flex items-center justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-900 dark:text-white capitalize">{humanize((item.event_type || '').replace('invoice.', ''))}</p>
                    <p className="text-xs text-fg-gray-muted mt-0.5">{item.period_start ? adminDate(item.period_start, { month: 'short', day: 'numeric' }) : '—'}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-semibold text-gray-900 dark:text-white">${((item.amount_cents || 0) / 100).toFixed(2)}</span>
                    <StatusBadge value={item.status} />
                    {item.invoice_url && (
                      <a href={item.invoice_url} target="_blank" rel="noopener noreferrer" className="text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300 transition">
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        {recentPayouts.length > 0 && (
          <SectionCard title={t('adminUserDetail.payouts.title')}>
            <div className="space-y-3">
              {recentPayouts.map((p, i) => (
                <div key={i} className="flex items-center justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-900 dark:text-white truncate">{p.job_title}</p>
                    <p className="text-xs text-fg-gray-muted mt-0.5">{p.completed_at ? formatDateShort(p.completed_at) : t('adminUserDetail.payouts.pending')}</p>
                  </div>
                  <span className="text-sm font-bold text-fg-emerald-muted shrink-0">+${(p.net_to_helper_cents / 100).toFixed(2)}</span>
                </div>
              ))}
            </div>
          </SectionCard>
        )}

        {isSuper && (
          <SectionCard title={t('adminUserDetail.stripe.title')}>
            <div className="space-y-3 text-sm">
              {[
                { label: t('adminUserDetail.stripe.accountId'),      value: user.stripe_account_id || '—' },
                { label: t('adminUserDetail.stripe.onboarding'),      value: user.onboarding_complete ? t('adminUserDetail.stripe.complete') : t('adminUserDetail.stripe.incomplete') },
                { label: t('adminUserDetail.stripe.chargesEnabled'), value: user.charges_enabled ? t('adminUserDetail.stripe.yes') : t('adminUserDetail.stripe.no') },
                { label: t('adminUserDetail.stripe.payoutsEnabled'), value: user.payouts_enabled  ? t('adminUserDetail.stripe.yes') : t('adminUserDetail.stripe.no') },
                { label: t('adminUserDetail.stripe.subscriptionId'), value: user.stripe_subscription_id || '—' },
                { label: t('adminUserDetail.stripe.subStatus'),      value: humanize(user.sub_status || user.subscription_status || 'none') },
              ].map(({ label, value }) => (
                <div key={label} className="flex items-center justify-between border-b border-line-gray-700/70 pb-2.5 last:border-0 last:pb-0">
                  <span className="text-fg-gray dark:text-gray-400 shrink-0">{label}</span>
                  <span className="text-gray-900 dark:text-white font-mono text-xs truncate max-w-[9rem] sm:max-w-40 text-right ml-2">{value}</span>
                </div>
              ))}
            </div>
          </SectionCard>
        )}
      </div>

      {/* ── MODALS ─────────────────────────────────────────────────────────── */}

      {/* Message modal */}
      {showMsgModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-surf-hex-1a1d24 border border-gray-300 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800">
              <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-sm"><MessageSquare size={15} className="text-fg-indigo-muted" />{t('adminUserDetail.message.title', { name: user.first_name })}</h2>
              <button onClick={() => { setShowMsgModal(false); setMsgText(''); }} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition p-1 rounded"><X size={15} /></button>
            </div>
            <form onSubmit={async (e) => {
              e.preventDefault(); if (!msgText.trim()) return;
              setMsgSending(true);
              try {
                await adminApi.post(`/admin/super/users/${user.id}/message`, { content: msgText.trim() });
                flash('success', t('adminUserDetail.message.sent', { name: user.first_name }));
                setShowMsgModal(false); setMsgText('');
              } catch (err) { flash('error', err.response?.data?.error || t('adminUserDetail.message.sendFailed')); }
              finally { setMsgSending(false); }
            }} className="p-5">
              <p className="text-xs text-fg-gray dark:text-gray-400 mb-3">{t('adminUserDetail.message.hint', { name: user.first_name })}</p>
              <textarea
                autoFocus required rows={5} maxLength={4000} value={msgText}
                onChange={e => setMsgText(e.target.value)}
                placeholder={t('adminUserDetail.message.placeholder', { name: user.first_name })}
                className="w-full px-3 py-2.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-indigo-500 resize-none"
              />
              <div className="flex items-center justify-between mt-1 mb-4">
                <span className="text-xs text-fg-gray">{msgText.length}/4000</span>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => { setShowMsgModal(false); setMsgText(''); }} className="px-4 py-2 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-sm rounded-lg transition">{t('adminUserDetail.common.cancel')}</button>
                <button type="submit" disabled={msgSending || !msgText.trim()} className="flex items-center gap-2 px-4 py-2 bg-solid-indigo hover:bg-solid-indigo-hover text-on-solid text-sm font-semibold rounded-lg transition disabled:opacity-85">
                  {msgSending ? <Loader2 size={13} className="animate-spin" /> : <MessageSquare size={13} />}{t('adminUserDetail.message.send')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Credential removal modal */}
      {credentialModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surf-hex-1a1d24 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              <AlertTriangle className="text-fg-red-muted shrink-0" size={20} />
              <h2 className="text-gray-900 dark:text-white font-semibold text-base">{t('adminUserDetail.credentials.modalTitle', { type: t(credentialModal.type === 'license' ? 'adminUserDetail.credentials.license' : 'adminUserDetail.credentials.insurance') })}</h2>
            </div>
            <form onSubmit={removeCredential}>
              <label className="block text-sm text-fg-gray dark:text-gray-400 mb-2">{t('adminUserDetail.credentials.reasonLabel')} <span className="text-fg-red-muted">*</span></label>
              <select value={credentialReason} onChange={e => setCredentialReason(e.target.value)} required
                className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 mb-4 text-sm focus:border-line-orange-500 focus:outline-none">
                <option value="">{t('adminUserDetail.credentials.selectReason')}</option>
                <option value="unverified">{t('adminUserDetail.credentials.reason.unverified')}</option>
                <option value="expired">{t('adminUserDetail.credentials.reason.expired')}</option>
                <option value="false_claim">{t('adminUserDetail.credentials.reason.falseClaim')}</option>
                <option value="user_report">{t('adminUserDetail.credentials.reason.selfReported')}</option>
                <option value="other">{t('adminUserDetail.credentials.reason.other')}</option>
              </select>
              <label className="block text-sm text-fg-gray dark:text-gray-400 mb-2">{t('adminUserDetail.credentials.notesLabel')} <span className="text-fg-gray">{t('adminUserDetail.common.optional')}</span></label>
              <textarea value={credentialNotes} onChange={e => setCredentialNotes(e.target.value)} rows={2} maxLength={255}
                className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 mb-1 text-sm focus:border-line-orange-500 focus:outline-none resize-none" />
              <p className="text-xs text-fg-gray mb-4">{credentialNotes.length}/255</p>
              <div className="flex gap-3">
                <button type="submit" disabled={credentialSaving || !credentialReason}
                  className="flex-1 bg-solid-red hover:bg-solid-red-hover disabled:opacity-85 text-on-solid py-2 rounded-lg text-sm font-semibold transition">
                  {credentialSaving ? t('adminUserDetail.credentials.removing') : t('adminUserDetail.credentials.removeCredential')}
                </button>
                <button type="button" onClick={() => { setCredentialModal(null); setCredentialReason(''); setCredentialNotes(''); }}
                  className="flex-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-900 dark:text-white py-2 rounded-lg text-sm font-medium transition">
                  {t('adminUserDetail.common.cancel')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Status action modal (Suspend / Restrict / Warn / Reactivate) */}
      {statusModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surf-hex-1a1d24 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex items-center gap-3 mb-3">
              {{ suspend: <Clock className="text-fg-yellow-muted" size={20} />, restrict: <Lock className="text-fg-orange-muted" size={20} />, warn: <AlertTriangle className="text-fg-amber-muted" size={20} />, reactivate: <RotateCcw className="text-fg-emerald-muted" size={20} /> }[statusModal.action]}
              <h2 className="text-gray-900 dark:text-white font-semibold text-base capitalize">{t('adminUserDetail.statusModal.title', { action: t(`adminUserDetail.statusAction.${statusModal.action}`) })}</h2>
            </div>
            <p className="text-sm text-fg-gray dark:text-gray-400 mb-4">
              {{
                suspend: t('adminUserDetail.statusModal.desc.suspend'),
                restrict: t('adminUserDetail.statusModal.desc.restrict'),
                warn: t('adminUserDetail.statusModal.desc.warn'),
                reactivate: t('adminUserDetail.statusModal.desc.reactivate'),
              }[statusModal.action]}
            </p>
            <form onSubmit={submitStatusAction}>
              {statusModal.action === 'suspend' && (
                <div className="mb-3">
                  <label className="block text-sm text-fg-gray dark:text-gray-400 mb-1">{t('adminUserDetail.statusModal.duration')}</label>
                  <select value={suspendDays} onChange={e => setSuspendDays(Number(e.target.value))} className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm focus:outline-none">
                    {[1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{t('adminUserDetail.statusModal.days', { count: d })}</option>)}
                    <option value={0}>{t('adminUserDetail.statusModal.indefinite')}</option>
                  </select>
                </div>
              )}
              <label className="block text-sm text-fg-gray dark:text-gray-400 mb-2">
                {statusModal.action === 'reactivate' ? t('adminUserDetail.statusModal.notesOptional') : <>{t('adminUserDetail.statusModal.reasonRequired')} <span className="text-fg-red-muted">*</span></>}
              </label>
              <textarea
                value={statusReason}
                onChange={e => setStatusReason(e.target.value)}
                rows={3}
                maxLength={500}
                required={statusModal.action !== 'reactivate'}
                placeholder={statusModal.action === 'reactivate' ? t('adminUserDetail.statusModal.reactivatePlaceholder') : t('adminUserDetail.statusModal.reasonPlaceholder', { action: t(`adminUserDetail.statusAction.${statusModal.action}`) })}
                className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 mb-1 text-sm focus:border-line-orange-500 focus:outline-none resize-none"
              />
              <p className="text-xs text-fg-gray mb-4">{statusReason.length}/500</p>
              <div className="flex gap-3">
                <button
                  type="submit"
                  disabled={statusSaving || (statusModal.action !== 'reactivate' && !statusReason.trim())}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold transition disabled:opacity-85 text-on-solid ${{ suspend: 'bg-solid-yellow hover:bg-solid-yellow-hover', restrict: 'bg-solid-orange hover:bg-solid-orange-hover', warn: 'bg-solid-amber hover:bg-solid-amber-hover', reactivate: 'bg-solid-emerald hover:bg-solid-emerald-hover' }[statusModal.action]}`}
                >
                  {statusSaving ? t('adminUserDetail.statusModal.processing') : t('adminUserDetail.statusModal.confirm', { action: t(`adminUserDetail.statusAction.${statusModal.action}`) })}
                </button>
                <button type="button" onClick={() => { setStatusModal(null); setStatusReason(''); }}
                  className="flex-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-900 dark:text-white py-2 rounded-lg text-sm font-medium transition">
                  {t('adminUserDetail.common.cancel')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
