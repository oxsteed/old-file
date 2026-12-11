// Settings → Applications (progressive account access, WP-010..WP-014 client).
// Shows what the account can already do, its applications with status and
// next action, and the capabilities it may apply for. The server is the
// authority; this page only renders /api/me/access* responses.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, BadgeCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import Navbar from '../../components/Navbar';
import RequestEditor from '../../components/registration/AccessRequestEditor';
import Footer from '../../components/Footer';
import ApplicationsInbox from '../../components/applications/ApplicationsInbox';
import { accessAPI } from '../../api/access';
import api from '../../api/axios';
import { listMyProvisioningRequests, getMyProvisioningReceipt, createPartnerApplicationRequest, acknowledgeProvisioningOwner, verifyProvisioningActivation } from '../../api/signupProvisioning';
import ProvisioningIntakeForm from './ProvisioningIntakeForm';
import { listMyInvitations, acceptInvitation, declineInvitation } from '../../api/businesses';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import { useAuth } from '../../context/AuthContext';
import { notifyAccessChanged, ACCESS_CHANGED_EVENT } from '../../hooks/useAccessProjection';
import { LAUNCH_VISIBILITY } from '../../utils/launchScope';

const NS = 'common';
const OPEN = ['draft', 'submitted', 'in_review', 'needs_information'];
const EDITABLE = ['draft', 'needs_information'];
const DOMAIN_SIGNUP_RESUME_PATHS = new Set(['/vortex', '/credit/apply', '/franchise/apply', '/affiliate', '/learn']);

// AC-010: an approved application names where the capability is used day to
// day, so the applicant can act on the grant immediately.
const USE_NOW_ROUTES = Object.freeze({
  'helper.offer_services': '/jobs',
  'business.own': '/business-hub',
  'restaurant.own': '/business-hub',
  'tool_owner.list_equipment': '/tool-rentals',
  'consultant.accept_paying_clients': '/consulting/contractor-dashboard',
  'logistics.ship': '/logistics',
  'investor.reporting': '/investments',
  'franchise.operate': '/franchise/territory',
});

// Items 153/155: a missing activation requirement names the place that
// satisfies it. Identity verifies at /verify-identity, terms are accepted
// from the onboarding checklist on /jobs, payout setup lives on /helper/payouts.
const REQUIREMENT_LINKS = Object.freeze({
  identity_verified: '/verify-identity',
  helper_terms: '/jobs',
  payout_setup: '/helper/payouts',
});

const errorCode = (err) => err?.response?.data?.code || null;

function capabilityLabel(t, capability) {
  return t(`progressiveAccess.capabilities.${capability}`, { ns: NS, defaultValue: capability });
}

const formatDate = (value, language) => (value
  ? new Intl.DateTimeFormat(language || 'en', { dateStyle: 'medium' }).format(new Date(value))
  : null);

// AC-010: the server already returns every decision recorded on the request;
// render it as an accessible timeline so the applicant sees what happened and
// when without contacting support.
function RequestHistory({ t, language, history }) {
  if (!history?.length) return null;
  return (
    <div className="mt-3 rounded-xl border border-border bg-surface p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('progressiveAccess.historyTitle', { ns: NS })}</p>
      <ol className="mt-2 space-y-1.5">
        {history.map((h, index) => (
          <li key={index} className="flex flex-wrap items-baseline gap-x-2 text-xs">
            <time dateTime={h.at} className="text-muted">{formatDate(h.at, language)}</time>
            <span className="font-medium text-content">
              {t(`progressiveAccess.historyAction.${h.action}`, { ns: NS, defaultValue: h.action })}
            </span>
            {h.publicReasonCode && h.action !== 'request_information' && (
              <span className="text-muted">{t(`progressiveAccess.reasons.${h.publicReasonCode}`, { ns: NS, defaultValue: '' })}</span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

// D-1053 (Group 17 slice 5, 875): the applicant's decision receipt for a
// decided request, loaded on demand. The reference is the immutable
// decision id, so the applicant can quote it; the deciding reviewer is
// never named. An access receipt carries the public reason code; a
// provisioning receipt carries the decision note as the reason.
function RequestReceipt({ t, language, kind, requestId, loadReceipt }) {
  const [open, setOpen] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next || receipt || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      const d = await loadReceipt(requestId);
      setReceipt(d.receipt || null);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={toggle}
        className="text-sm font-medium text-primary hover:underline"
        data-track="ui.access.applications.view_receipt"
      >
        {t(open ? 'progressiveAccess.receipt.hide' : 'progressiveAccess.receipt.view', { ns: NS })}
      </button>
      {open && (
        <div className="mt-2 rounded-xl border border-border bg-surface p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('progressiveAccess.receipt.title', { ns: NS })}</p>
          {loading ? (
            <p className="mt-2 text-sm text-muted" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : failed || !receipt ? (
            <p className="mt-2 text-sm text-muted" role="alert">{t('progressiveAccess.receipt.loadFailed', { ns: NS })}</p>
          ) : (
            <dl className="mt-2 space-y-1 text-sm">
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted">{t('progressiveAccess.receipt.reference', { ns: NS })}</dt>
                <dd className="font-medium text-content">{receipt.reference}</dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted">{t('progressiveAccess.receipt.decision', { ns: NS })}</dt>
                <dd className="font-medium text-content">{t(`progressiveAccess.status.${receipt.decision}`, { ns: NS, defaultValue: receipt.decision })}</dd>
              </div>
              {receipt.decidedAt && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.decidedAt', { ns: NS })}</dt>
                  <dd className="text-content">{formatDate(receipt.decidedAt, language)}</dd>
                </div>
              )}
              {receipt.capability && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.capability', { ns: NS })}</dt>
                  <dd className="text-content">{capabilityLabel(t, receipt.capability)}</dd>
                </div>
              )}
              {receipt.kind && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.kind', { ns: NS })}</dt>
                  <dd className="text-content">{t(`progressiveAccess.provisioning.kinds.${receipt.kind}`, { ns: NS })}</dd>
                </div>
              )}
              {receipt.subjectDisplay?.name && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.subject', { ns: NS })}</dt>
                  <dd className="max-w-full truncate text-content" title={receipt.subjectDisplay.name}>{receipt.subjectDisplay.name}</dd>
                </div>
              )}
              {receipt.reason && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.reason', { ns: NS })}</dt>
                  <dd className="text-content">
                    {kind === 'access'
                      ? t(`progressiveAccess.reasons.${receipt.reason}`, { ns: NS, defaultValue: receipt.reason })
                      : <span dir="auto">{receipt.reason}</span>}
                  </dd>
                </div>
              )}
              {receipt.environment && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.environment', { ns: NS })}</dt>
                  <dd className="text-content">
                    {receipt.environment === 'test'
                      ? t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })
                      : t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })}
                  </dd>
                </div>
              )}
              {receipt.capabilitySummary && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.requestedCapabilitySummary', { ns: NS })}</dt>
                  <dd className="text-content"><span dir="auto">{receipt.capabilitySummary}</span></dd>
                </div>
              )}
              {receipt.approvedScope && (
                <div className="mt-2 border-t border-border pt-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('progressiveAccess.receipt.approvedScopeTitle', { ns: NS })}</p>
                  <div className="mt-1 flex flex-wrap gap-x-2">
                    <dt className="text-muted">{t('progressiveAccess.receipt.approvedEnvironment', { ns: NS })}</dt>
                    <dd className="text-content">
                      {receipt.approvedScope.environment === 'test'
                        ? t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })
                        : receipt.approvedScope.environment === 'production'
                          ? t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })
                          : t('progressiveAccess.provisioning.intake.environmentUndeclared', { ns: NS })}
                    </dd>
                  </div>
                  {(receipt.approvedScope.capabilities || []).length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-x-2">
                      <dt className="text-muted">{t('progressiveAccess.receipt.approvedCapabilities', { ns: NS })}</dt>
                      <dd className="text-content">
                        <ul className="list-disc pl-5">
                          {receipt.approvedScope.capabilities.map((cap) => <li key={cap} dir="auto">{cap}</li>)}
                        </ul>
                      </dd>
                    </div>
                  )}
                  {receipt.approvedScope.note && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt className="text-muted">{t('progressiveAccess.receipt.approvedNote', { ns: NS })}</dt>
                      <dd className="text-content"><span dir="auto">{receipt.approvedScope.note}</span></dd>
                    </div>
                  )}
                </div>
              )}
              {receipt.policyVersion && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.policyVersion', { ns: NS })}</dt>
                  <dd className="text-content">{receipt.policyVersion}</dd>
                </div>
              )}
              {receipt.grantId && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted">{t('progressiveAccess.receipt.grantId', { ns: NS })}</dt>
                  <dd className="text-content">{receipt.grantId}</dd>
                </div>
              )}
              {receipt.serviceAccountCredential && (
                <div className="mt-2 border-t border-border pt-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('progressiveAccess.receipt.credentialTitle', { ns: NS })}</p>
                  <div className="mt-1 flex flex-wrap gap-x-2">
                    <dt className="text-muted">{t('progressiveAccess.receipt.credentialFingerprint', { ns: NS })}</dt>
                    <dd className="font-mono text-content">{receipt.serviceAccountCredential.fingerprintPrefix}</dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{t('progressiveAccess.receipt.credentialStatus', { ns: NS })}</dt>
                    <dd className="text-content">{t(`progressiveAccess.receipt.credentialStatuses.${receipt.serviceAccountCredential.status}`, { ns: NS, defaultValue: receipt.serviceAccountCredential.status })}</dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{t('progressiveAccess.receipt.credentialExpires', { ns: NS })}</dt>
                    <dd className="text-content">{receipt.serviceAccountCredential.expiresAt ? formatDate(receipt.serviceAccountCredential.expiresAt, language) : t('progressiveAccess.receipt.credentialExpiryUnknown', { ns: NS })}</dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{t('progressiveAccess.receipt.credentialLastUsed', { ns: NS })}</dt>
                    <dd className="text-content">{receipt.serviceAccountCredential.lastUsedAt ? formatDate(receipt.serviceAccountCredential.lastUsedAt, language) : t('progressiveAccess.receipt.credentialNeverUsed', { ns: NS })}</dd>
                  </div>
                </div>
              )}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

function RequestAttachments({ t, language, request, onChanged }) {
  const [attachments, setAttachments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [inboxRefresh, setInboxRefresh] = useState(0);
  const [removing, setRemoving] = useState(null);
  const loadAttachments = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const d = await accessAPI.listMyAttachments(request.id);
      setAttachments(d.attachments || []);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [request.id]);
  useEffect(() => { loadAttachments(); }, [loadAttachments]);
  const upload = async () => {
    if (!file || busy) return;
    setBusy(true);
    try {
      await accessAPI.addMyAttachment(request.id, file);
      toast.success(t('progressiveAccess.attachments.uploaded', { ns: NS }));
      setFile(null);
      await loadAttachments();
      await onChanged();
    } catch (err) {
      const code = errorCode(err);
      const key = code === 'attachments_full' ? 'attachments.tooMany'
        : code === 'validation_failed' ? 'attachments.typeNotAllowed'
          : code === 'invalid_transition' ? 'attachments.notEditable'
            : 'errors.generic';
      toast.error(t(`progressiveAccess.${key}`, { ns: NS }));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (attachmentId) => {
    if (removing) return;
    setRemoving(attachmentId);
    try {
      await accessAPI.deleteMyAttachment(request.id, attachmentId);
      toast.success(t('progressiveAccess.attachments.removed', { ns: NS }));
      await loadAttachments();
      await onChanged();
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setRemoving(null);
    }
  };
  return (
    <div className="mt-3 rounded-xl border border-border bg-surface p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('progressiveAccess.attachments.title', { ns: NS })}</p>
      <p className="mt-1 text-xs text-muted">{t('progressiveAccess.attachments.help', { ns: NS })}</p>
      {loading ? (
        <p className="mt-2 text-sm text-muted" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
      ) : failed ? (
        <p className="mt-2 text-sm text-muted" role="alert">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
      ) : attachments.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{t('progressiveAccess.attachments.empty', { ns: NS })}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {attachments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 break-words text-content" dir="auto">
                {a.fileName}
                <span className="ml-2 text-xs text-muted">
                  {Math.max(1, Math.round((a.sizeBytes || 0) / 1024))} KB
                  {a.createdAt ? ` · ${formatDate(a.createdAt, language)}` : ''}
                </span>
              </span>
              <button type="button" disabled={removing === a.id} onClick={() => remove(a.id)} className="ox-text-error text-sm hover:underline disabled:opacity-50" data-track="ui.access.applications.attachment_remove">
                {t('progressiveAccess.attachments.remove', { ns: NS })}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="text-sm text-muted">
          {t('progressiveAccess.attachments.choose', { ns: NS })}
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block text-sm text-content" />
        </label>
        <button type="button" disabled={!file || busy} onClick={upload} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-solid hover:opacity-90 disabled:opacity-50" data-track="ui.access.applications.attachment_upload">
          {t('progressiveAccess.attachments.upload', { ns: NS })}
        </button>
      </div>
    </div>
  );
}

function StatusBadge({ t, status }) {
  const tone = status === 'approved' ? 'bg-emerald-500/15 text-emerald-600'
    : status === 'declined' ? 'bg-red-500/15 text-red-600'
      : status === 'needs_information' ? 'bg-amber-500/15 text-amber-700'
        : 'bg-primary/15 text-primary';
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
      {t(`progressiveAccess.status.${status}`, { ns: NS, defaultValue: status })}
    </span>
  );
}

// Embedded on Settings Access, which owns the page chrome (navbar, footer,
// back link, heading). Standalone rendering is unchanged.
export default function ApplicationsPage({ embedded = false } = {}) {
  const { user } = useAuth();
  const epoch = currentAuthEpoch();
  return user?.id == null ? null : <AccountApplications key={`${user.id}:${epoch}`} accountId={user.id} epoch={epoch} embedded={embedded} />;
}

function AccountApplications({ accountId, epoch, embedded = false }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const [params, setParams] = useSearchParams();
  const [access, setAccess] = useState(null);
  const [requests, setRequests] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [invitationBusy, setInvitationBusy] = useState(null);
  const [provisioningRequests, setProvisioningRequests] = useState([]);
  const [creditParticipants, setCreditParticipants] = useState([]);
  const [partnerRequestBusy, setPartnerRequestBusy] = useState(false);
  // Group 19 second half, items 959/960 (D-1395): the applicant's
  // receipt acknowledgment and activation attestation, once-only after
  // issuance. One busy id covers both buttons on a row.
  const [provisioningStepBusy, setProvisioningStepBusy] = useState(null);
  // G-33: the account's own grants, every status, so a revocation is
  // explained in-app instead of silently vanishing from the held list.
  const [grants, setGrants] = useState([]);
  // G1-B11: one chronological access history (request decisions + grant
  // changes), loaded best-effort like grants.
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [openId, setOpenId] = useState(params.get('request'));
  const [detail, setDetail] = useState(null);
  const [withdrawTarget, setWithdrawTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  // Inbox refresh key: bumping it reloads ApplicationsInbox after an
  // invitation accept/decline, without a full page reload.
  const [inboxRefresh, setInboxRefresh] = useState(0);
  const returnFocusRef = useRef(null);

  // WP-016: an approval or revocation while this page is open is picked up
  // on focus / access-changed, re-rendered in place (silent reload: no
  // loading swap, so focus never jumps) and announced politely.
  const versionRef = useRef(null);
  const heldBeforeRef = useRef(null);
  const openIdRef = useRef(null);
  openIdRef.current = openId;
  const [announce, setAnnounce] = useState('');
  const load = useCallback(async (silent = false) => {
    if (!isCurrentAuthEpoch(epoch)) return;
    if (!silent) setLoading(true);
    setLoadError(false);
    try {
      const [a, r, p, inv, prov, parts, g, h] = await Promise.all([
        accessAPI.getAccess(accountId),
        accessAPI.listRequests({ limit: 50 }),
        accessAPI.listPolicies(),
        listMyInvitations().catch(() => []),
        listMyProvisioningRequests().then((d) => d.requests || []).catch(() => []),
        api.get('/oxsteed-credit/participants/me').then((res) => res.data?.participants || []).catch(() => []),
        // Grants are best-effort here: a failure must not blank the page.
        accessAPI.listMyGrants().catch(() => []),
        accessAPI.getAccessHistory().catch(() => []),
      ]);
      if (!isCurrentAuthEpoch(epoch)) return;
      const heldNow = a.access?.personal || [];
      const version = a.access ? JSON.stringify([heldNow, (a.access.organizations || []).map((o) => [o.id, o.role])]) : null;
      if (versionRef.current !== null && version !== versionRef.current) {
        // Name the capability when the change is an approval so the applicant
        // knows what they can now do, not just that "something" changed.
        const newlyApproved = heldNow.filter((c) => !heldBeforeRef.current?.has(c));
        setAnnounce(newlyApproved.length > 0
          ? t('progressiveAccess.accessApproved', { ns: NS, capability: capabilityLabel(t, newlyApproved[0]) })
          : t('progressiveAccess.accessUpdated', { ns: NS }));
        notifyAccessChanged();
      }
      heldBeforeRef.current = new Set(heldNow);
      versionRef.current = version;
      setAccess(a.access);
      setRequests(r.requests || []);
      setPolicies(p.policies || []);
      setInvitations(inv || []);
      setProvisioningRequests(prov || []);
      setCreditParticipants(parts || []);
      setGrants(Array.isArray(g) ? g : []);
      setHistory(Array.isArray(h) ? h : []);
      setUnavailable(false);
      // AC-021: refresh the open request during silent reloads so a reviewer
      // change reaches the editor without remounting it (unsaved answers
      // survive; the editor flags the version change instead of failing).
      if (silent && openIdRef.current) {
        const d = await accessAPI.getRequest(openIdRef.current).catch(() => null);
        if (d && isCurrentAuthEpoch(epoch)) setDetail(d);
      }
    } catch (err) {
      if (!isCurrentAuthEpoch(epoch)) return;
      if (errorCode(err) === 'feature_disabled') setUnavailable(true);
      else setLoadError(true);
    } finally {
      if (isCurrentAuthEpoch(epoch)) setLoading(false);
    }
  }, [accountId, epoch, t]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const refresh = () => { load(true); };
    window.addEventListener('focus', refresh);
    window.addEventListener(ACCESS_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener(ACCESS_CHANGED_EVENT, refresh);
    };
  }, [load]);

  useEffect(() => {
    if (!openId) { setDetail(null); return; }
    let cancelled = false;
    accessAPI.getRequest(openId)
      .then((d) => { if (!cancelled && isCurrentAuthEpoch(epoch)) setDetail(d); })
      .catch(() => { if (!cancelled && isCurrentAuthEpoch(epoch)) { setDetail(null); setOpenId(null); } });
    return () => { cancelled = true; };
  }, [openId, epoch]);

  const openRequest = (id) => {
    if (!isCurrentAuthEpoch(epoch)) return;
    setOpenId(id);
    const next = new URLSearchParams(params);
    if (id) next.set('request', id); else next.delete('request');
    setParams(next, { replace: true });
  };

  const closeEditor = () => {
    openRequest(null);
    // Keep keyboard users at the action that opened the inline editor instead
    // of sending focus to the page root after the editor unmounts.
    window.requestAnimationFrame(() => returnFocusRef.current?.focus?.());
  };

  const held = new Set(access?.personal || []);
  // G-1: approval is not activation. The projection carries the activation
  // state per held capability; surface the missing setup steps here so the
  // user completes them instead of hitting a bare 403 on first use.
  const activation = access?.activation || {};
  const activationIncomplete = [...held].filter((c) => activation[c] && activation[c].ready === false);
  const activationReadyFor = (capability) => !activation[capability] || activation[capability].ready !== false;
  const openCaps = new Set(requests.filter((r) => OPEN.includes(r.status)).map((r) => r.capability));
  // G-33: grants that are no longer active, with the reason they changed.
  // The held list above only ever shows active capabilities, so without
  // this a revocation vanished with no explanation.
  // G17-B5: effective_status folds in expires_at. A grant past its
  // expiry is expired access even when the stored status still says
  // active; it belongs here, never in the held list.
  const grantEffectiveStatus = (grant) => grant.effective_status || grant.status;
  const pastGrants = grants.filter((g) => grantEffectiveStatus(g) && grantEffectiveStatus(g) !== 'active');
  const grantReason = (grant) => {
    // The stored reason on a past-expiry stored-active grant is the
    // approval reason, not why the access ended. The expired line
    // below says it honestly instead.
    if (grant.expired && grant.status === 'active') return null;
    const code = grant.status_reason_code;
    if (!code) return null;
    const key = `progressiveAccess.grantReasons.${code}`;
    const text = t(key, { ns: NS });
    return text === key ? code : text;
  };
  const applyable = policies.filter((p) => p.applicantMayRequest && !held.has(p.capability) && !openCaps.has(p.capability));
  const policyFor = (capability) => policies.find((p) => p.capability === capability);
  const signupResume = access?.signupResume;
  const signupResumes = access?.signupResumes || (signupResume ? [signupResume] : []);
  const resumeCapability = signupResume?.requestId == null ? signupResume?.capability : null;
  // G-2/G-32: every unconsumed intent gets its own card, not just the
  // oldest one. Capability-backed intents resume through their access
  // request (applyable section); domain enrollments render here.
  const domainResumes = held.has('customer')
    ? signupResumes.filter((r) => !r.capability && DOMAIN_SIGNUP_RESUME_PATHS.has(r.statusPath))
    : [];
  const canOfferServices = held.has('helper.offer_services');
  const pendingPartnerRequest = provisioningRequests.find(
    (req) => req.kind === 'partner_application' && req.status === 'pending',
  );

  // Group 19 second half, items 959/960 (D-1395): the applicant's
  // receipt acknowledgment and activation attestation. Both are
  // once-only after issuance; a failure leaves the button enabled so
  // the applicant can retry.
  const acknowledgeProvisioningReceipt = async (req) => {
    setProvisioningStepBusy(`${req.id}:owner`);
    try {
      await acknowledgeProvisioningOwner(req.id, undefined, req.version);
      await load(true);
    } catch (err) {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setProvisioningStepBusy(null);
    }
  };

  const verifyProvisioningActivationStep = async (req) => {
    setProvisioningStepBusy(`${req.id}:activation`);
    try {
      await verifyProvisioningActivation(req.id, undefined, req.version);
      await load(true);
    } catch (err) {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setProvisioningStepBusy(null);
    }
  };

  const startApplication = async (capability) => {
    setBusy(true);
    try {
      const type = policyFor(capability)?.subjectTypes.includes('business_proposal') ? 'business_proposal' : 'self';
      const resumingSignup = capability === resumeCapability;
      const result = await accessAPI.createRequest({
        capability,
        subject: { type },
        source: resumingSignup ? 'signup' : 'settings',
        answers: {},
        ...(resumingSignup ? { returnTo: access.signupResume.returnTo } : {}),
      }, resumingSignup ? `signup-${accountId}` : undefined);
      await load();
      // A new draft belongs in the inbox too; without the bump the inbox
      // keeps the empty state it loaded with until the next editor change.
      setInboxRefresh((n) => n + 1);
      openRequest(result.request.id);
    } catch (err) {
      const code = errorCode(err);
      if (code === 'request_already_open') {
        toast(t('progressiveAccess.errors.alreadyOpen', { ns: NS }));
        await load();
        setInboxRefresh((n) => n + 1);
      } else if (code === 'access_already_granted') {
        toast(t('progressiveAccess.errors.alreadyGranted', { ns: NS }));
        await load();
        setInboxRefresh((n) => n + 1);
      } else {
        toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
      }
    } finally {
      setBusy(false);
    }
  };

  // Access page hand-off (/settings/applications?apply=<capability>): start
  // (or reopen) that application in the same editor, once, after the page
  // has loaded. An unknown or no-longer-applyable capability is ignored.
  const applyHandled = useRef(false);
  const applyParam = params.get('apply');
  useEffect(() => {
    if (applyHandled.current || loading || !applyParam || busy) return;
    applyHandled.current = true;
    const next = new URLSearchParams(params);
    next.delete('apply');
    const open = requests.find((r) => r.capability === applyParam && OPEN.includes(r.status));
    if (open) {
      next.set('request', open.id);
      setParams(next, { replace: true });
      setOpenId(String(open.id));
      return;
    }
    setParams(next, { replace: true });
    if (applyable.some((p) => p.capability === applyParam)) startApplication(applyParam);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, applyParam, busy]);

  // G-3: pending team invitations are decided here, not only in
  // BusinessHub. Accepting changes membership, so the projection is
  // refreshed for the nav and switcher.
  const decideInvitation = async (invitation, action) => {
    if (invitationBusy) return;
    setInvitationBusy(invitation.id);
    try {
      if (action === 'accept') await acceptInvitation(invitation.id);
      else await declineInvitation(invitation.id);
      toast.success(t(action === 'accept' ? 'progressiveAccess.invitations.accepted' : 'progressiveAccess.invitations.declined', { ns: NS }));
      await load(true);
      notifyAccessChanged();
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setInvitationBusy(null);
    }
  };

  // G-23: a non-helper who picked the partner card asks for partner
  // access. The request is recorded in the review queue; it is not a
  // grant and it does not open the affiliate dashboard.
  const requestPartnerAccess = async () => {
    if (partnerRequestBusy) return;
    setPartnerRequestBusy(true);
    try {
      await createPartnerApplicationRequest();
      toast.success(t('progressiveAccess.resumes.partnerRequested', { ns: NS }));
      await load(true);
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setPartnerRequestBusy(false);
    }
  };

  const confirmWithdraw = async () => {
    if (!withdrawTarget) return;
    setBusy(true);
    try {
      await accessAPI.transition(withdrawTarget.id, 'withdraw', { expectedVersion: withdrawTarget.version });
      toast.success(t('progressiveAccess.toast.withdraw', { ns: NS }));
      setWithdrawTarget(null);
      openRequest(null);
      await load();
    } catch (err) {
      toast.error(errorCode(err) === 'request_version_conflict'
        ? t('progressiveAccess.errors.versionConflict', { ns: NS })
        : t('progressiveAccess.errors.generic', { ns: NS }));
      await load();
    } finally {
      setBusy(false);
    }
  };

  // Silent reload: a non-silent load swaps the whole list for a loading
  // indicator and unmounts the open editor, which would wipe the typed
  // answers on exactly the version-conflict path AC-021 must preserve.
  // An upload or editor save can move the request (needs_information ->
  // in_review, draft -> submitted), so reload the inbox too: its rows come
  // from /me/applications, not from this page's own request list.
  const onChanged = async () => { setInboxRefresh((n) => n + 1); await load(true); notifyAccessChanged(); if (openId) setDetail(await accessAPI.getRequest(openId).catch(() => null)); };

  return (
    <div className={embedded ? 'text-content' : 'flex min-h-screen flex-col bg-[var(--color-bg)] text-content'}>
      {!embedded && <Navbar />}
      <main className={embedded ? '' : 'flex-1 px-4 py-10'}>
        <p className="sr-only" role="status" aria-live="polite">{announce}</p>
        <div className="mx-auto max-w-4xl">
          {!embedded && (
            <Link to="/settings" className="mb-8 inline-flex items-center gap-2 text-sm text-muted transition hover:text-content" data-track="ui.access.applications.back">
              <ArrowLeft size={16} className="rtl:rotate-180" aria-hidden="true" /> {t('progressiveAccess.backToSettings', { ns: NS })}
            </Link>
          )}

          <div className="rounded-2xl border border-border bg-surface p-5 sm:p-8">

            {loading ? (
              <p className="text-sm text-muted" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
            ) : unavailable ? (
              <p className="text-sm text-muted" role="status">{t('progressiveAccess.unavailable', { ns: NS })}</p>
            ) : loadError ? (
              <div className="space-y-3">
                <p className="text-sm text-muted" role="alert">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
                <button type="button" onClick={load} className="rounded-xl border border-border px-4 py-2 text-sm font-medium text-content hover:bg-surface-2" data-track="ui.access.applications.retry">
                  {t('progressiveAccess.actions.retry', { ns: NS })}
                </button>
              </div>
            ) : (
              <div className="space-y-8">
                <ApplicationsInbox
                  hideHeader={embedded}
                  refreshKey={inboxRefresh}
                  accountId={accountId}
                  onContinue={(item, event) => {
                    // The editor gives focus back to the control that opened
                    // it when it closes, so the inbox passes the click along.
                    if (event?.currentTarget) returnFocusRef.current = event.currentTarget;
                    if (item.source === 'access_request') openRequest(item.sourceId);
                    // A signup resume with a capability resumes in place: going
                    // through its ?apply href would reload the page and drop
                    // the signup context (returnTo and the idempotency key)
                    // that startApplication needs to resume it as a signup.
                    else if (item.source === 'signup_resume' && item.capability) startApplication(item.capability);
                    else if (item.href) window.location.assign(item.href);
                  }}
                  onAccept={(item) => decideInvitation({ id: item.sourceId, business_name: item.title }, 'accept').then(() => setInboxRefresh((n) => n + 1))}
                  onDecline={(item) => decideInvitation({ id: item.sourceId, business_name: item.title }, 'decline').then(() => setInboxRefresh((n) => n + 1))}
                  onApplyAgain={(item) => { if (item.capability) startApplication(item.capability); }}
                />
                {openId && detail?.request && (
                  <div className="rounded-xl border border-border p-4">
                    <RequestHistory t={t} language={language} history={detail.history} />
                    {EDITABLE.includes(detail.request.status) && (
                      <RequestAttachments t={t} language={language} request={detail.request} onChanged={onChanged} />
                    )}
                    {EDITABLE.includes(detail.request.status) && (
                      <RequestEditor
                        key={detail.request.id}
                        t={t}
                        request={detail.request}
                        policy={policyFor(detail.request.capability)}
                        onChanged={onChanged}
                        onClose={closeEditor}
                      />
                    )}
                  </div>
                )}
                <div hidden>
                {domainResumes.length > 0 && (
                  <section aria-labelledby="access-signup-resume-title" className="space-y-3">
                    <h2 id="access-signup-resume-title" className="text-lg font-semibold text-content">
                      {t('signupUpgrade.intentConfirmed', { ns: NS })}
                    </h2>
                    {domainResumes.map((resume) => (
                      <article key={resume.intent} className="rounded-xl border border-border p-4">
                        <p className="mt-1 text-sm text-muted">{t(`signupUpgrade.admission.${resume.kind}`, { ns: NS })}</p>
                        {resume.intent === 'join_partner' && !canOfferServices ? (
                          <>
                            <p className="mt-2 text-sm text-muted">{t('progressiveAccess.resumes.partnerInviteOnly', { ns: NS })}</p>
                            {pendingPartnerRequest ? (
                              <p className="mt-3 text-sm font-medium text-content">{t('progressiveAccess.resumes.partnerPending', { ns: NS })}</p>
                            ) : (
                              <button type="button" disabled={partnerRequestBusy} onClick={requestPartnerAccess} className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-solid hover:opacity-90 disabled:opacity-50" data-track="ui.access.applications.partner_request">
                                {t('progressiveAccess.resumes.partnerRequest', { ns: NS })}
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            {resume.intent === 'join_credit' && creditParticipants.length > 0 && (
                              <ul className="mt-2 space-y-1">
                                {creditParticipants.map((participant) => (
                                  <li key={participant.participantId} className="text-sm text-muted">
                                    {t(`progressiveAccess.resumes.creditStatus.${participant.status}`, { ns: NS })}
                                  </li>
                                ))}
                              </ul>
                            )}
                            <Link to={resume.statusPath} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">
                              {t('signupUpgrade.viewNextStep', { ns: NS })}
                            </Link>
                          </>
                        )}
                      </article>
                    ))}
                  </section>
                )}
                <section aria-labelledby="access-invitations-title">
                  <h2 id="access-invitations-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.invitations.title', { ns: NS })}</h2>
                  {invitations.length === 0 ? (
                    <p className="text-sm text-muted">{t('progressiveAccess.invitations.empty', { ns: NS })}</p>
                  ) : (
                    <ul className="space-y-3">
                      {invitations.map((inv) => (
                        <li key={inv.id} className="rounded-xl bg-surface-2/80 p-3">
                          <p className="text-sm font-medium text-content">{inv.business_name}</p>
                          <p className="text-xs text-muted">{t('progressiveAccess.invitations.role', { ns: NS, role: inv.role })}</p>
                          <div className="mt-2 flex flex-wrap gap-3">
                            <button type="button" disabled={invitationBusy === inv.id} onClick={() => decideInvitation(inv, 'accept')} className="text-sm font-medium text-primary hover:underline disabled:opacity-50" data-track="ui.access.applications.invitation_accept">
                              {t('progressiveAccess.invitations.accept', { ns: NS })}
                            </button>
                            <button type="button" disabled={invitationBusy === inv.id} onClick={() => decideInvitation(inv, 'decline')} className="text-sm hover:underline disabled:opacity-50" style={{ color: 'var(--color-error)' }} data-track="ui.access.applications.invitation_decline">
                              {t('progressiveAccess.invitations.decline', { ns: NS })}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-3 text-sm text-muted">
                    {t('progressiveAccess.invitations.vortexHint', { ns: NS })}{' '}
                    <Link to="/vortex" className="font-medium text-primary hover:underline" data-track="ui.access.applications.vortex_redeem">
                      {t('progressiveAccess.invitations.vortexLink', { ns: NS })}
                    </Link>
                  </p>
                </section>
                {provisioningRequests.length > 0 && (
                  <section aria-labelledby="access-provisioning-title">
                    <h2 id="access-provisioning-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.provisioning.title', { ns: NS })}</h2>
                    <ul className="space-y-3">
                      {provisioningRequests.map((req) => (
                        <li key={req.id} className="rounded-xl bg-surface-2/80 p-3">
                          <p className="text-sm font-medium text-content">{t(`progressiveAccess.provisioning.kinds.${req.kind}`, { ns: NS })}</p>
                          <p className="text-xs text-muted">{t(`progressiveAccess.status.${req.status}`, { ns: NS })}</p>
                          {req.status === 'approved' && (
                            <p className="text-xs text-muted">
                              {req.owningTeam ? `${t(`progressiveAccess.provisioning.teams.${req.owningTeam}`, { ns: NS, defaultValue: req.owningTeam })} · ` : ''}
                              {t(`progressiveAccess.provisioning.issuance.${req.issuanceStatus}`, { ns: NS, defaultValue: req.issuanceStatus })}
                            </p>
                          )}
                          {req.decisionNote && (
                            <p className="mt-1 text-xs text-muted">{req.decisionNote}</p>
                          )}
                          {req.status === 'pending' && (
                            <ProvisioningIntakeForm t={t} request={req} onSaved={() => load(true)} />
                          )}
                          {req.status === 'approved' && req.issuanceStatus === 'issued' && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {!req.ownerAcknowledgedAt && (
                                <button
                                  type="button"
                                  disabled={provisioningStepBusy === `${req.id}:owner`}
                                  onClick={() => acknowledgeProvisioningReceipt(req)}
                                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-content disabled:opacity-50"
                                  data-track="ui.access.applications.provisioning_acknowledge_receipt"
                                >
                                  {t('progressiveAccess.provisioning.ownerAck.acknowledge', { ns: NS })}
                                </button>
                              )}
                              {req.ownerAcknowledgedAt && (
                                <p className="text-xs text-muted">{t('progressiveAccess.provisioning.ownerAck.acknowledged', { ns: NS })}</p>
                              )}
                              {!req.activationVerifiedAt && (
                                <button
                                  type="button"
                                  disabled={provisioningStepBusy === `${req.id}:activation`}
                                  onClick={() => verifyProvisioningActivationStep(req)}
                                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-content disabled:opacity-50"
                                  data-track="ui.access.applications.provisioning_verify_activation"
                                >
                                  {t('progressiveAccess.provisioning.activation.verify', { ns: NS })}
                                </button>
                              )}
                              {req.activationVerifiedAt && (
                                <p className="text-xs text-muted">
                                  {req.activationVerifiedMethod === 'team_attestation'
                                    ? t('progressiveAccess.provisioning.activation.verifiedByTeam', { ns: NS })
                                    : t('progressiveAccess.provisioning.activation.verified', { ns: NS })}
                                </p>
                              )}
                            </div>
                          )}
                          {['approved', 'declined'].includes(req.status) && (
                            <RequestReceipt t={t} language={language} kind="provisioning" requestId={req.id} loadReceipt={getMyProvisioningReceipt} />
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <section aria-labelledby="access-held-title">
                  <h2 id="access-held-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.heldTitle', { ns: NS })}</h2>
                  <ul className="flex flex-wrap gap-2">
                    {[...held].map((c) => (
                      <li key={c} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-3 py-1 text-sm text-content">
                        <BadgeCheck size={14} className="text-primary" aria-hidden="true" /> {capabilityLabel(t, c)}
                      </li>
                    ))}
                  </ul>
                  {(access?.organizations || []).length > 0 && (
                    <p className="mt-2 text-xs text-muted">{t('progressiveAccess.organizations', { ns: NS, count: access.organizations.length })}</p>
                  )}
                </section>

                {activationIncomplete.length > 0 && (
                  <section aria-labelledby="access-activation-title">
                    <h2 id="access-activation-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.activationTitle', { ns: NS })}</h2>
                    <p className="mb-3 text-sm text-muted">{t('progressiveAccess.activationIntro', { ns: NS })}</p>
                    <ul className="space-y-3">
                      {activationIncomplete.map((c) => (
                        <li key={c} className="rounded-xl border border-border p-3">
                          <p className="text-sm font-medium text-content">{capabilityLabel(t, c)}</p>
                          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
                            {(activation[c].missing || []).map((req) => {
                              const to = REQUIREMENT_LINKS[req];
                              const label = t(`progressiveAccess.activationRequirements.${req}`, { ns: NS });
                              return (
                                <li key={req}>
                                  {to ? <Link to={to} className="font-medium text-primary underline">{label}</Link> : label}
                                </li>
                              );
                            })}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {pastGrants.length > 0 && (
                  <section aria-labelledby="access-past-title">
                    <h2 id="access-past-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.pastGrantsTitle', { ns: NS })}</h2>
                    <p className="mb-3 text-sm text-muted">{t('progressiveAccess.pastGrantsDescription', { ns: NS })}</p>
                    <ul className="space-y-3">
                      {pastGrants.map((grant) => (
                        <li key={grant.id} className="rounded-xl border border-border p-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-content">{capabilityLabel(t, grant.capability)}</span>
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${grantEffectiveStatus(grant) === 'revoked' ? 'bg-red-500/15 text-red-600' : 'bg-amber-500/15 text-amber-700'}`}>
                              {t(`progressiveAccess.grantStatus.${grantEffectiveStatus(grant)}`, { ns: NS })}
                            </span>
                            {grant.expired && grant.expires_at ? (
                              <time dateTime={grant.expires_at} className="text-xs text-muted">{t('progressiveAccess.grantExpiredOn', { ns: NS, date: formatDate(grant.expires_at, language) })}</time>
                            ) : grant.status_changed_at && (
                              <time dateTime={grant.status_changed_at} className="text-xs text-muted">{formatDate(grant.status_changed_at, language)}</time>
                            )}
                          </div>
                          {grantReason(grant) && (
                            <p className="mt-1 text-sm text-muted">{grantReason(grant)}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section aria-labelledby="access-requests-title">
                  <h2 id="access-requests-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.requestsTitle', { ns: NS })}</h2>
                  {requests.length === 0 ? (
                    <p className="text-sm text-muted">{t('progressiveAccess.noRequests', { ns: NS })}</p>
                  ) : (
                    <ul className="space-y-3">
                      {requests.map((r) => (
                        <li key={r.id} className="rounded-xl bg-surface-2/80 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-content">{capabilityLabel(t, r.capability)}</p>
                              {/* G17-A3: an information request is not a decision, so no reason line. */}
                              {r.publicReasonCode && ['approved', 'declined'].includes(r.status) && (
                                <p className="text-xs text-muted">{t(`progressiveAccess.reasons.${r.publicReasonCode}`, { ns: NS, defaultValue: '' })}</p>
                              )}
                              {r.submittedAt && (
                                <p className="text-xs text-muted">{t('progressiveAccess.submittedOn', { ns: NS, date: formatDate(r.submittedAt, language) })}</p>
                              )}
                              {r.subjectDisplay?.name && (
                                <p className="max-w-full truncate text-xs text-muted" title={r.subjectDisplay.name}>
                                  {r.subjectDisplay.name}
                                </p>
                              )}
                            </div>
                            <StatusBadge t={t} status={r.status} />
                          </div>
                          {r.businessLaunch && (
                            <p className="mt-2 text-xs text-muted">
                              {t('businessLaunchStatus.businessLaunchRequest')} · {t(`businessLaunchStatus.status_${r.businessLaunch.status}`)}
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap gap-3">
                            {r.status === 'approved' && USE_NOW_ROUTES[r.capability] && activationReadyFor(r.capability) && (
                              <Link
                                to={USE_NOW_ROUTES[r.capability]}
                                className="text-sm font-medium text-primary hover:underline"
                                data-track="ui.access.applications.use_now"
                              >
                                {t(`progressiveAccess.useNow.${r.capability}`, { ns: NS, defaultValue: '' })}
                              </Link>
                            )}
                            {LAUNCH_VISIBILITY.consulting && r.subjectDisplay?.kind === 'new_business'
                              && OPEN.includes(r.status) && !r.businessLaunch && (
                                <Link
                                  to="/consulting-intake"
                                  state={{ accessRequestId: r.id, accessAccountId: String(accountId) }}
                                  className="text-sm font-medium text-primary hover:underline"
                                  data-track="ui.access.applications.business-launch"
                                >
                                  {t('network.businessLaunch.title')}
                                </Link>
                            )}
                            {!(openId === r.id && EDITABLE.includes(r.status)) && (
                              <button
                                type="button"
                                onClick={(event) => { returnFocusRef.current = event.currentTarget; openRequest(openId === r.id ? null : r.id); }}
                                className="text-sm font-medium text-primary hover:underline"
                                data-track="ui.access.applications.view_status"
                              >
                                {t(openId === r.id ? 'progressiveAccess.actions.close' : 'progressiveAccess.viewStatus', { ns: NS })}
                              </button>
                            )}
                            {EDITABLE.includes(r.status) && (
                              <button
                                type="button"
                                onClick={(event) => { returnFocusRef.current = event.currentTarget; openRequest(r.id); }}
                                className="text-sm font-medium text-primary hover:underline"
                                data-track="ui.access.applications.continue"
                              >
                                {t('progressiveAccess.actions.continue', { ns: NS })}
                              </button>
                            )}
                            {OPEN.includes(r.status) && (
                              <Link
                                to={`/support/escalation?from=access-request&accessRequestId=${encodeURIComponent(String(r.id))}`}
                                className="text-sm font-medium text-primary hover:underline"
                                data-track="ui.access.applications.support"
                              >
                                {t('supportWidget.contactHuman', { defaultValue: 'Contact human support' })}
                              </Link>
                            )}
                            {r.availableActions?.includes('withdraw') && (
                              <button type="button" onClick={() => setWithdrawTarget(r)} className="text-sm hover:underline" style={{ color: 'var(--color-error)' }} data-track="ui.access.applications.withdraw">
                                {t('progressiveAccess.actions.withdraw', { ns: NS })}
                              </button>
                            )}
                            {['declined', 'withdrawn'].includes(r.status) && policyFor(r.capability)?.applicantMayRequest
                              && !held.has(r.capability) && !openCaps.has(r.capability) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => startApplication(r.capability)}
                                className="text-sm font-medium text-primary hover:underline"
                                data-track="ui.access.applications.apply_again"
                              >
                                {t('progressiveAccess.actions.applyAgain', { ns: NS })}
                              </button>
                            )}
                          </div>
                          {['approved', 'declined'].includes(r.status) && (
                            <RequestReceipt t={t} language={language} kind="access" requestId={r.id} loadReceipt={accessAPI.getRequestReceipt} />
                          )}
                          {openId === r.id && detail?.request && (
                            <>
                              <RequestHistory t={t} language={language} history={detail.history} />
                              {EDITABLE.includes(detail.request.status) && (
                                <RequestAttachments t={t} language={language} request={detail.request} onChanged={onChanged} />
                              )}
                              {EDITABLE.includes(detail.request.status) && (
                                <RequestEditor
                                  key={detail.request.id}
                                  t={t}
                                  request={detail.request}
                                  policy={policyFor(detail.request.capability)}
                                  onChanged={onChanged}
                                  onClose={closeEditor}
                                />
                              )}
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* G1-D11: the history section used to sit inside the
                    <div hidden> wrapper below and never rendered. It now
                    closes that wrapper first, so the history shows while
                    the legacy resume/apply sections stay hidden. */}
                </div>

                {/* G1-B11: one chronological access history merging the
                    per-request decision timelines and the grant changes,
                    so the applicant sees what happened to their access
                    and when without opening each request. */}
                <section aria-labelledby="access-history-title">
                  <h2 id="access-history-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.accessHistoryTitle', { ns: NS })}</h2>
                  {history.length === 0 ? (
                    <p className="text-sm text-muted">{t('progressiveAccess.accessHistoryEmpty', { ns: NS })}</p>
                  ) : (
                    <ol className="space-y-1.5">
                      {history.map((event, index) => (
                        <li key={`${event.kind}-${event.requestId || event.grantId}-${event.at}-${index}`} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                          <time dateTime={event.at} className="text-muted">{formatDate(event.at, language)}</time>
                          <span className="font-medium text-content">{capabilityLabel(t, event.capability)}</span>
                          <span className="text-muted">
                            {event.kind === 'audience'
                              ? t(`progressiveAccess.historyAudience.${event.action}`, { ns: NS, defaultValue: event.action })
                              : event.kind === 'grant'
                                ? (event.action === 'granted'
                                  ? t('progressiveAccess.historyGranted', { ns: NS })
                                  : t(`progressiveAccess.grantStatus.${event.action}`, { ns: NS, defaultValue: event.action }))
                                : t(`progressiveAccess.historyAction.${event.action}`, { ns: NS, defaultValue: event.action })}
                          </span>
                          {event.publicReasonCode && (
                            <span className="text-muted">{t(`progressiveAccess.reasons.${event.publicReasonCode}`, { ns: NS, defaultValue: '' })}</span>
                          )}
                          {event.kind === 'audience' && (
                            <span className="text-muted">{t('progressiveAccess.historyAudienceScope', { ns: NS, datasets: (event.datasets || []).join(', ') || '—', count: (event.entityIds || []).length })}</span>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                </section>

                {/* G1-D11: re-open the hidden wrapper for the legacy apply
                    section below; only the history section moved out. */}
                <div hidden>
                {applyable.length > 0 && (
                  <section aria-labelledby="access-apply-title">
                    <h2 id="access-apply-title" className="mb-2 text-lg font-semibold text-content">{t('progressiveAccess.applyTitle', { ns: NS })}</h2>
                    <ul className="space-y-2">
                      {applyable.map((p) => (
                        <li key={p.capability} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-content">{capabilityLabel(t, p.capability)}</p>
                            <p className="text-xs text-muted">{t(`progressiveAccess.capabilityHelp.${p.capability}`, { ns: NS, defaultValue: '' })}</p>
                          </div>
                          <button type="button" disabled={busy} onClick={() => startApplication(p.capability)} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-solid hover:opacity-90 disabled:opacity-50" data-track="ui.access.applications.apply">
                            {t(p.capability === resumeCapability ? 'progressiveAccess.actions.continue' : 'progressiveAccess.actions.apply', { ns: NS })}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
      {!embedded && <Footer />}

      {withdrawTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation" onClick={() => !busy && setWithdrawTarget(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="access-withdraw-title" className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 text-content shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 id="access-withdraw-title" className="text-lg font-semibold text-content">{t('progressiveAccess.withdrawTitle', { ns: NS })}</h2>
            <p className="mt-2 text-sm text-muted">{t('progressiveAccess.withdrawConfirm', { ns: NS, capability: capabilityLabel(t, withdrawTarget.capability) })}</p>
            <div className="mt-5 flex gap-3">
              <button type="button" disabled={busy} onClick={() => setWithdrawTarget(null)} className="flex-1 rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-content hover:bg-surface-2 disabled:opacity-50" data-track="ui.access.applications.withdraw_cancel">
                {t('progressiveAccess.actions.cancel', { ns: NS })}
              </button>
              <button type="button" disabled={busy} onClick={confirmWithdraw} className="flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-on-solid hover:opacity-90 disabled:opacity-50" style={{ background: 'var(--color-error)' }} data-track="ui.access.applications.withdraw_confirm">
                {t('progressiveAccess.actions.confirmWithdraw', { ns: NS })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
