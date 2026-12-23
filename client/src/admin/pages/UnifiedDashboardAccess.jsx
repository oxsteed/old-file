// Unified dashboard: Access group (control-state slice 5, D-1263).
//
// The control-state surface from the approved control mockup, now a group
// inside the unified dashboard instead of a separate dashboard. It consumes
// the slice 1-4 APIs (invite requests + two-admin sign-off (slice 3), the
// minimal Didit summary (slice 2), invites (slice 1), feature tiers and
// legal-clearance holds (slice 4)) plus, since G-4 (D-1340), the pending
// staff/device signup provisioning queue. No new endpoint, no new data
// source: the provisioning list is the existing admin queue endpoint.
//
// Minimal visibility (D-1230/D-1239): the Didit card shows verdict, name
// match, document type, verified date + freshness, warnings and the
// duplicate flag only. Document numbers, national IDs, addresses and
// document images are never shown here, and never fetched: the summary
// endpoint does not return them.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import ConfirmDialog from '../lib/ConfirmDialog';
import {
  approveAccessChange,
  approveInviteRequest,
  approveLegalHoldClear,
  createFeatureInvites,
  denyInviteRequest,
  fetchAccessAudit,
  fetchAccessFeatures,
  fetchFeatureInvites,
  fetchIdentitySummary,
  fetchInviteRequests,
  proposeLegalHoldClear,
  rejectAccessChange,
  rejectLegalHoldClear,
  revokeFeatureInvite,
  setAccessLevel,
  setLegalHold,
} from '../../api/accessControl';
import { heldFeatures } from '../lib/unifiedDashboardModel';
import { adminListProvisioningRequests } from '../../api/signupProvisioning';

const K = 'unifiedDashboard.access';

const LEVEL_ORDER = ['off', 'invite_only', 'pro', 'public'];

function levelPill(level) {
  return level === 'public'
    ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
    : level === 'pro'
      ? 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300'
      : level === 'invite_only'
        ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300'
        : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300';
}

function formatDate(value, language) {
  if (!value) return null;
  try {
    return new Date(value).toLocaleDateString(language || 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return String(value); }
}

function approvalCount(r) {
  return (r.first_approved_by ? 1 : 0) + (r.second_approved_by ? 1 : 0);
}

// Slice 2 summary cache, same pattern as AccessControl.jsx: one fetch per
// user per page lifetime, so a long queue does not refetch on every reload.
const identityCache = new Map();
function useIdentitySummary(userId) {
  const [summary, setSummary] = useState(() => (userId ? identityCache.get(userId) : undefined) || null);
  useEffect(() => {
    if (!userId || identityCache.has(userId)) return;
    let live = true;
    fetchIdentitySummary(userId).then((d) => {
      identityCache.set(userId, d?.didit || null);
      if (live) setSummary(d?.didit || null);
    }).catch(() => { identityCache.set(userId, null); });
    return () => { live = false; };
  }, [userId]);
  return summary;
}

function warningsText(didit, t) {
  if (!didit || didit.warnings === 'not_available' || didit.warnings === undefined) return t(`${K}.didit.warningsUnavailable`);
  if (Array.isArray(didit.warnings)) {
    return didit.warnings.length
      ? didit.warnings.map((w) => w.description || w.code).join('; ')
      : t(`${K}.didit.warningsNone`);
  }
  return t(`${K}.didit.warningsUnavailable`);
}

function DiditCard({ userId, t, language }) {
  const didit = useIdentitySummary(userId);
  if (didit === undefined) {
    return <p className="mt-2 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.didit.loading`)}</p>;
  }
  const verified = didit?.status === 'verified';
  const fresh = verified && didit.freshness === 'fresh';
  return (
    <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs dark:border-gray-700 dark:bg-white/[0.03]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-gray-900 dark:text-white">{t(`${K}.didit.title`)}</span>
        <span className={`rounded-full px-2 py-0.5 font-semibold ${fresh ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300' : verified ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'}`}>
          {verified ? (fresh ? t(`${K}.didit.verified`) : t(`${K}.didit.stale`)) : t(`${K}.didit.notVerified`)}
        </span>
      </div>
      <dl className="mt-2 space-y-1">
        <div className="flex justify-between gap-2"><dt className="text-fg-gray-muted dark:text-gray-400">{t(`${K}.didit.nameMatches`)}</dt><dd className="font-semibold text-gray-900 dark:text-white">{didit?.nameMatchesAccount === true ? t('common.yes') : didit?.nameMatchesAccount === false ? t('common.no') : t(`${K}.didit.notAvailable`)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-fg-gray-muted dark:text-gray-400">{t(`${K}.didit.documentType`)}</dt><dd className="font-semibold text-gray-900 dark:text-white">{didit?.documentType && didit.documentType !== 'not_available' ? didit.documentType : t(`${K}.didit.notAvailable`)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-fg-gray-muted dark:text-gray-400">{t(`${K}.didit.verifiedAt`)}</dt><dd className="font-semibold text-gray-900 dark:text-white">{didit?.verifiedAt ? formatDate(didit.verifiedAt, language) : t(`${K}.didit.notAvailable`)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-fg-gray-muted dark:text-gray-400">{t(`${K}.didit.warnings`)}</dt><dd className="text-right font-semibold text-gray-900 dark:text-white">{warningsText(didit, t)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-fg-gray-muted dark:text-gray-400">{t(`${K}.didit.duplicate`)}</dt><dd className="font-semibold text-gray-900 dark:text-white">{didit?.duplicate === true ? t(`${K}.didit.duplicateYes`) : didit?.duplicate === false ? t(`${K}.didit.duplicateNo`) : t(`${K}.didit.notAvailable`)}</dd></div>
      </dl>
      <p className="mt-2 text-[11px] text-fg-gray-muted dark:text-gray-400">{t(`${K}.didit.minimalVisibility`)}</p>
    </div>
  );
}

// Slice 5 carried note (D-1275): a granted-but-unverified user who calls
// the invite-request flow gets a pending request row instead of granted
// (fail-closed by design). The row offers re-verification, not another
// invite: the user must complete Didit again, and the admin reviews them
// on the user detail page. Approving such a row still runs the slice-3
// flow (the slice-2 gate holds activation at awaiting_identity), so the
// server stays authoritative; the callout only changes what the admin is
// pointed at first.
function InviteRequestRow({ r, t, language, currentAdminId, onDone, featureName }) {
  const didit = useIdentitySummary(r.user_id);
  const count = approvalCount(r);
  const alreadyApproved = Boolean(currentAdminId
    && (r.first_approved_by === currentAdminId || r.second_approved_by === currentAdminId));
  const ownRequest = Boolean(currentAdminId && r.user_id === currentAdminId);
  const approveDisabled = alreadyApproved || ownRequest;
  const [busy, setBusy] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [toast, setToast] = useState(null);
  const identityOk = didit?.status === 'verified' && didit?.freshness === 'fresh';
  const needsReverify = Boolean(r.has_active_grant) && !identityOk && didit !== undefined;
  const blockedText = r.status === 'awaiting_identity'
    ? `${t(`${K}.queue.identityBlocked`)}: ${r.identity_block_reason === 'identity_verification_stale'
      ? t('accessControl.identity.verificationStale') : t('accessControl.identity.verificationRequired')}`
    : null;

  const run = async (action, okText) => {
    setBusy(true);
    try {
      const res = await action();
      setToast({ tone: 'ok', text: typeof okText === 'function' ? okText(res) : okText });
      onDone?.();
    } catch (err) {
      setToast({ tone: 'error', text: err?.response?.data?.error || t(`${K}.queue.errorGeneric`) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-gray-200 px-4 py-4 first:border-t-0 dark:border-gray-800">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[12rem] flex-1">
          <p className="font-semibold text-gray-900 dark:text-white">{r.name || r.email}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">
            {featureName(r.feature_key)} · {formatDate(r.created_at, language)}
            {r.note ? ` · “${r.note}”` : ''}
          </p>
          <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">
            {r.invite_status ? t(`${K}.queue.inviteStatus.${r.invite_status}`, { defaultValue: r.invite_status }) : t(`${K}.queue.noInvite`)}
          </p>
          <p className="mt-1 text-xs font-semibold text-gray-900 dark:text-white">
            {t(`${K}.queue.approvals`, { count })}
            {' · '}
            {r.first_approved_by
              ? t(`${K}.queue.firstApprovalBy`, { name: r.first_approved_by_name || r.first_approved_by, date: formatDate(r.first_approved_at, language) })
              : t(`${K}.queue.awaitingFirst`)}
            {' · '}
            {r.second_approved_by
              ? t(`${K}.queue.secondApprovalBy`, { name: r.second_approved_by_name || r.second_approved_by, date: formatDate(r.second_approved_at, language) })
              : t(`${K}.queue.awaitingSecond`)}
          </p>
          {blockedText ? <p className="mt-1 text-xs font-semibold text-orange-700 dark:text-orange-300">{blockedText}</p> : null}
          {needsReverify ? (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
              {t(`${K}.queue.reverifyCallout`)}{' '}
              <Link to={`/admin/users/${r.user_id}`} className="font-semibold text-orange-700 underline dark:text-orange-300">
                {t(`${K}.queue.reverifyLink`)}
              </Link>
            </p>
          ) : null}
          <DiditCard userId={r.user_id} t={t} language={language} />
        </div>
        <div className="flex flex-col items-end gap-2">
          <button
            type="button"
            className="rounded-lg bg-solid-orange px-3 py-1.5 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"
            disabled={approveDisabled || busy}
            title={alreadyApproved ? t(`${K}.queue.alreadyApproved`) : ownRequest ? t(`${K}.queue.ownRequest`) : undefined}
            onClick={() => run(
              () => approveInviteRequest(r.id),
              (res) => (res?.status === 'pending_second_approval'
                ? t(`${K}.toast.requestFirstApproved`)
                : res?.status === 'awaiting_identity' ? t(`${K}.toast.requestIdentityBlocked`) : t(`${K}.toast.requestApproved`)),
            )}
          >
            {r.status === 'awaiting_identity' ? t(`${K}.queue.retryActivation`) : t(`${K}.queue.approve`)}
          </button>
          <button
            type="button"
            className="rounded-lg border border-line-red-200 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-900/20"
            disabled={busy}
            onClick={() => setConfirm({ kind: 'deny', title: t(`${K}.queue.denyTitle`), message: t(`${K}.queue.denyBody`), cta: t(`${K}.queue.deny`) })}
          >
            {t(`${K}.queue.deny`)}
          </button>
        </div>
      </div>
      {toast ? <p className={`mt-2 text-xs ${toast.tone === 'error' ? 'text-red-700 dark:text-red-300' : 'text-green-700 dark:text-green-300'}`}>{toast.text}</p> : null}
      {confirm?.kind === 'deny' ? (
        <ConfirmDialog
          open
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.cta}
          danger
          requireReason
          onConfirm={(reason) => run(() => denyInviteRequest(r.id, reason), t(`${K}.toast.requestDenied`))}
          onClose={() => setConfirm(null)}
        />
      ) : null}
    </div>
  );
}

export default function UnifiedDashboardAccess({ features, requests, onReload }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [invites, setInvites] = useState(null);
  const [audit, setAudit] = useState(null);
  // G-4 (D-1340): pending staff/device signup provisioning requests.
  const [provisioning, setProvisioning] = useState(null);
  const [email, setEmail] = useState('');
  const [inviteFeature, setInviteFeature] = useState('');
  const [inviteDays, setInviteDays] = useState(14);
  const [confirm, setConfirm] = useState(null);
  const [toast, setToast] = useState(null);
  const language = i18n.language;

  const loadInvites = useCallback(() => {
    fetchFeatureInvites({ status: 'sent' }).then((d) => setInvites(d.invites || [])).catch(() => setInvites([]));
  }, []);
  const loadAudit = useCallback(() => {
    fetchAccessAudit({ limit: 25 }).then((d) => setAudit(d.entries || [])).catch(() => setAudit([]));
  }, []);
  const loadProvisioning = useCallback(() => {
    adminListProvisioningRequests({ status: 'pending' }).then((d) => setProvisioning(d.requests || [])).catch(() => setProvisioning([]));
  }, []);
  useEffect(() => { loadInvites(); }, [loadInvites]);
  useEffect(() => { loadAudit(); }, [loadAudit]);
  useEffect(() => { loadProvisioning(); }, [loadProvisioning]);

  const featureName = useCallback((key) => t(`accessControl.features.${key}`, { defaultValue: key }), [t]);
  const held = useMemo(() => heldFeatures(features), [features]);
  const summary = useMemo(() => {
    const counts = { public: 0, pro: 0, invite_only: 0, off: 0 };
    for (const f of features || []) counts[f.effectiveLevel || f.level] = (counts[f.effectiveLevel || f.level] || 0) + 1;
    return counts;
  }, [features]);

  const run = async (action, okText) => {
    try {
      const res = await action();
      setToast({ tone: 'ok', text: typeof okText === 'function' ? okText(res) : okText });
      onReload?.();
      loadInvites();
      loadAudit();
      return res;
    } catch (err) {
      setToast({ tone: 'error', text: err?.response?.data?.error || t(`${K}.errorGeneric`) });
      return null;
    }
  };

  const inviteable = (features || []).filter((f) => (f.effectiveLevel || f.level) === 'invite_only' || (f.effectiveLevel || f.level) === 'pro');
  const inviteFeatureKey = inviteFeature || inviteable[0]?.key || '';

  const sendInvite = async () => {
    const address = email.trim();
    if (!address.includes('@') || !inviteFeatureKey) {
      setToast({ tone: 'error', text: t(`${K}.invites.invalidEmail`) });
      return;
    }
    const res = await run(
      () => createFeatureInvites(inviteFeatureKey, { emails: [address], expiresInDays: inviteDays }),
      t(`${K}.toast.inviteSent`),
    );
    if (res) setEmail('');
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.stats.pendingApprovals`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{requests?.length ?? '—'}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.stats.pendingInvites`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{invites === null ? '—' : invites.length}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.stats.featuresByTier`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{summary.invite_only} / {summary.pro} / {summary.public}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.stats.tierNote`, { inviteOnly: summary.invite_only, pro: summary.pro, public: summary.public, off: summary.off })}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400">{t(`${K}.stats.legalHolds`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{held.length}</p>
          <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.stats.legalHoldsNote`)}</p>
        </div>
      </div>

      {toast ? <p className={`rounded-lg px-3 py-2 text-sm ${toast.tone === 'error' ? 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300' : 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-300'}`}>{toast.text}</p> : null}

      {/* Legal-clearance visibility (D-1232/D-1270): full held list here,
          summary on Home. A held feature shows its hold reason wherever
          its tier is shown, including the tier table below. */}
      <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-legal-hold-title">
        <h2 id="ud-legal-hold-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.legalHold.title`)}</h2>
        <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.legalHold.hint`)}</p>
        {held.length === 0 ? (
          <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.legalHold.none`)}</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {held.map((f) => (
              <li key={f.key} className="rounded-lg border border-line-orange-200 bg-orange-50 p-3 dark:border-orange-900 dark:bg-orange-900/10">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-gray-900 dark:text-white">{featureName(f.key)}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${levelPill(f.effectiveLevel || f.level)}`}>{f.effectiveLevel || f.level}</span>
                  <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:text-orange-300">{t('accessControl.admin.legalHold.chip')}</span>
                </div>
                <p className="mt-1 text-xs text-gray-700 dark:text-gray-300">{t(`${K}.legalHold.reason`, { reason: f.legalHold.reason || '' })}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {f.pendingLegalHoldClear ? (
                    <>
                      <span className="text-xs font-semibold text-gray-900 dark:text-white">{t(`${K}.legalHold.pendingClear`, { count: 1, total: 2 })}</span>
                      <button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold dark:border-gray-700" onClick={() => run(() => approveLegalHoldClear(f.pendingLegalHoldClear.id), t(`${K}.toast.legalHoldCleared`))}>{t(`${K}.legalHold.approve`)}</button>
                      <button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold dark:border-gray-700" onClick={() => setConfirm({ kind: 'rejectClear', id: f.pendingLegalHoldClear.id, title: t(`${K}.legalHold.clearTitle`), message: t(`${K}.legalHold.clearBody`), cta: t(`${K}.legalHold.reject`) })}>{t(`${K}.legalHold.reject`)}</button>
                    </>
                  ) : (
                    <button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold dark:border-gray-700" onClick={() => setConfirm({ kind: 'proposeClear', key: f.key, title: t(`${K}.legalHold.clearTitle`, { name: featureName(f.key) }), message: t(`${K}.legalHold.clearBody`), cta: t(`${K}.legalHold.requestClear`) })}>{t(`${K}.legalHold.requestClear`)}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-queue-title">
        <div className="p-4 pb-0">
          <h2 id="ud-queue-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.queue.title`)}</h2>
          <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.queue.hint`)}</p>
        </div>
        {requests === null ? <p className="p-4 text-sm text-fg-gray-muted dark:text-gray-400">{t('common.loading')}</p> : null}
        {requests && !requests.length ? <p className="p-4 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.queue.none`)}</p> : null}
        {(requests || []).map((r) => (
          <InviteRequestRow key={r.id} r={r} t={t} language={language} currentAdminId={user?.id} onDone={onReload} featureName={featureName} />
        ))}
      </section>

      {/* G-4 (D-1340): staff and device signup intents surface here as
          pending provisioning requests. Read-only list; the decision
          (claim, approve, deny) happens on the access requests page,
          which owns the provisioning review flow. */}
      <section className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-provisioning-title">
        <div className="p-4 pb-0">
          <h2 id="ud-provisioning-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.provisioning.title`)}</h2>
          <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.provisioning.hint`)}</p>
        </div>
        {provisioning === null ? <p className="p-4 text-sm text-fg-gray-muted dark:text-gray-400">{t('common.loading')}</p> : null}
        {provisioning && !provisioning.length ? <p className="p-4 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.provisioning.none`)}</p> : null}
        {(provisioning || []).map((p) => (
          <div key={p.id} className="border-t border-gray-200 px-4 py-3 first:border-t-0 dark:border-gray-800">
            <p className="font-semibold text-gray-900 dark:text-white">{p.applicantName || p.applicantEmail || p.id}</p>
            <p className="text-xs text-fg-gray-muted dark:text-gray-400">
              {p.kind} · {p.intent || p.status} · {formatDate(p.createdAt, language)}
            </p>
          </div>
        ))}
        {(provisioning || []).length ? (
          <div className="border-t border-gray-200 p-4 dark:border-gray-800">
            <Link to="/admin/access-requests" className="text-sm font-semibold text-orange-700 underline dark:text-orange-300">{t(`${K}.provisioning.review`)}</Link>
          </div>
        ) : null}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-invites-title">
          <h2 id="ud-invites-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.invites.title`)}</h2>
          <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.invites.hint`)}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="ud-invite-email">{t(`${K}.invites.email`)}</label>
            <input id="ud-invite-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@example.com" className="min-w-[11rem] flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
            <label className="sr-only" htmlFor="ud-invite-feature">{t(`${K}.invites.feature`)}</label>
            <select id="ud-invite-feature" value={inviteFeatureKey} onChange={(e) => setInviteFeature(e.target.value)} className="rounded-lg border border-gray-300 px-2 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">
              {inviteable.map((f) => <option key={f.key} value={f.key}>{featureName(f.key)}</option>)}
            </select>
            <label className="sr-only" htmlFor="ud-invite-expiry">{t(`${K}.invites.expiry`)}</label>
            <select id="ud-invite-expiry" value={inviteDays} onChange={(e) => setInviteDays(Number(e.target.value))} className="rounded-lg border border-gray-300 px-2 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">
              {[7, 14, 30].map((d) => <option key={d} value={d}>{t(`${K}.invites.days`, { count: d })}</option>)}
            </select>
            <button type="button" className="rounded-lg bg-solid-orange px-3 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover" onClick={sendInvite}>{t(`${K}.invites.send`)}</button>
          </div>
          {invites === null ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t('common.loading')}</p> : null}
          {invites && !invites.length ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.invites.none`)}</p> : null}
          {(invites || []).length ? (
            <table className="mt-3 w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-fg-gray-muted dark:text-gray-400"><th className="py-1 pr-2">{t(`${K}.invites.email`)}</th><th className="py-1 pr-2">{t(`${K}.invites.feature`)}</th><th className="py-1 pr-2">{t(`${K}.invites.expires`)}</th><th className="py-1" /></tr></thead>
              <tbody>
                {(invites || []).map((inv) => (
                  <tr key={inv.id} className="border-t border-gray-200 dark:border-gray-800">
                    <td className="py-2 pr-2 text-gray-900 dark:text-white">{inv.email}</td>
                    <td className="py-2 pr-2 text-gray-700 dark:text-gray-300">{featureName(inv.feature_key)}</td>
                    <td className="py-2 pr-2 text-gray-700 dark:text-gray-300">{inv.status === 'expiring_soon' ? t(`${K}.invites.expiringSoon`, { date: formatDate(inv.expires_at, language) }) : formatDate(inv.expires_at, language)}</td>
                    <td className="py-2 text-right"><button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold dark:border-gray-700" onClick={() => setConfirm({ kind: 'revokeInvite', id: inv.id, title: t(`${K}.invites.revokeTitle`), message: t(`${K}.invites.revokeBody`), cta: t(`${K}.invites.revoke`) })}>{t(`${K}.invites.revoke`)}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <p className="mt-2 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.invites.revokeNote`)}</p>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-tiers-title">
          <h2 id="ud-tiers-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.tiers.title`)}</h2>
          <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.tiers.hint`)}</p>
          <table className="mt-3 w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-fg-gray-muted dark:text-gray-400"><th className="py-1 pr-2">{t(`${K}.tiers.feature`)}</th><th className="py-1 pr-2">{t(`${K}.tiers.tier`)}</th><th className="py-1">{t(`${K}.tiers.change`)}</th></tr></thead>
            <tbody>
              {(features || []).map((f) => {
                const level = f.effectiveLevel || f.level;
                const idx = LEVEL_ORDER.indexOf(level);
                const up = idx >= 0 && idx < LEVEL_ORDER.length - 1 ? LEVEL_ORDER[idx + 1] : null;
                const down = idx > 0 ? LEVEL_ORDER[idx - 1] : null;
                const heldNow = f.legalHold?.held;
                const upBlocked = up && heldNow && LEVEL_ORDER.indexOf(up) > LEVEL_ORDER.indexOf(level);
                return (
                  <tr key={f.key} className="border-t border-gray-200 align-top dark:border-gray-800">
                    <td className="py-2 pr-2">
                      <span className="font-semibold text-gray-900 dark:text-white">{featureName(f.key)}</span>
                      <span className="block text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.tiers.pendingRequests`, { count: f.counts?.pendingRequests || 0 })}</span>
                      {heldNow ? <span className="mt-1 block text-xs font-semibold text-orange-700 dark:text-orange-300">{t(`${K}.legalHold.reason`, { reason: f.legalHold.reason || '' })}</span> : null}
                    </td>
                    <td className="py-2 pr-2"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${levelPill(level)}`}>{level}</span></td>
                    <td className="py-2">
                      {f.pendingChange ? (
                        <span className="block text-xs">
                          <span className="font-semibold text-gray-900 dark:text-white">{t(`${K}.tiers.pendingChange`, { count: f.pendingChange.approvals || 1, total: 2 })}</span>
                          <span className="block text-fg-gray-muted dark:text-gray-400">{t(`${K}.tiers.pendingChangeDetail`, { from: f.pendingChange.fromLevel, to: f.pendingChange.toLevel })}</span>
                          <span className="mt-1 flex gap-2">
                            <button type="button" className="rounded-lg bg-solid-orange px-2 py-1 text-xs font-semibold text-on-solid" onClick={() => run(() => approveAccessChange(f.pendingChange.id), t(`${K}.toast.tierApproved`))}>{t(`${K}.tiers.approve`)}</button>
                            <button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold dark:border-gray-700" onClick={() => setConfirm({ kind: 'rejectChange', id: f.pendingChange.id, title: t(`${K}.tiers.rejectTitle`), message: t(`${K}.tiers.rejectBody`), cta: t(`${K}.tiers.reject`) })}>{t(`${K}.tiers.reject`)}</button>
                          </span>
                        </span>
                      ) : (
                        <span className="flex flex-wrap gap-2">
                          {up ? <button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold disabled:opacity-85 dark:border-gray-700" disabled={upBlocked} title={upBlocked ? t(`${K}.tiers.heldBlocksGraduation`) : undefined} onClick={() => setConfirm({ kind: 'level', key: f.key, level: up, title: t(`${K}.tiers.proposeTitle`, { name: featureName(f.key) }), message: t(`${K}.tiers.proposeBody`, { from: level, to: up }), cta: t(`${K}.tiers.propose`) })}>{t(`${K}.tiers.graduateTo`, { level: up })}</button> : null}
                          {down ? <button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold dark:border-gray-700" onClick={() => setConfirm({ kind: 'level', key: f.key, level: down, title: t(`${K}.tiers.proposeTitle`, { name: featureName(f.key) }), message: t(`${K}.tiers.proposeBody`, { from: level, to: down }), cta: t(`${K}.tiers.propose`) })}>{t(`${K}.tiers.demoteTo`, { level: down })}</button> : null}
                          {heldNow ? null : (
                            <button type="button" className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold dark:border-gray-700" onClick={() => setConfirm({ kind: 'setHold', key: f.key, title: t(`${K}.legalHold.setTitle`, { name: featureName(f.key) }), message: t(`${K}.legalHold.setBody`), cta: t(`${K}.legalHold.set`) })}>{t(`${K}.legalHold.set`)}</button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.tiers.footnote`)}</p>
        </section>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="ud-audit-title">
        <h2 id="ud-audit-title" className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.audit.title`)}</h2>
        <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">{t(`${K}.audit.hint`)}</p>
        {audit === null ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t('common.loading')}</p> : null}
        {audit && !audit.length ? <p className="mt-3 text-sm text-fg-gray-muted dark:text-gray-400">{t(`${K}.audit.none`)}</p> : null}
        {(audit || []).length ? (
          <table className="mt-3 w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-fg-gray-muted dark:text-gray-400"><th className="py-1 pr-2">{t(`${K}.audit.when`)}</th><th className="py-1 pr-2">{t(`${K}.audit.admin`)}</th><th className="py-1 pr-2">{t(`${K}.audit.feature`)}</th><th className="py-1">{t(`${K}.audit.action`)}</th></tr></thead>
            <tbody>
              {(audit || []).map((e) => (
                <tr key={e.id} className="border-t border-gray-200 dark:border-gray-800">
                  <td className="whitespace-nowrap py-2 pr-2 text-xs text-fg-gray-muted dark:text-gray-400">{formatDate(e.created_at, language)}</td>
                  <td className="py-2 pr-2 text-xs text-gray-900 dark:text-white">{e.admin_name || '—'}</td>
                  <td className="py-2 pr-2 text-xs text-gray-900 dark:text-white">{e.feature_key ? featureName(e.feature_key) : '—'}</td>
                  <td className="py-2 text-xs"><span className="font-semibold text-gray-900 dark:text-white">{t(`${K}.audit.actions.${String(e.action).replace('access_control.', '')}`, { defaultValue: e.action })}</span><span className="block text-fg-gray-muted dark:text-gray-400">{e.description}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>

      {confirm ? (
        <ConfirmDialog
          open
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.cta}
          danger={confirm.kind === 'revokeInvite' || confirm.kind === 'rejectChange' || confirm.kind === 'rejectClear'}
          requireReason
          onConfirm={async (reason) => {
            if (confirm.kind === 'revokeInvite') await run(() => revokeFeatureInvite(confirm.id, reason), t(`${K}.toast.inviteRevoked`));
            if (confirm.kind === 'rejectChange') await run(() => rejectAccessChange(confirm.id, reason), t(`${K}.toast.tierRejected`));
            if (confirm.kind === 'rejectClear') await run(() => rejectLegalHoldClear(confirm.id, reason), t(`${K}.toast.legalHoldClearRejected`));
            if (confirm.kind === 'proposeClear') await run(() => proposeLegalHoldClear(confirm.key, reason), t(`${K}.toast.legalHoldClearRequested`));
            if (confirm.kind === 'setHold') await run(() => setLegalHold(confirm.key, reason), t(`${K}.toast.legalHoldSet`));
            if (confirm.kind === 'level') await run(() => setAccessLevel(confirm.key, confirm.level, reason), t(`${K}.toast.tierProposed`));
          }}
          onClose={() => setConfirm(null)}
        />
      ) : null}
    </div>
  );
}

// Re-export for the shell's data loading: the Access group needs the same
// two loads the home summary uses.
export function useAccessGroupData() {
  const [features, setFeatures] = useState(null);
  const [requests, setRequests] = useState(null);
  const load = useCallback(() => {
    fetchAccessFeatures().then((d) => setFeatures(d.features || [])).catch(() => setFeatures([]));
    fetchInviteRequests({ status: 'pending' }).then((d) => setRequests(d.requests || [])).catch(() => setRequests([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  return { features, requests, reload: load };
}
