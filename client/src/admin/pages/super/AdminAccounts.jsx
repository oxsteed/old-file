import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../../hooks/useAuth';
import { UserPlus, Power, PowerOff, Activity, X, CheckCircle2, ShieldCheck } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import SessionAllowlistManager from '../../components/SessionAllowlistManager';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import useDestructiveConfirm from '../../hooks/useDestructiveConfirm';
import { adminDate, adminDateTime } from '../../lib/formatters';

// ─── Create Admin Modal ──────────────────────────────────────
function CreateAdminModal({ onCreated, onClose, promptStepUp }) {
  const { t } = useTranslation();
  const { user: me } = useAuth();
  const [form, setForm] = useState({
    email: '', first_name: '', last_name: '',
    role: 'admin', temporary_password: '',
  });
  const [saving, setSaving]   = useState(false);
  const [err, setErr]         = useState('');
  const [pendingRequest, setPendingRequest] = useState(null);

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })); }

  async function handleSubmit(e) {
    e.preventDefault();
    if (form.temporary_password.length < 12) {
      setErr(t('adminAdminAccounts.tempPasswordTooShort'));
      return;
    }
    // A2 (D-1001): creating an admin account needs fresh step-up from the
    // maker, then a second super-admin approves the filed request.
    const code = await promptStepUp('admin_account_request', '/admin/super/admin-accounts/stepup/verify');
    if (!code) return;
    setSaving(true); setErr('');
    try {
      const { data } = await adminApi.post('/admin/super/admin-accounts', form);
      setPendingRequest(data?.request ?? null);
      onCreated();
    } catch (e) {
      setErr(e?.response?.data?.error || t('adminAdminAccounts.createFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-gray-900 dark:text-white font-semibold text-lg">{t('adminAdminAccounts.modalTitle')}</h2>
          <button onClick={onClose} aria-label={t('adminAdminAccounts.closeAriaLabel')} className="text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300"><X size={18} /></button>
        </div>

        {pendingRequest ? (
          <div className="text-center py-4">
            <div className="flex justify-center mb-3"><CheckCircle2 size={40} className="text-fg-green-muted" /></div>
            <p className="text-gray-900 dark:text-white font-medium mb-1">{t('adminAdminAccounts.requestPendingTitle')}</p>
            <p className="text-fg-gray dark:text-gray-400 text-sm mb-4">{t('adminAdminAccounts.requestPendingBody')}</p>
            <p className="text-fg-yellow-muted text-xs bg-yellow-500/10 border border-line-yellow-500/65 rounded-lg px-3 py-2">
              {t('adminAdminAccounts.tempPasswordWarning')}
            </p>
            <button onClick={onClose}
              className="mt-4 w-full bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-900 dark:text-white py-2 rounded-lg text-sm">
              {t('adminAdminAccounts.closeButton')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">{t('adminAdminAccounts.fieldFirstName')}</label>
                <input value={form.first_name} onChange={e => setF('first_name', e.target.value)} required
                  className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm focus:border-line-orange-500 focus:outline-none" />
              </div>
              <div>
                <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">{t('adminAdminAccounts.fieldLastName')}</label>
                <input value={form.last_name} onChange={e => setF('last_name', e.target.value)} required
                  className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm focus:border-line-orange-500 focus:outline-none" />
              </div>
            </div>
            <div>
              <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">{t('adminAdminAccounts.fieldEmail')}</label>
              <input type="email" value={form.email} onChange={e => setF('email', e.target.value)} required
                className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm focus:border-line-orange-500 focus:outline-none" />
            </div>
            <div>
              <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">{t('adminAdminAccounts.fieldRole')}</label>
              <select value={form.role} onChange={e => setF('role', e.target.value)}
                className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm focus:border-line-orange-500 focus:outline-none">
                <option value="admin">{t('adminAdminAccounts.roleAdminOption')}</option>
                {me?.role === 'super_admin' && (
                  <option value="super_admin">{t('adminAdminAccounts.roleSuperAdminOption')}</option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">
                {t('adminAdminAccounts.fieldTempPassword')} <span className="text-fg-gray-muted">({t('adminAdminAccounts.minCharsHint')})</span>
              </label>
              <input type="password" value={form.temporary_password}
                onChange={e => setF('temporary_password', e.target.value)} required minLength={12}
                className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm focus:border-line-orange-500 focus:outline-none" />
            </div>
            {err && <p className="text-fg-red-muted text-sm">{err}</p>}
            <div className="flex gap-3 pt-1">
              <button type="submit" disabled={saving}
                className="flex-1 bg-solid-orange hover:bg-solid-orange-hover disabled:opacity-85 text-on-solid py-2 rounded-lg text-sm font-medium">
                {saving ? t('adminAdminAccounts.creatingButton') : t('adminAdminAccounts.createAccountButton')}
              </button>
              <button type="button" onClick={onClose}
                className="flex-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-900 dark:text-white py-2 rounded-lg text-sm font-medium">
                {t('adminAdminAccounts.cancelButton')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

// ─── Activity Drawer ─────────────────────────────────────────
function ActivityDrawer({ admin, onClose }) {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get(`/admin/super/admin-activity/${admin.id}`, { signal });
    return { log: data.log || [], total: data.total || 0 };
  }, [admin.id]);
  const log = data?.log || [];
  const total = data?.total || 0;

  const ACTION_COLOR = {
    bid_removed:             'text-fg-red-muted',
    review_removed:          'text-fg-red-muted',
    review_restored:         'text-fg-blue-muted',
    job_remove:              'text-fg-red-muted',
    job_cancel:              'text-fg-orange-muted',
    job_flag:                'text-fg-yellow-muted',
    user_banned:             'text-fg-red-muted',
    user_unbanned:           'text-fg-green-muted',
    user_name_changed:       'text-fg-blue-muted',
    admin_account_created:   'text-fg-purple-muted',
    admin_account_disabled:  'text-fg-red-muted',
    admin_account_enabled:   'text-fg-green-muted',
    force_logout:            'text-fg-orange-muted',
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="bg-white dark:bg-gray-900 border-l border-gray-300 dark:border-gray-700 w-full max-w-lg h-full overflow-y-auto flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-300 dark:border-gray-700 sticky top-0 bg-white dark:bg-gray-900">
          <div>
            <h2 className="text-gray-900 dark:text-white font-semibold">{admin.first_name} {admin.last_name}</h2>
            <p className="text-fg-gray dark:text-gray-400 text-xs">{t('adminAdminAccounts.loggedActionsCount', { count: total })}</p>
          </div>
          <button onClick={onClose} aria-label={t('adminAdminAccounts.closeAriaLabel')} className="text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300"><X size={18} /></button>
        </div>

        <div className="flex-1 p-5">
          {loading && <p className="text-fg-gray dark:text-gray-400 text-sm">{t('adminAdminAccounts.loadingText')}</p>}
          {!loading && error && <AdminErrorState onRetry={reload} />}
          {!loading && !error && log.length === 0 && (
            <p className="text-fg-gray-muted text-sm">{t('adminAdminAccounts.emptyActivity')}</p>
          )}
          {!error && (
          <div className="space-y-2">
            {log.map(entry => (
              <div key={entry.id} className="bg-gray-100/60 dark:bg-gray-800/60 border border-line-gray-700/80 rounded-lg px-4 py-3">
                <div className="flex items-center justify-between mb-1">
                  <span className={`text-xs font-mono font-medium ${ACTION_COLOR[entry.action] || 'text-gray-700 dark:text-gray-300'}`}>
                    {entry.action}
                  </span>
                  <span className="text-fg-gray-muted text-xs">
                    {adminDateTime(entry.created_at)}
                  </span>
                </div>
                {entry.description && (
                  <p className="text-fg-gray dark:text-gray-400 text-xs">{entry.description}</p>
                )}
                {entry.target_type && (
                  <p className="text-fg-gray text-xs mt-0.5">
                    {entry.target_type} · {String(entry.target_id).slice(0, 8)}…
                  </p>
                )}
              </div>
            ))}
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── TOTP step-up dialog ──────────────────────────────────────────────
// A2 (D-1001): filing or approving an admin-account request needs a fresh
// TOTP proof. The dialog resolves with the entered code, or null when
// cancelled. The caller verifies the code against the given endpoint and
// purpose, then runs the guarded action.
function StepUpDialog({ open, verifying, error, onSubmit, onCancel }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setCode('');
      const id = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(id);
    }
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
      <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl p-6 w-full max-w-sm shadow-2xl">
        <h2 className="text-gray-900 dark:text-white font-semibold text-lg mb-1">{t('adminAdminAccounts.stepUpTitle')}</h2>
        <p className="text-fg-gray dark:text-gray-400 text-sm mb-4">{t('adminAdminAccounts.stepUpBody')}</p>
        <form onSubmit={(e) => { e.preventDefault(); onSubmit(code); }} className="space-y-4">
          <div>
            <label className="block text-xs text-fg-gray dark:text-gray-400 mb-1">{t('adminAdminAccounts.stepUpCodeLabel')}</label>
            <input ref={inputRef} value={code} inputMode="numeric" autoComplete="one-time-code" required minLength={6} maxLength={6}
              onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm tracking-widest focus:border-line-orange-500 focus:outline-none" />
          </div>
          {error && <p className="text-fg-red-muted text-sm">{error}</p>}
          <div className="flex gap-3 pt-1">
            <button type="submit" disabled={verifying || code.length !== 6}
              className="flex-1 bg-solid-orange hover:bg-solid-orange-hover disabled:opacity-85 text-on-solid py-2 rounded-lg text-sm font-medium">
              {verifying ? t('adminAdminAccounts.loadingText') : t('adminAdminAccounts.stepUpVerifyButton')}
            </button>
            <button type="button" onClick={onCancel}
              className="flex-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-900 dark:text-white py-2 rounded-lg text-sm font-medium">
              {t('adminAdminAccounts.cancelButton')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────
export default function AdminAccounts() {
  const { t } = useTranslation();
  const { user: me }          = useAuth();
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const [showCreate, setShowCreate] = useState(false);
  const [activity, setActivity]     = useState(null);
  // B6 (D-1013): the admin whose session allow-list the super-admin is editing.
  const [allowlistAdmin, setAllowlistAdmin] = useState(null);
  const [toast, setToast]     = useState('');

  const { data: admins = [], loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/admin/super/admin-accounts', { signal });
    return data.admins || [];
  }, []);

  const isSuper = me?.role === 'super_admin';
  const { data: requestsData, loading: requestsLoading, reload: reloadRequests } = useAbortableFetch(async (signal) => {
    if (!isSuper) return { requests: [], active_super_admin_count: 0 };
    const { data } = await adminApi.get('/admin/super/admin-accounts/requests', { signal });
    return data;
  }, [isSuper]);
  const pendingRequests = (requestsData?.requests || []).filter(r => r.status === 'pending');

  // Step-up plumbing (A2): promptStepUp resolves with the verified code,
  // or null when cancelled. Makers verify against the admin-accounts
  // step-up route; approvers against the shared super step-up route.
  const stepUpResolverRef = useRef(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpVerifying, setStepUpVerifying] = useState(false);
  const [stepUpError, setStepUpError] = useState('');
  const [stepUpConfig, setStepUpConfig] = useState({ purpose: 'admin_account_request', verifyUrl: '/admin/super/admin-accounts/stepup/verify' });

  const promptStepUp = (purpose, verifyUrl) => new Promise((resolve) => {
    stepUpResolverRef.current = resolve;
    setStepUpError('');
    setStepUpConfig({ purpose, verifyUrl });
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
      await adminApi.post(stepUpConfig.verifyUrl, { code, purpose: stepUpConfig.purpose });
      closeStepUp(code);
    } catch (err) {
      setStepUpError(err?.response?.data?.error || t('adminAdminAccounts.stepUpFailed'));
    } finally { setStepUpVerifying(false); }
  };

  function showToast(msg) { setToast(msg); setTimeout(() => setToast(''), 3500); }

  async function approveRequest(request) {
    const code = await promptStepUp('admin_account_approve', '/admin/super/stepup/verify');
    if (!code) return;
    try {
      await adminApi.post(`/admin/super/admin-accounts/requests/${request.id}/approve`, {});
      showToast(t('adminAdminAccounts.requestApprovedToast'));
      reloadRequests(); reload();
    } catch (e) {
      showToast(e?.response?.data?.error || t('adminAdminAccounts.requestActionFailed'));
    }
  }

  async function rejectRequest(request) {
    const reason = window.prompt(t('adminAdminAccounts.rejectReasonPrompt'));
    if (reason === null) return;
    if (!reason.trim()) { showToast(t('adminAdminAccounts.rejectReasonRequired')); return; }
    try {
      await adminApi.post(`/admin/super/admin-accounts/requests/${request.id}/reject`, { reason: reason.trim() });
      showToast(t('adminAdminAccounts.requestRejectedToast'));
      reloadRequests();
    } catch (e) {
      showToast(e?.response?.data?.error || t('adminAdminAccounts.requestActionFailed'));
    }
  }

  async function cancelRequest(request) {
    try {
      await adminApi.post(`/admin/super/admin-accounts/requests/${request.id}/cancel`, {});
      showToast(t('adminAdminAccounts.requestCancelledToast'));
      reloadRequests();
    } catch (e) {
      showToast(e?.response?.data?.error || t('adminAdminAccounts.requestActionFailed'));
    }
  }

  async function toggleStatus(admin) {
    // A2 (D-1001): enabling needs fresh step-up plus a second super-admin
    // approval, so it files an enable request instead of toggling.
    if (!admin.is_active) {
      const code = await promptStepUp('admin_account_request', '/admin/super/admin-accounts/stepup/verify');
      if (!code) return;
      try {
        await adminApi.post(`/admin/super/admin-accounts/${admin.id}/enable`, {});
        showToast(t('adminAdminAccounts.enableRequestFiled'));
        reloadRequests();
      } catch (e) {
        showToast(e?.response?.data?.error || t('adminAdminAccounts.updateStatusFailed'));
      }
      return;
    }
    const reason = window.prompt(t('adminAdminAccounts.disableReasonPrompt', { email: admin.email }));
    if (reason === null) return; // cancelled
    // Dec 1 audit batch (D-1113): disabling a super-admin needs a second
    // super-admin approval, so it files a disable request instead of
    // toggling. Disabling a plain admin stays direct below (B6, D-1013:
    // fresh step-up with purpose 'admin_account_change').
    if (admin.role === 'super_admin') {
      const code = await promptStepUp('admin_account_request', '/admin/super/admin-accounts/stepup/verify');
      if (!code) return;
      try {
        await adminApi.post(`/admin/super/admin-accounts/${admin.id}/disable`, { reason: reason || undefined });
        showToast(t('adminAdminAccounts.disableRequestFiled'));
        reloadRequests();
      } catch (e) {
        showToast(e?.response?.data?.error || t('adminAdminAccounts.updateStatusFailed'));
      }
      return;
    }
    const code = await promptStepUp('admin_account_change', '/admin/super/admin-accounts/stepup/verify');
    if (!code) return;
    try {
      await adminApi.put(`/admin/super/admin-accounts/${admin.id}/status`, { reason: reason || undefined });
      const actionLabel = admin.is_active
        ? t('adminAdminAccounts.disabledLabel')
        : t('adminAdminAccounts.enabledLabel');
      showToast(t('adminAdminAccounts.accountToggled', { action: actionLabel }));
      reload();
    } catch (e) {
      showToast(e?.response?.data?.error || t('adminAdminAccounts.updateStatusFailed'));
    }
  }

  async function forceLogout(admin) {
    // E12: destructive action goes through the shared confirm dialog.
    const ok = await confirmDestructive({
      description: t('adminAdminAccounts.forceLogoutConfirm', { email: admin.email }),
      confirmLabel: t('adminAdminAccounts.forceLogoutButton'),
    });
    if (!ok) return;
    try {
      await adminApi.post(`/admin/super/force-logout/${admin.id}`, { reason: t('adminAdminAccounts.forceLogoutReason', { defaultValue: 'Force logout by super admin' }) });
      showToast(t('admin.sessionsInvalidated'));
    } catch {
      showToast(t('admin.forceLogoutFailed'));
    }
  }

  return (
    <div className="p-6">
      {confirmDialog}
      {toast && (
        <div className="fixed top-6 right-6 z-50 bg-solid-green text-on-solid px-4 py-2 rounded-lg shadow-lg text-sm">
          {toast}
        </div>
      )}

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('adminAdminAccounts.title')}</h1>
          <p className="text-fg-gray dark:text-gray-400 text-sm mt-1">{t('adminAdminAccounts.subtitle')}</p>
        </div>
        <button onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid px-4 py-2 rounded-lg text-sm font-medium">
          <UserPlus size={16} /> {t('adminAdminAccounts.newAdminButton')}
        </button>
      </div>

      <div className="bg-gray-100/50 dark:bg-gray-800/50 border border-gray-300 dark:border-gray-700 rounded-xl overflow-x-auto">
        {!loading && error && (
          <div className="p-4"><AdminErrorState onRetry={reload} /></div>
        )}
        {!error && (
        <table className="w-full text-sm min-w-[760px]">
          <thead>
            <tr className="border-b border-gray-300 dark:border-gray-700">
              <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminAdminAccounts.tableAdmin')}</th>
              <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminAdminAccounts.tableRole')}</th>
              <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminAdminAccounts.tableStatus')}</th>
              <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminAdminAccounts.tableActionsLogged')}</th>
              <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminAdminAccounts.tableLastAction')}</th>
              <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminAdminAccounts.tableControls')}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('adminAdminAccounts.loadingText')}</td></tr>
            ) : admins.length === 0 ? (
              <tr><td colSpan={6} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('adminAdminAccounts.emptyState')}</td></tr>
            ) : admins.map(admin => {
              const isMe = admin.id === me?.id;
              return (
                <tr key={admin.id} className="border-b border-line-gray-700/80 hover:bg-gray-200/20 dark:hover:bg-gray-700/20">
                  <td className="px-4 py-3">
                    <p className="text-gray-900 dark:text-white font-medium">
                      <Link to={`/admin/users/${admin.id}`} className="hover:underline">
                        {admin.first_name} {admin.last_name}
                      </Link>
                      {isMe && <span className="ml-2 text-xs text-fg-orange-muted">{t('adminAdminAccounts.youLabel')}</span>}
                    </p>
                    <p className="text-fg-gray-muted text-xs">{admin.email}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      admin.role === 'super_admin'
                        ? 'bg-purple-500/20 text-fg-purple-muted'
                        : 'bg-blue-500/20 text-fg-blue-muted'
                    }`}>
                      {admin.role === 'super_admin' ? t('adminAdminAccounts.roleSuperAdmin') : t('adminAdminAccounts.roleAdmin')}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${
                      admin.is_active ? 'bg-green-500/20 text-fg-green-muted' : 'bg-red-500/20 text-fg-red-muted'
                    }`}>
                      {admin.is_active ? t('adminAdminAccounts.statusActive') : t('adminAdminAccounts.statusDisabled')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{admin.action_count || 0}</td>
                  <td className="px-4 py-3 text-fg-gray dark:text-gray-400 text-xs">
                    {admin.last_action_at ? adminDate(admin.last_action_at) : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <button onClick={() => setActivity(admin)}
                        className="flex items-center gap-1 text-fg-blue-muted hover:text-fg-blue text-xs font-medium">
                        <Activity size={13} /> {t('adminAdminAccounts.activityButton')}
                      </button>
                      <span className="text-gray-700">|</span>
                      <button onClick={() => setAllowlistAdmin(admin)}
                        className="flex items-center gap-1 text-fg-teal-muted hover:text-fg-teal text-xs font-medium">
                        <ShieldCheck size={13} /> {t('adminAdminAccounts.allowlistButton')}
                      </button>
                      {!isMe && (
                        <>
                          <span className="text-gray-700">|</span>
                          <button onClick={() => toggleStatus(admin)}
                            className={`flex items-center gap-1 text-xs font-medium ${
                              admin.is_active
                                ? 'text-fg-red-muted hover:text-fg-red'
                                : 'text-fg-green-muted hover:text-fg-green'
                            }`}>
                            {admin.is_active
                              ? <><PowerOff size={13} /> {t('adminAdminAccounts.disableButton')}</>
                              : <><Power size={13} /> {t('adminAdminAccounts.enableButton')}</>
                            }
                          </button>
                          {admin.is_active && (
                            <>
                              <span className="text-gray-700">|</span>
                              <button onClick={() => forceLogout(admin)}
                                className="text-fg-yellow-muted hover:text-fg-yellow text-xs font-medium">
                                {t('adminAdminAccounts.forceLogoutButton')}
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        )}
      </div>

      {isSuper && (
        <div className="mt-6 bg-gray-100/50 dark:bg-gray-800/50 border border-gray-300 dark:border-gray-700 rounded-xl p-5">
          <h2 className="text-gray-900 dark:text-white font-semibold">{t('adminAdminAccounts.pendingRequestsTitle')}</h2>
          {requestsData?.active_super_admin_count === 1 && (
            <p className="text-fg-yellow-muted text-xs mt-1">{t('adminAdminAccounts.loneSuperAdminHint')}</p>
          )}
          {requestsLoading ? (
            <p className="text-fg-gray dark:text-gray-400 text-sm mt-3">{t('adminAdminAccounts.loadingText')}</p>
          ) : pendingRequests.length === 0 ? (
            <p className="text-fg-gray dark:text-gray-400 text-sm mt-3">{t('adminAdminAccounts.pendingRequestsEmpty')}</p>
          ) : (
            <div className="space-y-2 mt-3">
              {pendingRequests.map(request => (
                <div key={request.id} className="bg-gray-100/60 dark:bg-gray-800/60 border border-line-gray-700/80 rounded-lg px-4 py-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <p className="text-gray-900 dark:text-white text-sm font-medium">
                        {t(`adminAdminAccounts.requestAction_${request.action_type}`)}: {request.payload?.email || request.payload?.user_id}
                      </p>
                      <p className="text-fg-gray dark:text-gray-400 text-xs mt-0.5">
                        {t('adminAdminAccounts.requestedByLabel', { email: request.requested_by_email })} · {adminDateTime(request.requested_at)} · {t('adminAdminAccounts.expiresLabel', { date: adminDate(request.expires_at) })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {(request.requested_by !== me?.id || requestsData?.active_super_admin_count === 1) && (
                        <button onClick={() => approveRequest(request)}
                          className="text-fg-green-muted hover:text-fg-green text-xs font-medium">
                          {t('adminAdminAccounts.approveButton')}
                        </button>
                      )}
                      {request.requested_by !== me?.id && (
                        <button onClick={() => rejectRequest(request)}
                          className="text-fg-red-muted hover:text-fg-red text-xs font-medium">
                          {t('adminAdminAccounts.rejectButton')}
                        </button>
                      )}
                      {request.requested_by === me?.id && (
                        <button onClick={() => cancelRequest(request)}
                          className="text-fg-gray dark:text-gray-400 hover:text-fg-gray text-xs font-medium">
                          {t('adminAdminAccounts.cancelButton')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showCreate && (
        <CreateAdminModal
          onCreated={() => { reload(); reloadRequests(); }}
          onClose={() => setShowCreate(false)}
          promptStepUp={promptStepUp}
        />
      )}

      <StepUpDialog
        open={stepUpOpen}
        verifying={stepUpVerifying}
        error={stepUpError}
        onSubmit={submitStepUpCode}
        onCancel={() => closeStepUp(null)}
      />

      {activity && (
        <ActivityDrawer admin={activity} onClose={() => setActivity(null)} />
      )}
      {allowlistAdmin && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
          <div className="bg-white dark:bg-gray-900 border-l border-gray-300 dark:border-gray-700 w-full max-w-lg h-full overflow-y-auto flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-300 dark:border-gray-700 sticky top-0 bg-white dark:bg-gray-900">
              <div>
                <h2 className="text-gray-900 dark:text-white font-semibold">{t('adminAdminAccounts.allowlistTitle', { name: `${allowlistAdmin.first_name} ${allowlistAdmin.last_name}` })}</h2>
                <p className="text-fg-gray dark:text-gray-400 text-xs">{allowlistAdmin.email}</p>
              </div>
              <button onClick={() => setAllowlistAdmin(null)} aria-label={t('adminAdminAccounts.closeAriaLabel')} className="text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300"><X size={18} /></button>
            </div>
            <div className="flex-1 p-5">
              <SessionAllowlistManager targetId={allowlistAdmin.id} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
