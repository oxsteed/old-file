import { useEffect, useMemo, useState, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Download, UserPlus, X, MessageSquare, MoreHorizontal,
  ChevronUp, ChevronDown, Shield, ShieldCheck, MapPin, Star,
  Ban, CheckCircle, Key, Eye, RotateCcw,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';
import { useHasGrant } from '../lib/GrantGuard';
import { adminDate, adminDateTime, adminNumber } from '../lib/formatters';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';
import DiditStalledSection from './DiditStalledSection';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const ROLES    = ['', 'customer', 'helper', 'helper_pro', 'broker'];
const PLANS    = ['', 'starter', 'pro', 'elite', 'broker'];
const STATUSES = ['', 'active', 'banned', 'suspended_until', 'suspended', 'scheduled_deletion', 'soft_deleted'];

// Dec 1 audit batch (B1, D-1132): the real account state, matching the
// server's split status filters. Precedence: soft-deleted > scheduled
// deletion > suspension > banned > active.
function userStatusKey(user) {
  if (!user) return 'active';
  if (user.deleted_at) return 'soft_deleted';
  if (user.deletion_scheduled_at) return 'scheduled_deletion';
  if (user.is_suspended && user.suspended_until) return 'suspended_until';
  if (user.is_suspended) return 'suspended';
  if (!user.is_active) return 'banned';
  return 'active';
}
const PAGE_SIZES = [25, 50, 100];
const QUICK_CREATE_ACCOUNT_TYPES = [
  { value: 'customer' },
  { value: 'helper' },
  { value: 'helper_pro' },
  { value: 'broker' },
  { value: 'logistics' },
  { value: 'business_owner' },
  { value: 'consultant' },
  { value: 'tool_owner' },
  { value: 'franchise_applicant' },
  { value: 'life_only' },
  { value: 'business_manager' },
  { value: 'business_representative' },
  { value: 'business_employee' },
  { value: 'business_support_agent' },
  { value: 'employee' },
  { value: 'operations_employee' },
  { value: 'compliance_employee' },
  { value: 'admin' },
  { value: 'super_admin' },
];

const SORT_COLS = [
  { key: 'first_name',   label: 'Name'        },
  { key: 'created_at',   label: 'Joined'      },
  { key: 'last_login_at',label: 'Last Active' },
  { key: 'avg_rating',   label: 'Rating'      },
];
const SORT_KEYS = new Set(SORT_COLS.map(({ key }) => key));

function positiveQueryInt(value, fallback) {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function activityInfo(lastLoginAt, t) {
  if (!lastLoginAt) return { color: 'bg-surf-gray-600', label: t('adminUsers.list.neverLoggedIn'), key: 'never' };
  const diffH = (Date.now() - new Date(lastLoginAt)) / 3_600_000;
  if (diffH < 1)   return { color: 'bg-green-400',  label: t('adminUsers.list.onlineRecently'), key: 'online' };
  if (diffH < 168) return { color: 'bg-yellow-400', label: t('adminUsers.list.activeThisWeek'), key: 'recent' };
  if (diffH < 720) return { color: 'bg-gray-400',   label: t('adminUsers.list.activeThisMonth'), key: 'moderate' };
  return { color: 'bg-red-500', label: t('adminUsers.list.inactiveThirtyDays'), key: 'inactive' };
}

function fmtDate(d) {
  return adminDate(d, { month: 'short', day: 'numeric', year: '2-digit' });
}

function fmtRelative(d, t) {
  if (!d) return '-';
  const diffH = (Date.now() - new Date(d)) / 3_600_000;
  if (diffH < 1)   return t('adminUsers.list.justNow');
  if (diffH < 24)  return t('adminUsers.list.hoursAgo', { count: Math.floor(diffH) });
  const diffD = Math.floor(diffH / 24);
  if (diffD < 7)   return t('adminUsers.list.daysAgo', { count: diffD });
  if (diffD < 30)  return t('adminUsers.list.weeksAgo', { count: Math.floor(diffD / 7) });
  if (diffD < 365) return t('adminUsers.list.monthsAgo', { count: Math.floor(diffD / 30) });
  return t('adminUsers.list.yearsAgo', { count: Math.floor(diffD / 365) });
}

// Click-outside hook
function useClickOutside(ref, handler) {
  useEffect(() => {
    const listener = (e) => { if (ref.current && !ref.current.contains(e.target)) handler(); };
    document.addEventListener('mousedown', listener);
    return () => document.removeEventListener('mousedown', listener);
  }, [ref, handler]);
}

// ---------------------------------------------------------------------------
// CreateUserModal (unchanged from original)
// ---------------------------------------------------------------------------
function CreateUserModal({ onClose, onCreated }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ first_name: '', last_name: '', email: '', password: '', account_type: 'customer' });
  const [error, setError] = useState('');
  const [busy, setBusy]   = useState(false);
  const [filed, setFiled] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpVerifying, setStepUpVerifying] = useState(false);
  const [stepUpError, setStepUpError] = useState('');
  const stepUpResolverRef = useRef(null);
  const promptStepUpCode = () => new Promise((resolve) => {
    stepUpResolverRef.current = resolve;
    setStepUpError('');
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
      await adminApi.post('/admin/super/stepup/verify', { code, purpose: 'admin_account_request' });
      closeStepUp(code);
    } catch (err) {
      setStepUpError(err.response?.data?.error || t('adminUsers.list.resetStepupFailed'));
    } finally { setStepUpVerifying(false); }
  };
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const handleSubmit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      // Dec 1 audit batch (D-1114): creating an admin or super-admin files
      // a two-person request (202) instead of creating directly. The maker
      // proves fresh step-up first; a 401 fresh_auth_required re-prompts
      // instead of failing silently. Cancelling the prompt abandons the
      // create.
      const isAdminType = form.account_type === 'admin' || form.account_type === 'super_admin';
      if (isAdminType) {
        const firstCode = await promptStepUpCode();
        if (!firstCode) return;
      }
      for (;;) {
        try {
          const { data } = await adminApi.post('/admin/super/users/create-full', {
            ...form,
            role: form.account_type,
          });
          if (data.request) {
            setFiled(true);
          } else {
            onCreated(data.user);
          }
          break;
        } catch (err) {
          if (isAdminType && err.response?.status === 401 && err.response?.data?.code === 'fresh_auth_required') {
            const code = await promptStepUpCode();
            if (!code) break;
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      setError(err.response?.data?.error || t('adminUsers.list.createFailed'));
    } finally { setBusy(false); }
  };

  if (filed) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        onClick={onClose}>
        <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl"
          onClick={e => e.stopPropagation()}>
          <h3 className="font-bold text-gray-900 dark:text-white text-base mb-2">{t('adminUsers.list.createRequestFiledTitle')}</h3>
          <p className="text-sm text-fg-gray dark:text-gray-400">{t('adminUsers.list.createRequestFiledBody')}</p>
          <div className="flex gap-3 pt-4">
            <button type="button" onClick={onClose}
              className="flex-1 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg text-sm font-semibold transition">
              {t('adminUsers.list.close')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={() => !busy && onClose()}>
      <TotpStepUpDialog open={stepUpOpen} verifying={stepUpVerifying} error={stepUpError}
        onSubmit={submitStepUpCode} onCancel={() => closeStepUp(null)} />
      <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-5">
          <h3 className="font-bold text-gray-900 dark:text-white text-base">{t('adminUsers.list.createTitle')}</h3>
          <button onClick={onClose} disabled={busy} aria-label={t('common.close', { defaultValue: 'Close' })} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition"><X size={18} aria-hidden="true" /></button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            {[['first_name', t('adminUsers.list.firstName')], ['last_name', t('adminUsers.list.lastName')]].map(([k, label]) => (
              <div key={k}>
                <label className="block text-xs font-medium text-fg-gray dark:text-gray-400 mb-1">{label}</label>
                <input required value={form[k]} onChange={e => set(k, e.target.value)}
                  className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500" />
              </div>
            ))}
          </div>
          <div>
            <label className="block text-xs font-medium text-fg-gray dark:text-gray-400 mb-1">{t('adminUsers.list.email')}</label>
            <input type="email" required value={form.email} onChange={e => set('email', e.target.value)}
              className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500" />
          </div>
          <div>
            <label className="block text-xs font-medium text-fg-gray dark:text-gray-400 mb-1">{t('adminUsers.list.password')} <span className="text-fg-gray">{t('adminUsers.list.minChars')}</span></label>
            <input type="password" required minLength={8} value={form.password} onChange={e => set('password', e.target.value)}
              className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500" />
          </div>
          <div>
            <label className="block text-xs font-medium text-fg-gray dark:text-gray-400 mb-1">{t('adminUsers.list.accountType')}</label>
            <select value={form.account_type} onChange={e => set('account_type', e.target.value)}
              className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-700 dark:text-gray-300 focus:outline-none focus:border-line-orange-500">
              {QUICK_CREATE_ACCOUNT_TYPES.map((accountType) => (
                <option key={accountType.value} value={accountType.value}>
                  {t(`adminUsers.list.accountTypes.${accountType.value}`)}
                </option>
              ))}
            </select>
          </div>
          {error && <p className="text-fg-red-muted text-xs">{error}</p>}
          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose} disabled={busy}
              className="flex-1 px-4 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-700 transition disabled:opacity-85">
              {t('adminUsers.list.cancel')}
            </button>
            <button type="submit" disabled={busy}
              className="flex-1 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg text-sm font-semibold transition disabled:opacity-85">
              {busy ? t('adminUsers.list.creating') : t('adminUsers.list.createUser')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TotpStepUpDialog — mirrors the UserDetail step-up prompt. Resolves with
// the entered code, or null when cancelled.
// ---------------------------------------------------------------------------
function TotpStepUpDialog({ open, verifying, error, onSubmit, onCancel }) {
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
  }, [open]);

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
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{t('adminUsers.list.resetStepupTitle')}</h3>
              <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{t('adminUsers.list.resetStepupBody')}</p>
              <label className="mt-4 block">
                <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('adminUsers.list.resetStepupCode')}</span>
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
              <button type="button" onClick={onCancel} disabled={verifying} className="rounded-lg border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminUsers.list.resetStepupCancel')}</button>
              <button type="submit" disabled={verifying || !code.trim()} className="rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85">{t('adminUsers.list.resetStepupVerify')}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// ResetPasswordModal (super-admin only, used from quick-actions menu)
// ---------------------------------------------------------------------------
function ResetPasswordModal({ user, onClose }) {
  const { t } = useTranslation();
  const [pw, setPw]     = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr]   = useState('');
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpVerifying, setStepUpVerifying] = useState(false);
  const [stepUpError, setStepUpError] = useState('');
  const stepUpResolverRef = useRef(null);
  // Dec 1 audit batch (A7): the list-page reset posted { newPassword }
  // while the server reads { password, reason } and requires a reason for
  // admin targets (ADM-142), so every list reset 400d. Mirror the detail
  // page: post `password` plus `reason` for admin targets.
  const targetIsAdmin = ['admin', 'super_admin'].includes(user?.role);
  const promptStepUpCode = () => new Promise((resolve) => {
    stepUpResolverRef.current = resolve;
    setStepUpError('');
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
      await adminApi.post('/admin/super/stepup/verify', { code, purpose: 'super_admin_password_set' });
      closeStepUp(code);
    } catch (error) {
      setStepUpError(error.response?.data?.error || t('adminUsers.list.resetStepupFailed'));
    } finally { setStepUpVerifying(false); }
  };

  const handleSubmit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    // ADM-142: resetting a fellow admin's password requires a mandatory
    // reason, recorded in the audit trail.
    if (targetIsAdmin && !reason.trim()) {
      setErr(t('admin.setPasswordReasonRequired'));
      setBusy(false);
      return;
    }
    try {
      // Audit item 1: the password route requires a fresh
      // 'super_admin_password_set' step-up; without it the call 401s.
      // Prompt first, then post; a 401 fresh_auth_required re-prompts
      // instead of failing silently. Cancelling the prompt abandons
      // the reset.
      const firstCode = await promptStepUpCode();
      if (!firstCode) return;
      for (;;) {
        try {
          await adminApi.post(`/admin/users/${user.id}/password`, {
            password: pw,
            ...(targetIsAdmin ? { reason: reason.trim() } : {}),
          });
          setDone(true);
          break;
        } catch (error) {
          if (error.response?.status === 401 && error.response?.data?.code === 'fresh_auth_required') {
            const code = await promptStepUpCode();
            if (!code) break;
            continue;
          }
          setErr(error.response?.data?.error || t('adminUsers.list.resetFailed'));
          break;
        }
      }
    } finally { setBusy(false); }
  };

  return (
    <>
    <TotpStepUpDialog
      open={stepUpOpen}
      verifying={stepUpVerifying}
      error={stepUpError}
      onSubmit={submitStepUpCode}
      onCancel={() => closeStepUp(null)}
    />
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={() => !busy && onClose()}>
      <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-gray-900 dark:text-white text-sm flex items-center gap-2">
            <Key size={15} className="text-fg-orange-muted" /> {t('adminUsers.list.resetPassword')}
          </h3>
          <button onClick={onClose} aria-label={t('common.close', { defaultValue: 'Close' })} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition"><X size={16} aria-hidden="true" /></button>
        </div>
        {done ? (
          <div className="text-center py-4">
            <CheckCircle size={32} className="text-fg-green-muted mx-auto mb-2" aria-hidden="true" />
            <p className="text-gray-900 dark:text-white text-sm font-medium">{t('adminUsers.list.resetSuccess')}</p>
            <p className="text-fg-gray dark:text-gray-400 text-xs mt-1">{t('adminUsers.list.sessionsInvalidated', { name: user.first_name })}</p>
            <button onClick={onClose} className="mt-4 px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-lg text-sm hover:bg-surf-gray-600 transition">{t('common.close', { defaultValue: 'Close' })}</button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-fg-gray dark:text-gray-400 text-xs">{t('adminUsers.list.settingPassword', { name: `${user.first_name} ${user.last_name}` })}</p>
            <div>
              <label className="block text-xs font-medium text-fg-gray dark:text-gray-400 mb-1">{t('adminUsers.list.newPassword')} <span className="text-fg-gray">{t('adminUsers.list.minChars')}</span></label>
              <input type="password" required minLength={8} value={pw} onChange={e => setPw(e.target.value)}
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white focus:outline-none focus:border-line-orange-500" />
            </div>
            {targetIsAdmin ? (
              <div>
                <input type="text" required maxLength={500} value={reason} onChange={e => setReason(e.target.value)}
                  placeholder={t('admin.setPasswordReasonPlaceholder')}
                  className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white focus:outline-none focus:border-line-orange-500" />
              </div>
            ) : null}
            {err && (
              <>
                <p className="text-fg-red-muted text-xs">{err}</p>
                <p className="text-xs">
                  <Link to={`/admin/users/${user.id}`} className="text-fg-orange-muted hover:underline">
                    {t('adminUsers.list.viewProfile')}
                  </Link>
                </p>
              </>
            )}
            <div className="flex gap-3">
              <button type="button" onClick={onClose} disabled={busy}
                className="flex-1 px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm hover:bg-gray-200 dark:hover:bg-gray-700 transition disabled:opacity-85">
                {t('adminUsers.list.cancel')}
              </button>
              <button type="submit" disabled={busy || pw.length < 8}
                className="flex-1 px-3 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg text-sm font-semibold transition disabled:opacity-85">
                {busy ? t('adminUsers.list.resetting') : t('adminUsers.list.reset')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// QuickActionsMenu — "..." dropdown per row
// ---------------------------------------------------------------------------
function QuickActionsMenu({ user, isSuper, canMessage, onMessage, onToggleBan, onResetPw, onRefresh, onCancelPendingDeletion }) {
  const { t } = useTranslation();
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const doToggleBan = async () => {
    setOpen(false); setBusy(true);
    await onToggleBan(user);
    setBusy(false);
  };

  return (
    <div ref={ref} className="relative">
      {confirmDialog}
      <button onClick={() => setOpen(o => !o)} disabled={busy}
        aria-label={t('common.moreActions', { defaultValue: 'More actions' })}
        className="p-1.5 rounded-lg text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition disabled:opacity-85">
        <MoreHorizontal size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-40 w-48 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl shadow-2xl overflow-hidden py-1">
          <Link to={`/admin/users/${user.id}`} onClick={() => setOpen(false)}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition">
            <Eye size={13} /> {t('adminUsers.list.viewProfile')}
          </Link>
          {canMessage && (
            <button onClick={() => { setOpen(false); onMessage(user); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition">
              <MessageSquare size={13} /> {t('adminUsers.list.sendMessage')}
            </button>
          )}
          <div className="border-t border-gray-200 dark:border-gray-800 my-1" />
          {isSuper && user.deletion_scheduled_at && user.deletion_type !== 'self' && (
            <button
              type="button"
              onClick={async () => {
                setOpen(false);
                // E12: destructive action goes through the shared confirm dialog.
                const ok = await confirmDestructive({
                  description: t('adminUsers.list.cancelDeletionConfirm', { email: user.email }),
                });
                if (!ok) return;
                setBusy(true);
                try {
                  await onCancelPendingDeletion(user);
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left rounded-lg text-fg-orange hover:bg-orange-500/13 transition"
            >
              <RotateCcw size={13} /> {t('adminUsers.list.cancelDeletion')}
            </button>
          )}
          <button onClick={doToggleBan}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left rounded-lg transition
              ${user.is_active ? 'text-fg-red-muted hover:bg-red-500/12' : 'text-fg-green-muted hover:bg-green-500/12'}`}>
            {user.is_active ? <><Ban size={13} /> {t('adminUsers.list.suspend')}</> : <><CheckCircle size={13} /> {t('adminUsers.list.reactivate')}</>}
          </button>
          {isSuper && (
            <button onClick={() => { setOpen(false); onResetPw(user); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left rounded-lg text-fg-orange-muted hover:bg-orange-500/11 transition">
              <Key size={13} /> {t('adminUsers.list.resetPasswordAction')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// StatsBar
// ---------------------------------------------------------------------------
function StatsBar({ summary, t, onSelectStatus }) {
  if (!summary) return null;
  const stats = [
    { label: t('adminUsers.list.totalUsers'), value: adminNumber(summary.total), color: 'text-fg-white' },
    { label: t('adminUsers.list.active'), value: adminNumber(summary.active), color: 'text-fg-green-muted' },
    { label: t('adminUsers.list.suspended'), value: adminNumber(summary.suspended), color: 'text-fg-red-muted' },
    { label: t('adminUsers.list.helpers'), value: adminNumber(summary.helpers), color: 'text-fg-orange-muted' },
    { label: t('adminUsers.list.customers'), value: adminNumber(summary.customers), color: 'text-fg-blue-muted' },
    { label: t('adminUsers.list.newThisWeek'), value: adminNumber(summary.new_this_week), color: 'text-fg-purple-muted' },
  ];
  // Dec 1 audit batch (B1, D-1132): the suspended total split by real
  // state. Each tile filters the list to that state.
  const splitStats = [
    { key: 'banned', value: adminNumber(summary.banned || 0) },
    { key: 'suspended_until', value: adminNumber(summary.suspended_until || 0) },
    { key: 'suspended', value: adminNumber(summary.suspended_indefinite || 0) },
    { key: 'scheduled_deletion', value: adminNumber(summary.scheduled_deletion || 0) },
    { key: 'soft_deleted', value: adminNumber(summary.soft_deleted || 0) },
  ];
  return (
    <div className="mb-6">
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
        {stats.map(({ label, value, color }) => (
          <div key={label} className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl px-3 py-3 text-center">
            <p className={`text-lg font-bold ${color}`}>{value}</p>
            <p className="text-fg-gray-muted text-xs mt-0.5">{label}</p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 mt-3">
        {splitStats.map(({ key, value }) => (
          <button key={key} type="button" onClick={() => onSelectStatus?.(key)}
            title={t('adminUsers.list.statusLabels.' + key)}
            className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl px-3 py-2 text-center hover:border-line-orange-500 transition">
            <p className="text-base font-bold text-fg-red-muted">{value}</p>
            <p className="text-fg-gray-muted text-xs mt-0.5">{t('adminUsers.list.statusLabels.' + key)}</p>
          </button>
        ))}
      </div>
      <p className="text-fg-gray-muted text-xs mt-2">{t('adminUsers.list.summaryCacheNote')}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SortableHeader
// ---------------------------------------------------------------------------
function SortHeader({ col, label, currentSort, currentOrder, onSort }) {
  const active = currentSort === col;
  return (
    <th className="px-4 py-3 text-left">
      <button onClick={() => onSort(col)}
        className={`flex items-center gap-1 text-xs uppercase tracking-wider font-semibold transition
          ${active ? 'text-fg-orange-muted' : 'text-fg-gray dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'}`}>
        {label}
        <span className="ml-0.5">
          {active
            ? (currentOrder === 'asc' ? <ChevronUp size={11} /> : <ChevronDown size={11} />)
            : <ChevronDown size={11} className="opacity-30" />}
        </span>
      </button>
    </th>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export default function UsersList() {
  const { user: me }  = useAuth();
  const { t } = useTranslation();
  const isSuper       = me?.role === 'super_admin';
  const { allowed: canMessage } = useHasGrant('message_users');
  const { allowed: canExport } = useHasGrant('export_data');
  const [searchParams, setSearchParams] = useSearchParams();
  const queryFilters = useMemo(() => {
    const role = searchParams.get('role') || '';
    const status = searchParams.get('status') || '';
    const plan = searchParams.get('plan') || '';
    const verified = searchParams.get('verified') || '';
    const limit = positiveQueryInt(searchParams.get('limit'), 25);
    return {
      search: searchParams.get('search') || '',
      role: ROLES.includes(role) ? role : '',
      status: STATUSES.includes(status) ? status : '',
      plan: PLANS.includes(plan) ? plan : '',
      verified: verified === 'true' || verified === 'false' ? verified : '',
      location: searchParams.get('location') || '',
      page: positiveQueryInt(searchParams.get('page'), 1),
      limit: PAGE_SIZES.includes(limit) ? limit : 25,
      sort: SORT_KEYS.has(searchParams.get('sort')) ? searchParams.get('sort') : 'created_at',
      order: searchParams.get('order') === 'asc' ? 'asc' : 'desc',
    };
  }, [searchParams]);

  const [filters, setFilters] = useState(queryFilters);
  const [lastUpdated, setLastUpdated] = useState(null);
  // ADM-060: the search input is debounced so every keystroke doesn't fire a
  // leading-wildcard ILIKE full-table scan. Selection applies immediately.
  const [searchInput, setSearchInput] = useState(queryFilters.search);
  useEffect(() => {
    if (searchInput === filters.search) return undefined;
    const t = setTimeout(() => update('search', searchInput), 350);
    return () => clearTimeout(t);
  }, [searchInput]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sequence-guarded + abortable: rapid filter changes can no longer resolve
  // out of order and clobber the table with stale results.
  const { data: usersData, loading, error, reload } = useAbortableFetch(async (signal) => {
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== ''));
    const { data } = await adminApi.get('/admin/users', { params, signal });
    return data;
  }, [filters]);
  const users = usersData?.users || [];
  // Typeahead items for the user search, fed by the most recent server results.
  const userSuggestItems = useMemo(() => users
    .map((user) => {
      const name = `${user.first_name || ''} ${user.last_name || ''}`.trim();
      return {
        id: `user:${user.id}`,
        title: name || user.email || String(user.id),
        meta: [user.email && name ? user.email : null, user.role].filter(Boolean).join(' · '),
      };
    }), [users]);
  const total = usersData?.total || 0;
  const pages = usersData?.pages || 1;
  const summary = usersData?.summary || null;

  useEffect(() => {
    if (usersData) setLastUpdated(new Date());
  }, [usersData]);

  // Dec 1 audit batch (C1, D-1157): poll so another admin's ban, delete or
  // promotion shows without a manual refresh. Visible tab only, every 30 s;
  // the reload is sequence-guarded, so a slow poll never clobbers a fresh
  // filter change, and modal state is untouched (modals post by id).
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) reload(); }, 30000);
    return () => clearInterval(id);
  }, [reload]);

  // Selection state for bulk actions
  const [selected, setSelected]       = useState(new Set());
  const [bulkBusy, setBulkBusy]       = useState(false);
  const [toastMsg, setToastMsg]       = useState(null);

  // Modals
  const [showCreate,  setShowCreate]  = useState(false);
  const [msgTarget,   setMsgTarget]   = useState(null);
  const [msgText,     setMsgText]     = useState('');
  const [msgSending,  setMsgSending]  = useState(false);
  const [resetTarget, setResetTarget] = useState(null);

  const showToast = (text, type = 'success') => {
    setToastMsg({ text, type });
    setTimeout(() => setToastMsg(null), 4000);
  };

  const fetchUsers = () => reload();

  // Dashboard deep links and browser back/forward navigation are part of the
  // users-page contract. Keep every supported URL filter authoritative without
  // allowing arbitrary values to reach the API.
  useEffect(() => {
    setFilters((current) => {
      const unchanged = Object.keys(queryFilters).every((key) => current[key] === queryFilters[key]);
      return unchanged ? current : queryFilters;
    });
  }, [queryFilters]);

  // Clear selection when page/filters change
  useEffect(() => { setSelected(new Set()); }, [filters]);

  const update = (key, val) => {
    setFilters(f => ({ ...f, [key]: val, page: 1 }));
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, String(val));
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setSearchParams(next, { replace: true });
  };
  const setPage = (p) => {
    setFilters(f => ({ ...f, page: p }));
    const next = new URLSearchParams(searchParams);
    next.set('page', String(p));
    setSearchParams(next, { replace: true });
  };

  const onSort = (col) => {
    // ADM-175: compute the next state once and use it for both the state
    // update and the URL params, so they cannot disagree.
    const nextState = {
      ...filters,
      sort: col,
      order: filters.sort === col && filters.order === 'desc' ? 'asc' : 'desc',
      page: 1,
    };
    setFilters(nextState);
    const next = new URLSearchParams(searchParams);
    next.set('sort', nextState.sort);
    next.set('order', nextState.order);
    next.set('page', '1');
    setSearchParams(next, { replace: true });
  };

  // Export honors the active list filters server-side (ADM-143).
  const handleExport = async () => {
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== ''));
      const res = await adminApi.get('/admin/export/users', { params, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `oxsteed_users_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      showToast('User export failed. Please try again.', 'error');
    }
  };

  // Selection helpers
  const allIds = users.map(u => u.id);
  const allSelected = allIds.length > 0 && allIds.every(id => selected.has(id));
  const someSelected = selected.size > 0;

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(allIds));
  };
  const toggleOne = (id) => {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  // Toggle ban (single user) — explicit desired state + reason, via the
  // reason modal. Backend clears admin scheduled deletion when unbanning.
  // Dec 1 audit batch (A14, D-1130): the endpoint requires both, so the
  // list can no longer toggle from a stale row or ban without a reason.
  const [banTarget, setBanTarget] = useState(null);
  const [banReason, setBanReason] = useState('');
  const [banSaving, setBanSaving] = useState(false);
  const openBan = (user) => { setBanTarget(user); setBanReason(''); };
  const closeBan = () => { setBanTarget(null); setBanReason(''); };
  const handleToggleBan = (user) => openBan(user);
  const handleConfirmBan = async (e) => {
    e.preventDefault();
    if (!banReason.trim() || !banTarget) return;
    setBanSaving(true);
    try {
      const nextActive = !banTarget.is_active;
      await adminApi.post(`/admin/users/${banTarget.id}/ban`, { is_active: nextActive, reason: banReason.trim() });
      showToast(t('adminUsers.list.userStatusChanged', { name: banTarget.first_name, status: nextActive ? t('adminUsers.list.reactivated').toLowerCase() : t('adminUsers.list.suspended').toLowerCase() }));
      closeBan();
      fetchUsers();
    } catch (err) {
      showToast(err.response?.data?.error || t('adminUsers.list.actionFailed'), 'error');
    } finally {
      setBanSaving(false);
    }
  };

  const handleCancelPendingDeletion = async (user) => {
    try {
      await adminApi.post(`/admin/users/${user.id}/cancel-pending-deletion`);
      showToast(t('adminUsers.list.pendingDeletionCleared', { name: user.first_name }));
      await fetchUsers();
    } catch (err) {
      showToast(err.response?.data?.error || t('adminUsers.list.cancelDeletionFailed'), 'error');
    }
  };

  // Bulk suspend / reactivate
  // C10 (D-1025, P2-11): one server call with an explicit desired state.
  // The old client loop passed is_active backwards (suspend sent true, so
  // the Suspend button unbanned and the Reactivate button banned); the
  // server now takes is_active false to suspend, true to reactivate.
  // Dec 1 audit batch (C1, D-1157): bulk goes through the same reason
  // modal as the single-user ban — no reasonless bulk status change.
  const [bulkBan, setBulkBan] = useState(null); // { suspend: boolean, count: number } | null
  const [bulkBanReason, setBulkBanReason] = useState('');
  const openBulkBan = (suspend) => {
    const count = [...selected].filter(id => {
      const u = users.find(x => x.id === id);
      return u && (suspend ? u.is_active : !u.is_active);
    }).length;
    if (!count) return;
    setBulkBan({ suspend, count });
    setBulkBanReason('');
  };
  const closeBulkBan = () => { setBulkBan(null); setBulkBanReason(''); };
  const handleConfirmBulkBan = async (e) => {
    e.preventDefault();
    if (!bulkBanReason.trim() || !bulkBan) return;
    const { suspend } = bulkBan;
    setBulkBusy(true);
    const ids = [...selected].filter(id => {
      const u = users.find(x => x.id === id);
      return u && (suspend ? u.is_active : !u.is_active);
    });
    let done = 0;
    let failed = [];
    try {
      const { data } = await adminApi.post('/admin/users/bulk-ban', { userIds: ids, is_active: !suspend, reason: bulkBanReason.trim() });
      done = (data?.succeeded || []).length;
      failed = (data?.failed || []).map((entry) => entry.userId);
    } catch {
      failed = ids;
    }
    setBulkBusy(false);
    setSelected(new Set(failed));
    closeBulkBan();
    fetchUsers();
    if (failed.length) showToast(t('adminOpsAudit.bulkFailed', { ids: failed.join(', ') }), 'error');
    else if (done) showToast(t('adminUsers.list.bulkStatusChanged', { count: done, status: suspend ? t('adminUsers.list.suspended').toLowerCase() : t('adminUsers.list.reactivated').toLowerCase() }));
  };

  // Message modal
  const openMessage = (user) => { setMsgTarget(user); setMsgText(''); };
  const closeMessage = () => { setMsgTarget(null); setMsgText(''); };
  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!msgText.trim() || !msgTarget) return;
    setMsgSending(true);
    try {
      await adminApi.post(`/admin/super/users/${msgTarget.id}/message`, { content: msgText.trim() });
      showToast(t('adminUsers.list.messageSent', { name: msgTarget.first_name }));
      closeMessage();
    } catch (err) {
      showToast(err.response?.data?.error || t('adminUsers.list.sendFailed'), 'error');
    } finally { setMsgSending(false); }
  };

  return (
    <div className="p-4 sm:p-8">

      {/* ── Toast ── */}
      {toastMsg && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl shadow-2xl text-sm font-medium transition-all
          ${toastMsg.type === 'error' ? 'bg-surf-red-900 text-fg-red-strong border border-line-red-700'
                                      : 'bg-surf-green-900 text-fg-green-strong border border-line-green-700'}`}>
          {toastMsg.text}
        </div>
      )}

      {/* ── Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('adminUsers.list.title')}</h1>
          <p className="text-fg-gray dark:text-gray-400 text-sm mt-0.5">{t('adminUsers.list.matchingFilters', { count: adminNumber(total) })}</p>
          {lastUpdated && <p className="mt-1 text-xs text-fg-gray">{t('adminUsers.list.updated', { time: lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}</p>}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={fetchUsers} disabled={loading}
            className="flex items-center gap-2 px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-sm font-medium rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 transition disabled:opacity-85"
            title={t('common.refresh', { defaultValue: 'Refresh' })}
            aria-label={t('common.refresh', { defaultValue: 'Refresh' })}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" /> {t('adminUsers.list.refresh')}
          </button>
          {isSuper && (
            <button onClick={() => setShowCreate(true)}
              className="flex items-center gap-2 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold rounded-lg transition">
              <UserPlus size={15} /> {t('adminUsers.list.createUser')}
            </button>
          )}
          {(isSuper || canExport) && (
            <button onClick={handleExport}
              className="flex items-center gap-2 px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-sm font-medium rounded-lg hover:bg-surf-gray-600 transition">
              <Download size={15} /> {t('adminUsers.list.exportCsv')}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">
          <span>{error?.response?.data?.error || error?.message || t('adminUsers.list.unavailable')}</span>
          <button type="button" onClick={fetchUsers} disabled={loading} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-xs font-semibold hover:bg-red-500/10 disabled:opacity-85">{t('adminUsers.list.tryAgain')}</button>
        </div>
      )}

      {/* G4R-A2: stalled Didit verifications (verify_users grant only;
          the section renders nothing without it). */}
      <DiditStalledSection />

      {/* ── Summary Stats ── */}
      <StatsBar summary={summary} t={t} onSelectStatus={(s) => update('status', s)} />

      {/* ── Filters ── */}
      <div className="flex flex-wrap gap-2.5 mb-4">
        {/* Search */}
        <SuggestDropdown
          id="users-search"
          items={userSuggestItems}
          value={searchInput}
          onQueryChange={setSearchInput}
          onSelect={(item) => { const v = item.title || ''; setSearchInput(v); update('search', v); }}
          recentsKey="oxsteed_admin_user_recents"
          placeholder={t('adminUsers.list.searchPlaceholder')}
          ariaLabel={t('adminUsers.list.searchPlaceholder')}
          className="sd-admin-dark flex-1 min-w-[13rem]"
        />

        {/* Location */}
        <div className="relative min-w-40">
          <MapPin size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-gray-muted" />
          <input type="text" placeholder={t('adminUsers.list.locationPlaceholder')}
            value={filters.location} onChange={e => update('location', e.target.value)}
            className="w-full pl-8 pr-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500" />
        </div>

        {/* Role / Plan dropdowns */}
        {[
          { key: 'role', options: ROLES, label: t('adminUsers.list.allRoles') },
          { key: 'plan', options: PLANS, label: t('adminUsers.list.allPlans') },
        ].map(({ key, options, label }) => (
          <select key={key} value={filters[key]} onChange={e => update(key, e.target.value)}
            className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-700 dark:text-gray-300 focus:outline-none focus:border-line-orange-500">
            <option value="">{label}</option>
            {options.filter(Boolean).map(o => <option key={o} value={o} className="capitalize">{o}</option>)}
          </select>
        ))}

        {/* Status: translated labels (Dec 1 audit batch B1, D-1132) */}
        <select value={filters.status} onChange={e => update('status', e.target.value)}
          className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-700 dark:text-gray-300 focus:outline-none focus:border-line-orange-500">
          <option value="">{t('adminUsers.list.allStatus')}</option>
          {STATUSES.filter(Boolean).map(o => (
            <option key={o} value={o}>{o === 'active' ? t('adminUsers.list.active') : t('adminUsers.list.statusLabels.' + o)}</option>
          ))}
        </select>

        {/* Verified: identity OR background verified (dashboard stats parity) */}
        <select value={filters.verified} onChange={e => update('verified', e.target.value)}
          aria-label={t('adminUsers.list.verified')}
          className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-700 dark:text-gray-300 focus:outline-none focus:border-line-orange-500">
          <option value="">{t('adminUsers.list.allVerified')}</option>
          <option value="true">{t('common.yes')}</option>
          <option value="false">{t('common.no')}</option>
        </select>

        {/* Sort by */}
        <select value={filters.sort} onChange={e => onSort(e.target.value)}
          className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-700 dark:text-gray-300 focus:outline-none focus:border-line-orange-500">
          {SORT_COLS.map(c => <option key={c.key} value={c.key}>{t('adminUsers.list.sortBy', { label: t(`adminUsers.list.sort.${c.key}`) })}</option>)}
        </select>

        {/* Page size */}
        <select value={filters.limit} onChange={e => update('limit', Number(e.target.value))}
          className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-700 dark:text-gray-300 focus:outline-none focus:border-line-orange-500">
          {PAGE_SIZES.map(n => <option key={n} value={n}>{t('adminUsers.list.perPage', { count: n })}</option>)}
        </select>
      </div>

      {/* ── Bulk Actions ── */}
      {someSelected && (
        <div className="flex items-center gap-3 mb-3 px-4 py-2.5 bg-orange-500/10 border border-line-orange-500/65 rounded-xl">
          <span className="text-fg-orange text-sm font-medium">{t('adminUsers.list.selected', { count: selected.size })}</span>
          <button onClick={() => openBulkBan(true)} disabled={bulkBusy}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-red-500/15 text-fg-red rounded-lg text-xs font-medium hover:bg-surf-red-900 transition disabled:opacity-85">
            <Ban size={12} /> {t('adminUsers.list.suspendSelected')}
          </button>
          <button onClick={() => openBulkBan(false)} disabled={bulkBusy}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-green-500/15 text-fg-green rounded-lg text-xs font-medium hover:bg-surf-green-900 transition disabled:opacity-85">
            <CheckCircle size={12} /> {t('adminUsers.list.reactivateSelected')}
          </button>
          <button onClick={() => setSelected(new Set())}
            className="ml-auto text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300 transition">
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── Table ── */}
      <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-700">
                {/* Checkbox all */}
                <th className="px-4 py-3 w-8">
                  <button onClick={toggleAll}
                    aria-label={allSelected ? t('common.clearSelection', { defaultValue: 'Clear selection' }) : t('common.selectAll', { defaultValue: 'Select all users on this page' })}
                    className="text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition">
                    {allSelected
                      ? <div className="w-4 h-4 rounded bg-orange-500 flex items-center justify-center"><div className="w-2.5 h-0.5 bg-white rounded" /></div>
                      : <div className="w-4 h-4 rounded border border-gray-300 dark:border-gray-600" />}
                  </button>
                </th>
                <SortHeader col="first_name" label={t('adminUsers.list.user')} currentSort={filters.sort} currentOrder={filters.order} onSort={onSort} />
                <th className="px-4 py-3 text-left text-xs uppercase tracking-wider font-semibold text-fg-gray dark:text-gray-400">{t('adminUsers.list.location')}</th>
                <th className="px-4 py-3 text-left text-xs uppercase tracking-wider font-semibold text-fg-gray dark:text-gray-400">{t('adminUsers.list.role')}</th>
                <th className="px-4 py-3 text-left text-xs uppercase tracking-wider font-semibold text-fg-gray dark:text-gray-400">{t('adminUsers.list.plan')}</th>
                <SortHeader col="avg_rating" label={t('adminUsers.list.rating')} currentSort={filters.sort} currentOrder={filters.order} onSort={onSort} />
                <th className="px-4 py-3 text-left text-xs uppercase tracking-wider font-semibold text-fg-gray dark:text-gray-400">{t('adminUsers.list.jobs')}</th>
                <th className="px-4 py-3 text-left text-xs uppercase tracking-wider font-semibold text-fg-gray dark:text-gray-400">{t('adminUsers.list.verified')}</th>
                <th className="px-4 py-3 text-left text-xs uppercase tracking-wider font-semibold text-fg-gray dark:text-gray-400">{t('adminUsers.list.status')}</th>
                <SortHeader col="created_at" label={t('adminUsers.list.joined')} currentSort={filters.sort} currentOrder={filters.order} onSort={onSort} />
                <SortHeader col="last_login_at" label={t('adminUsers.list.lastActive')} currentSort={filters.sort} currentOrder={filters.order} onSort={onSort} />
                <th className="px-4 py-3 w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line-gray-700/80">
              {loading ? (
                <tr><td colSpan={12} className="px-4 py-12 text-center text-fg-gray-muted">{t('adminUsers.list.loading')}</td></tr>
              ) : users.length === 0 ? (
                <tr><td colSpan={12} className="px-4 py-12 text-center text-fg-gray-muted">{error ? t('adminUsers.list.unavailable') : t('adminUsers.list.noUsers')}</td></tr>
              ) : users.map(user => {
                const activity = activityInfo(user.last_login_at, t);
                const isSelected = selected.has(user.id);
                return (
                  <tr key={user.id}
                    className={`transition-colors ${isSelected ? 'bg-orange-500/5' : 'hover:bg-gray-200/40 dark:hover:bg-gray-700/40'}`}>

                    {/* Checkbox */}
                    <td className="px-4 py-3">
                      <button onClick={() => toggleOne(user.id)} aria-label={isSelected ? `Deselect ${user.first_name} ${user.last_name}` : `Select ${user.first_name} ${user.last_name}`} className="text-fg-gray dark:text-gray-400 hover:text-fg-orange-muted transition">
                        {isSelected
                          ? <div className="w-4 h-4 rounded bg-orange-500 flex items-center justify-center"><div className="w-2.5 h-0.5 bg-white rounded" /></div>
                          : <div className="w-4 h-4 rounded border border-gray-300 dark:border-gray-600" />}
                      </button>
                    </td>

                    {/* User (avatar + name + email + activity dot) */}
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="relative flex-shrink-0">
                          <img src={user.avatar_url || '/default-avatar.png'} alt=""
                            className="w-8 h-8 rounded-full object-cover border border-gray-300 dark:border-gray-600" />
                          <span title={activity.label}
                            className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-gray-200 dark:border-gray-800 ${activity.color}`} />
                        </div>
                        <div className="min-w-0">
                          <Link to={`/admin/users/${user.id}`}
                            className="font-medium text-gray-900 dark:text-white text-sm hover:text-fg-orange transition truncate block">
                            {user.first_name} {user.last_name}
                          </Link>
                          <p className="text-xs text-fg-gray dark:text-gray-400 truncate">{user.email}</p>
                        </div>
                      </div>
                    </td>

                    {/* Location */}
                    <td className="px-4 py-3">
                      {user.city || user.state ? (
                        <div className="flex items-center gap-1 text-gray-700 dark:text-gray-300 text-xs">
                          <MapPin size={11} className="text-fg-gray-muted flex-shrink-0" />
                          <span className="truncate max-w-28">
                            {[user.city, user.state].filter(Boolean).join(', ')}
                          </span>
                        </div>
                      ) : (
                        <span className="text-fg-gray text-xs">-</span>
                      )}
                    </td>

                    {/* Role */}
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-full text-xs font-medium capitalize bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300">
                        {user.role?.replace('_', ' ')}
                      </span>
                    </td>

                    {/* Plan */}
                    <td className="px-4 py-3">
                      {user.plan_slug ? (
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${
                          user.plan_slug === 'elite'  ? 'bg-surf-purple-900 text-fg-purple' :
                          user.plan_slug === 'pro'    ? 'bg-surf-blue-900 text-fg-blue'   :
                          user.plan_slug === 'broker' ? 'bg-surf-indigo-900 text-fg-indigo' :
                                                        'bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400'
                        }`}>{user.plan_slug}</span>
                      ) : <span className="text-fg-gray text-xs">{t('adminUsers.list.free')}</span>}
                    </td>

                    {/* Rating */}
                    <td className="px-4 py-3">
                      {user.avg_rating ? (
                        <div className="flex items-center gap-1">
                          <Star size={11} className="text-fg-yellow-muted fill-yellow-400" />
                          <span className="text-gray-700 dark:text-gray-300 text-xs">{parseFloat(user.avg_rating).toFixed(1)}</span>
                          {user.total_reviews > 0 && (
                            <span className="text-fg-gray text-xs">({user.total_reviews})</span>
                          )}
                        </div>
                      ) : <span className="text-fg-gray text-xs">-</span>}
                    </td>

                    {/* Jobs */}
                    <td className="px-4 py-3 text-gray-700 dark:text-gray-300 text-xs whitespace-nowrap">
                      <span title={t('adminUsers.list.posted')}>{user.jobs_posted ?? 0}</span>
                      <span className="text-fg-gray mx-1">/</span>
                      <span title={t('adminUsers.list.completedAsHelper')}>{user.jobs_completed_as_helper ?? 0}</span>
                    </td>

                    {/* Verified badges */}
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        {user.email_verified && (
                          <span title={t('adminUsers.list.emailVerified')} className="text-fg-blue-muted">
                            <ShieldCheck size={13} />
                          </span>
                        )}
                        {user.is_identity_verified && (
                          <span title={t('adminUsers.list.idVerified')} className="text-fg-green-muted">
                            <Shield size={13} />
                          </span>
                        )}
                        {user.is_background_checked && (
                          <span title={t('adminUsers.list.backgroundChecked')} className="text-fg-purple-muted">
                            <Shield size={13} />
                          </span>
                        )}
                        {!user.email_verified && !user.is_identity_verified && !user.is_background_checked && (
                          <span className="text-fg-gray text-xs">-</span>
                        )}
                      </div>
                    </td>

                    {/* Status */}
                    <td className="px-4 py-3">
                      {user.deletion_scheduled_at && !user.deleted_at ? (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-orange-500/15 text-fg-orange-muted border border-line-orange-500/65" title={`Deletion scheduled: ${adminDate(user.deletion_scheduled_at)}`}>
                          {user.deletion_type === 'self' ? t('adminUsers.list.selfDeleted') : t('adminUsers.list.pendingDeletion')}
                        </span>
                      ) : (
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          user.is_active ? 'bg-surf-green-900 text-fg-green-muted' : 'bg-surf-red-900 text-fg-red-muted'
                        }`}>
                          {user.is_active ? t('adminUsers.list.active') : t('adminUsers.list.statusLabels.' + userStatusKey(user))}
                        </span>
                      )}
                    </td>

                    {/* Joined */}
                    <td className="px-4 py-3 text-fg-gray dark:text-gray-400 text-xs whitespace-nowrap">
                      {fmtDate(user.created_at)}
                    </td>

                    {/* Last Active */}
                    <td className="px-4 py-3 text-fg-gray dark:text-gray-400 text-xs whitespace-nowrap">
                      <span title={user.last_login_at ? adminDateTime(user.last_login_at) : t('adminUsers.list.never')}>
                        {user.last_login_at ? fmtRelative(user.last_login_at, t) : <span className="text-fg-gray">{t('adminUsers.list.never')}</span>}
                      </span>
                    </td>

                    {/* Quick actions */}
                    <td className="px-3 py-3">
                      <QuickActionsMenu
                        user={user}
                        isSuper={isSuper}
                        canMessage={isSuper || canMessage}
                        onMessage={openMessage}
                        onToggleBan={handleToggleBan}
                        onResetPw={setResetTarget}
                        onRefresh={fetchUsers}
                        onCancelPendingDeletion={handleCancelPendingDeletion}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* ── Pagination ── */}
        {pages > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-300 dark:border-gray-700">
            <p className="text-xs text-fg-gray-muted">
              {t('adminUsers.list.pageSummary', { page: filters.page, pages, count: adminNumber(total) })}
            </p>
            <div className="flex items-center gap-1">
              <button onClick={() => setPage(1)} disabled={filters.page <= 1}
                aria-label={t('common.firstPage', { defaultValue: 'First page' })}
                className="px-2 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded-lg disabled:opacity-85 hover:bg-surf-gray-600 transition">«</button>
              <button onClick={() => setPage(Math.max(1, filters.page - 1))} disabled={filters.page <= 1}
                aria-label={t('common.previous', { defaultValue: 'Previous page' })}
                className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded-lg disabled:opacity-85 hover:bg-surf-gray-600 transition">{t('adminUsers.list.previous')}</button>

              {/* Page number pills */}
              {Array.from({ length: Math.min(5, pages) }, (_, i) => {
                let p;
                if (pages <= 5) p = i + 1;
                else if (filters.page <= 3) p = i + 1;
                else if (filters.page >= pages - 2) p = pages - 4 + i;
                else p = filters.page - 2 + i;
                return (
                  <button key={p} onClick={() => setPage(p)}
                    aria-label={`Page ${p}`}
                    aria-current={p === filters.page ? 'page' : undefined}
                    className={`px-3 py-1.5 text-xs rounded-lg transition ${
                      p === filters.page
                        ? 'bg-solid-orange text-on-solid font-semibold'
                        : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-surf-gray-600'
                    }`}>{p}</button>
                );
              })}

              <button onClick={() => setPage(Math.min(pages, filters.page + 1))} disabled={filters.page >= pages}
                aria-label={t('common.next', { defaultValue: 'Next page' })}
                className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded-lg disabled:opacity-85 hover:bg-surf-gray-600 transition">{t('adminUsers.list.next')}</button>
              <button onClick={() => setPage(pages)} disabled={filters.page >= pages}
                aria-label={t('common.lastPage', { defaultValue: 'Last page' })}
                className="px-2 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded-lg disabled:opacity-85 hover:bg-surf-gray-600 transition">»</button>
            </div>
          </div>
        )}
      </div>

      {/* ── Message modal ── */}
      {msgTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-md bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800">
              <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-sm">
                <MessageSquare size={15} className="text-fg-blue-muted" /> {t('adminUsers.list.messageTitle', { name: msgTarget.first_name })}
              </h2>
              <button onClick={closeMessage} aria-label={t('common.close', { defaultValue: 'Close' })} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition p-1"><X size={15} aria-hidden="true" /></button>
            </div>
            <form onSubmit={handleSendMessage} className="p-5">
              <p className="text-xs text-fg-gray dark:text-gray-400 mb-3">
                {t('adminUsers.list.messageAudit', { name: msgTarget.first_name })}
              </p>
              <textarea autoFocus required rows={5} maxLength={4000} value={msgText}
                onChange={e => setMsgText(e.target.value)}
                placeholder={t('adminUsers.list.messagePlaceholder', { name: msgTarget.first_name })}
                className="w-full px-3 py-2.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-blue-500 resize-none" />
              <div className="flex justify-between items-center mt-4">
                <span className="text-xs text-fg-gray-muted">{msgText.length} / 4000</span>
                <div className="flex gap-2">
                  <button type="button" onClick={closeMessage} disabled={msgSending}
                    className="px-4 py-2 text-sm rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-surf-gray-600 disabled:opacity-85 transition">
                    {t('adminUsers.list.cancel')}
                  </button>
                  <button type="submit" disabled={msgSending || !msgText.trim()}
                    className="px-4 py-2 text-sm rounded-lg bg-solid-blue text-on-solid hover:bg-solid-blue-hover disabled:opacity-85 transition font-medium">
                    {msgSending ? t('adminUsers.list.sending') : t('adminUsers.list.sendMessage')}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Ban / reactivate modal ── */}
      {banTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-md bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800">
              <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-sm">
                <Ban size={15} className={banTarget.is_active ? 'text-fg-red-muted' : 'text-fg-green-muted'} />
                {banTarget.is_active ? t('adminUsers.list.suspend') : t('adminUsers.list.reactivate')} {banTarget.first_name}
              </h2>
              <button onClick={closeBan} aria-label={t('common.close', { defaultValue: 'Close' })} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition p-1"><X size={15} aria-hidden="true" /></button>
            </div>
            <form onSubmit={handleConfirmBan} className="p-5">
              <p className="text-xs text-fg-gray dark:text-gray-400 mb-3">
                {t('adminUsers.list.banReasonAudit')}
              </p>
              <textarea autoFocus required rows={3} maxLength={500} value={banReason}
                onChange={e => setBanReason(e.target.value)}
                placeholder={t('adminUsers.list.banReasonPlaceholder')}
                className="w-full px-3 py-2.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-blue-500 resize-none" />
              <div className="flex justify-between items-center mt-4">
                <span className="text-xs text-fg-gray-muted">{banReason.length} / 500</span>
                <div className="flex gap-2">
                  <button type="button" onClick={closeBan} disabled={banSaving}
                    className="px-4 py-2 text-sm rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-surf-gray-600 disabled:opacity-85 transition">
                    {t('adminUsers.list.cancel')}
                  </button>
                  <button type="submit" disabled={banSaving || !banReason.trim()}
                    className={`px-4 py-2 text-sm rounded-lg text-on-solid disabled:opacity-85 transition font-medium ${banTarget.is_active ? 'bg-solid-red hover:bg-solid-red-hover' : 'bg-solid-green hover:bg-solid-green-hover'}`}>
                    {banTarget.is_active ? t('adminUsers.list.suspend') : t('adminUsers.list.reactivate')}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Bulk suspend / reactivate reason modal (C1, D-1157) ── */}
      {bulkBan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-md bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800">
              <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-sm">
                <Ban size={15} className={bulkBan.suspend ? 'text-fg-red-muted' : 'text-fg-green-muted'} />
                {bulkBan.suspend ? t('adminUsers.list.suspendSelected') : t('adminUsers.list.reactivateSelected')}
              </h2>
              <button onClick={closeBulkBan} aria-label={t('common.close', { defaultValue: 'Close' })} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition p-1"><X size={15} aria-hidden="true" /></button>
            </div>
            <form onSubmit={handleConfirmBulkBan} className="p-5">
              <p className="text-xs text-fg-gray dark:text-gray-400 mb-1">
                {t('adminUsers.list.selected', { count: bulkBan.count })}
              </p>
              <p className="text-xs text-fg-gray dark:text-gray-400 mb-3">
                {t('adminUsers.list.banReasonAudit')}
              </p>
              <textarea autoFocus required rows={3} maxLength={500} value={bulkBanReason}
                onChange={e => setBulkBanReason(e.target.value)}
                placeholder={t('adminUsers.list.banReasonPlaceholder')}
                className="w-full px-3 py-2.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-blue-500 resize-none" />
              <div className="flex justify-between items-center mt-4">
                <span className="text-xs text-fg-gray-muted">{bulkBanReason.length} / 500</span>
                <div className="flex gap-2">
                  <button type="button" onClick={closeBulkBan} disabled={bulkBusy}
                    className="px-4 py-2 text-sm rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-surf-gray-600 disabled:opacity-85 transition">
                    {t('adminUsers.list.cancel')}
                  </button>
                  <button type="submit" disabled={bulkBusy || !bulkBanReason.trim()}
                    className={`px-4 py-2 text-sm rounded-lg text-on-solid disabled:opacity-85 transition font-medium ${bulkBan.suspend ? 'bg-solid-red hover:bg-solid-red-hover' : 'bg-solid-green hover:bg-solid-green-hover'}`}>
                    {bulkBan.suspend ? t('adminUsers.list.suspend') : t('adminUsers.list.reactivate')}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Reset password modal ── */}
      {resetTarget && (
        <ResetPasswordModal user={resetTarget} onClose={() => setResetTarget(null)} />
      )}

      {/* ── Create user modal ── */}
      {isSuper && showCreate && (
        <CreateUserModal
          onClose={() => setShowCreate(false)}
          onCreated={(newUser) => {
            setShowCreate(false);
            // Re-fetch so the new user appears through the same guarded path.
            fetchUsers();
          }}
        />
      )}
    </div>
  );
}
