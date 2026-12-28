// Admin → Access applications (progressive access WP-012 client).
// Reviewer queue and decision panel over /api/admin/access-requests. The
// server decides authority on every call (scoped queue, 404 resource
// hiding, self-review ban, version + evidence checks); this page only
// renders what it is given and sends the version it rendered.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { accessAPI } from '../../api/access';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import { adminListProvisioningRequests, adminDecideProvisioningRequest, adminClaimProvisioningRequest, adminTransferProvisioningRequest, adminEscalateProvisioningRequest, adminListProvisioningReviewers, adminGetProvisioningRequest, adminLinkProvisioningDuplicate, adminUnlinkProvisioningDuplicate, adminEditProvisioningDecisionNote, adminSaveProvisioningPrivateNote, adminGetProvisioningDisclosurePreview, adminGetProvisioningRetention, adminHandoffProvisioningRequest, adminSetProvisioningManifest, adminReportProvisioningIssuance, adminVerifyProvisioningActivation, adminAcknowledgeProvisioningRequest, adminFileProvisioningException, adminResolveProvisioningException, adminListProvisioningExceptions } from '../../api/signupProvisioning';

const NS = 'common';
// G17-A6: 'open' (submitted + in_review + needs_information) leads and is
// the default, so claimed work (in_review) never vanishes from the queue
// and Owner: Mine shows the reviewer's claimed cases.
const STATUSES = ['open', 'submitted', 'in_review', 'needs_information', 'approved', 'declined', 'withdrawn'];
// D-1030: provisioning program filter. Kinds are the provisioning half's
// program dimension, localized via progressiveAccess.provisioning.kinds.*.
const PROV_KINDS = ['staff_reviewer', 'staff_support', 'staff_operations', 'device', 'service_account', 'partner_application'];
// D-1060 (Group 17 slice 7, 882): the owning-team registry, mirrored
// from server/services/access/provisioningTeams.js.
const PROV_TEAMS = ['admin_accounts', 'platform_credentials', 'partnerships', 'operations'];
// D-1060: the default team per kind, mirrored from the same server file.
const DEFAULT_TEAM_BY_KIND = {
  staff_reviewer: 'admin_accounts', staff_support: 'admin_accounts', staff_operations: 'admin_accounts',
  device: 'platform_credentials', service_account: 'platform_credentials', partner_application: 'partnerships',
};
const REASONS = ['review_complete', 'service_area_required', 'service_categories_required', 'identity_verification_required',
  'business_details_required', 'ownership_not_verified', 'duplicate_request', 'not_eligible_in_market', 'policy_not_met', 'other_contact_support'];
const errorCode = (err) => err?.response?.data?.code || null;

// D-1033: waiting time rendered in the reviewer's locale from the
// read-time ageSeconds the server returns. Largest whole unit wins.
function formatWait(ageSeconds, locale) {
  if (ageSeconds == null) return '';
  const rtf = new Intl.RelativeTimeFormat(locale || 'en', { numeric: 'auto' });
  if (ageSeconds >= 86400) return rtf.format(-Math.floor(ageSeconds / 86400), 'day');
  if (ageSeconds >= 3600) return rtf.format(-Math.floor(ageSeconds / 3600), 'hour');
  return rtf.format(-Math.max(1, Math.floor(ageSeconds / 60)), 'minute');
}

// D-1032: derived priority marker. Levels are server-computed; this only
// maps them to a visible badge.
const PRIORITY_BADGE = {
  urgent: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  high: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  standard: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
  waiting: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
};

function PriorityBadge({ t, priority }) {
  if (!priority) return null;
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${PRIORITY_BADGE[priority.level] || PRIORITY_BADGE.standard}`}>
      {t(`progressiveAccess.admin.triage.priority.${priority.level}`, { ns: NS })}
    </span>
  );
}

// Reviewer 851-900 re-audit (2026-12-22): every date on this page renders
// in the reviewer's chosen locale, never the browser default. The old
// locale-less date calls disagreed with
// the catalog language around them.
function formatDate(value, locale) {
  return value ? new Date(value).toLocaleDateString(locale || 'en') : '';
}
function formatDateTime(value, locale) {
  return value ? new Date(value).toLocaleString(locale || 'en') : '';
}
// Appending a cursor page never duplicates a row already shown, so a
// double-clicked Load more (or a retry of the same page) cannot render
// the same case twice.
function appendUnique(prev, next, keyOf = (row) => String(row.id)) {
  const seen = new Set(prev.map(keyOf));
  return [...prev, ...(next || []).filter((row) => !seen.has(keyOf(row)))];
}

// D-2540 (Reviewer 851-900 second re-audit): one honest failed state
// with retry for every reviewer section. A failed load is never a
// dead-end message the reviewer can only escape by reloading the page.
function LoadFailed({ t, onRetry, track }) {
  return (
    <div role="alert" className="space-y-2 text-sm">
      <p className="text-fg-gray dark:text-gray-300">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
      <button type="button" onClick={onRetry} className="rounded-lg border border-gray-300 px-3 py-1.5 dark:border-gray-600" data-track={track}>
        {t('progressiveAccess.actions.retry', { ns: NS })}
      </button>
    </div>
  );
}

function formatAnswer(value) {
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object') return Object.values(value).filter(Boolean).join(', ');
  return value === undefined || value === null ? '' : String(value);
}

export function DecisionPanel({ t, locale, data, onDecided, onReload, onOpen, draft, onDraftChange }) {
  const req = data.request;
  // D-1051 (Group 17 slice 5, 873): the decide draft lives in the
  // parent keyed by request id, so a reload that remounts this panel
  // (the parent keys it by id + version) restores the draft instead of
  // wiping it. The parent clears the draft when the case is decided.
  const [reasonCode, setReasonCode] = useState(draft?.reasonCode || 'review_complete');
  const [note, setNote] = useState(draft?.note || '');
  const [infoRequest, setInfoRequest] = useState(draft?.infoRequest || '');
  // D-1044/D-1046 (Group 17 slice 4, 866/868): question template picker
  // and due date for the information request. The template body is
  // resolved from the locale catalog and sent as the final text; the
  // due date is a calendar date 1-90 days out.
  const [templateKey, setTemplateKey] = useState(draft?.templateKey || 'custom');
  const [dueDate, setDueDate] = useState(draft?.dueDate || '');
  // D-1049 (Group 17 slice 5, 871): the approval confirmation step.
  // Approve/decline arm it; only the confirm button decides.
  const [confirmDecision, setConfirmDecision] = useState(null);
  // D-1051 (873): a version conflict keeps the draft and shows what
  // changed; the reviewer reloads explicitly from the banner.
  const [conflict, setConflict] = useState(null);
  useEffect(() => {
    if (onDraftChange) onDraftChange({ reasonCode, note, infoRequest, templateKey, dueDate });
  }, [reasonCode, note, infoRequest, templateKey, dueDate, onDraftChange]);
  const [templates, setTemplates] = useState([]);
  const [templatesFailed, setTemplatesFailed] = useState(false);
  const [remindBusy, setRemindBusy] = useState(false);
  // A failed template load is not an empty picker: free text still works,
  // and the reviewer can retry instead of silently losing the templates.
  const loadTemplates = useCallback(() => {
    if (!(req.reviewerActions || []).includes('request_information')) return;
    setTemplatesFailed(false);
    accessAPI.reviewQuestionTemplates(req.capability)
      .then((d) => setTemplates(d.templates || []))
      .catch(() => { setTemplates([]); setTemplatesFailed(true); });
  }, [req.id, req.capability, req.reviewerActions]);
  useEffect(() => { loadTemplates(); }, [loadTemplates]);
  const dueMin = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const dueMax = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  const pickTemplate = (key) => {
    setTemplateKey(key);
    if (key && key !== 'custom') setInfoRequest(t(`progressiveAccess.questionTemplates.${key}.body`, { ns: NS }));
    else setInfoRequest('');
  };
  const [audienceConfirmed, setAudienceConfirmed] = useState(false);
  // D-1043 (Group 17 slice 3, 865): duplicate link/unlink state. The
  // server re-checks the version on every call; a conflict reloads the
  // detail so the reviewer links against the current case.
  const [linkBusy, setLinkBusy] = useState(false);
  // D-1040 (Group 17 slice 3, 862): which attachment download is in
  // flight, so the button shows its own busy state.
  const [downloadBusy, setDownloadBusy] = useState(null);
  const attachmentRequest = useRef(null);
  useLayoutEffect(() => () => { attachmentRequest.current?.abort(); attachmentRequest.current = null; }, [req.id,req.version]);
  // 740 (D-783): retained scope — datasets/entities from the prior
  // audience the reviewer explicitly keeps. Both start empty: nothing
  // is retained by default, retention is a deliberate check.
  const [retainedDatasets, setRetainedDatasets] = useState([]);
  const [retainedEntityIds, setRetainedEntityIds] = useState([]);
  const [busy, setBusy] = useState(false);
  // D-1035 (Group 17 slice 2, 857): transfer picker state. The eligible
  // reviewers load only when this case can be transferred.
  const [reviewers, setReviewers] = useState([]);
  const [reviewersFailed, setReviewersFailed] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  // A failed reviewer load must not look like "nobody is eligible".
  const loadReviewers = useCallback(() => {
    if (!data.canTransfer) return;
    setReviewersFailed(false);
    accessAPI.reviewReviewers(req.id)
      .then((d) => setReviewers(d.reviewers || []))
      .catch(() => { setReviewers([]); setReviewersFailed(true); });
  }, [req.id, data.canTransfer]);
  useEffect(() => { loadReviewers(); }, [loadReviewers]);
  const keys = useRef({});
  const keyFor = (action) => {
    const k = `${action}:${req.version}`;
    if (!keys.current[k]) keys.current[k] = crypto.randomUUID();
    return keys.current[k];
  };

  // D-1050 (Group 17 slice 5, 872): a decline defaults to
  // policy_not_met, never review_complete. G17-A3: an information
  // request sends no reason code at all; it is not a decision.
  const startConfirm = (decision) => {
    if (decision === 'decline' && reasonCode === 'review_complete') setReasonCode('policy_not_met');
    setConfirmDecision(decision);
  };

  // D-1051 (873): a version conflict keeps the draft in place and shows
  // what changed; the reviewer reloads explicitly from the banner.
  const showConflict = (err) => {
    setConfirmDecision(null);
    setConflict(err?.response?.data?.current || { status: req.status, version: req.version });
  };

  const decide = async (decision) => {
    setBusy(true);
    try {
      await accessAPI.reviewDecide(req.id, {
        decision,
        expectedVersion: req.version,
        evidenceRevision: req.evidenceRevision,
        reasonCode: decision === 'approve' || decision === 'decline' ? reasonCode : undefined,
        note: note.trim() || undefined,
        informationRequest: decision === 'request_information' ? infoRequest.trim() : undefined,
        // D-1044/D-1046 (Group 17 slice 4, 866/868): the template key
        // and due date ride the information request only.
        templateKey: decision === 'request_information' && templateKey && templateKey !== 'custom' ? templateKey : undefined,
        dueDate: decision === 'request_information' && dueDate ? dueDate : undefined,
        // 740 (D-783): only on approve, and only when the reviewer
        // checked something — an empty retention is the same as none,
        // and sending nothing keeps the approval working if the prior
        // audience vanished between render and decide.
        retainedScope: decision === 'approve' && (retainedDatasets.length || retainedEntityIds.length)
          ? { datasets: retainedDatasets, entityIds: retainedEntityIds }
          : undefined,
      }, keyFor(decision));
      toast.success(t('progressiveAccess.admin.decided', { ns: NS }));
      setConfirmDecision(null);
      setConflict(null);
      onDecided();
    } catch (err) {
      const code = errorCode(err);
      const key = code === 'self_review_forbidden' ? 'admin.errors.selfReview'
        : code === 'not_case_owner' ? 'admin.errors.notOwner'
        : code === 'decision_not_permitted' ? 'admin.errors.notPermitted'
          : code === 'request_version_conflict' ? 'errors.versionConflict'
            : code === 'unknown_capability' ? 'admin.errors.unknownCapability'
            : code === 'policy_changed' ? 'admin.policyChanged'
              : code === 'validation_failed' ? 'errors.validation'
                : 'errors.generic';
      toast.error(t(`progressiveAccess.${key}`, { ns: NS }));
      if (code === 'request_version_conflict') showConflict(err);
      else if (code === 'invalid_transition') onDecided();
    } finally {
      setBusy(false);
    }
  };

  // D-1035/D-1037 (Group 17 slice 2, 857/859): transfer a claimed case
  // to another eligible reviewer; the server notifies the new owner
  // after the transfer commits.
  const transfer = async () => {
    if (!transferTo || transferBusy) return;
    setTransferBusy(true);
    try {
      await accessAPI.reviewTransfer(req.id, { toReviewerId: transferTo, expectedVersion: req.version, note: transferNote.trim() || undefined });
      toast.success(t('progressiveAccess.admin.transfer.transferred', { ns: NS }));
      // D-1051: a transfer bumps the version and reloads the detail;
      // the reload keeps the decide draft (onReload, not onDecided).
      onReload();
    } catch (err) {
      const code = errorCode(err);
      const key = code === 'not_case_owner' ? 'admin.errors.notOwner'
        : code === 'case_unassigned' ? 'admin.errors.caseUnassigned'
          : code === 'self_review_forbidden' ? 'admin.errors.selfReview'
            : code === 'request_version_conflict' ? 'errors.versionConflict'
            : 'errors.generic';
      toast.error(t(`progressiveAccess.${key}`, { ns: NS }));
      if (code === 'request_version_conflict') showConflict(err);
    } finally {
      setTransferBusy(false);
    }
  };

  // D-1047 (Group 17 slice 4, 869): nudge the applicant that the case
  // waits on information. The server enforces the 24-hour cooldown; a
  // 409 means a reminder was sent too soon.
  const remind = async () => {
    if (remindBusy) return;
    setRemindBusy(true);
    try {
      await accessAPI.reviewRemind(req.id, { expectedVersion: req.version }, keyFor('remind'));
      toast.success(t('progressiveAccess.admin.reminder.sentToast', { ns: NS }));
      onReload();
    } catch (err) {
      const code = errorCode(err);
      toast.error(t(code === 'reminder_too_soon' ? 'progressiveAccess.admin.reminder.tooSoon' : 'progressiveAccess.errors.generic', { ns: NS }));
      if (code === 'request_version_conflict') showConflict(err);
    } finally {
      setRemindBusy(false);
    }
  };

  // D-1038: the Claim button shows only when the case can be claimed
  // (submitted, or an escalated case sitting in_review with no owner);
  // an in_review case someone else owns never offers it.
  // G17-A1: a claim reserves the decision. When another reviewer owns
  // the case (and this reviewer is not a super admin) the decide
  // controls are hidden and the owner hint shows instead; the server
  // 403s not_case_owner either way.
  const decideBlocked = data.canDecide === false;
  const actions = (req.reviewerActions || []).filter((a) => (a !== 'claim' || data.canClaim !== false)
    && (!decideBlocked || !['approve', 'decline', 'request_information'].includes(a)));
  const needsInvestorConfirmation = req.capability === 'investor.reporting' && actions.includes('approve');
  // D-1041 (Group 17 slice 3, 863): approval is blocked while the
  // submitted policy version differs from the current one. The server
  // 409s policy_changed; the button is disabled so the block is visible
  // before the reviewer tries.
  const approvalBlocked = data.policyVersion?.approvalBlocked === true;
  const cls = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';

  // D-1043 (Group 17 slice 3, 865): link this case to one of its
  // duplicates, or remove the link. Both write to the immutable
  // decision history; a version conflict reloads the detail.
  const linkDuplicate = async (duplicateOfId) => {
    if (linkBusy) return;
    setLinkBusy(true);
    try {
      await accessAPI.reviewLinkDuplicate(req.id, { duplicateOfId, expectedVersion: req.version });
      toast.success(t('progressiveAccess.admin.duplicates.linked', { ns: NS }));
      onReload();
    } catch (err) {
      const code = errorCode(err);
      const key = code === 'duplicate_cycle' ? 'admin.errors.duplicateCycle'
        : code === 'validation_failed' ? 'admin.errors.notDuplicate'
          : code === 'request_version_conflict' ? 'errors.versionConflict'
            : 'errors.generic';
      toast.error(t(`progressiveAccess.${key}`, { ns: NS }));
      if (code === 'request_version_conflict') showConflict(err);
    } finally {
      setLinkBusy(false);
    }
  };
  const unlinkDuplicate = async () => {
    if (linkBusy) return;
    setLinkBusy(true);
    try {
      await accessAPI.reviewUnlinkDuplicate(req.id, { expectedVersion: req.version });
      toast.success(t('progressiveAccess.admin.duplicates.unlinked', { ns: NS }));
      onReload();
    } catch (err) {
      const code = errorCode(err);
      toast.error(t(code === 'request_version_conflict' ? 'progressiveAccess.errors.versionConflict' : 'progressiveAccess.errors.generic', { ns: NS }));
      if (code === 'request_version_conflict') showConflict(err);
    } finally {
      setLinkBusy(false);
    }
  };

  // D-1040 (Group 17 slice 3, 862): download a supporting file through
  // its signed URL. The storage key never reaches this page.
  const downloadAttachment = async (attachment) => {
    if (attachmentRequest.current || downloadBusy) return;
    const controller=new AbortController();
    const epoch=currentAuthEpoch();
    attachmentRequest.current=controller;
    const current=()=>attachmentRequest.current===controller&&!controller.signal.aborted&&isCurrentAuthEpoch(epoch);
    setDownloadBusy(attachment.id);
    try {
      const d=await accessAPI.reviewAttachmentDownload(req.id,attachment.id,controller.signal);
      if(!current())return;
      if(d?.downloadAuthenticated===true && d.downloadUrl===null) {
        if(!Number.isSafeInteger(d.sizeBytes)||d.sizeBytes<1||d.sizeBytes>10*1024*1024)throw Error('invalid attachment');
        const blob=await accessAPI.reviewAttachmentContent(req.id,attachment.id,controller.signal);
        if(!current())return;
        if(!(blob instanceof Blob)||blob.size!==d.sizeBytes)throw Error('invalid attachment');
        const url=URL.createObjectURL(blob);
        try{
          const link=document.createElement('a');
          link.href=url;link.download=String(d.fileName||'attachment').replace(/[^A-Za-z0-9._-]/g,'_');
          document.body.appendChild(link);
          try{link.click();}finally{link.remove();}
        }finally{setTimeout(()=>URL.revokeObjectURL(url),0);}
      } else if(d?.downloadUrl)window.open(d.downloadUrl,'_blank','noopener');
      else throw Error('attachment unavailable');
    } catch (err) {
      if(!current())return;
      const code = errorCode(err);
      toast.error(t(code === 'attachment_restricted'
        ? 'progressiveAccess.admin.attachments.restrictedDownload'
        : 'progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      if(attachmentRequest.current===controller){
        attachmentRequest.current=null;
        setDownloadBusy(null);
      }
    }
  };

  // D-1054..D-1058 (Group 17 slice 6, 876-880): protect-evidence state.
  // The public reason editor only renders on a decided case; the
  // private note, disclosure preview and retention summary render on
  // any case. A correction bumps the version and reloads the detail.
  const isDecided = req.status === 'approved' || req.status === 'declined';
  const [editReasonCode, setEditReasonCode] = useState(req.publicReasonCode || 'review_complete');
  const [editReasonBusy, setEditReasonBusy] = useState(false);
  const [privateNote, setPrivateNote] = useState(data.privateNote?.note || '');
  const [privateNoteBusy, setPrivateNoteBusy] = useState(false);
  // G17-B11: the note version this reviewer read. Saving names it, so
  // a note another reviewer saved in the meantime is never silently
  // overwritten; a 409 carries the current note to review first.
  const [privateNoteVersion, setPrivateNoteVersion] = useState(data.privateNote?.version ?? null);
  const [privateNoteConflict, setPrivateNoteConflict] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [retentionSummary, setRetentionSummary] = useState(null);
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [restrictBusy, setRestrictBusy] = useState(null);

  const savePublicReason = async () => {
    if (editReasonBusy || editReasonCode === req.publicReasonCode) return;
    setEditReasonBusy(true);
    try {
      await accessAPI.reviewEditPublicReason(req.id, { reasonCode: editReasonCode, expectedVersion: req.version }, keyFor('public-reason'));
      toast.success(t('progressiveAccess.admin.publicReason.saved', { ns: NS }));
      onReload();
    } catch (err) {
      const code = errorCode(err);
      toast.error(t(code === 'request_version_conflict' ? 'progressiveAccess.errors.versionConflict' : 'progressiveAccess.errors.generic', { ns: NS }));
      if (code === 'request_version_conflict') showConflict(err);
    } finally {
      setEditReasonBusy(false);
    }
  };
  const savePrivateNote = async () => {
    if (privateNoteBusy) return;
    setPrivateNoteBusy(true);
    try {
      const saved = await accessAPI.reviewSavePrivateNote(req.id, { note: privateNote, expectedVersion: privateNoteVersion });
      setPrivateNoteVersion(saved?.privateNote?.version ?? null);
      setPrivateNoteConflict(null);
      toast.success(t('progressiveAccess.admin.privateNote.saved', { ns: NS }));
      onReload();
    } catch (err) {
      if (errorCode(err) === 'private_note_conflict') {
        // Keep the draft, show the newer saved note, and re-base the
        // expected version on it: saving again is now an informed
        // overwrite, not a silent one.
        const current = err?.response?.data?.current || null;
        setPrivateNoteConflict(current || { note: null });
        setPrivateNoteVersion(current?.version ?? null);
        toast.error(t('progressiveAccess.admin.privateNote.conflict', { ns: NS }));
      } else {
        toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
      }
    } finally {
      setPrivateNoteBusy(false);
    }
  };
  const setAttachmentRestricted = async (attachment, restricted) => {
    if (restrictBusy) return;
    setRestrictBusy(attachment.id);
    try {
      await accessAPI.reviewSetAttachmentRestricted(req.id, attachment.id, { restricted }, keyFor(`restrict-${attachment.id}`));
      toast.success(t(restricted ? 'progressiveAccess.admin.attachments.restricted' : 'progressiveAccess.admin.attachments.unrestricted', { ns: NS }));
      onReload();
    } catch (err) {
      const code = errorCode(err);
      toast.error(t(code === 'not_case_owner' ? 'progressiveAccess.admin.errors.notOwner'
        : code === 'request_version_conflict' ? 'progressiveAccess.errors.versionConflict' : 'progressiveAccess.errors.generic', { ns: NS }));
      if (code === 'request_version_conflict') showConflict(err);
    } finally {
      setRestrictBusy(null);
    }
  };
  const loadPreview = async () => {
    if (previewBusy) return;
    setPreviewBusy(true);
    try { setPreview(await accessAPI.reviewDisclosurePreview(req.id)); }
    catch { toast.error(t('progressiveAccess.errors.generic', { ns: NS })); }
    finally { setPreviewBusy(false); }
  };
  const loadRetention = async () => {
    if (retentionBusy) return;
    setRetentionBusy(true);
    try { setRetentionSummary(await accessAPI.reviewRetention(req.id)); }
    catch { toast.error(t('progressiveAccess.errors.generic', { ns: NS })); }
    finally { setRetentionBusy(false); }
  };

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
          {t(`progressiveAccess.capabilities.${req.capability}`, { ns: NS, defaultValue: req.capability })}
        </h2>
        <p className="text-sm text-fg-gray dark:text-gray-300">
          {t(`progressiveAccess.status.${req.status}`, { ns: NS, defaultValue: req.status })}
        </p>
        <p className="text-sm text-fg-gray dark:text-gray-300">
          {req.assignedReviewerName
            ? t('progressiveAccess.admin.assignedTo', { ns: NS, name: req.assignedReviewerName })
            : t('progressiveAccess.admin.unassigned', { ns: NS })}
        </p>
        {req.escalationReason && (
          <p className="text-sm text-amber-700 dark:text-amber-300" dir="auto">
            {t('progressiveAccess.admin.escalated', { ns: NS, reason: req.escalationReason })}
          </p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          <PriorityBadge t={t} priority={req.priority} />
          {req.ageSeconds != null && (
            <span className="text-xs text-fg-gray dark:text-gray-300">{formatWait(req.ageSeconds, locale)}</span>
          )}
        </p>
      </header>

      <section aria-labelledby="ar-applicant">
        <h3 id="ar-applicant" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.applicant', { ns: NS })}</h3>
        <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
          <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.applicant', { ns: NS })}</dt>
          <dd className="text-gray-900 dark:text-gray-100">{req.applicant.displayName || req.applicant.id}</dd>
          <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.emailVerified', { ns: NS })}</dt>
          <dd>{t(req.applicant.emailVerified ? 'progressiveAccess.admin.yes' : 'progressiveAccess.admin.no', { ns: NS })}</dd>
          <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.identityVerified', { ns: NS })}</dt>
          <dd>{t(req.applicant.identityVerified ? 'progressiveAccess.admin.yes' : 'progressiveAccess.admin.no', { ns: NS })}</dd>
          <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.currentAccess', { ns: NS })}</dt>
          <dd>{(data.currentAccess || []).map((c) => t(`progressiveAccess.capabilities.${c}`, { ns: NS, defaultValue: c })).join(', ')}</dd>
        </dl>
      </section>

      <section aria-labelledby="ar-answers">
        <h3 id="ar-answers" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.answers', { ns: NS })}</h3>
        <dl className="mt-1 space-y-1 text-sm">
          {(data.fieldReview?.fields || data.policy?.form?.fields || []).map((f) => {
            const reviewed = data.fieldReview?.fields?.find((rf) => rf.name === f.name);
            const value = reviewed ? reviewed.value : req.answers?.[f.name];
            return (
              <div key={f.name} className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                <dt className="text-fg-gray-muted">{t(`progressiveAccess.fields.${f.name}`, { ns: NS, defaultValue: f.name })}</dt>
                <dd className="break-words text-gray-900 dark:text-gray-100 sm:col-span-2" dir="auto">
                  {formatAnswer(value)}
                  {reviewed && !reviewed.valid && (
                    <span className="ml-2 text-xs font-semibold text-red-700 dark:text-red-300">
                      {reviewed.issue === 'required'
                        ? t('progressiveAccess.admin.fieldReview.missing', { ns: NS })
                        : t('progressiveAccess.admin.fieldReview.invalid', { ns: NS, issue: reviewed.issue })}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
          {(data.fieldReview?.unknownFields || []).map((f) => (
            <div key={`unknown-${f.name}`} className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{f.name}</dt>
              <dd className="break-words text-gray-900 dark:text-gray-100 sm:col-span-2" dir="auto">
                {formatAnswer(f.value)}
                <span className="ml-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  {t('progressiveAccess.admin.fieldReview.notInPolicy', { ns: NS })}
                </span>
              </dd>
            </div>
          ))}
        </dl>
        {data.fieldReview && (
          <p className={`mt-2 text-xs ${data.fieldReview.answersValid ? 'text-fg-gray dark:text-gray-300' : 'font-semibold text-red-700 dark:text-red-300'}`} role="note">
            {data.fieldReview.answersValid
              ? t('progressiveAccess.admin.fieldReview.allValid', { ns: NS })
              : t('progressiveAccess.admin.fieldReview.hasIssues', { ns: NS })}
          </p>
        )}
      </section>

      {data.policyVersion && (
        <section aria-labelledby="ar-policy-version">
          <h3 id="ar-policy-version" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.policyVersion.title', { ns: NS })}</h3>
          <dl className="mt-1 space-y-1 text-sm">
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.policyVersion.submitted', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">{data.policyVersion.submittedVersion || '—'}</dd>
            </div>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.policyVersion.current', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">{data.policyVersion.currentVersion || '—'}</dd>
            </div>
          </dl>
          {data.policyVersion.changed && (
            <p className="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-300" role="note">
              {t('progressiveAccess.admin.policyVersion.changed', { ns: NS })}
              {' '}
              {t('progressiveAccess.admin.policyVersion.blocked', { ns: NS })}
            </p>
          )}
        </section>
      )}

      <section aria-labelledby="ar-timeline">
        <h3 id="ar-timeline" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.timeline.title', { ns: NS })}</h3>
        <ol className="mt-1 space-y-1 text-xs text-fg-gray dark:text-gray-300">
          {(data.timeline || data.history || []).map((e, index) => {
            const kind = e.kind || e.action;
            const at = e.at || e.created_at;
            const status = e.toStatus || e.to_status;
            return (
              <li key={e.id || `${kind}-${at}-${index}`}>
                {at ? `${formatDateTime(at, locale)} · ` : ''}
                {kind === 'related_request' ? (
                  <span>
                    {t('progressiveAccess.admin.timeline.relatedRequest', { ns: NS })}
                    {' '}
                    {t(`progressiveAccess.capabilities.${e.capability}`, { ns: NS, defaultValue: e.capability })}
                    {' · '}
                    {t(`progressiveAccess.status.${e.status}`, { ns: NS, defaultValue: e.status })}
                  </span>
                ) : (
                  <span>
                    {t(`progressiveAccess.historyAction.${kind}`, { ns: NS, defaultValue: kind })}
                    {e.actorName ? ` · ${e.actorName}` : ''}
                    {status ? ` · ${t(`progressiveAccess.status.${status}`, { ns: NS, defaultValue: status })}` : ''}
                    {e.note ? <span dir="auto"> · {e.note}</span> : null}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {data.informationRound && (
        <section aria-labelledby="ar-information">
          <h3 id="ar-information" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.information.title', { ns: NS })}</h3>
          <dl className="mt-1 space-y-1 text-sm">
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.information.question', { ns: NS })}</dt>
              <dd className="break-words text-gray-900 dark:text-gray-100 sm:col-span-2" dir="auto">{data.informationRound.question}</dd>
            </div>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.information.askedBy', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">
                {data.informationRound.askedByName || data.informationRound.askedBy || '—'}
                {data.informationRound.askedAt ? ` · ${formatDate(data.informationRound.askedAt, locale)}` : ''}
              </dd>
            </div>
            {data.informationRound.templateKey && (
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.infoRequest.template', { ns: NS })}</dt>
                <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">{t(`progressiveAccess.questionTemplates.${data.informationRound.templateKey}.title`, { ns: NS, defaultValue: data.informationRound.templateKey })}</dd>
              </div>
            )}
            {data.informationRound.dueAt && (
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.infoRequest.dueDate', { ns: NS })}</dt>
                <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">
                  {formatDate(data.informationRound.dueAt, locale)}
                  {data.informationRound.overdue && (
                    <span className="ml-2 text-xs font-semibold text-red-700 dark:text-red-300">{t('progressiveAccess.admin.overdue', { ns: NS })}</span>
                  )}
                </dd>
              </div>
            )}
          </dl>
          {data.informationRound.status === 'answered' ? (
            <>
              <p className="mt-2 text-xs text-fg-gray dark:text-gray-300">
                {t('progressiveAccess.admin.information.responded', { ns: NS, date: data.informationRound.respondedAt ? formatDate(data.informationRound.respondedAt, locale) : '' })}
              </p>
              {(data.informationRound.changedFields || []).length === 0 ? (
                <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.information.noChanges', { ns: NS })}</p>
              ) : (
                <dl className="mt-2 space-y-1 text-sm">
                  {data.informationRound.changedFields.map((c) => (
                    <div key={c.field} className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                      <dt className="text-fg-gray-muted">{t(`progressiveAccess.fields.${c.field}`, { ns: NS, defaultValue: c.field })}</dt>
                      <dd className="break-words text-gray-900 dark:text-gray-100 sm:col-span-2" dir="auto">
                        {formatAnswer(c.before)} → {formatAnswer(c.after)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          ) : (
            <div className="mt-2 space-y-1 text-sm">
              <p className="text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.information.waiting', { ns: NS })}</p>
              {req.status === 'needs_information' && (
                <>
                  <p className="text-xs text-fg-gray dark:text-gray-300">
                    {t('progressiveAccess.admin.reminder.sent', { ns: NS, count: data.informationRound.reminderCount || 0 })}
                    {data.informationRound.lastReminderAt ? ` · ${t('progressiveAccess.admin.reminder.lastSent', { ns: NS, date: formatDateTime(data.informationRound.lastReminderAt, locale) })}` : ''}
                  </p>
                  <button
                    type="button"
                    disabled={remindBusy || (data.informationRound.nextReminderAt && new Date(data.informationRound.nextReminderAt).getTime() > Date.now())}
                    onClick={remind}
                    className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85"
                    data-track="ui.admin.access_requests.remind"
                  >
                    {t('progressiveAccess.admin.reminder.send', { ns: NS })}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="ar-attachments">
        <h3 id="ar-attachments" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.attachments.title', { ns: NS })}</h3>
        {(data.attachments || []).length === 0 ? (
          <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.attachments.empty', { ns: NS })}</p>
        ) : (
          <ul className="mt-1 space-y-2 text-sm">
            {(data.attachments || []).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words text-gray-900 dark:text-gray-100" dir="auto">
                  {a.fileName}
                  {a.restricted && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                      {t('progressiveAccess.admin.attachments.restrictedBadge', { ns: NS })}
                    </span>
                  )}
                  <span className="ml-2 text-xs text-fg-gray dark:text-gray-300">
                    {t('progressiveAccess.admin.attachments.sizeKb', { ns: NS, kb: Math.max(1, Math.round((a.sizeBytes || 0) / 1024)) })}
                    {a.createdAt ? ` · ${formatDate(a.createdAt, locale)}` : ''}
                  </span>
                </span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={restrictBusy === a.id || a.canRestrict === false}
                    onClick={() => setAttachmentRestricted(a, !a.restricted)}
                    className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                    data-track="ui.admin.access_requests.attachment_restrict"
                  >
                    {a.restricted
                      ? t('progressiveAccess.admin.attachments.unrestrict', { ns: NS })
                      : t('progressiveAccess.admin.attachments.restrict', { ns: NS })}
                  </button>
                  <button
                    type="button"
                    disabled={downloadBusy === a.id || a.canDownload === false}
                    onClick={() => downloadAttachment(a)}
                    className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                    data-track="ui.admin.access_requests.attachment_download"
                  >
                    {a.canDownload === false
                      ? t('progressiveAccess.admin.attachments.restrictedDownload', { ns: NS })
                      : t('progressiveAccess.admin.attachments.download', { ns: NS })}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {(data.attachments || []).some((a) => a.canRestrict === false) && (
          <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.attachments.restrictOwnerOnly', { ns: NS })}</p>
        )}
      </section>

      {isDecided && (
        <section aria-labelledby="ar-public-reason">
          <h3 id="ar-public-reason" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.publicReason.title', { ns: NS })}</h3>
          <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.publicReason.help', { ns: NS })}</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="block text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.reasonCode', { ns: NS })}
              <select className={cls} value={editReasonCode} onChange={(e) => setEditReasonCode(e.target.value)}>
                {REASONS.map((r) => <option key={r} value={r}>{t(`progressiveAccess.reasons.${r}`, { ns: NS })}</option>)}
              </select>
            </label>
            <button
              type="button"
              disabled={editReasonBusy || editReasonCode === req.publicReasonCode}
              onClick={savePublicReason}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
              data-track="ui.admin.access_requests.public_reason_save"
            >
              {t('progressiveAccess.admin.publicReason.save', { ns: NS })}
            </button>
          </div>
        </section>
      )}

      <section aria-labelledby="ar-private-note">
        <h3 id="ar-private-note" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.privateNote.title', { ns: NS })}</h3>
        <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.privateNote.help', { ns: NS })}</p>
        <textarea className={cls} rows={2} maxLength={2000} value={privateNote} onChange={(e) => setPrivateNote(e.target.value)} placeholder={t('progressiveAccess.admin.privateNote.placeholder', { ns: NS })} />
        {privateNoteConflict && (
          <div role="alert" className="mt-2 rounded-lg border border-line-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100">
            <p>{t('progressiveAccess.admin.privateNote.conflict', { ns: NS })}</p>
            {privateNoteConflict.note && (
              <>
                <p className="mt-1 font-semibold">{t('progressiveAccess.admin.privateNote.currentSaved', { ns: NS })}</p>
                <p dir="auto">{privateNoteConflict.note}</p>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          disabled={privateNoteBusy}
          onClick={savePrivateNote}
          className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
          data-track="ui.admin.access_requests.private_note_save"
        >
          {t('progressiveAccess.admin.privateNote.save', { ns: NS })}
        </button>
      </section>

      <section aria-labelledby="ar-disclosure">
        <h3 id="ar-disclosure" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.disclosure.title', { ns: NS })}</h3>
        <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.disclosure.help', { ns: NS })}</p>
        <button
          type="button"
          disabled={previewBusy}
          onClick={loadPreview}
          className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
          data-track="ui.admin.access_requests.disclosure_preview"
        >
          {t('progressiveAccess.admin.disclosure.load', { ns: NS })}
        </button>
        {preview && (
          <dl className="mt-2 space-y-1 text-sm">
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.disclosure.status', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">{t(`progressiveAccess.status.${preview.applicantView.status}`, { ns: NS, defaultValue: preview.applicantView.status })}</dd>
            </div>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.disclosure.reason', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">
                {preview.receipt?.reason
                  ? t(`progressiveAccess.reasons.${preview.receipt.reason}`, { ns: NS, defaultValue: preview.receipt.reason })
                  : '—'}
              </dd>
            </div>
            {preview.receipt && (
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.disclosure.reference', { ns: NS })}</dt>
                <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">{preview.receipt.reference}</dd>
              </div>
            )}
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.disclosure.withheld', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">
                {t('progressiveAccess.admin.disclosure.withheldDetail', {
                  ns: NS,
                  privateNote: preview.withheld.privateNotePresent ? t('progressiveAccess.admin.yes', { ns: NS }) : t('progressiveAccess.admin.no', { ns: NS }),
                  internal: preview.withheld.internalHistoryRows,
                  restricted: preview.withheld.restrictedAttachments,
                })}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section aria-labelledby="ar-retention">
        <h3 id="ar-retention" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.retention.title', { ns: NS })}</h3>
        <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.retention.help', { ns: NS })}</p>
        <button
          type="button"
          disabled={retentionBusy}
          onClick={loadRetention}
          className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
          data-track="ui.admin.access_requests.retention_load"
        >
          {t('progressiveAccess.admin.retention.load', { ns: NS })}
        </button>
        {retentionSummary && (
          <dl className="mt-2 space-y-1 text-sm">
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.retention.decisions', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">
                {t('progressiveAccess.admin.retention.keptIndefinitely', { ns: NS })}
                {' · '}
                {t('progressiveAccess.admin.retention.historyRows', { ns: NS, count: retentionSummary.counts.historyRows })}
              </dd>
            </div>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.retention.attachments', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">
                {t('progressiveAccess.admin.retention.keptWithCase', { ns: NS })}
                {' · '}
                {t('progressiveAccess.admin.retention.files', { ns: NS, count: retentionSummary.counts.attachments, kb: Math.max(0, Math.round((retentionSummary.counts.attachmentBytes || 0) / 1024)) })}
              </dd>
            </div>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.retention.privateNote', { ns: NS })}</dt>
              <dd className="text-gray-900 dark:text-gray-100 sm:col-span-2">
                {retentionSummary.counts.privateNotePresent
                  ? t('progressiveAccess.admin.yes', { ns: NS })
                  : t('progressiveAccess.admin.no', { ns: NS })}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section aria-labelledby="ar-duplicates">
        <h3 id="ar-duplicates" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.duplicates.title', { ns: NS })}</h3>
        {data.duplicateOf && (
          <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.duplicates.linkedTo', { ns: NS })}
            {' '}
            <button type="button" onClick={() => onOpen?.(data.duplicateOf.id)} className="font-medium text-primary hover:underline" data-track="ui.admin.access_requests.duplicate_open">
              {data.duplicateOf.applicantName || data.duplicateOf.id}
            </button>
            {' · '}
            {t(`progressiveAccess.status.${data.duplicateOf.status}`, { ns: NS, defaultValue: data.duplicateOf.status })}
            {' '}
            <button type="button" disabled={linkBusy} onClick={unlinkDuplicate} className="ml-2 rounded-lg border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100" data-track="ui.admin.access_requests.duplicate_unlink">
              {t('progressiveAccess.admin.duplicates.unlink', { ns: NS })}
            </button>
          </p>
        )}
        {(data.duplicates || []).length === 0 ? (
          <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.duplicates.empty', { ns: NS })}</p>
        ) : (
          <ul className="mt-1 space-y-2 text-sm">
            {(data.duplicates || []).map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 text-gray-900 dark:text-gray-100">
                  {d.applicantName || d.id}
                  {' · '}
                  {t(`progressiveAccess.status.${d.status}`, { ns: NS, defaultValue: d.status })}
                  {d.sameApplicant ? ` · ${t('progressiveAccess.admin.duplicates.sameApplicant', { ns: NS })}` : ''}
                  {d.submittedAt ? ` · ${formatDate(d.submittedAt, locale)}` : ''}
                </span>
                <span className="flex gap-2">
                  <button type="button" onClick={() => onOpen?.(d.id)} className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100" data-track="ui.admin.access_requests.duplicate_open">
                    {t('progressiveAccess.admin.duplicates.open', { ns: NS })}
                  </button>
                  <button
                    type="button"
                    disabled={linkBusy || (data.duplicateOf && String(data.duplicateOf.id) === String(d.id))}
                    onClick={() => linkDuplicate(d.id)}
                    className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                    data-track="ui.admin.access_requests.duplicate_link"
                  >
                    {t('progressiveAccess.admin.duplicates.link', { ns: NS })}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {decideBlocked && (
        <p className="rounded-lg border border-gray-300 p-3 text-sm text-gray-700 dark:border-gray-600 dark:text-gray-200" role="note">
          {t('progressiveAccess.admin.errors.notOwner', { ns: NS })}
          {req.assignedReviewerName ? ` ${t('progressiveAccess.admin.assignedTo', { ns: NS, name: req.assignedReviewerName })}` : ''}
        </p>
      )}
      {actions.length > 0 && (
        <section aria-labelledby="ar-decide" className="space-y-3">
          <h3 id="ar-decide" className="sr-only">{t('progressiveAccess.admin.title', { ns: NS })}</h3>
          {(actions.includes('approve') || actions.includes('decline')) && (
            <label className="block text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.reasonCode', { ns: NS })}
              <select className={cls} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
                {REASONS.map((r) => <option key={r} value={r}>{t(`progressiveAccess.reasons.${r}`, { ns: NS })}</option>)}
              </select>
            </label>
          )}
          {actions.includes('request_information') && (
            <>
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.infoRequest.template', { ns: NS })}
                <select className={cls} value={templateKey} onChange={(e) => pickTemplate(e.target.value)}>
                  {templates.map((tpl) => (
                    <option key={tpl.key} value={tpl.key}>{t(`progressiveAccess.questionTemplates.${tpl.key}.title`, { ns: NS, defaultValue: tpl.key })}</option>
                  ))}
                </select>
              </label>
              {templatesFailed && (
                <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                  <p className="text-fg-gray dark:text-gray-300">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
                  <button type="button" onClick={loadTemplates} className="rounded-lg border border-gray-300 px-3 py-1.5 dark:border-gray-600" data-track="ui.admin.access_requests.templates_retry">{t('progressiveAccess.actions.retry', { ns: NS })}</button>
                </div>
              )}
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.informationRequest', { ns: NS })}
                <textarea className={cls} rows={2} maxLength={1000} value={infoRequest} onChange={(e) => {
                  setInfoRequest(e.target.value);
                  // G17-A4: the applicant renders a templated question from
                  // its key in their own language. Once the reviewer edits
                  // the text it is their words, not the template, so the
                  // key drops to custom and the stored text is shown.
                  if (templateKey && templateKey !== 'custom'
                    && e.target.value !== t(`progressiveAccess.questionTemplates.${templateKey}.body`, { ns: NS })) {
                    setTemplateKey('custom');
                  }
                }} />
              </label>
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.infoRequest.dueDate', { ns: NS })}
                <input type="date" className={cls} min={dueMin} max={dueMax} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
            </>
          )}
          {needsInvestorConfirmation && (
            <label className="flex items-start gap-2 rounded-lg border border-line-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100">
              <input type="checkbox" checked={audienceConfirmed} onChange={(e) => setAudienceConfirmed(e.target.checked)} className="mt-0.5" />
              <span>{t('progressiveAccess.admin.investorConfirm', { ns: NS })}</span>
            </label>
          )}
          {needsInvestorConfirmation && data.priorAudience && (
            <section aria-labelledby="ar-retained-scope" className="space-y-2 rounded-lg border border-gray-300 p-3 dark:border-gray-600">
              <h3 id="ar-retained-scope" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.retainedScope.title', { ns: NS })}</h3>
              <p className="text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.retainedScope.help', { ns: NS })}</p>
              {(data.priorAudience.datasets || []).length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.retainedScope.datasets', { ns: NS })}</p>
                  {(data.priorAudience.datasets || []).map((dataset) => {
                    const inRequest = (req.answers?.requestedReports || []).includes(dataset);
                    return (
                      <label key={`retained-dataset-${dataset}`} className="mt-1 flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200">
                        <input type="checkbox" checked={retainedDatasets.includes(dataset)} onChange={(e) => setRetainedDatasets((cur) => (e.target.checked ? [...cur, dataset] : cur.filter((d) => d !== dataset)))} className="mt-0.5" />
                        <span>{dataset}{inRequest ? '' : ` — ${t('progressiveAccess.admin.retainedScope.notRequested', { ns: NS })}`}</span>
                      </label>
                    );
                  })}
                </div>
              )}
              {((data.priorAudience.entities || []).length > 0 || (data.priorAudience.entityIds || []).length > 0) && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.retainedScope.entities', { ns: NS })}</p>
                  {(data.priorAudience.entities || []).map((entity) => (
                    <label key={`retained-entity-${entity.id}`} className="mt-1 flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200">
                      <input type="checkbox" checked={retainedEntityIds.includes(entity.id)} onChange={(e) => setRetainedEntityIds((cur) => (e.target.checked ? [...cur, entity.id] : cur.filter((id) => id !== entity.id)))} className="mt-0.5" />
                      <span>{entity.name}</span>
                    </label>
                  ))}
                  {(data.priorAudience.entityIds || []).filter((id) => !(data.priorAudience.entities || []).some((e) => e.id === id)).map((id) => (
                    <label key={`retained-entity-${id}`} className="mt-1 flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200">
                      <input type="checkbox" checked={retainedEntityIds.includes(id)} onChange={(e) => setRetainedEntityIds((cur) => (e.target.checked ? [...cur, id] : cur.filter((kept) => kept !== id)))} className="mt-0.5" />
                      <span>{id}</span>
                    </label>
                  ))}
                </div>
              )}
            </section>
          )}
          <label className="block text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.note', { ns: NS })}
            <textarea className={cls} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {actions.includes('escalate') && (
            <p className="-mt-2 text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.escalateReason', { ns: NS })}</p>
          )}
          {conflict && (
            <div className="rounded-lg border border-line-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100" role="alert">
              <p className="font-semibold">{t('progressiveAccess.decide.conflict.title', { ns: NS })}</p>
              <p className="mt-1 text-xs">{t('progressiveAccess.decide.conflict.body', { ns: NS })}</p>
              <p className="mt-1 text-xs">
                {t('progressiveAccess.decide.conflict.changed', {
                  ns: NS,
                  status: t(`progressiveAccess.status.${conflict.status}`, { ns: NS, defaultValue: conflict.status }),
                  version: conflict.version,
                })}
              </p>
              <button
                type="button"
                onClick={() => { setConflict(null); onReload(); }}
                className="mt-2 rounded-lg border border-line-amber-400 px-3 py-1 text-xs font-semibold disabled:opacity-85"
                data-track="ui.admin.access_requests.conflict_reload"
              >
                {t('progressiveAccess.decide.conflict.reload', { ns: NS })}
              </button>
            </div>
          )}
          {confirmDecision && (
            <div className="space-y-2 rounded-lg border border-gray-300 p-3 dark:border-gray-600" role="group" aria-label={t('progressiveAccess.decide.confirm.title', { ns: NS })}>
              <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.decide.confirm.title', { ns: NS })}</p>
              <dl className="space-y-1 text-sm text-gray-700 dark:text-gray-200">
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                  <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.access', { ns: NS })}</dt>
                  <dd className="sm:col-span-2">{t(`progressiveAccess.capabilities.${req.capability}`, { ns: NS, defaultValue: req.capability })}</dd>
                </div>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                  <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.applicant', { ns: NS })}</dt>
                  <dd className="sm:col-span-2">{req.applicant.displayName || req.applicant.id}</dd>
                </div>
                {req.subjectDisplay?.name && (
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                    <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.subject', { ns: NS })}</dt>
                    <dd className="break-words sm:col-span-2" dir="auto">{req.subjectDisplay.name}</dd>
                  </div>
                )}
                {data.policyVersion?.submittedVersion && (
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                    <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.policyVersion', { ns: NS })}</dt>
                    <dd className="sm:col-span-2">{data.policyVersion.submittedVersion}</dd>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                  <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.reason', { ns: NS })}</dt>
                  <dd className="sm:col-span-2">{t(`progressiveAccess.reasons.${reasonCode}`, { ns: NS })}</dd>
                </div>
                {note.trim() && (
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                    <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.note', { ns: NS })}</dt>
                    <dd className="break-words sm:col-span-2" dir="auto">{note.trim()}</dd>
                  </div>
                )}
                {confirmDecision === 'approve' && (retainedDatasets.length > 0 || retainedEntityIds.length > 0) && (
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                    <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.retainedScope', { ns: NS })}</dt>
                    <dd className="sm:col-span-2">{[...retainedDatasets, ...retainedEntityIds.map((id) => String(id))].join(', ')}</dd>
                  </div>
                )}
              </dl>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => decide(confirmDecision)}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85 ${confirmDecision === 'approve' ? 'bg-solid-emerald' : 'bg-solid-red'}`}
                  data-track={`ui.admin.access_requests.confirm_${confirmDecision}`}
                >
                  {t(`progressiveAccess.decide.confirm.${confirmDecision === 'approve' ? 'approve' : 'decline'}`, { ns: NS })}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDecision(null)}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                  data-track="ui.admin.access_requests.confirm_cancel"
                >
                  {t('progressiveAccess.decide.confirm.cancel', { ns: NS })}
                </button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {actions.map((a) => (
              <button
                key={a}
                type="button"
                disabled={busy || (a === 'request_information' && !infoRequest.trim()) || (a === 'escalate' && !note.trim()) || (a === 'approve' && needsInvestorConfirmation && !audienceConfirmed) || (a === 'approve' && approvalBlocked)}
                onClick={() => ((a === 'approve' || a === 'decline') ? startConfirm(a) : decide(a))}
                className={`rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-85 ${a === 'approve' ? 'bg-solid-emerald text-on-solid' : a === 'decline' ? 'bg-solid-red text-on-solid' : 'border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-gray-100'}`}
                data-track={`ui.admin.access_requests.${a}`}
              >
                {t(`progressiveAccess.admin.actions.${a}`, { ns: NS })}
              </button>
            ))}
          </div>
        </section>
      )}
      {data.canTransfer && (
        <section aria-labelledby="ar-transfer" className="space-y-3">
          <h3 id="ar-transfer" className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.transfer.title', { ns: NS })}</h3>
          <label className="block text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.transfer.toReviewer', { ns: NS })}
            <select className={cls} value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
              <option value="">{t('progressiveAccess.admin.transfer.chooseReviewer', { ns: NS })}</option>
              {reviewers.map((rv) => <option key={rv.id} value={rv.id}>{rv.displayName || rv.email || rv.id}</option>)}
            </select>
          </label>
          {reviewersFailed && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
              <p className="text-fg-gray dark:text-gray-300">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
              <button type="button" onClick={loadReviewers} className="rounded-lg border border-gray-300 px-3 py-1.5 dark:border-gray-600" data-track="ui.admin.access_requests.reviewers_retry">{t('progressiveAccess.actions.retry', { ns: NS })}</button>
            </div>
          )}
          <label className="block text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.transfer.note', { ns: NS })}
            <input className={cls} maxLength={1000} value={transferNote} onChange={(e) => setTransferNote(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={!transferTo || transferBusy}
            onClick={transfer}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
            data-track="ui.admin.access_requests.transfer"
          >
            {t('progressiveAccess.admin.transfer.submit', { ns: NS })}
          </button>
        </section>
      )}
    </div>
  );
}

// D-1034/D-1035/D-1038 (Group 17 slice 2, 856/857/860): one provisioning
// row owns its claim/transfer/escalate controls. The server flags
// (canClaim/canTransfer/canEscalate) drive which controls render; the
// approve/decline note still lives in the parent.
function ProvisioningRow({ t, locale, req, provBusy, provNotes, setProvNotes, decideProvisioning, onChanged }) {
  // G17-A5: one idempotency key per action + version, reused on retry,
  // same pattern as the access DecisionPanel keyFor.
  const provKeys = useRef({});
  const provKeyFor = (action) => {
    const k = `${action}:${req.version}`;
    if (!provKeys.current[k]) provKeys.current[k] = crypto.randomUUID();
    return provKeys.current[k];
  };
  const [reviewers, setReviewers] = useState([]);
  const [reviewersLoaded, setReviewersLoaded] = useState(false);
  const [reviewersFailed, setReviewersFailed] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [escReason, setEscReason] = useState('');
  const [busy, setBusy] = useState(null);
  // D-1049/D-1051 (Group 17 slice 5, 871/873): approve/decline arm a
  // confirmation step; a version conflict keeps the note draft (it
  // lives in the parent's provNotes) and shows what changed.
  const [confirmDecision, setConfirmDecision] = useState(null);
  const [conflict, setConflict] = useState(null);
  // Group 19 second half, item 957 (D-1394): the approved scope
  // manifest, recorded in the approve step (or at handoff when none was
  // recorded). The environment defaults to the applicant's declaration;
  // capabilities are one per line.
  const [manifestEnv, setManifestEnv] = useState(req.environment || '');
  const [manifestCapabilities, setManifestCapabilities] = useState('');
  const [manifestNote, setManifestNote] = useState('');
  const buildManifest = () => {
    const capabilities = manifestCapabilities.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!manifestEnv && capabilities.length === 0 && !manifestNote.trim()) return undefined;
    return { environment: manifestEnv || undefined, capabilities, note: manifestNote.trim() || undefined };
  };
  const confirmDecide = async () => {
    if (!confirmDecision || busy === 'decide') return;
    setBusy('decide');
    const result = await decideProvisioning(req, confirmDecision, confirmDecision === 'approved' ? buildManifest() : undefined);
    setBusy(null);
    if (result?.ok) { setConfirmDecision(null); setConflict(null); return; }
    setConfirmDecision(null);
    if (result?.conflict) setConflict(result.conflict);
  };
  // D-1042/D-1043 (Group 17 slice 3, 864/865): the expandable detail —
  // timeline and duplicates — loads on demand, not with the queue.
  const [showDetail, setShowDetail] = useState(false);
  const [provDetail, setProvDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  // D-1054..D-1058 (Group 17 slice 6, 876-880): protect-evidence state
  // for the provisioning half. The decision-note editor only renders
  // on a decided row; the private note, disclosure preview and
  // retention summary render on any row.
  const [decisionNoteEdit, setDecisionNoteEdit] = useState('');
  const [provPrivateNote, setProvPrivateNote] = useState('');
  const [provPrivateNoteVersion, setProvPrivateNoteVersion] = useState(null);
  const [provPrivateNoteConflict, setProvPrivateNoteConflict] = useState(null);
  const [provPreview, setProvPreview] = useState(null);
  const [provPreviewBusy, setProvPreviewBusy] = useState(false);
  const [provRetention, setProvRetention] = useState(null);
  const [provRetentionBusy, setProvRetentionBusy] = useState(false);
  useEffect(() => {
    if (provDetail) {
      setDecisionNoteEdit(provDetail.request?.decisionNote || '');
      setProvPrivateNote(provDetail.privateNote?.note || '');
      setProvPrivateNoteVersion(provDetail.privateNote?.version ?? null);
      setProvPrivateNoteConflict(null);
      setProvPreview(null);
      setProvRetention(null);
    }
  }, [provDetail]);
  const saveDecisionNote = async () => {
    if (busy === 'decision-note' || !decisionNoteEdit.trim()) return;
    setBusy('decision-note');
    try {
      await adminEditProvisioningDecisionNote(req.id, decisionNoteEdit.trim(), req.version, provKeyFor('decision-note'));
      toast.success(t('progressiveAccess.admin.publicReason.saved', { ns: NS }));
      await loadDetail();
      onChanged();
    } catch (err) {
      const code = errorCode(err);
      if (code === 'request_version_conflict') {
        toast.error(t('progressiveAccess.errors.versionConflict', { ns: NS }));
        onChanged();
      } else toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally { setBusy(null); }
  };
  const saveProvPrivateNote = async () => {
    if (busy === 'private-note') return;
    setBusy('private-note');
    try {
      const saved = await adminSaveProvisioningPrivateNote(req.id, provPrivateNote, provPrivateNoteVersion);
      setProvPrivateNoteVersion(saved?.privateNote?.version ?? null);
      setProvPrivateNoteConflict(null);
      toast.success(t('progressiveAccess.admin.privateNote.saved', { ns: NS }));
    } catch (err) {
      if (errorCode(err) === 'private_note_conflict') {
        const current = err?.response?.data?.current || null;
        setProvPrivateNoteConflict(current || { note: null });
        setProvPrivateNoteVersion(current?.version ?? null);
        toast.error(t('progressiveAccess.admin.privateNote.conflict', { ns: NS }));
      } else toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    }
    finally { setBusy(null); }
  };
  const loadProvPreview = async () => {
    if (provPreviewBusy) return;
    setProvPreviewBusy(true);
    try { setProvPreview(await adminGetProvisioningDisclosurePreview(req.id)); }
    catch { toast.error(t('progressiveAccess.errors.generic', { ns: NS })); }
    finally { setProvPreviewBusy(false); }
  };
  const loadProvRetention = async () => {
    if (provRetentionBusy) return;
    setProvRetentionBusy(true);
    try { setProvRetention(await adminGetProvisioningRetention(req.id)); }
    catch { toast.error(t('progressiveAccess.errors.generic', { ns: NS })); }
    finally { setProvRetentionBusy(false); }
  };
  // D-1059..D-1063 (Group 17 slice 7, 881-885): route an approved request
  // to its owning team, record the issuance the team reports, acknowledge
  // completion, and file / resolve provisioning exceptions. A version
  // conflict reloads the queue and the detail, like the decision-note
  // save above; the server re-checks authority on every call.
  const [handoffTeam, setHandoffTeam] = useState('');
  const [handoffNote, setHandoffNote] = useState('');
  const [issuanceOutcome, setIssuanceOutcome] = useState('issued');
  const [issuanceReference, setIssuanceReference] = useState('');
  const [issuanceNote, setIssuanceNote] = useState('');
  const [ackNote, setAckNote] = useState('');
  const [exReason, setExReason] = useState('');
  const [exDetail, setExDetail] = useState('');
  const [exResolutions, setExResolutions] = useState({});
  const routeFail = (err) => {
    const code = errorCode(err);
    if (code === 'request_version_conflict') {
      toast.error(t('progressiveAccess.errors.versionConflict', { ns: NS }));
      onChanged();
    } else if (code === 'not_case_owner') {
      // G17-B6/G19R2-B1: a claimed case routes only through its owner
      // or a super admin; the controls hide via the can* flags, and a
      // stale render still gets the named reason, not a generic error.
      toast.error(t('progressiveAccess.admin.errors.notOwner', { ns: NS }));
      onChanged();
    } else if (code === 'acknowledger_is_issuer') {
      // D-2105 (G17-B7 remainder): the issuer cannot close their own
      // case; a stale render still gets the named reason.
      toast.error(t('progressiveAccess.admin.provisioning.routing.acknowledgeBlockedIssuer', { ns: NS }));
      onChanged();
    } else toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
  };
  const doHandoff = async () => {
    if (busy === 'handoff') return;
    setBusy('handoff');
    try {
      await adminHandoffProvisioningRequest(req.id, handoffTeam || undefined, handoffNote.trim() || undefined, req.version, req.approvedScope ? undefined : buildManifest(), provKeyFor('handoff'));
      toast.success(t('progressiveAccess.admin.provisioning.routing.handedOff', { ns: NS }));
      setHandoffNote('');
      await loadDetail();
      onChanged();
    } catch (err) { routeFail(err); } finally { setBusy(null); }
  };

  // Group 19 second half, item 957 (D-1394): the escape hatch for a row
  // handed off before any manifest was recorded. The manifest may be
  // set any time before issuance; the report button stays disabled
  // until one exists.
  const doSetManifest = async () => {
    if (busy === 'manifest') return;
    const manifest = buildManifest();
    if (!manifest) return;
    setBusy('manifest');
    try {
      await adminSetProvisioningManifest(req.id, manifest, req.version, provKeyFor('manifest'));
      setManifestCapabilities('');
      setManifestNote('');
      await loadDetail();
      onChanged();
    } catch (err) { routeFail(err); } finally { setBusy(null); }
  };

  const doIssuance = async () => {
    if (busy === 'issuance') return;
    // D-1292 (G17-B7): an issued report requires a reference. Refuse
    // locally so the reviewer sees the requirement before the call.
    if (issuanceOutcome === 'issued' && !issuanceReference.trim()) {
      toast.error(t('progressiveAccess.admin.provisioning.routing.referenceRequired', { ns: NS }));
      return;
    }
    setBusy('issuance');
    try {
      await adminReportProvisioningIssuance(req.id, issuanceOutcome, issuanceReference.trim() || undefined, issuanceNote.trim() || undefined, req.version, provKeyFor('issuance'));
      toast.success(t('progressiveAccess.admin.provisioning.routing.reported', { ns: NS }));
      setIssuanceReference('');
      setIssuanceNote('');
      await loadDetail();
      onChanged();
    } catch (err) { routeFail(err); } finally { setBusy(null); }
  };
  const doAcknowledge = async () => {
    if (busy === 'acknowledge') return;
    setBusy('acknowledge');
    try {
      await adminAcknowledgeProvisioningRequest(req.id, ackNote.trim() || undefined, req.version, provKeyFor('acknowledge'));
      toast.success(t('progressiveAccess.admin.provisioning.routing.acknowledged', { ns: NS }));
      setAckNote('');
      await loadDetail();
      onChanged();
    } catch (err) { routeFail(err); } finally { setBusy(null); }
  };
  // Group 19 second half, item 960 (D-1395): the owning team attests
  // they verified the issued credential works, the alternative to the
  // applicant's own attestation.
  const doVerifyActivation = async () => {
    if (busy === 'verify-activation') return;
    setBusy('verify-activation');
    try {
      await adminVerifyProvisioningActivation(req.id, ackNote.trim() || undefined, req.version, provKeyFor('verify-activation'));
      await loadDetail();
      onChanged();
    } catch (err) { routeFail(err); } finally { setBusy(null); }
  };
  const doFileException = async () => {
    if (busy === 'exception' || !exReason.trim()) return;
    setBusy('exception');
    try {
      await adminFileProvisioningException(req.id, exReason.trim(), exDetail.trim() || undefined);
      toast.success(t('progressiveAccess.admin.provisioning.exceptions.filed', { ns: NS }));
      setExReason('');
      setExDetail('');
      await loadDetail();
    } catch { toast.error(t('progressiveAccess.errors.generic', { ns: NS })); } finally { setBusy(null); }
  };
  const doResolveException = async (exceptionId) => {
    const resolution = (exResolutions[exceptionId] || '').trim();
    if (busy === 'exception-resolve' || !resolution) return;
    setBusy('exception-resolve');
    try {
      await adminResolveProvisioningException(exceptionId, resolution);
      toast.success(t('progressiveAccess.admin.provisioning.exceptions.resolved', { ns: NS }));
      setExResolutions((current) => ({ ...current, [exceptionId]: '' }));
      await loadDetail();
      onChanged();
    } catch { toast.error(t('progressiveAccess.errors.generic', { ns: NS })); } finally { setBusy(null); }
  };
  const inputCls = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';

  const loadDetail = async () => {
    setDetailLoading(true);
    setDetailFailed(false);
    try { setProvDetail(await adminGetProvisioningRequest(req.id)); }
    catch { setDetailFailed(true); }
    finally { setDetailLoading(false); }
  };
  const toggleDetail = () => {
    const next = !showDetail;
    setShowDetail(next);
    if (next && !provDetail) loadDetail();
  };
  const linkProvDuplicate = async (duplicateOfId) => {
    if (linkBusy) return;
    setLinkBusy(true);
    try {
      await adminLinkProvisioningDuplicate(req.id, duplicateOfId, provKeyFor(`link-${duplicateOfId}`));
      toast.success(t('progressiveAccess.admin.duplicates.linked', { ns: NS }));
      await loadDetail();
      onChanged();
    } catch (err) {
      const code = errorCode(err);
      const key = code === 'duplicate_cycle' ? 'admin.errors.duplicateCycle'
        : code === 'validation_failed' ? 'admin.errors.notDuplicate'
          : 'errors.generic';
      toast.error(t(`progressiveAccess.${key}`, { ns: NS }));
    } finally { setLinkBusy(false); }
  };
  const unlinkProvDuplicate = async () => {
    if (linkBusy) return;
    setLinkBusy(true);
    try {
      await adminUnlinkProvisioningDuplicate(req.id, provKeyFor('unlink'));
      toast.success(t('progressiveAccess.admin.duplicates.unlinked', { ns: NS }));
      await loadDetail();
      onChanged();
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally { setLinkBusy(false); }
  };

  const mapError = (err) => {
    const code = errorCode(err);
    return code === 'not_case_owner' ? 'admin.errors.notOwner'
      : code === 'already_claimed' ? 'admin.errors.alreadyClaimed'
        : code === 'case_unassigned' ? 'admin.errors.caseUnassigned'
          : code === 'self_review_forbidden' ? 'admin.errors.selfReview'
            : 'errors.generic';
  };
  const fail = (err) => toast.error(t(`progressiveAccess.${mapError(err)}`, { ns: NS }));

  const claim = async () => {
    setBusy('claim');
    try {
      await adminClaimProvisioningRequest(req.id, provKeyFor('claim'));
      toast.success(t('progressiveAccess.admin.claimed', { ns: NS }));
      onChanged();
    } catch (err) { fail(err); } finally { setBusy(null); }
  };
  const loadReviewers = async () => {
    if (reviewersLoaded) return;
    setReviewersFailed(false);
    try {
      const d = await adminListProvisioningReviewers(req.id);
      setReviewers(d.reviewers || []);
      setReviewersLoaded(true);
    } catch {
      // Not "nobody is eligible": surface the failure and allow a retry.
      setReviewers([]);
      setReviewersFailed(true);
    }
  };
  const transfer = async () => {
    if (!transferTo) return;
    setBusy('transfer');
    try {
      await adminTransferProvisioningRequest(req.id, transferTo, transferNote.trim() || undefined, provKeyFor('transfer'));
      toast.success(t('progressiveAccess.admin.transfer.transferred', { ns: NS }));
      onChanged();
    } catch (err) { fail(err); } finally { setBusy(null); }
  };
  const escalate = async () => {
    if (!escReason.trim()) return;
    setBusy('escalate');
    try {
      await adminEscalateProvisioningRequest(req.id, escReason.trim(), provKeyFor('escalate'));
      toast.success(t('progressiveAccess.admin.escalatedToast', { ns: NS }));
      onChanged();
    } catch (err) { fail(err); } finally { setBusy(null); }
  };

  return (
    <li className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
      <p className="text-sm font-medium text-gray-900 dark:text-white">{t(`progressiveAccess.provisioning.kinds.${req.kind}`, { ns: NS })}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2">
        <PriorityBadge t={t} priority={req.priority} />
        {req.ageSeconds != null && (
          <span className="text-xs text-fg-gray dark:text-gray-300">{formatWait(req.ageSeconds, locale)}</span>
        )}
      </p>
      <p className="text-xs text-fg-gray dark:text-gray-300">
        {req.applicantName || req.applicantEmail || req.userId}
        {req.applicantEmail && req.applicantName ? ` · ${req.applicantEmail}` : ''}
        {req.createdAt ? ` · ${formatDate(req.createdAt, locale)}` : ''}
      </p>
      <p className="text-xs text-fg-gray dark:text-gray-300">
        {req.assignedReviewerName
          ? t('progressiveAccess.admin.assignedTo', { ns: NS, name: req.assignedReviewerName })
          : t('progressiveAccess.admin.unassigned', { ns: NS })}
      </p>
      {req.escalationReason && (
        <p className="text-xs text-amber-700 dark:text-amber-300" dir="auto">
          {t('progressiveAccess.admin.escalated', { ns: NS, reason: req.escalationReason })}
        </p>
      )}
      {req.note && <p className="mt-1 text-xs text-fg-gray dark:text-gray-300" dir="auto">{req.note}</p>}
      {req.status === 'pending' ? (
        <div className="mt-3 space-y-2">
          {req.canDecide === false && (
            <p className="text-sm text-gray-700 dark:text-gray-200" role="note">
              {t('progressiveAccess.admin.errors.notOwner', { ns: NS })}
            </p>
          )}
          {req.canDecide !== false && (
          <>
          <label className="block text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.note', { ns: NS })}
            <input
              className={inputCls}
              value={provNotes[req.id] || ''}
              maxLength={2000}
              onChange={(e) => setProvNotes((current) => ({ ...current, [req.id]: e.target.value }))}
            />
          </label>
          {!(provNotes[req.id] || '').trim() && (
            <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.declineNoteRequired', { ns: NS })}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={provBusy === req.id}
              onClick={() => setConfirmDecision('approved')}
              className="rounded-lg bg-solid-emerald px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85"
              data-track="ui.admin.access_requests.provisioning_approve"
            >
              {t('progressiveAccess.admin.actions.approve', { ns: NS })}
            </button>
            <button
              type="button"
              disabled={provBusy === req.id || !(provNotes[req.id] || '').trim()}
              onClick={() => setConfirmDecision('declined')}
              className="rounded-lg bg-solid-red px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85"
              data-track="ui.admin.access_requests.provisioning_decline"
            >
              {t('progressiveAccess.admin.actions.decline', { ns: NS })}
            </button>
          </div>
          </>
          )}
          <div className="flex flex-wrap gap-2">
            {req.canClaim && (
              <button
                type="button"
                disabled={busy === 'claim'}
                onClick={claim}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                data-track="ui.admin.access_requests.provisioning_claim"
              >
                {t('progressiveAccess.admin.claim', { ns: NS })}
              </button>
            )}
          </div>
          {conflict && (
            <div className="rounded-lg border border-line-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100" role="alert">
              <p className="font-semibold">{t('progressiveAccess.decide.conflict.title', { ns: NS })}</p>
              <p className="mt-1 text-xs">{t('progressiveAccess.decide.conflict.body', { ns: NS })}</p>
              <p className="mt-1 text-xs">
                {t('progressiveAccess.decide.conflict.changed', {
                  ns: NS,
                  status: t(`progressiveAccess.status.${conflict.status}`, { ns: NS, defaultValue: conflict.status }),
                  version: conflict.version,
                })}
              </p>
              <button
                type="button"
                onClick={() => { setConflict(null); onChanged(); }}
                className="mt-2 rounded-lg border border-line-amber-400 px-3 py-1 text-xs font-semibold disabled:opacity-85"
                data-track="ui.admin.access_requests.provisioning_conflict_reload"
              >
                {t('progressiveAccess.decide.conflict.reload', { ns: NS })}
              </button>
            </div>
          )}
          {confirmDecision && (
            <div className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700" role="group" aria-label={t('progressiveAccess.decide.confirm.title', { ns: NS })}>
              <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.decide.confirm.title', { ns: NS })}</p>
              <dl className="space-y-1 text-sm text-gray-700 dark:text-gray-200">
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                  <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.request', { ns: NS })}</dt>
                  <dd className="sm:col-span-2">{t(`progressiveAccess.provisioning.kinds.${req.kind}`, { ns: NS })}</dd>
                </div>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                  <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.applicant', { ns: NS })}</dt>
                  <dd className="sm:col-span-2">{req.applicantName || req.applicantEmail || req.userId}</dd>
                </div>
                {(provNotes[req.id] || '').trim() && (
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                    <dt className="text-fg-gray-muted">{t('progressiveAccess.decide.confirm.reason', { ns: NS })}</dt>
                    <dd className="break-words sm:col-span-2" dir="auto">{(provNotes[req.id] || '').trim()}</dd>
                  </div>
                )}
              </dl>
              {confirmDecision === 'approved' && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.provisioning.manifest.title', { ns: NS })}</p>
                  <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.provisioning.manifest.help', { ns: NS })}</p>
                  <label className="block text-sm text-gray-700 dark:text-gray-200">
                    {t('progressiveAccess.admin.provisioning.manifest.environment', { ns: NS })}
                    <select className={inputCls} value={manifestEnv} onChange={(e) => setManifestEnv(e.target.value)}>
                      <option value="">{t('progressiveAccess.provisioning.intake.environmentUndeclared', { ns: NS })}</option>
                      <option value="test">{t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })}</option>
                      <option value="production">{t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })}</option>
                    </select>
                  </label>
                  <label className="block text-sm text-gray-700 dark:text-gray-200">
                    {t('progressiveAccess.admin.provisioning.manifest.capabilities', { ns: NS })}
                    <textarea
                      className={inputCls}
                      rows={3}
                      value={manifestCapabilities}
                      placeholder={t('progressiveAccess.admin.provisioning.manifest.capabilitiesPlaceholder', { ns: NS })}
                      onChange={(e) => setManifestCapabilities(e.target.value)}
                    />
                    <span className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.provisioning.manifest.capabilitiesHelp', { ns: NS })}</span>
                  </label>
                  <label className="block text-sm text-gray-700 dark:text-gray-200">
                    {t('progressiveAccess.admin.provisioning.manifest.note', { ns: NS })}
                    <input className={inputCls} maxLength={2000} value={manifestNote} onChange={(e) => setManifestNote(e.target.value)} />
                  </label>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy === 'decide' || provBusy === req.id}
                  onClick={confirmDecide}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85 ${confirmDecision === 'approved' ? 'bg-solid-emerald' : 'bg-solid-red'}`}
                  data-track={`ui.admin.access_requests.provisioning_confirm_${confirmDecision}`}
                >
                  {t(`progressiveAccess.decide.confirm.${confirmDecision === 'approved' ? 'approve' : 'decline'}`, { ns: NS })}
                </button>
                <button
                  type="button"
                  disabled={busy === 'decide'}
                  onClick={() => setConfirmDecision(null)}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                  data-track="ui.admin.access_requests.provisioning_confirm_cancel"
                >
                  {t('progressiveAccess.decide.confirm.cancel', { ns: NS })}
                </button>
              </div>
            </div>
          )}
          {req.canTransfer && (
            <div className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
              <button
                type="button"
                onClick={() => { setShowTransfer((v) => !v); loadReviewers(); }}
                className="text-sm font-semibold text-gray-900 dark:text-gray-100"
                data-track="ui.admin.access_requests.provisioning_transfer_toggle"
              >
                {t('progressiveAccess.admin.transfer.title', { ns: NS })}
              </button>
              {showTransfer && (
                <>
                  <label className="block text-sm text-gray-700 dark:text-gray-200">
                    {t('progressiveAccess.admin.transfer.toReviewer', { ns: NS })}
                    <select className={inputCls} value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
                      <option value="">{t('progressiveAccess.admin.transfer.chooseReviewer', { ns: NS })}</option>
                      {reviewers.map((rv) => <option key={rv.id} value={rv.id}>{rv.displayName || rv.email || rv.id}</option>)}
                    </select>
                  </label>
                  {reviewersFailed && (
                    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                      <p className="text-fg-gray dark:text-gray-300">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
                      <button type="button" onClick={loadReviewers} className="rounded-lg border border-gray-300 px-3 py-1.5 dark:border-gray-600" data-track="ui.admin.access_requests.provisioning_reviewers_retry">{t('progressiveAccess.actions.retry', { ns: NS })}</button>
                    </div>
                  )}
                  <label className="block text-sm text-gray-700 dark:text-gray-200">
                    {t('progressiveAccess.admin.transfer.note', { ns: NS })}
                    <input className={inputCls} maxLength={1000} value={transferNote} onChange={(e) => setTransferNote(e.target.value)} />
                  </label>
                  <button
                    type="button"
                    disabled={!transferTo || busy === 'transfer'}
                    onClick={transfer}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                    data-track="ui.admin.access_requests.provisioning_transfer"
                  >
                    {t('progressiveAccess.admin.transfer.submit', { ns: NS })}
                  </button>
                </>
              )}
            </div>
          )}
          {req.canEscalate && (
            <div className="space-y-2">
              <label className="block text-sm text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.escalateReason', { ns: NS })}
                <input className={inputCls} maxLength={1000} value={escReason} onChange={(e) => setEscReason(e.target.value)} />
              </label>
              <button
                type="button"
                disabled={!escReason.trim() || busy === 'escalate'}
                onClick={escalate}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                data-track="ui.admin.access_requests.provisioning_escalate"
              >
                {t('progressiveAccess.admin.actions.escalate', { ns: NS })}
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">
          {t(`progressiveAccess.status.${req.status}`, { ns: NS })}
          {req.decisionNote ? ` · ${req.decisionNote}` : ''}
        </p>
      )}
      {req.status === 'approved' && (
        <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">
          {req.owningTeam ? `${t(`progressiveAccess.provisioning.teams.${req.owningTeam}`, { ns: NS, defaultValue: req.owningTeam })} · ` : ''}
          {t(`progressiveAccess.provisioning.issuance.${req.issuanceStatus}`, { ns: NS, defaultValue: req.issuanceStatus })}
          {req.acknowledgedAt ? ` · ${t('progressiveAccess.admin.provisioning.routing.acknowledgedLabel', { ns: NS })}` : ''}
        </p>
      )}
      <div className="mt-3">
        <button
          type="button"
          onClick={toggleDetail}
          aria-expanded={showDetail}
          className="text-sm font-semibold text-gray-900 dark:text-gray-100"
          data-track="ui.admin.access_requests.provisioning_detail"
        >
          {t('progressiveAccess.admin.provisioning.detail', { ns: NS })}
        </button>
        {showDetail && (
          <div className="mt-2 space-y-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
            {detailLoading ? (
              <p className="text-xs text-fg-gray dark:text-gray-300" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
            ) : detailFailed || !provDetail ? (
              <p className="text-xs text-fg-gray dark:text-gray-300" role="alert">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
            ) : (
              <>
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.provisioning.timeline', { ns: NS })}</p>
                  <ol className="mt-1 space-y-1 text-xs text-fg-gray dark:text-gray-300">
                    {(provDetail.timeline || []).map((e, index) => (
                      <li key={`${e.kind}-${e.at}-${index}`}>
                        {e.at ? `${formatDateTime(e.at, locale)} · ` : ''}
                        {t(`progressiveAccess.historyAction.${e.kind}`, { ns: NS, defaultValue: e.kind })}
                        {e.actorName ? ` · ${e.actorName}` : ''}
                        {e.note ? <span dir="auto"> · {e.note}</span> : null}
                      </li>
                    ))}
                  </ol>
                </div>
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.provisioning.intake.title', { ns: NS })}</p>
                  {!(req.useCase || req.targetSystem || req.dataAccessed || req.justification || req.capabilitySummary || req.environment) ? (
                    <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.provisioning.intake.empty', { ns: NS })}</p>
                  ) : (
                    <dl className="mt-2 space-y-1 text-xs text-gray-700 dark:text-gray-200">
                      {req.useCase && (
                        <div>
                          <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.intake.useCase', { ns: NS })}</dt>
                          <dd dir="auto">{req.useCase}</dd>
                        </div>
                      )}
                      {req.targetSystem && (
                        <div>
                          <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.intake.targetSystem', { ns: NS })}</dt>
                          <dd dir="auto">{req.targetSystem}</dd>
                        </div>
                      )}
                      {req.dataAccessed && (
                        <div>
                          <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.intake.dataAccessed', { ns: NS })}</dt>
                          <dd dir="auto">{req.dataAccessed}</dd>
                        </div>
                      )}
                      {req.justification && (
                        <div>
                          <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.intake.justification', { ns: NS })}</dt>
                          <dd dir="auto">{req.justification}</dd>
                        </div>
                      )}
                      {req.capabilitySummary && (
                        <div>
                          <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.intake.capabilitySummary', { ns: NS })}</dt>
                          <dd dir="auto">{req.capabilitySummary}</dd>
                        </div>
                      )}
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.intake.environment', { ns: NS })}</dt>
                        <dd>
                          {req.environment === 'test'
                            ? t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })
                            : req.environment === 'production'
                              ? t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })
                              : t('progressiveAccess.provisioning.intake.environmentUndeclared', { ns: NS })}
                        </dd>
                      </div>
                    </dl>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.duplicates.title', { ns: NS })}</p>
                  {provDetail.duplicateOf && (
                    <p className="mt-1 text-xs text-gray-700 dark:text-gray-200">
                      {t('progressiveAccess.admin.duplicates.linkedTo', { ns: NS })}
                      {' '}
                      {provDetail.duplicateOf.status}
                      {' '}
                      <button type="button" disabled={linkBusy} onClick={unlinkProvDuplicate} className="ml-2 rounded-lg border border-gray-300 px-2 py-0.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100" data-track="ui.admin.access_requests.provisioning_duplicate_unlink">
                        {t('progressiveAccess.admin.duplicates.unlink', { ns: NS })}
                      </button>
                    </p>
                  )}
                  {(provDetail.duplicates || []).length === 0 ? (
                    <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.duplicates.empty', { ns: NS })}</p>
                  ) : (
                    <ul className="mt-1 space-y-2 text-xs">
                      {(provDetail.duplicates || []).map((d) => (
                        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-gray-900 dark:text-gray-100">
                            {t(`progressiveAccess.status.${d.status}`, { ns: NS, defaultValue: d.status })}
                            {d.createdAt ? ` · ${formatDate(d.createdAt, locale)}` : ''}
                            {d.decisionNote ? <span dir="auto"> · {d.decisionNote}</span> : null}
                          </span>
                          <button
                            type="button"
                            disabled={linkBusy || (provDetail.duplicateOf && String(provDetail.duplicateOf.id) === String(d.id))}
                            onClick={() => linkProvDuplicate(d.id)}
                            className="rounded-lg border border-gray-300 px-2 py-0.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                            data-track="ui.admin.access_requests.provisioning_duplicate_link"
                          >
                            {t('progressiveAccess.admin.duplicates.link', { ns: NS })}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {req.status !== 'pending' && (
                  <div>
                    <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.publicReason.title', { ns: NS })}</p>
                    <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.publicReason.provHelp', { ns: NS })}</p>
                    <input
                      className={inputCls}
                      value={decisionNoteEdit}
                      maxLength={2000}
                      onChange={(e) => setDecisionNoteEdit(e.target.value)}
                    />
                    <button
                      type="button"
                      disabled={busy === 'decision-note' || !decisionNoteEdit.trim() || decisionNoteEdit.trim() === (req.decisionNote || '')}
                      onClick={saveDecisionNote}
                      className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                      data-track="ui.admin.access_requests.provisioning_decision_note_save"
                    >
                      {t('progressiveAccess.admin.publicReason.save', { ns: NS })}
                    </button>
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.privateNote.title', { ns: NS })}</p>
                  <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.privateNote.help', { ns: NS })}</p>
                  <textarea
                    className={inputCls}
                    rows={2}
                    maxLength={2000}
                    value={provPrivateNote}
                    onChange={(e) => setProvPrivateNote(e.target.value)}
                    placeholder={t('progressiveAccess.admin.privateNote.placeholder', { ns: NS })}
                  />
                  {provPrivateNoteConflict && (
                    <div role="alert" className="mt-2 rounded-lg border border-line-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                      <p>{t('progressiveAccess.admin.privateNote.conflict', { ns: NS })}</p>
                      {provPrivateNoteConflict.note && (
                        <>
                          <p className="mt-1 font-semibold">{t('progressiveAccess.admin.privateNote.currentSaved', { ns: NS })}</p>
                          <p dir="auto">{provPrivateNoteConflict.note}</p>
                        </>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy === 'private-note'}
                    onClick={saveProvPrivateNote}
                    className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                    data-track="ui.admin.access_requests.provisioning_private_note_save"
                  >
                    {t('progressiveAccess.admin.privateNote.save', { ns: NS })}
                  </button>
                </div>
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.disclosure.title', { ns: NS })}</p>
                  <button
                    type="button"
                    disabled={provPreviewBusy}
                    onClick={loadProvPreview}
                    className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                    data-track="ui.admin.access_requests.provisioning_disclosure_preview"
                  >
                    {t('progressiveAccess.admin.disclosure.load', { ns: NS })}
                  </button>
                  {provPreview && (
                    <dl className="mt-2 space-y-1 text-xs text-gray-700 dark:text-gray-200">
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.disclosure.status', { ns: NS })}</dt>
                        <dd>{t(`progressiveAccess.status.${provPreview.applicantView.status}`, { ns: NS, defaultValue: provPreview.applicantView.status })}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.disclosure.reason', { ns: NS })}</dt>
                        <dd dir="auto">{provPreview.receipt?.reason || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.disclosure.withheld', { ns: NS })}</dt>
                        <dd>
                          {t('progressiveAccess.admin.disclosure.withheldDetail', {
                            ns: NS,
                            privateNote: provPreview.withheld.privateNotePresent ? t('progressiveAccess.admin.yes', { ns: NS }) : t('progressiveAccess.admin.no', { ns: NS }),
                            internal: provPreview.withheld.internalHistoryRows,
                            restricted: provPreview.withheld.restrictedAttachments,
                          })}
                        </dd>
                      </div>
                    </dl>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.retention.title', { ns: NS })}</p>
                  <button
                    type="button"
                    disabled={provRetentionBusy}
                    onClick={loadProvRetention}
                    className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                    data-track="ui.admin.access_requests.provisioning_retention_load"
                  >
                    {t('progressiveAccess.admin.retention.load', { ns: NS })}
                  </button>
                  {provRetention && (
                    <dl className="mt-2 space-y-1 text-xs text-gray-700 dark:text-gray-200">
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.retention.decisions', { ns: NS })}</dt>
                        <dd>
                          {t('progressiveAccess.admin.retention.keptIndefinitely', { ns: NS })}
                          {' · '}
                          {t('progressiveAccess.admin.retention.historyRows', { ns: NS, count: provRetention.counts.historyRows })}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.retention.privateNote', { ns: NS })}</dt>
                        <dd>
                          {provRetention.counts.privateNotePresent
                            ? t('progressiveAccess.admin.yes', { ns: NS })
                            : t('progressiveAccess.admin.no', { ns: NS })}
                        </dd>
                      </div>
                    </dl>
                  )}
                </div>
                {req.status === 'approved' && (
                  <div>
                    <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.provisioning.routing.title', { ns: NS })}</p>
                    <dl className="mt-2 space-y-1 text-xs text-gray-700 dark:text-gray-200">
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.provisioning.routing.team', { ns: NS })}</dt>
                        <dd>{req.owningTeam ? t(`progressiveAccess.provisioning.teams.${req.owningTeam}`, { ns: NS, defaultValue: req.owningTeam }) : '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.provisioning.routing.issuanceTitle', { ns: NS })}</dt>
                        <dd>{t(`progressiveAccess.provisioning.issuance.${req.issuanceStatus}`, { ns: NS, defaultValue: req.issuanceStatus })}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.provisioning.routing.acknowledgeTitle', { ns: NS })}</dt>
                        <dd>{req.acknowledgedAt ? t('progressiveAccess.admin.provisioning.routing.acknowledgedLabel', { ns: NS }) : t('progressiveAccess.admin.provisioning.routing.notAcknowledged', { ns: NS })}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.ownerAck.title', { ns: NS })}</dt>
                        <dd>{req.ownerAcknowledgedAt ? t('progressiveAccess.provisioning.ownerAck.acknowledged', { ns: NS }) : t('progressiveAccess.provisioning.ownerAck.pending', { ns: NS })}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.provisioning.activation.title', { ns: NS })}</dt>
                        <dd>
                          {req.activationVerifiedAt
                            ? req.activationVerifiedMethod === 'team_attestation'
                              ? t('progressiveAccess.provisioning.activation.verifiedByTeam', { ns: NS })
                              : t('progressiveAccess.provisioning.activation.verified', { ns: NS })
                            : t('progressiveAccess.provisioning.activation.pending', { ns: NS })}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-fg-gray-muted">{t('progressiveAccess.admin.provisioning.manifest.title', { ns: NS })}</dt>
                        <dd>
                          {req.approvedScope ? (
                            <>
                              {req.approvedScope.environment === 'test'
                                ? t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })
                                : req.approvedScope.environment === 'production'
                                  ? t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })
                                  : t('progressiveAccess.provisioning.intake.environmentUndeclared', { ns: NS })}
                              {(req.approvedScope.capabilities || []).length > 0 && (
                                <ul className="mt-1 list-disc pl-5">
                                  {req.approvedScope.capabilities.map((cap) => <li key={cap} dir="auto">{cap}</li>)}
                                </ul>
                              )}
                              {req.approvedScope.note && <p className="mt-1" dir="auto">{req.approvedScope.note}</p>}
                            </>
                          ) : t('progressiveAccess.admin.provisioning.manifest.missing', { ns: NS })}
                        </dd>
                      </div>
                    </dl>
                    {req.canHandoff && (
                      <div className="mt-2 space-y-2">
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.routing.team', { ns: NS })}
                          <select className={inputCls} value={handoffTeam} onChange={(e) => setHandoffTeam(e.target.value)}>
                            <option value="">{t('progressiveAccess.admin.provisioning.routing.defaultTeam', { ns: NS, team: t(`progressiveAccess.provisioning.teams.${DEFAULT_TEAM_BY_KIND[req.kind] || 'operations'}`, { ns: NS, defaultValue: DEFAULT_TEAM_BY_KIND[req.kind] || 'operations' }) })}</option>
                            {PROV_TEAMS.map((tm) => <option key={tm} value={tm}>{t(`progressiveAccess.provisioning.teams.${tm}`, { ns: NS, defaultValue: tm })}</option>)}
                          </select>
                        </label>
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.routing.handoffNote', { ns: NS })}
                          <input className={inputCls} maxLength={2000} value={handoffNote} placeholder={t('progressiveAccess.admin.provisioning.routing.handoffNotePlaceholder', { ns: NS })} onChange={(e) => setHandoffNote(e.target.value)} />
                        </label>
                        {!req.approvedScope && (
                          <>
                            <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.provisioning.manifest.title', { ns: NS })}</p>
                            <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.provisioning.manifest.help', { ns: NS })}</p>
                            <label className="block text-sm text-gray-700 dark:text-gray-200">
                              {t('progressiveAccess.admin.provisioning.manifest.environment', { ns: NS })}
                              <select className={inputCls} value={manifestEnv} onChange={(e) => setManifestEnv(e.target.value)}>
                                <option value="">{t('progressiveAccess.provisioning.intake.environmentUndeclared', { ns: NS })}</option>
                                <option value="test">{t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })}</option>
                                <option value="production">{t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })}</option>
                              </select>
                            </label>
                            <label className="block text-sm text-gray-700 dark:text-gray-200">
                              {t('progressiveAccess.admin.provisioning.manifest.capabilities', { ns: NS })}
                              <textarea
                                className={inputCls}
                                rows={3}
                                value={manifestCapabilities}
                                placeholder={t('progressiveAccess.admin.provisioning.manifest.capabilitiesPlaceholder', { ns: NS })}
                                onChange={(e) => setManifestCapabilities(e.target.value)}
                              />
                              <span className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.provisioning.manifest.capabilitiesHelp', { ns: NS })}</span>
                            </label>
                            <label className="block text-sm text-gray-700 dark:text-gray-200">
                              {t('progressiveAccess.admin.provisioning.manifest.note', { ns: NS })}
                              <input className={inputCls} maxLength={2000} value={manifestNote} onChange={(e) => setManifestNote(e.target.value)} />
                            </label>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busy === 'handoff'}
                          onClick={doHandoff}
                          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                          data-track="ui.admin.access_requests.provisioning_handoff"
                        >
                          {t('progressiveAccess.admin.provisioning.routing.handoff', { ns: NS })}
                        </button>
                      </div>
                    )}
                    {req.status === 'approved' && !req.approvedScope && !req.canHandoff && req.canSetManifest && (
                      <div className="mt-2 space-y-2">
                        <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.provisioning.manifest.title', { ns: NS })}</p>
                        <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.provisioning.manifest.help', { ns: NS })}</p>
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.manifest.environment', { ns: NS })}
                          <select className={inputCls} value={manifestEnv} onChange={(e) => setManifestEnv(e.target.value)}>
                            <option value="">{t('progressiveAccess.provisioning.intake.environmentUndeclared', { ns: NS })}</option>
                            <option value="test">{t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })}</option>
                            <option value="production">{t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })}</option>
                          </select>
                        </label>
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.manifest.capabilities', { ns: NS })}
                          <textarea
                            className={inputCls}
                            rows={3}
                            value={manifestCapabilities}
                            placeholder={t('progressiveAccess.admin.provisioning.manifest.capabilitiesPlaceholder', { ns: NS })}
                            onChange={(e) => setManifestCapabilities(e.target.value)}
                          />
                          <span className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.provisioning.manifest.capabilitiesHelp', { ns: NS })}</span>
                        </label>
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.manifest.note', { ns: NS })}
                          <input className={inputCls} maxLength={2000} value={manifestNote} onChange={(e) => setManifestNote(e.target.value)} />
                        </label>
                        <button
                          type="button"
                          disabled={busy === 'manifest' || (!manifestEnv && !manifestCapabilities.trim() && !manifestNote.trim())}
                          onClick={doSetManifest}
                          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                          data-track="ui.admin.access_requests.provisioning_manifest_save"
                        >
                          {t('progressiveAccess.provisioning.intake.save', { ns: NS })}
                        </button>
                      </div>
                    )}
                    {req.canReportIssuance && (
                      <div className="mt-2 space-y-2">
                        {issuanceOutcome === 'issued' && !req.approvedScope && (
                          <p className="text-xs text-amber-700 dark:text-amber-300">{t('progressiveAccess.admin.provisioning.manifest.required', { ns: NS })}</p>
                        )}
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.routing.outcome', { ns: NS })}
                          <select className={inputCls} value={issuanceOutcome} onChange={(e) => setIssuanceOutcome(e.target.value)}>
                            <option value="issued">{t('progressiveAccess.admin.provisioning.routing.issued', { ns: NS })}</option>
                            <option value="failed">{t('progressiveAccess.admin.provisioning.routing.failed', { ns: NS })}</option>
                          </select>
                        </label>
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.routing.reference', { ns: NS })}
                          <input className={inputCls} maxLength={200} value={issuanceReference} onChange={(e) => setIssuanceReference(e.target.value)} />
                          <span className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.provisioning.routing.referenceHelp', { ns: NS })}</span>
                        </label>
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.routing.note', { ns: NS })}
                          <input className={inputCls} maxLength={2000} value={issuanceNote} onChange={(e) => setIssuanceNote(e.target.value)} />
                        </label>
                        <button
                          type="button"
                          disabled={busy === 'issuance' || (issuanceOutcome === 'issued' && !issuanceReference.trim()) || (issuanceOutcome === 'issued' && !req.approvedScope)}
                          onClick={doIssuance}
                          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                          data-track="ui.admin.access_requests.provisioning_issuance_report"
                        >
                          {t('progressiveAccess.admin.provisioning.routing.report', { ns: NS })}
                        </button>
                      </div>
                    )}
                    {req.status === 'approved' && req.issuanceStatus === 'issued' && !req.activationVerifiedAt && req.canVerifyActivation && (
                      <div className="mt-2 space-y-2">
                        <p className="text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.provisioning.activation.teamHint', { ns: NS })}</p>
                        <button
                          type="button"
                          disabled={busy === 'verify-activation'}
                          onClick={doVerifyActivation}
                          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                          data-track="ui.admin.access_requests.provisioning_verify_activation"
                        >
                          {t('progressiveAccess.provisioning.activation.verify', { ns: NS })}
                        </button>
                      </div>
                    )}
                    {req.status === 'approved' && req.issuanceStatus === 'issued' && !req.acknowledgedAt && !req.canAcknowledge && (
                      <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                        {req.acknowledgeBlockedByIssuer
                          ? t('progressiveAccess.admin.provisioning.routing.acknowledgeBlockedIssuer', { ns: NS })
                          : !req.ownerAcknowledgedAt
                            ? t('progressiveAccess.admin.provisioning.routing.acknowledgeBlockedOwner', { ns: NS })
                            : t('progressiveAccess.admin.provisioning.routing.acknowledgeBlockedActivation', { ns: NS })}
                      </p>
                    )}
                    {req.canAcknowledge && (
                      <div className="mt-2 space-y-2">
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.routing.note', { ns: NS })}
                          <input className={inputCls} maxLength={2000} value={ackNote} onChange={(e) => setAckNote(e.target.value)} />
                        </label>
                        <button
                          type="button"
                          disabled={busy === 'acknowledge'}
                          onClick={doAcknowledge}
                          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                          data-track="ui.admin.access_requests.provisioning_acknowledge"
                        >
                          {t('progressiveAccess.admin.provisioning.routing.acknowledge', { ns: NS })}
                        </button>
                      </div>
                    )}
                    <div className="mt-3">
                      <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.provisioning.exceptions.title', { ns: NS })}</p>
                      {(provDetail.exceptions || []).length === 0 ? (
                        <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.provisioning.exceptions.empty', { ns: NS })}</p>
                      ) : (
                        <ul className="mt-1 space-y-2 text-xs">
                          {(provDetail.exceptions || []).map((ex) => (
                            <li key={ex.id} className="space-y-1">
                              <span className="text-gray-900 dark:text-gray-100" dir="auto">
                                {ex.reason}
                                {ex.detail ? ` · ${ex.detail}` : ''}
                                {' · '}
                                {ex.status === 'open'
                                  ? t('progressiveAccess.admin.provisioning.exceptions.open', { ns: NS })
                                  : t('progressiveAccess.admin.provisioning.exceptions.resolvedLabel', { ns: NS })}
                                {ex.reportedAt ? ` · ${formatDate(ex.reportedAt, locale)}` : ''}
                              </span>
                              {ex.status === 'open' && (
                                <span className="flex flex-wrap items-center gap-2">
                                  <input
                                    className={inputCls}
                                    maxLength={2000}
                                    value={exResolutions[ex.id] || ''}
                                    placeholder={t('progressiveAccess.admin.provisioning.exceptions.resolutionPlaceholder', { ns: NS })}
                                    onChange={(e) => setExResolutions((current) => ({ ...current, [ex.id]: e.target.value }))}
                                  />
                                  <button
                                    type="button"
                                    disabled={busy === 'exception-resolve' || !(exResolutions[ex.id] || '').trim()}
                                    onClick={() => doResolveException(ex.id)}
                                    className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                                    data-track="ui.admin.access_requests.provisioning_exception_resolve"
                                  >
                                    {t('progressiveAccess.admin.provisioning.exceptions.resolve', { ns: NS })}
                                  </button>
                                </span>
                              )}
                              {ex.resolution && <span className="block text-fg-gray dark:text-gray-300" dir="auto">{ex.resolution}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-2 space-y-2">
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.exceptions.reason', { ns: NS })}
                          <input className={inputCls} maxLength={200} value={exReason} placeholder={t('progressiveAccess.admin.provisioning.exceptions.reasonPlaceholder', { ns: NS })} onChange={(e) => setExReason(e.target.value)} />
                        </label>
                        <label className="block text-sm text-gray-700 dark:text-gray-200">
                          {t('progressiveAccess.admin.provisioning.exceptions.detail', { ns: NS })}
                          <input className={inputCls} maxLength={2000} value={exDetail} onChange={(e) => setExDetail(e.target.value)} />
                        </label>
                        <button
                          type="button"
                          disabled={busy === 'exception' || !exReason.trim()}
                          onClick={doFileException}
                          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-85 dark:border-gray-600 dark:text-gray-100"
                          data-track="ui.admin.access_requests.provisioning_exception_file"
                        >
                          {t('progressiveAccess.admin.provisioning.exceptions.file', { ns: NS })}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

// D-1064..D-1068 (Group 17 slice 8, Review changes): the grant-change
// queue. The server scopes every row to the reviewer's capabilities;
// this only renders what it is given and sends the version it rendered.
const GC_KINDS = ['suspended', 'expiring', 'expired', 'followups', 'recent'];

function GrantChangesSection({ t, locale }) {
  const [kind, setKind] = useState('suspended');
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [total, setTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [related, setRelated] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(null);
  const [reasonCode, setReasonCode] = useState('review_complete');
  const [followupNote, setFollowupNote] = useState('');
  const inputCls = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';
  const selectCls = 'mt-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';

  // D-2541: only the latest grant queue/detail response writes state,
  // same rule as the access and provisioning queues. A slow earlier
  // kind must never overwrite the newer one, and a cursor page never
  // renders the same grant change twice.
  const gcSeq = useRef(0);
  const gcDetailSeq = useRef(0);
  const load = useCallback(async (after = null) => {
    const seq = ++gcSeq.current;
    setLoading(true);
    setFailed(false);
    try {
      const d = await accessAPI.reviewGrantChanges({ kind, after: after || undefined, limit: 25 });
      if (seq !== gcSeq.current) return;
      const keyOf = (item) => `${item.kind}:${item.grant.id}:${item.change ? item.change.id : ''}`;
      setItems((prev) => (after ? appendUnique(prev, d.items, keyOf) : d.items || []));
      setCursor(d.nextCursor || null);
      setTotal(typeof d.total === 'number' ? d.total : null);
    } catch {
      if (seq === gcSeq.current) setFailed(true);
    } finally {
      if (seq === gcSeq.current) setLoading(false);
    }
  }, [kind]);

  useEffect(() => { load(); }, [load]);

  const openDetail = useCallback(async (grantId) => {
    const seq = ++gcDetailSeq.current;
    setSelectedId(grantId);
    setDetail(null);
    setRelated(null);
    setPreview(null);
    try {
      const [d, r] = await Promise.all([
        accessAPI.reviewGrantChangeDetail(grantId),
        accessAPI.reviewRelatedAccess(grantId),
      ]);
      if (seq !== gcDetailSeq.current) return;
      setDetail(d);
      setRelated(r);
    } catch {
      if (seq !== gcDetailSeq.current) return;
      setSelectedId(null);
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    }
  }, [t]);

  const reloadDetail = useCallback(async () => {
    if (!selectedId) return;
    const seq = ++gcDetailSeq.current;
    try {
      const d = await accessAPI.reviewGrantChangeDetail(selectedId);
      if (seq === gcDetailSeq.current) setDetail(d);
    } catch {
      // D-2541: a failed detail reload is said out loud; the stale
      // detail on screen must not pass for current state.
      if (seq === gcDetailSeq.current) toast.error(t('progressiveAccess.loadFailed', { ns: NS }));
    }
  }, [selectedId, t]);

  const doGrantAction = async (action) => {
    const grant = detail?.grant;
    if (!grant || busy) return;
    setBusy(action);
    try {
      await accessAPI.reviewGrantChange(grant.id, { action, expectedVersion: grant.version, reasonCode });
      toast.success(t('progressiveAccess.admin.grantChanges.changed', { ns: NS }));
      setDetail(null);
      setSelectedId(null);
      setPreview(null);
      setRelated(null);
      await load();
    } catch (err) {
      if (errorCode(err) === 'grant_version_conflict') toast.error(t('progressiveAccess.errors.versionConflict', { ns: NS }));
      else if (errorCode(err) === 'grant_not_expired') toast.error(t('progressiveAccess.errors.grantNotExpired', { ns: NS }));
      else if (errorCode(err) === 'grant_expired') toast.error(t('progressiveAccess.errors.grantExpired', { ns: NS }));
      else if (errorCode(err) === 'invalid_transition') toast.error(t('progressiveAccess.errors.grantInvalidTransition', { ns: NS }));
      else toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setBusy(null);
    }
  };

  const doCompleteFollowup = async (changeId) => {
    if (!followupNote.trim() || busy === 'followup') return;
    setBusy('followup');
    try {
      await accessAPI.reviewCompleteFollowup(changeId, { note: followupNote.trim() });
      toast.success(t('progressiveAccess.admin.grantChanges.followupDone', { ns: NS }));
      setFollowupNote('');
      await load();
      await reloadDetail();
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setBusy(null);
    }
  };

  const doPreview = async () => {
    if (!selectedId || busy === 'preview') return;
    setBusy('preview');
    const seq = gcDetailSeq.current;
    try {
      const d = await accessAPI.reviewRevocationPreview(selectedId);
      if (seq === gcDetailSeq.current) setPreview(d);
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setBusy(null);
    }
  };

  const grant = detail?.grant || null;
  const pendingFollowup = (detail?.changes || []).find((c) => c.followup && c.followup.status === 'pending');
  // D-1283 (G17-B1): Expire only aligns a grant past its expiry with the
  // stored status; a live grant is revoked, never expired. The button
  // shows only when the grant carries a past expires_at.
  const grantExpired = Boolean(grant?.expiresAt) && new Date(grant.expiresAt).getTime() <= Date.now();

  return (
    <section aria-labelledby="ar-grant-changes-title" className="mt-8 border-t border-gray-200 pt-6 dark:border-gray-700">
      <h2 id="ar-grant-changes-title" className="text-lg font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.grantChanges.title', { ns: NS })}</h2>
      <p className="mb-3 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.grantChanges.subtitle', { ns: NS })}</p>
      <div className="mb-3 flex flex-wrap gap-4">
        <label className="text-sm text-gray-700 dark:text-gray-200">
          {t('progressiveAccess.admin.grantChanges.kind', { ns: NS })}
          <select className={`${selectCls} block`} value={kind} onChange={(e) => { setKind(e.target.value); setSelectedId(null); setDetail(null); setRelated(null); setPreview(null); setItems([]); setCursor(null); setTotal(null); gcDetailSeq.current += 1; }} data-track="ui.admin.access_requests.grant_changes_kind">
            {GC_KINDS.map((k) => <option key={k} value={k}>{t(`progressiveAccess.admin.grantChanges.kinds.${k}`, { ns: NS })}</option>)}
          </select>
        </label>
      </div>
      {total != null && !failed && (
        <p className="mb-3 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.triage.total', { ns: NS, count: total })}</p>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="lg:col-span-2">
          {failed ? (
            <div role="alert" className="space-y-2 text-sm">
              <p>{t('progressiveAccess.loadFailed', { ns: NS })}</p>
              <button type="button" onClick={() => load()} className="rounded-lg border border-gray-300 px-3 py-1.5" data-track="ui.admin.access_requests.grant_changes_retry">{t('progressiveAccess.actions.retry', { ns: NS })}</button>
            </div>
          ) : items.length === 0 && !loading ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.grantChanges.empty', { ns: NS })}</p>
          ) : (
            <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700" aria-busy={loading}>
              {items.map((item) => (
                <li key={`${item.kind}:${item.grant.id}:${item.change ? item.change.id : ''}`}>
                  <button
                    type="button"
                    onClick={() => openDetail(item.grant.id)}
                    aria-current={selectedId === item.grant.id ? 'true' : undefined}
                    className={`w-full px-3 py-2 text-start text-sm hover:bg-gray-50 dark:hover:bg-gray-800 ${selectedId === item.grant.id ? 'bg-gray-100 dark:bg-gray-800' : ''}`}
                    data-track="ui.admin.access_requests.grant_changes_open"
                  >
                    <span className="block font-medium text-gray-900 dark:text-white">{item.grant.holderName || item.grant.userId}</span>
                    <span className="block text-xs text-fg-gray dark:text-gray-300">
                      {t(`progressiveAccess.capabilities.${item.grant.capability}`, { ns: NS, defaultValue: item.grant.capability })}
                      {` · ${t(`progressiveAccess.admin.grantChanges.status.${item.grant.status}`, { ns: NS, defaultValue: item.grant.status })}`}
                    </span>
                    {item.change && (
                      <span className="block text-xs text-fg-gray dark:text-gray-300">
                        {t(`progressiveAccess.admin.grantChanges.actions.${item.change.action}`, { ns: NS, defaultValue: item.change.action })}
                        {item.change.reasonCode ? ` · ${item.change.reasonCode}` : ''}
                        {item.change.createdAt ? ` · ${formatDate(item.change.createdAt, locale)}` : ''}
                        {item.change.note ? <span dir="auto">{` · ${item.change.note}`}</span> : ''}
                      </span>
                    )}
                    {item.grant.expiresAt && (
                      <span className="block text-xs text-fg-gray dark:text-gray-300">
                        {t('progressiveAccess.admin.grantChanges.expires', { ns: NS, date: formatDate(item.grant.expiresAt, locale) })}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {cursor && (
            <button type="button" disabled={loading} onClick={() => load(cursor)} className="mt-3 rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.grant_changes_more">
              {t('progressiveAccess.admin.loadMore', { ns: NS })}
            </button>
          )}
        </div>
        <div className="lg:col-span-3">
          {!selectedId ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.grantChanges.select', { ns: NS })}</p>
          ) : !detail ? (
            <p className="text-sm text-fg-gray" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{grant.holderName || grant.userId}</p>
                <p className="text-xs text-fg-gray dark:text-gray-300">
                  {t(`progressiveAccess.capabilities.${grant.capability}`, { ns: NS, defaultValue: grant.capability })}
                  {` · ${t(`progressiveAccess.admin.grantChanges.status.${grant.status}`, { ns: NS, defaultValue: grant.status })}`}
                  {grant.expiresAt ? ` · ${t('progressiveAccess.admin.grantChanges.expires', { ns: NS, date: formatDate(grant.expiresAt, locale) })}` : ''}
                </p>
              </div>

              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.grantChanges.historyTitle', { ns: NS })}</p>
                {(detail.changes || []).length === 0 ? (
                  <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.grantChanges.historyEmpty', { ns: NS })}</p>
                ) : (
                  <ul className="mt-1 space-y-1 text-xs text-fg-gray dark:text-gray-300">
                    {detail.changes.map((c) => (
                      <li key={c.id} dir="auto">
                        {t(`progressiveAccess.admin.grantChanges.actions.${c.action}`, { ns: NS, defaultValue: c.action })}
                        {` · ${c.fromStatus} → ${c.toStatus}`}
                        {c.reasonCode ? ` · ${c.reasonCode}` : ''}
                        {c.note ? ` · ${c.note}` : ''}
                        {c.createdAt ? ` · ${formatDate(c.createdAt, locale)}` : ''}
                        {c.followup ? ` · ${t(`progressiveAccess.admin.grantChanges.followup.${c.followup.status}`, { ns: NS, defaultValue: c.followup.status })}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {pendingFollowup && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.grantChanges.followupTitle', { ns: NS })}</p>
                  <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.grantChanges.followupHint', { ns: NS })}</p>
                  <input className={inputCls} maxLength={1000} value={followupNote} placeholder={t('progressiveAccess.admin.grantChanges.followupNotePlaceholder', { ns: NS })} onChange={(e) => setFollowupNote(e.target.value)} />
                  <button type="button" disabled={busy === 'followup' || !followupNote.trim()} onClick={() => doCompleteFollowup(pendingFollowup.id)} className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.grant_changes_followup_complete">
                    {t('progressiveAccess.admin.grantChanges.followupComplete', { ns: NS })}
                  </button>
                </div>
              )}

              {related && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.grantChanges.relatedTitle', { ns: NS })}</p>
                  <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">
                    {t('progressiveAccess.admin.grantChanges.relatedSummary', { ns: NS, total: related.summary.total, sameSubject: related.summary.sameSubject, sameFamily: related.summary.sameFamily, unrelated: related.summary.unrelated })}
                  </p>
                  {(related.otherGrants || []).length > 0 && (
                    <ul className="mt-1 space-y-1 text-xs text-fg-gray dark:text-gray-300">
                      {related.otherGrants.map((o) => (
                        <li key={o.id}>
                          {t(`progressiveAccess.capabilities.${o.capability}`, { ns: NS, defaultValue: o.capability })}
                          {` · ${t(`progressiveAccess.admin.grantChanges.status.${o.status}`, { ns: NS, defaultValue: o.status })}`}
                          {o.sameSubject ? ` · ${t('progressiveAccess.admin.grantChanges.sameSubject', { ns: NS })}` : ''}
                          {o.sameFamily ? ` · ${t('progressiveAccess.admin.grantChanges.sameFamily', { ns: NS })}` : ''}
                          {!o.sameSubject && !o.sameFamily ? ` · ${t('progressiveAccess.admin.grantChanges.unrelated', { ns: NS })}` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {(grant.status === 'active' || grant.status === 'suspended') && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.grantChanges.previewTitle', { ns: NS })}</p>
                  {!preview ? (
                    <button type="button" disabled={busy === 'preview'} onClick={doPreview} className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.grant_changes_preview">
                      {t('progressiveAccess.admin.grantChanges.previewLoad', { ns: NS })}
                    </button>
                  ) : (
                    <ul className="mt-1 space-y-1 text-xs text-fg-gray dark:text-gray-300">
                      <li>{t('progressiveAccess.admin.grantChanges.previewListings', { ns: NS, count: preview.effects.toolListingsToUnpublish })}</li>
                      {preview.effects.investorAudience && (
                        <li>{t('progressiveAccess.admin.grantChanges.previewAudience', { ns: NS, datasets: (preview.effects.investorAudience.datasets || []).join(', '), count: preview.effects.investorAudience.entityCount })}</li>
                      )}
                      <li>{t('progressiveAccess.admin.grantChanges.previewOtherGrants', { ns: NS, count: preview.effects.otherGrantCount })}</li>
                      {preview.effects.sourceRequest && (
                        <li>{t('progressiveAccess.admin.grantChanges.previewSourceRequest', { ns: NS, id: preview.effects.sourceRequest.id, status: preview.effects.sourceRequest.status })}</li>
                      )}
                    </ul>
                  )}
                </div>
              )}

              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.grantChanges.actionsTitle', { ns: NS })}</p>
                <label className="mt-1 block text-xs text-gray-700 dark:text-gray-200">
                  {t('progressiveAccess.admin.grantChanges.reasonLabel', { ns: NS })}
                  <select className={`${selectCls} block`} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
                    {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </label>
                {grant.status === 'suspended' && grantExpired && (
                  <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    {t('progressiveAccess.admin.grantChanges.reinstateExpiredHint', { ns: NS })}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  {grant.status === 'suspended' && !grantExpired && (
                    <button type="button" disabled={!!busy} onClick={() => doGrantAction('reinstate')} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.grant_changes_reinstate">
                      {t('progressiveAccess.admin.grantChanges.actions.reinstate', { ns: NS })}
                    </button>
                  )}
                  {(grant.status === 'active' || grant.status === 'suspended') && (
                    <>
                      {/* G17-B3: suspend mirrors the server guard (active only,
                          reviewService GRANT_TRANSITIONS) and shares the reason
                          select above, like revoke. Suspension is temporary:
                          listings stay published but hidden until reinstatement. */}
                      {grant.status === 'active' && (
                        <button type="button" disabled={!!busy} onClick={() => doGrantAction('suspend')} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.grant_changes_suspend">
                          {t('progressiveAccess.admin.grantChanges.actions.suspend', { ns: NS })}
                        </button>
                      )}
                      <button type="button" disabled={!!busy} onClick={() => doGrantAction('revoke')} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.grant_changes_revoke">
                        {t('progressiveAccess.admin.grantChanges.actions.revoke', { ns: NS })}
                      </button>
                      {grantExpired && (
                        <button type="button" disabled={!!busy} onClick={() => doGrantAction('expire')} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.grant_changes_expire">
                          {t('progressiveAccess.admin.grantChanges.actions.expire', { ns: NS })}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

const POLICY_TABS = ['policies', 'preview', 'eligibility', 'versions', 'copy', 'rollback'];
const COPY_LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const POLICY_FIELD_TYPES = ['string', 'text', 'string_list', 'enum', 'integer', 'service_area', 'url'];

// D-1069..D-1073 (Group 17 slice 9, Manage policy): the reviewer policy
// surface. The registry itself is code, so this section never edits
// policy: it previews a proposed change, audits who can decide each
// capability, records version snapshots, shows the applicant copy, and
// computes and saves rollback plans. All reads are scoped server-side to
// the capabilities the reviewer may decide.
function PolicySection({ t, i18n }) {
  const [tab, setTab] = useState('policies');
  const [policies, setPolicies] = useState(null);
  const [policiesFailed, setPoliciesFailed] = useState(false);
  const [capability, setCapability] = useState('');
  const [eligibility, setEligibility] = useState(null);
  const [eligibilityFailed, setEligibilityFailed] = useState(false);
  const [versions, setVersions] = useState(null);
  const [versionsFailed, setVersionsFailed] = useState(false);
  const [versionNote, setVersionNote] = useState('');
  const [recordBusy, setRecordBusy] = useState(false);
  const [copy, setCopy] = useState(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copyLocale, setCopyLocale] = useState(i18n.language || 'en');
  const [previewVersion, setPreviewVersion] = useState('');
  const [previewFields, setPreviewFields] = useState(null);
  const [previewResult, setPreviewResult] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState('string');
  const [newFieldRequired, setNewFieldRequired] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState('');
  const [rollbackPlan, setRollbackPlan] = useState(null);
  const [rollbackPlans, setRollbackPlans] = useState(null);
  const [rollbackPlansFailed, setRollbackPlansFailed] = useState(false);
  const [rollbackNote, setRollbackNote] = useState('');
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const selectCls = 'mt-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';

  // D-2542: capability-scoped policy reads are sequence-guarded and
  // cleared on capability change, so one capability's versions, copy,
  // or rollback plans never render under another's name.
  const policySeq = useRef({});
  const nextPolicySeq = (key) => { policySeq.current[key] = (policySeq.current[key] || 0) + 1; return policySeq.current[key]; };
  const loadPolicies = useCallback(async () => {
    const seq = nextPolicySeq('policies');
    setPoliciesFailed(false);
    try {
      const d = await accessAPI.reviewPolicyList();
      if (seq === policySeq.current.policies) setPolicies(d.policies || []);
    } catch {
      if (seq === policySeq.current.policies) setPoliciesFailed(true);
    }
  }, []);
  useEffect(() => { loadPolicies(); }, [loadPolicies]);
  useEffect(() => {
    if (policies && policies.length && !capability) setCapability(policies[0].capability);
  }, [policies, capability]);

  const selectedPolicy = (policies || []).find((p) => p.capability === capability) || null;

  const loadEligibility = useCallback(async () => {
    const seq = nextPolicySeq('eligibility');
    setEligibilityFailed(false);
    try {
      const d = await accessAPI.reviewPolicyEligibility();
      if (seq === policySeq.current.eligibility) setEligibility(d.capabilities || []);
    } catch {
      if (seq === policySeq.current.eligibility) setEligibilityFailed(true);
    }
  }, []);
  const loadVersions = useCallback(async (cap) => {
    if (!cap) return;
    const seq = nextPolicySeq('versions');
    setVersionsFailed(false);
    try {
      const d = await accessAPI.reviewPolicyVersions(cap);
      if (seq === policySeq.current.versions) setVersions(d);
    } catch {
      if (seq === policySeq.current.versions) setVersionsFailed(true);
    }
  }, []);
  const loadCopy = useCallback(async (cap) => {
    if (!cap) return;
    const seq = nextPolicySeq('copy');
    setCopyFailed(false);
    try {
      const d = await accessAPI.reviewPolicyApplicantCopy(cap);
      if (seq === policySeq.current.copy) setCopy(d);
    } catch {
      if (seq === policySeq.current.copy) setCopyFailed(true);
    }
  }, []);
  const loadRollbackPlans = useCallback(async (cap) => {
    if (!cap) return;
    const seq = nextPolicySeq('rollbackPlans');
    setRollbackPlansFailed(false);
    try {
      const d = await accessAPI.reviewPolicyRollbackPlans(cap);
      if (seq === policySeq.current.rollbackPlans) setRollbackPlans(d.plans || []);
    } catch {
      // D-2542: a failed plans load is not "no plans saved".
      if (seq === policySeq.current.rollbackPlans) { setRollbackPlans(null); setRollbackPlansFailed(true); }
    }
  }, []);

  useEffect(() => {
    if (tab === 'eligibility') loadEligibility();
    if (tab === 'versions' && capability) loadVersions(capability);
    if (tab === 'copy' && capability) loadCopy(capability);
    if (tab === 'rollback' && capability) { loadVersions(capability); loadRollbackPlans(capability); }
  }, [tab, capability, loadEligibility, loadVersions, loadCopy, loadRollbackPlans]);

  // D-1069 (891): the preview form starts from the live registry entry
  // for the selected capability; the reviewer edits the version and the
  // fields, then previews the blast radius.
  useEffect(() => {
    setVersions(null); setCopy(null); setRollbackPlans(null); setRollbackPlan(null); setRollbackTarget('');
    if (!selectedPolicy) return;
    setPreviewVersion(selectedPolicy.version);
    setPreviewFields(selectedPolicy.form.fields.map((f) => ({ ...f })));
    setPreviewResult(null);
  }, [capability]); // eslint-disable-line react-hooks/exhaustive-deps

  const runPreview = async () => {
    if (!capability || !previewVersion.trim() || !previewFields) return;
    setPreviewBusy(true);
    try {
      const d = await accessAPI.reviewPolicyPreview({
        capabilities: [{ capability, version: previewVersion.trim(), form: { fields: previewFields } }],
      });
      setPreviewResult(d.previews && d.previews[0] ? d.previews[0] : null);
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setPreviewBusy(false);
    }
  };

  const recordVersion = async () => {
    if (!capability) return;
    setRecordBusy(true);
    try {
      const d = await accessAPI.reviewPolicyRecordVersion({ capability, note: versionNote.trim() || null });
      toast.success(t(d.recorded ? 'progressiveAccess.admin.policy.versions.recorded' : 'progressiveAccess.admin.policy.versions.alreadyRecorded', { ns: NS }));
      setVersionNote('');
      await loadVersions(capability);
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setRecordBusy(false);
    }
  };

  const computeRollback = async () => {
    if (!capability || !rollbackTarget) return;
    setRollbackBusy(true);
    try {
      const d = await accessAPI.reviewPolicyRollbackPlan(capability, rollbackTarget);
      setRollbackPlan(d.plan || null);
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
      setRollbackPlan(null);
    } finally {
      setRollbackBusy(false);
    }
  };

  const saveRollback = async () => {
    if (!capability || !rollbackTarget) return;
    setRollbackBusy(true);
    try {
      const d = await accessAPI.reviewPolicySaveRollbackPlan({ capability, targetVersion: rollbackTarget, note: rollbackNote.trim() || null });
      // G17-B17: an existing plan saved against an older current version
      // comes back flagged stale; warn instead of a plain success toast.
      if (d.stale && d.plan) {
        toast.error(t('progressiveAccess.admin.policy.rollback.stalePlan', {
          ns: NS,
          date: formatDate(d.plan.plannedAt, i18n.language),
          plannedVersion: d.plan.currentVersion,
          currentVersion: d.plan.liveCurrentVersion,
        }));
      } else {
        toast.success(t(d.saved ? 'progressiveAccess.admin.policy.rollback.saved' : 'progressiveAccess.admin.policy.rollback.alreadySaved', { ns: NS }));
      }
      setRollbackNote('');
      await loadRollbackPlans(capability);
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setRollbackBusy(false);
    }
  };

  const changeCopyLocale = (locale) => {
    setCopyLocale(locale);
    i18n.changeLanguage(locale);
  };

  const recordedTargets = (versions?.versions || [])
    .filter((v) => v.version !== versions?.currentVersion)
    .map((v) => v.version);

  return (
    <section aria-labelledby="ar-policy-title" className="mt-8 border-t border-gray-200 pt-6 dark:border-gray-700">
      <h2 id="ar-policy-title" className="text-lg font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.policy.title', { ns: NS })}</h2>
      <p className="mb-3 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.subtitle', { ns: NS })}</p>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label={t('progressiveAccess.admin.policy.title', { ns: NS })}>
        {POLICY_TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${tab === k ? 'bg-surf-gray-900 text-fg-white dark:bg-white dark:text-gray-900' : 'border border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200'}`}
            data-track={`ui.admin.access_requests.policy_tab_${k}`}
          >
            {t(`progressiveAccess.admin.policy.tabs.${k}`, { ns: NS })}
          </button>
        ))}
      </div>

      {tab === 'policies' && (
        <div>
          {policiesFailed ? (
            <LoadFailed t={t} onRetry={() => loadPolicies()} track="ui.admin.access_requests.policy_policies_retry" />
          ) : !policies ? (
            <p className="text-sm text-fg-gray" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : policies.length === 0 ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.policies.empty', { ns: NS })}</p>
          ) : (
            <ul className="space-y-3">
              {policies.map((p) => (
                <li key={p.capability} className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">
                    {t(`progressiveAccess.capabilities.${p.capability}`, { ns: NS, defaultValue: p.capability })}
                    {` · ${p.version}`}
                  </p>
                  <p className="text-xs text-fg-gray dark:text-gray-300">
                    {t('progressiveAccess.admin.policy.policies.openRequests', { ns: NS, count: p.counts.openRequestsUnderCurrentVersion })}
                    {` · ${t('progressiveAccess.admin.policy.policies.activeGrants', { ns: NS, count: p.counts.activeGrantsUnderCurrentVersion })}`}
                    {` · ${t('progressiveAccess.admin.policy.policies.decisions', { ns: NS, count: p.counts.decisionsUnderCurrentVersion })}`}
                    {` · ${p.reviewPermission}`}
                  </p>
                  <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">
                    {t('progressiveAccess.admin.policy.policies.formFields', { ns: NS })}
                    {': '}
                    {p.form.fields.map((f) => `${f.name}${f.required ? '*' : ''}`).join(', ') || '—'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'preview' && (
        <div className="space-y-4">
          <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.preview.hint', { ns: NS })}</p>
          <div className="flex flex-wrap gap-4">
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.capability', { ns: NS })}
              <select className={`${selectCls} block`} value={capability} onChange={(e) => setCapability(e.target.value)} data-track="ui.admin.access_requests.policy_preview_capability">
                {(policies || []).map((p) => <option key={p.capability} value={p.capability}>{p.capability}</option>)}
              </select>
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.policy.preview.proposedVersion', { ns: NS })}
              <input className={`${selectCls} block`} value={previewVersion} onChange={(e) => setPreviewVersion(e.target.value)} />
            </label>
          </div>
          {(previewFields || []).length > 0 && (
            <ul className="space-y-2">
              {previewFields.map((f, i) => (
                <li key={`${f.name}:${i}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 p-2 text-sm dark:border-gray-700">
                  <span className="font-medium text-gray-900 dark:text-white">{f.name}</span>
                  <span className="text-xs text-fg-gray dark:text-gray-300">{f.type}</span>
                  <label className="text-xs text-gray-700 dark:text-gray-200">
                    <input type="checkbox" checked={!!f.required} onChange={(e) => setPreviewFields(previewFields.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)))} />
                    {` ${t('progressiveAccess.admin.policy.preview.required', { ns: NS })}`}
                  </label>
                  <button type="button" onClick={() => setPreviewFields(previewFields.filter((_, j) => j !== i))} className="rounded-lg border border-gray-300 px-2 py-0.5 text-xs" data-track="ui.admin.access_requests.policy_preview_remove_field">
                    {t('progressiveAccess.actions.remove', { ns: NS })}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.policy.preview.fieldName', { ns: NS })}
              <input className={`${selectCls} block`} value={newFieldName} onChange={(e) => setNewFieldName(e.target.value)} />
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.policy.preview.fieldType', { ns: NS })}
              <select className={`${selectCls} block`} value={newFieldType} onChange={(e) => setNewFieldType(e.target.value)}>
                {POLICY_FIELD_TYPES.map((ty) => <option key={ty} value={ty}>{ty}</option>)}
              </select>
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-200">
              <input type="checkbox" checked={newFieldRequired} onChange={(e) => setNewFieldRequired(e.target.checked)} />
              {` ${t('progressiveAccess.admin.policy.preview.required', { ns: NS })}`}
            </label>
            <button
              type="button"
              disabled={!newFieldName.trim() || (previewFields || []).some((f) => f.name === newFieldName.trim())}
              onClick={() => {
                setPreviewFields([...(previewFields || []), { name: newFieldName.trim(), type: newFieldType, required: newFieldRequired }]);
                setNewFieldName('');
              }}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85"
              data-track="ui.admin.access_requests.policy_preview_add_field"
            >
              {t('progressiveAccess.admin.policy.preview.addField', { ns: NS })}
            </button>
            <button type="button" disabled={previewBusy} onClick={runPreview} className="rounded-lg bg-surf-gray-900 px-3 py-1.5 text-sm text-fg-white disabled:opacity-85 dark:bg-white dark:text-gray-900" data-track="ui.admin.access_requests.policy_preview_run">
              {t('progressiveAccess.admin.policy.preview.run', { ns: NS })}
            </button>
          </div>
          {previewResult && (
            <div className="rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-700" aria-live="polite">
              <p className="font-semibold text-gray-900 dark:text-white">
                {previewResult.versionChanged
                  ? t('progressiveAccess.admin.policy.preview.versionChanged', { ns: NS, from: previewResult.currentVersion, to: previewResult.proposedVersion })
                  : t('progressiveAccess.admin.policy.preview.versionUnchanged', { ns: NS, version: previewResult.currentVersion })}
              </p>
              <p className="mt-1 text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.policy.preview.added', { ns: NS, names: previewResult.fieldDiff.added.map((f) => f.name).join(', ') || '—' })}
                {` · ${t('progressiveAccess.admin.policy.preview.removed', { ns: NS, names: previewResult.fieldDiff.removed.map((f) => f.name).join(', ') || '—' })}`}
                {` · ${t('progressiveAccess.admin.policy.preview.changed', { ns: NS, names: previewResult.fieldDiff.changed.map((f) => f.name).join(', ') || '—' })}`}
              </p>
              <p className="mt-1 text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.policy.preview.openRequests', { ns: NS, count: previewResult.affected.openRequestsTotal })}
                {` · ${t('progressiveAccess.admin.policy.preview.activeGrants', { ns: NS, count: previewResult.affected.grantsTotal })}`}
                {` · ${t('progressiveAccess.admin.policy.preview.decisions', { ns: NS, count: previewResult.affected.decisions })}`}
              </p>
            </div>
          )}
        </div>
      )}

      {tab === 'eligibility' && (
        <div>
          {eligibilityFailed ? (
            <LoadFailed t={t} onRetry={() => loadEligibility()} track="ui.admin.access_requests.policy_eligibility_retry" />
          ) : !eligibility ? (
            <p className="text-sm text-fg-gray" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : eligibility.length === 0 ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.eligibility.empty', { ns: NS })}</p>
          ) : (
            <ul className="space-y-3">
              {eligibility.map((c) => (
                <li key={c.capability} className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">
                    {t(`progressiveAccess.capabilities.${c.capability}`, { ns: NS, defaultValue: c.capability })}
                    {` · ${c.reviewPermission}`}
                    {c.gap && (
                      <span className="ml-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-900/40 dark:text-red-200">
                        {t('progressiveAccess.admin.policy.eligibility.gap', { ns: NS })}
                      </span>
                    )}
                  </p>
                  {c.eligibleReviewers.length === 0 ? (
                    <p className="text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.eligibility.empty', { ns: NS })}</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {c.eligibleReviewers.map((r) => (
                        <li key={r.id} className="text-xs text-gray-700 dark:text-gray-200">
                          {`${r.displayName || r.id} · ${r.role} · ${r.grantSource} · ${t('progressiveAccess.admin.policy.eligibility.decisions', { ns: NS, count: r.decisions })}`}
                          {r.lastDecisionAt ? ` · ${formatDate(r.lastDecisionAt, i18n.language)}` : ` · ${t('progressiveAccess.admin.policy.eligibility.never', { ns: NS })}`}
                        </li>
                      ))}
                    </ul>
                  )}
                  {c.staleDeciders.length > 0 && (
                    <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">
                      {t('progressiveAccess.admin.policy.eligibility.stale', { ns: NS })}
                      {': '}
                      {c.staleDeciders.map((r) => `${r.displayName || r.id} (${t('progressiveAccess.admin.policy.eligibility.decisions', { ns: NS, count: r.decisions })})`).join(', ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'versions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-4">
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.capability', { ns: NS })}
              <select className={`${selectCls} block`} value={capability} onChange={(e) => setCapability(e.target.value)} data-track="ui.admin.access_requests.policy_versions_capability">
                {(policies || []).map((p) => <option key={p.capability} value={p.capability}>{p.capability}</option>)}
              </select>
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.policy.versions.note', { ns: NS })}
              <input className={`${selectCls} block`} value={versionNote} onChange={(e) => setVersionNote(e.target.value)} placeholder={t('progressiveAccess.admin.policy.versions.notePlaceholder', { ns: NS })} />
            </label>
            <button type="button" disabled={recordBusy || !capability} onClick={recordVersion} className="self-end rounded-lg bg-surf-gray-900 px-3 py-1.5 text-sm text-fg-white disabled:opacity-85 dark:bg-white dark:text-gray-900" data-track="ui.admin.access_requests.policy_record_version">
              {t('progressiveAccess.admin.policy.versions.record', { ns: NS })}
            </button>
          </div>
          {versionsFailed ? (
            <LoadFailed t={t} onRetry={() => loadVersions(capability)} track="ui.admin.access_requests.policy_versions_retry" />
          ) : !versions ? (
            <p className="text-sm text-fg-gray" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (versions.versions || []).length === 0 ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.versions.empty', { ns: NS })}</p>
          ) : (
            <ul className="space-y-3">
              {versions.versions.map((v) => (
                <li key={v.id} className="rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-700">
                  <p className="font-semibold text-gray-900 dark:text-white">{v.version}{v.version === versions.currentVersion ? ' · ' : ''}{v.version === versions.currentVersion ? t('progressiveAccess.admin.policy.versions.current', { ns: NS }) : ''}</p>
                  <p className="text-xs text-fg-gray dark:text-gray-300">
                    {v.recordedByName || v.recordedBy || '—'}
                    {v.recordedAt ? ` · ${formatDate(v.recordedAt, i18n.language)}` : ''}
                    {v.note ? ` · ${v.note}` : ''}
                  </p>
                  {v.diffVsPrevious && (
                    <p className="mt-1 text-xs text-gray-700 dark:text-gray-200">
                      {t('progressiveAccess.admin.policy.versions.added', { ns: NS, names: v.diffVsPrevious.added.map((f) => f.name).join(', ') || '—' })}
                      {` · ${t('progressiveAccess.admin.policy.versions.removed', { ns: NS, names: v.diffVsPrevious.removed.map((f) => f.name).join(', ') || '—' })}`}
                      {` · ${t('progressiveAccess.admin.policy.versions.changed', { ns: NS, names: v.diffVsPrevious.changed.map((f) => f.name).join(', ') || '—' })}`}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'copy' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-4">
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.capability', { ns: NS })}
              <select className={`${selectCls} block`} value={capability} onChange={(e) => setCapability(e.target.value)} data-track="ui.admin.access_requests.policy_copy_capability">
                {(policies || []).map((p) => <option key={p.capability} value={p.capability}>{p.capability}</option>)}
              </select>
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.policy.copy.locale', { ns: NS })}
              <select className={`${selectCls} block`} value={copyLocale} onChange={(e) => changeCopyLocale(e.target.value)} data-track="ui.admin.access_requests.policy_copy_locale">
                {COPY_LOCALES.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </label>
          </div>
          {copyFailed ? (
            <LoadFailed t={t} onRetry={() => loadCopy(capability)} track="ui.admin.access_requests.policy_copy_retry" />
          ) : !copy ? (
            <p className="text-sm text-fg-gray" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (
            <div className="space-y-3 text-sm">
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.policy.copy.capabilityLabel', { ns: NS })}</p>
                <p className="text-gray-900 dark:text-white">{t(copy.capabilityLabelKey, { ns: NS, defaultValue: copy.capability })}</p>
                <p className="text-fg-gray dark:text-gray-300">{t(copy.capabilityHelpKey, { ns: NS, defaultValue: '' })}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.policy.copy.fields', { ns: NS })}</p>
                <ul className="list-disc pl-5 text-gray-700 dark:text-gray-200">
                  {copy.fields.map((f) => (
                    <li key={f.name}>
                      {t(f.labelKey, { ns: NS, defaultValue: f.name })}
                      {f.required ? ' *' : ''}
                      {f.optionKeys ? ` (${f.optionKeys.map((o) => t(o.key, { ns: NS, defaultValue: o.option })).join(', ')})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.policy.copy.reasons', { ns: NS })}</p>
                <ul className="list-disc pl-5 text-gray-700 dark:text-gray-200">
                  {copy.reasonKeys.map((r) => <li key={r.code}>{t(r.key, { ns: NS, defaultValue: r.code })}</li>)}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.policy.copy.statuses', { ns: NS })}</p>
                <p className="text-gray-700 dark:text-gray-200">{copy.statusKeys.map((s) => t(s.key, { ns: NS, defaultValue: s.status })).join(' · ')}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.policy.copy.missing', { ns: NS })}</p>
                {copy.coverageChecked && Object.entries(copy.localeCoverage || {}).every(([, v]) => v && v.missing.length === 0) ? (
                  <p className="text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.policy.copy.missingNone', { ns: NS })}</p>
                ) : (
                  <ul className="list-disc pl-5 text-gray-700 dark:text-gray-200">
                    {Object.entries(copy.localeCoverage || {}).map(([locale, v]) => (
                      v && v.missing.length > 0 ? <li key={locale}>{`${locale}: ${v.missing.join(', ')}`}</li> : null
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'rollback' && (
        <div className="space-y-4">
          <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.rollback.hint', { ns: NS })}</p>
          <div className="flex flex-wrap gap-4">
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.capability', { ns: NS })}
              <select className={`${selectCls} block`} value={capability} onChange={(e) => { setCapability(e.target.value); setRollbackTarget(''); setRollbackPlan(null); }} data-track="ui.admin.access_requests.policy_rollback_capability">
                {(policies || []).map((p) => <option key={p.capability} value={p.capability}>{p.capability}</option>)}
              </select>
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.policy.rollback.target', { ns: NS })}
              <select className={`${selectCls} block`} value={rollbackTarget} onChange={(e) => setRollbackTarget(e.target.value)} data-track="ui.admin.access_requests.policy_rollback_target">
                <option value="">{t('progressiveAccess.admin.policy.rollback.noTarget', { ns: NS })}</option>
                {recordedTargets.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
            <button type="button" disabled={rollbackBusy || !rollbackTarget} onClick={computeRollback} className="self-end rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.policy_rollback_compute">
              {t('progressiveAccess.admin.policy.rollback.compute', { ns: NS })}
            </button>
          </div>
          {recordedTargets.length === 0 && (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.policy.rollback.noVersions', { ns: NS })}</p>
          )}
          {rollbackPlan && (
            <div className="rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-700" aria-live="polite">
              <p className="font-semibold text-gray-900 dark:text-white">
                {`${rollbackPlan.currentVersion} → ${rollbackPlan.targetVersion}`}
              </p>
              <p className="mt-1 text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.policy.rollback.openRequests', { ns: NS, count: rollbackPlan.affected.openRequestsTotal })}
                {` · ${t('progressiveAccess.admin.policy.rollback.activeGrants', { ns: NS, count: rollbackPlan.affected.grantsTotal })}`}
                {` · ${t('progressiveAccess.admin.policy.rollback.decisions', { ns: NS, count: rollbackPlan.affected.decisionsUnderCurrentVersion })}`}
              </p>
              <ol className="mt-2 list-decimal pl-5 text-gray-700 dark:text-gray-200">
                {rollbackPlan.steps.map((s) => <li key={s.order}>{s.title}</li>)}
              </ol>
              <p className="mt-2 text-xs text-fg-gray dark:text-gray-300">{rollbackPlan.execution}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <input
                  className={selectCls}
                  value={rollbackNote}
                  onChange={(e) => setRollbackNote(e.target.value)}
                  placeholder={t('progressiveAccess.admin.policy.rollback.notePlaceholder', { ns: NS })}
                  aria-label={t('progressiveAccess.admin.policy.rollback.note', { ns: NS })}
                />
                <button type="button" disabled={rollbackBusy} onClick={saveRollback} className="rounded-lg bg-surf-gray-900 px-3 py-1.5 text-sm text-fg-white disabled:opacity-85 dark:bg-white dark:text-gray-900" data-track="ui.admin.access_requests.policy_rollback_save">
                  {t('progressiveAccess.admin.policy.rollback.save', { ns: NS })}
                </button>
              </div>
            </div>
          )}
          {rollbackPlansFailed && (
            <LoadFailed t={t} onRetry={() => loadRollbackPlans(capability)} track="ui.admin.access_requests.policy_rollback_plans_retry" />
          )}
          {(rollbackPlans || []).length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.policy.rollback.plans', { ns: NS })}</p>
              <ul className="mt-1 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                {rollbackPlans.map((p) => (
                  <li key={p.id}>
                    {`${p.targetVersion} · ${p.currentVersion} · ${formatDate(p.plannedAt, i18n.language)}${p.note ? ` · ${p.note}` : ''}`}
                    {p.stale && (
                      <span className="block text-xs font-medium text-amber-700 dark:text-amber-300">
                        {t('progressiveAccess.admin.policy.rollback.stalePlan', {
                          ns: NS,
                          date: formatDate(p.plannedAt, i18n.language),
                          plannedVersion: p.currentVersion,
                          currentVersion: p.liveCurrentVersion,
                        })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const REPORT_TABS = ['queueAge', 'decisionVolume', 'pendingInformation', 'provisioningDelay', 'qualitySampling'];
const VOLUME_PERIODS = [7, 30, 90];

// D-1074..D-1078 (Group 17 slice 10, Track operations): the reviewer
// operations reports. All five are read-only views over existing data:
// the queue age report reads the live scoped queue, the volume report
// reads the immutable history, the pending-information summary reads the
// open information rounds, the provisioning delay report reads approved
// provisioning requests, and quality sampling reads recorded sample runs.
// The only writes are creating a sample run and reviewing a sample, and
// a review writes the sample row only, never the original decision.
function ReportsSection({ t, i18n }) {
  const [tab, setTab] = useState('queueAge');
  const [queueAge, setQueueAge] = useState(null);
  const [queueAgeFailed, setQueueAgeFailed] = useState(false);
  const [volumeDays, setVolumeDays] = useState(30);
  const [volume, setVolume] = useState(null);
  const [volumeFailed, setVolumeFailed] = useState(false);
  const [pendingInfo, setPendingInfo] = useState(null);
  const [pendingInfoFailed, setPendingInfoFailed] = useState(false);
  const [delay, setDelay] = useState(null);
  const [delayFailed, setDelayFailed] = useState(false);
  const [samples, setSamples] = useState(null);
  const [samplesFailed, setSamplesFailed] = useState(false);
  const [samplePeriod, setSamplePeriod] = useState(30);
  const [samplePer, setSamplePer] = useState(5);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleRun, setSampleRun] = useState(null);
  const [reviewOutcomes, setReviewOutcomes] = useState({});
  const [reviewNotes, setReviewNotes] = useState({});
  const [reviewBusy, setReviewBusy] = useState(null);
  const selectCls = 'mt-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';
  const locale = i18n.language || 'en';

  // D-2543: report reads are sequence-guarded per report, so a slow
  // earlier period (or a retry racing a tab revisit) never overwrites
  // the newer report the reviewer is looking at.
  const reportSeq = useRef({});
  const guardedReport = useCallback(async (key, load, setData, setFailed) => {
    const seq = (reportSeq.current[key] || 0) + 1;
    reportSeq.current[key] = seq;
    setFailed(false);
    try {
      const d = await load();
      if (seq === reportSeq.current[key]) setData(d);
    } catch {
      if (seq === reportSeq.current[key]) setFailed(true);
    }
  }, []);
  const loadQueueAge = useCallback(() => guardedReport('queueAge', () => accessAPI.reviewQueueAge(), setQueueAge, setQueueAgeFailed), [guardedReport]);
  const loadVolume = useCallback((days) => guardedReport('volume', () => accessAPI.reviewDecisionVolume(days), setVolume, setVolumeFailed), [guardedReport]);
  const loadPendingInfo = useCallback(() => guardedReport('pendingInfo', () => accessAPI.reviewPendingInformation(), setPendingInfo, setPendingInfoFailed), [guardedReport]);
  const loadDelay = useCallback(() => guardedReport('delay', () => accessAPI.reviewProvisioningDelay(), setDelay, setDelayFailed), [guardedReport]);
  const loadSamples = useCallback(() => guardedReport('samples', () => accessAPI.reviewListQualitySamples({}), setSamples, setSamplesFailed), [guardedReport]);

  useEffect(() => { loadQueueAge(); }, [loadQueueAge]);
  useEffect(() => {
    if (tab === 'decisionVolume') loadVolume(volumeDays);
    if (tab === 'pendingInformation') loadPendingInfo();
    if (tab === 'provisioningDelay') loadDelay();
    if (tab === 'qualitySampling') loadSamples();
  }, [tab, volumeDays, loadVolume, loadPendingInfo, loadDelay, loadSamples]);

  const createSampleRun = async () => {
    if (sampleBusy) return;
    setSampleBusy(true);
    try {
      const run = await accessAPI.reviewCreateQualitySample({ periodDays: samplePeriod, perCapability: samplePer });
      setSampleRun(run);
      await loadSamples();
    } catch {
      toast.error(t('progressiveAccess.loadFailed', { ns: NS }));
    } finally { setSampleBusy(false); }
  };

  const reviewSample = async (sample) => {
    const outcome = reviewOutcomes[sample.id];
    if (!outcome || reviewBusy) return;
    setReviewBusy(sample.id);
    try {
      await accessAPI.reviewQualitySample(sample.id, { outcome, note: (reviewNotes[sample.id] || '').trim() || undefined });
      toast.success(t('progressiveAccess.admin.reports.sampling.reviewed', { ns: NS }));
      setReviewOutcomes((c) => ({ ...c, [sample.id]: undefined }));
      setReviewNotes((c) => ({ ...c, [sample.id]: '' }));
      await loadSamples();
    } catch (err) {
      const code = errorCode(err);
      toast.error(code === 'self_review_forbidden'
        ? t('progressiveAccess.admin.errors.selfReview', { ns: NS })
        : t('progressiveAccess.loadFailed', { ns: NS }));
    } finally { setReviewBusy(null); }
  };

  const latestRunId = samples && samples.samples && samples.samples.length ? samples.samples[0].runId : null;
  const latestSamples = (samples?.samples || []).filter((s) => s.runId === latestRunId);

  return (
    <section aria-labelledby="ar-reports" className="mt-8 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-900">
      <h2 id="ar-reports" className="text-base font-semibold text-gray-900 dark:text-gray-100">{t('progressiveAccess.admin.reports.title', { ns: NS })}</h2>
      <p className="mt-1 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.reports.subtitle', { ns: NS })}</p>
      <div className="mb-4 mt-3 flex flex-wrap gap-2" role="tablist" aria-label={t('progressiveAccess.admin.reports.title', { ns: NS })}>
        {REPORT_TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${tab === k ? 'bg-surf-gray-900 text-fg-white dark:bg-white dark:text-gray-900' : 'border border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200'}`}
            data-track={`ui.admin.access_requests.reports_tab_${k}`}
          >
            {t(`progressiveAccess.admin.reports.tabs.${k}`, { ns: NS })}
          </button>
        ))}
      </div>

      {tab === 'queueAge' && (
        <div>
          {queueAgeFailed ? (
            <LoadFailed t={t} onRetry={() => loadQueueAge()} track="ui.admin.access_requests.reports_queue_age_retry" />
          ) : !queueAge ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.queueAge.accessTitle', { ns: NS })}</p>
                <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                  {t('progressiveAccess.admin.reports.queueAge.totals', { ns: NS, open: queueAge.access.totals.open, actionable: queueAge.access.totals.actionable, waiting: queueAge.access.totals.waitingOnApplicant })}
                </p>
                <table className="mt-2 w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs text-fg-gray-muted dark:text-gray-400">
                      <th className="py-1 pr-2 font-medium">{t('progressiveAccess.admin.reports.queueAge.capability', { ns: NS })}</th>
                      {queueAge.buckets.map((b) => (
                        <th key={b} className="py-1 pr-2 font-medium">{t(`progressiveAccess.admin.reports.queueAge.buckets.${b}`, { ns: NS })}</th>
                      ))}
                      <th className="py-1 pr-2 font-medium">{t('progressiveAccess.admin.reports.queueAge.total', { ns: NS })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queueAge.access.byCapability.map((c) => (
                      <tr key={c.capability} className="border-t border-gray-100 dark:border-gray-800">
                        <td className="py-1 pr-2">{c.capability}</td>
                        {queueAge.buckets.map((b) => (<td key={b} className="py-1 pr-2">{c.counts[b] || 0}</td>))}
                        <td className="py-1 pr-2 font-semibold">{c.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {queueAge.access.oldest.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.queueAge.oldestTitle', { ns: NS })}</p>
                  <ul className="mt-1 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                    {queueAge.access.oldest.map((r) => (
                      <li key={r.id}>{`${r.capability} · ${formatWait(r.ageSeconds, locale)} · ${r.applicantName || ''}${r.assignedReviewerName ? ` · ${r.assignedReviewerName}` : ''}`}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* G17-B15: totals cover the full queue; this list is a capped sample. */}
              {queueAge.access.oldestTruncated && (
                <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.reports.listCapped', { ns: NS, shown: queueAge.access.oldest.length, total: queueAge.access.totals.actionable })}</p>
              )}
              {queueAge.access.waitingOnApplicant.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.queueAge.waitingTitle', { ns: NS })}</p>
                  <ul className="mt-1 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                    {queueAge.access.waitingOnApplicant.map((r) => (
                      <li key={r.id}>{`${r.capability} · ${formatWait(r.ageSeconds, locale)} · ${r.applicantName || ''}`}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* G17-B15: totals cover the full queue; this list is a capped sample. */}
              {queueAge.access.waitingTruncated && (
                <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.reports.listCapped', { ns: NS, shown: queueAge.access.waitingOnApplicant.length, total: queueAge.access.totals.waitingOnApplicant })}</p>
              )}
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.queueAge.provisioningTitle', { ns: NS })}</p>
                <table className="mt-2 w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs text-fg-gray-muted dark:text-gray-400">
                      <th className="py-1 pr-2 font-medium">{t('progressiveAccess.admin.reports.queueAge.kind', { ns: NS })}</th>
                      {queueAge.buckets.map((b) => (
                        <th key={b} className="py-1 pr-2 font-medium">{t(`progressiveAccess.admin.reports.queueAge.buckets.${b}`, { ns: NS })}</th>
                      ))}
                      <th className="py-1 pr-2 font-medium">{t('progressiveAccess.admin.reports.queueAge.total', { ns: NS })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queueAge.provisioning.byKind.map((k) => (
                      <tr key={k.kind} className="border-t border-gray-100 dark:border-gray-800">
                        <td className="py-1 pr-2">{k.kind}</td>
                        {queueAge.buckets.map((b) => (<td key={b} className="py-1 pr-2">{k.counts[b] || 0}</td>))}
                        <td className="py-1 pr-2 font-semibold">{k.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {queueAge.provisioning.oldest.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                    {queueAge.provisioning.oldest.map((r) => (
                      <li key={r.id}>{`${r.kind} · ${formatWait(r.ageSeconds, locale)} · ${r.applicantName || ''}`}</li>
                    ))}
                  </ul>
                )}
                {/* G17-B15: totals cover the full queue; this list is a capped sample. */}
                {queueAge.provisioning.oldestTruncated && (
                  <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.reports.listCapped', { ns: NS, shown: queueAge.provisioning.oldest.length, total: queueAge.provisioning.totals.pending })}</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'decisionVolume' && (
        <div>
          <label className="text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.reports.volume.period', { ns: NS })}
            <select value={volumeDays} onChange={(e) => { setVolume(null); setVolumeDays(Number(e.target.value)); }} className={selectCls} data-track="ui.admin.access_requests.reports_volume_period">
              {VOLUME_PERIODS.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>
          {volumeFailed ? (
            <LoadFailed t={t} onRetry={() => loadVolume(volumeDays)} track="ui.admin.access_requests.reports_volume_retry" />
          ) : !volume ? (
            <p className="mt-3 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (
            <div className="mt-3 space-y-4">
              <p className="text-sm text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.reports.volume.totals', { ns: NS, total: volume.totals.total, approved: volume.totals.approved, declined: volume.totals.declined })}
              </p>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.volume.byCapability', { ns: NS })}</p>
                <ul className="mt-1 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                  {volume.byCapability.map((c) => (
                    <li key={c.capability}>{`${c.capability} · ${t('progressiveAccess.admin.reports.volume.approved', { ns: NS })} ${c.approved} · ${t('progressiveAccess.admin.reports.volume.declined', { ns: NS })} ${c.declined}`}</li>
                  ))}
                  {volume.byCapability.length === 0 && <li>{t('progressiveAccess.admin.reports.empty', { ns: NS })}</li>}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.volume.byReviewer', { ns: NS })}</p>
                <ul className="mt-1 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                  {volume.byReviewer.map((r) => (
                    <li key={r.reviewerId || 'unknown'}>{`${r.reviewerName || t('progressiveAccess.admin.reports.volume.unknownReviewer', { ns: NS })} · ${t('progressiveAccess.admin.reports.volume.approved', { ns: NS })} ${r.approved} · ${t('progressiveAccess.admin.reports.volume.declined', { ns: NS })} ${r.declined}`}</li>
                  ))}
                  {volume.byReviewer.length === 0 && <li>{t('progressiveAccess.admin.reports.empty', { ns: NS })}</li>}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.volume.byDay', { ns: NS })}</p>
                <ul className="mt-1 max-h-64 space-y-1 overflow-y-auto text-sm text-gray-700 dark:text-gray-200">
                  {[...volume.byDay].reverse().map((d) => (
                    <li key={d.day}>{`${d.day} · ${t('progressiveAccess.admin.reports.volume.approved', { ns: NS })} ${d.approved} · ${t('progressiveAccess.admin.reports.volume.declined', { ns: NS })} ${d.declined}`}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'pendingInformation' && (
        <div>
          {pendingInfoFailed ? (
            <LoadFailed t={t} onRetry={() => loadPendingInfo()} track="ui.admin.access_requests.reports_pending_retry" />
          ) : !pendingInfo ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.reports.pending.totals', { ns: NS, cases: pendingInfo.totals.cases, overdue: pendingInfo.totals.overdue })}
              </p>
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.pending.byTemplate', { ns: NS })}</p>
                <ul className="mt-1 space-y-1 text-sm text-gray-700 dark:text-gray-200">
                  {pendingInfo.byTemplateQuestion.map((g) => (
                    <li key={g.templateKey || 'untemplated'}>{`${g.templateKey || t('progressiveAccess.admin.reports.pending.untemplated', { ns: NS })} · ${g.cases} · ${t('progressiveAccess.admin.reports.pending.overdue', { ns: NS })} ${g.overdue}`}</li>
                  ))}
                  {pendingInfo.byTemplateQuestion.length === 0 && <li>{t('progressiveAccess.admin.reports.empty', { ns: NS })}</li>}
                </ul>
              </div>
              {pendingInfo.cases.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.reports.pending.cases', { ns: NS })}</p>
                  <ul className="mt-1 space-y-2 text-sm text-gray-700 dark:text-gray-200">
                    {pendingInfo.cases.map((c) => (
                      <li key={c.id} className="rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                        <p className="font-medium">{`${c.capability} · ${c.applicantName || ''}`}</p>
                        {c.question && <p className="mt-0.5">{c.question}</p>}
                        <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">
                          {c.dueAt ? t('progressiveAccess.admin.reports.pending.due', { ns: NS, date: new Date(c.dueAt).toLocaleDateString(locale) }) : t('progressiveAccess.admin.reports.pending.noDue', { ns: NS })}
                          {c.overdue ? ` · ${t('progressiveAccess.admin.reports.pending.overdueLabel', { ns: NS })}` : ''}
                          {c.reminderCount ? ` · ${t('progressiveAccess.admin.reports.pending.reminders', { ns: NS, count: c.reminderCount })}` : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {/* G17-B15: totals cover the full queue; this list is a capped sample. */}
                  {pendingInfo.casesTruncated && (
                    <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.reports.listCapped', { ns: NS, shown: pendingInfo.cases.length, total: pendingInfo.totals.cases })}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'provisioningDelay' && (
        <div>
          {delayFailed ? (
            <LoadFailed t={t} onRetry={() => loadDelay()} track="ui.admin.access_requests.reports_delay_retry" />
          ) : !delay ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-gray-700 dark:text-gray-200">
                {t('progressiveAccess.admin.reports.delay.totals', { ns: NS, delayed: delay.totals.delayed, stalled: delay.totals.stalled, failed: delay.totals.failed })}
              </p>
              {delay.cases.length === 0 ? (
                <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.reports.empty', { ns: NS })}</p>
              ) : (
                <ul className="space-y-2 text-sm text-gray-700 dark:text-gray-200">
                  {delay.cases.map((c) => (
                    <li key={c.id} className="rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                      <p className="font-medium">{`${c.kind} · ${t(`progressiveAccess.provisioning.issuance.${c.issuanceStatus}`, { ns: NS })}`}</p>
                      <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">
                        {t('progressiveAccess.admin.reports.delay.delay', { ns: NS, wait: formatWait(c.delaySeconds, locale) })}
                        {c.owningTeam ? ` · ${t('progressiveAccess.admin.reports.delay.team', { ns: NS, team: c.owningTeam })}` : ''}
                        {c.openExceptions ? ` · ${t('progressiveAccess.admin.reports.delay.exceptions', { ns: NS, count: c.openExceptions })}` : ''}
                        {c.stalled ? ` · ${t('progressiveAccess.admin.reports.delay.stalled', { ns: NS })}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {/* G17-B15: totals cover the full queue; this list is a capped sample. */}
              {delay.casesTruncated && (
                <p className="mt-1 text-xs text-fg-gray-muted dark:text-gray-400">{t('progressiveAccess.admin.reports.listCapped', { ns: NS, shown: delay.cases.length, total: delay.totals.delayed })}</p>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'qualitySampling' && (
        <div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.reports.sampling.period', { ns: NS })}
              <select value={samplePeriod} onChange={(e) => setSamplePeriod(Number(e.target.value))} className={selectCls} data-track="ui.admin.access_requests.reports_sampling_period">
                {VOLUME_PERIODS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.reports.sampling.perCapability', { ns: NS })}
              <select value={samplePer} onChange={(e) => setSamplePer(Number(e.target.value))} className={selectCls} data-track="ui.admin.access_requests.reports_sampling_per">
                {[3, 5, 10].map((n) => (<option key={n} value={n}>{n}</option>))}
              </select>
            </label>
            <button type="button" disabled={sampleBusy} onClick={createSampleRun} className="rounded-lg bg-surf-gray-900 px-3 py-2 text-sm text-fg-white disabled:opacity-85 dark:bg-white dark:text-gray-900" data-track="ui.admin.access_requests.reports_sampling_create">
              {t('progressiveAccess.admin.reports.sampling.create', { ns: NS })}
            </button>
          </div>
          {sampleRun && (
            <p className="mt-3 text-sm text-gray-700 dark:text-gray-200">
              {t('progressiveAccess.admin.reports.sampling.sampled', { ns: NS, count: sampleRun.sampled, days: sampleRun.periodDays })}
            </p>
          )}
          {samplesFailed ? (
            <LoadFailed t={t} onRetry={() => loadSamples()} track="ui.admin.access_requests.reports_samples_retry" />
          ) : !samples ? (
            <p className="mt-3 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : latestSamples.length === 0 ? (
            <p className="mt-3 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.reports.empty', { ns: NS })}</p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm text-gray-700 dark:text-gray-200">
              {latestSamples.map((s) => (
                <li key={s.id} className="rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                  <p className="font-medium">{`${s.capability} · ${s.decisionAction === 'approve' ? t('progressiveAccess.admin.reports.volume.approved', { ns: NS }) : t('progressiveAccess.admin.reports.volume.declined', { ns: NS })}${s.decidedByName ? ` · ${s.decidedByName}` : ''} · ${s.decidedAt ? new Date(s.decidedAt).toLocaleDateString(locale) : ''}`}</p>
                  <p className="mt-0.5 text-xs text-fg-gray-muted dark:text-gray-400">
                    {t(`progressiveAccess.admin.reports.sampling.outcome.${s.reviewOutcome}`, { ns: NS })}
                    {s.reviewNote ? ` · ${s.reviewNote}` : ''}
                  </p>
                  {s.reviewOutcome === 'pending' && (
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      <label className="text-xs text-gray-700 dark:text-gray-200">
                        {t('progressiveAccess.admin.reports.sampling.review', { ns: NS })}
                        <select value={reviewOutcomes[s.id] || ''} onChange={(e) => setReviewOutcomes((c) => ({ ...c, [s.id]: e.target.value }))} className={selectCls} data-track="ui.admin.access_requests.reports_sampling_outcome">
                          <option value="">{t('progressiveAccess.admin.reports.sampling.chooseOutcome', { ns: NS })}</option>
                          <option value="confirmed">{t('progressiveAccess.admin.reports.sampling.outcome.confirmed', { ns: NS })}</option>
                          <option value="concern">{t('progressiveAccess.admin.reports.sampling.outcome.concern', { ns: NS })}</option>
                        </select>
                      </label>
                      <input
                        type="text"
                        value={reviewNotes[s.id] || ''}
                        onChange={(e) => setReviewNotes((c) => ({ ...c, [s.id]: e.target.value }))}
                        placeholder={t('progressiveAccess.admin.reports.sampling.notePlaceholder', { ns: NS })}
                        aria-label={t('progressiveAccess.admin.reports.sampling.note', { ns: NS })}
                        className="rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                      />
                      <button type="button" disabled={!reviewOutcomes[s.id] || reviewBusy === s.id} onClick={() => reviewSample(s)} className="rounded-lg bg-surf-gray-900 px-3 py-2 text-sm text-fg-white disabled:opacity-85 dark:bg-white dark:text-gray-900" data-track="ui.admin.access_requests.reports_sampling_review">
                        {t('progressiveAccess.admin.reports.sampling.submit', { ns: NS })}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

export default function AccessRequestsQueue() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState('open');
  // D-1030: the queue filter is named Program; a case's program is its
  // capability (see persona-roadmap-decisions.md D-1030).
  const [program, setProgram] = useState('');
  // D-1036 (Group 17 slice 2, 858): owner filter for the unassigned queue.
  const [owner, setOwner] = useState('all');
  // G17-A16: priority filter and sort run server-side; the badge alone
  // could not surface urgent work ahead of older standard cases.
  const [priority, setPriority] = useState('');
  const [queueSort, setQueueSort] = useState('oldest');
  const [items, setItems] = useState([]);
  const [caps, setCaps] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [total, setTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [provRequests, setProvRequests] = useState([]);
  const [provStatus, setProvStatus] = useState('pending');
  const [provKind, setProvKind] = useState('');
  // D-1060/D-1063 (Group 17 slice 7, 882/885): the owning-team filter and
  // the exception tracker for the provisioning half.
  const [provTeam, setProvTeam] = useState('');
  const [provTracker, setProvTracker] = useState(null);
  // G17-B9: tracker load failure is shown with a retry instead of
  // silently rendering nothing; the issuance filter narrows the loaded
  // tracker rows, and a row click opens that case in place.
  const [provTrackerFailed, setProvTrackerFailed] = useState(false);
  const [provTrackerIssuance, setProvTrackerIssuance] = useState('');
  const [provTrackerCase, setProvTrackerCase] = useState(null);
  const [provTrackerCaseBusy, setProvTrackerCaseBusy] = useState(null);
  // D-1036 (Group 17 slice 2, 858): owner filter for the provisioning half.
  const [provOwner, setProvOwner] = useState('all');
  const [provCursor, setProvCursor] = useState(null);
  const [provTotal, setProvTotal] = useState(null);
  const [provOutOfScope, setProvOutOfScope] = useState(false);
  const [provFailed, setProvFailed] = useState(false);
  const [provLoading, setProvLoading] = useState(true);
  const [provBusy, setProvBusy] = useState(null);
  const [provNotes, setProvNotes] = useState({});
  // D-1051 (Group 17 slice 5, 873): the access decide draft, keyed by
  // request id. The DecisionPanel remounts on every version bump (the
  // parent keys it by id + version); keeping the draft here restores it
  // after a conflict reload instead of wiping the reviewer's work. It
  // is cleared when the case is decided, or when the detail closes.
  const [decideDrafts, setDecideDrafts] = useState({});
  const updateDecideDraft = useCallback((id, patch) => {
    setDecideDrafts((current) => ({ ...current, [id]: { ...(current[id] || {}), ...patch } }));
  }, []);
  const clearDecideDraft = useCallback((id) => {
    setDecideDrafts((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const loadProvTracker = useCallback(async () => {
    try {
      setProvTracker(await adminListProvisioningExceptions());
      setProvTrackerFailed(false);
    } catch (err) {
      setProvTracker(null);
      // A 403 is the scope answer loadProvisioning already surfaces as
      // the out-of-scope note, not a tracker failure to retry.
      setProvTrackerFailed(err?.response?.status !== 403);
    }
  }, []);

  // G17-B9: open the tracker row's case with the same ProvisioningRow
  // the queue list renders, fetched by id because the case may sit
  // outside the queue's current status filter or page.
  const openProvTrackerCase = useCallback(async (requestId) => {
    if (!requestId || provTrackerCaseBusy) return;
    setProvTrackerCaseBusy(requestId);
    try {
      const detail = await adminGetProvisioningRequest(requestId);
      setProvTrackerCase(detail?.request || null);
      if (!detail?.request) toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } catch {
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    } finally {
      setProvTrackerCaseBusy(null);
    }
  }, [provTrackerCaseBusy, t]);

  // Only the latest queue/detail request may write state: a slow earlier
  // filter change or case click must never overwrite the newer one and
  // show (or let the reviewer decide) the wrong case.
  const loadSeq = useRef(0);
  const provSeq = useRef(0);
  const detailSeq = useRef(0);
  const loadProvisioning = useCallback(async (after = null) => {
    const seq = ++provSeq.current;
    setProvLoading(true);
    setProvFailed(false);
    setProvOutOfScope(false);
    try {
      const d = await adminListProvisioningRequests({ status: provStatus, kind: provKind || undefined, assigned: provOwner === 'all' ? undefined : provOwner, team: provTeam || undefined, after: after || undefined, limit: 25 });
      if (seq !== provSeq.current) return;
      setProvRequests((prev) => (after ? appendUnique(prev, d.requests) : d.requests || []));
      setProvCursor(d.nextCursor || null);
      setProvTotal(typeof d.total === 'number' ? d.total : null);
      loadProvTracker();
    } catch (err) {
      if (seq !== provSeq.current) return;
      // D-1029: a reviewer with no provisioning scope gets 403. That is a
      // scope answer, not a load failure: show an empty list plus a note.
      if (err?.response?.status === 403) {
        setProvRequests([]);
        setProvCursor(null);
        setProvTotal(0);
        setProvOutOfScope(true);
      } else {
        setProvFailed(true);
      }
    } finally {
      if (seq === provSeq.current) setProvLoading(false);
    }
  }, [provStatus, provKind, provOwner, provTeam, loadProvTracker]);

  useEffect(() => { loadProvisioning(); }, [loadProvisioning]);

  const provDecideKeys = useRef({});
  const decideProvisioning = async (request, decision, manifest) => {
    setProvBusy(request.id);
    try {
      // D-1051 (Group 17 slice 5, 873): the decide is optimistic-locked
      // on the version the row rendered; a stale read 409s with the
      // current row, which the caller shows in a conflict banner.
      const decideKeyName = `${request.id}:${decision}:${request.version}`;
      if (!provDecideKeys.current[decideKeyName]) provDecideKeys.current[decideKeyName] = crypto.randomUUID();
      await adminDecideProvisioningRequest(request.id, decision === 'approved' ? 'approve' : 'decline', (provNotes[request.id] || '').trim() || undefined, request.version, manifest, provDecideKeys.current[decideKeyName]);
      toast.success(t('progressiveAccess.admin.decided', { ns: NS }));
      setProvNotes((current) => ({ ...current, [request.id]: '' }));
      await loadProvisioning();
      return { ok: true };
    } catch (err) {
      const code = errorCode(err);
      if (code === 'request_version_conflict') {
        toast.error(t('progressiveAccess.errors.versionConflict', { ns: NS }));
        return { ok: false, conflict: err?.response?.data?.current || null };
      }
      toast.error(t(code === 'not_case_owner' ? 'progressiveAccess.admin.errors.notOwner'
        : code === 'applicant_inactive' ? 'progressiveAccess.admin.errors.applicantInactive'
          : 'progressiveAccess.errors.generic', { ns: NS }));
      return { ok: false };
    } finally {
      setProvBusy(null);
    }
  };

  const load = useCallback(async (after = null) => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setFailed(false);
    try {
      const d = await accessAPI.reviewQueue({ status, program: program || undefined, assigned: owner === 'all' ? undefined : owner, priority: priority || undefined, sort: queueSort === 'priority' ? 'priority' : undefined, after: after || undefined, limit: 25 });
      if (seq !== loadSeq.current) return;
      setItems((prev) => (after ? appendUnique(prev, d.requests) : d.requests || []));
      setCursor(d.nextCursor || null);
      setTotal(typeof d.total === 'number' ? d.total : null);
      setCaps(d.capabilities || []);
    } catch {
      if (seq === loadSeq.current) setFailed(true);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [status, program, owner, priority, queueSort]);

  useEffect(() => { load(); }, [load]);

  const openDetail = useCallback(async (id) => {
    const seq = ++detailSeq.current;
    setSelected(id);
    setDetail(null);
    try {
      const d = await accessAPI.reviewGet(id);
      if (seq === detailSeq.current) setDetail(d);
    } catch {
      if (seq !== detailSeq.current) return;
      setSelected(null);
      toast.error(t('progressiveAccess.errors.generic', { ns: NS }));
    }
  }, [t]);

  // D-1051: the decide draft survives a conflict reload (same case
  // re-opened) but is dropped when the detail closes.
  useEffect(() => { if (selected == null) setDecideDrafts({}); }, [selected]);
  const handleDraftChange = useCallback((patch) => {
    if (detail?.request?.id) updateDecideDraft(detail.request.id, patch);
  }, [detail?.request?.id, updateDecideDraft]);
  const reloadDetail = useCallback(() => {
    if (!detail?.request?.id) return;
    load();
    openDetail(detail.request.id);
  }, [detail?.request?.id, load, openDetail]);
  const decidedDetail = useCallback(() => {
    if (!detail?.request?.id) return;
    clearDecideDraft(detail.request.id);
    load();
    openDetail(detail.request.id);
  }, [detail?.request?.id, clearDecideDraft, load, openDetail]);

  const capOptions = useMemo(() => caps, [caps]);
  const selectCls = 'mt-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';

  return (
    <div className="p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('progressiveAccess.admin.title', { ns: NS })}</h1>
      <p className="mb-4 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.subtitle', { ns: NS })}</p>

      <div className="mb-4 flex flex-wrap gap-4">
        <label className="text-sm text-gray-700 dark:text-gray-200">
          {t('progressiveAccess.admin.status', { ns: NS })}
          <select className={`${selectCls} block`} value={status} onChange={(e) => { setStatus(e.target.value); setSelected(null); }}>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`progressiveAccess.status.${s}`, { ns: NS })}</option>)}
          </select>
        </label>
        <label className="text-sm text-gray-700 dark:text-gray-200">
          {t('progressiveAccess.admin.program', { ns: NS })}
          <select className={`${selectCls} block`} value={program} onChange={(e) => { setProgram(e.target.value); setSelected(null); }} data-track="ui.admin.access_requests.program_filter">
            <option value="">{t('progressiveAccess.admin.all', { ns: NS })}</option>
            {capOptions.map((c) => <option key={c} value={c}>{t(`progressiveAccess.capabilities.${c}`, { ns: NS, defaultValue: c })}</option>)}
          </select>
        </label>
        <label className="text-sm text-gray-700 dark:text-gray-200">
          {t('progressiveAccess.admin.owner', { ns: NS })}
          <select className={`${selectCls} block`} value={owner} onChange={(e) => { setOwner(e.target.value); setSelected(null); }} data-track="ui.admin.access_requests.owner_filter">
            {['all', 'mine', 'unassigned'].map((o) => <option key={o} value={o}>{t(`progressiveAccess.admin.ownerFilter.${o}`, { ns: NS })}</option>)}
          </select>
        </label>
        <label className="text-sm text-gray-700 dark:text-gray-200">
          {t('progressiveAccess.admin.priorityFilter', { ns: NS })}
          <select className={`${selectCls} block`} value={priority} onChange={(e) => { setPriority(e.target.value); setSelected(null); }} data-track="ui.admin.access_requests.priority_filter">
            <option value="">{t('progressiveAccess.admin.all', { ns: NS })}</option>
            {['urgent', 'high', 'standard', 'waiting'].map((level) => <option key={level} value={level}>{t(`progressiveAccess.admin.triage.priority.${level}`, { ns: NS })}</option>)}
          </select>
        </label>
        <label className="text-sm text-gray-700 dark:text-gray-200">
          {t('progressiveAccess.admin.sortLabel', { ns: NS })}
          <select className={`${selectCls} block`} value={queueSort} onChange={(e) => { setQueueSort(e.target.value); setSelected(null); }} data-track="ui.admin.access_requests.queue_sort">
            <option value="oldest">{t('progressiveAccess.admin.sortOldest', { ns: NS })}</option>
            <option value="priority">{t('progressiveAccess.admin.sortPriority', { ns: NS })}</option>
          </select>
        </label>
      </div>
      {total != null && !failed && (
        <p className="mb-3 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.triage.total', { ns: NS, count: total })}</p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="lg:col-span-2">
          {failed ? (
            <div role="alert" className="space-y-2 text-sm">
              <p>{t('progressiveAccess.loadFailed', { ns: NS })}</p>
              <button type="button" onClick={() => load()} className="rounded-lg border border-gray-300 px-3 py-1.5" data-track="ui.admin.access_requests.retry">{t('progressiveAccess.actions.retry', { ns: NS })}</button>
            </div>
          ) : items.length === 0 && !loading ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.empty', { ns: NS })}</p>
          ) : (
            <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700" aria-busy={loading}>
              {items.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => openDetail(r.id)}
                    aria-current={selected === r.id ? 'true' : undefined}
                    className={`w-full px-3 py-2 text-start text-sm hover:bg-gray-50 dark:hover:bg-gray-800 ${selected === r.id ? 'bg-gray-100 dark:bg-gray-800' : ''}`}
                    data-track="ui.admin.access_requests.open"
                  >
                    <span className="block font-medium text-gray-900 dark:text-white">{r.applicant?.displayName || r.applicant?.id}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2">
                      <PriorityBadge t={t} priority={r.priority} />
                      {r.ageSeconds != null && (
                        <span className="text-xs text-fg-gray dark:text-gray-300">{formatWait(r.ageSeconds, i18n.language)}</span>
                      )}
                    </span>
                    <span className="block text-xs text-fg-gray dark:text-gray-300">
                      {t(`progressiveAccess.capabilities.${r.capability}`, { ns: NS, defaultValue: r.capability })}
                      {r.submittedAt ? ` · ${formatDate(r.submittedAt, i18n.language)}` : ''}
                    </span>
                    <span className="block text-xs text-fg-gray dark:text-gray-300">
                      {r.assignedReviewerName
                        ? t('progressiveAccess.admin.assignedTo', { ns: NS, name: r.assignedReviewerName })
                        : t('progressiveAccess.admin.unassigned', { ns: NS })}
                    </span>
                    {r.infoDueAt && (
                      <span className="block text-xs text-fg-gray dark:text-gray-300">
                        {t('progressiveAccess.admin.due', { ns: NS, date: formatDate(r.infoDueAt, i18n.language) })}
                        {r.infoOverdue && (
                          <span className="ml-1 font-semibold text-red-700 dark:text-red-300">{t('progressiveAccess.admin.overdue', { ns: NS })}</span>
                        )}
                      </span>
                    )}
                    {r.escalationReason && (
                      <span className="block text-xs text-amber-700 dark:text-amber-300" dir="auto">
                        {t('progressiveAccess.admin.escalated', { ns: NS, reason: r.escalationReason })}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {cursor && (
            <button type="button" disabled={loading} onClick={() => load(cursor)} className="mt-3 rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.more">
              {t('progressiveAccess.admin.loadMore', { ns: NS })}
            </button>
          )}
        </div>
        <div className="lg:col-span-3">
          {!selected ? (
            <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.select', { ns: NS })}</p>
          ) : !detail ? (
            <p className="text-sm text-fg-gray" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
          ) : (
            <DecisionPanel key={`${detail.request.id}:${detail.request.version}`} t={t} locale={i18n.language} data={detail} draft={decideDrafts[detail.request.id] || null} onDraftChange={handleDraftChange} onDecided={decidedDetail} onReload={reloadDetail} onOpen={openDetail} />
          )}
        </div>
      </div>

      {/* G-4/G-23/G-35: signup provisioning requests (staff, device /
        service-account, partner) are decided here, in the same queue a
        reviewer already reads. A decision records who decided; it grants
        nothing by itself. */}
      <section aria-labelledby="ar-provisioning-title" className="mt-8 border-t border-gray-200 pt-6 dark:border-gray-700">
        <h2 id="ar-provisioning-title" className="text-lg font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.provisioning.title', { ns: NS })}</h2>
        <p className="mb-3 text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.provisioning.subtitle', { ns: NS })}</p>
        <div className="mb-3 flex flex-wrap gap-4">
          <label className="text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.status', { ns: NS })}
            <select className={`${selectCls} block`} value={provStatus} onChange={(e) => setProvStatus(e.target.value)}>
              {['pending', 'approved', 'declined'].map((s) => <option key={s} value={s}>{t(`progressiveAccess.status.${s}`, { ns: NS })}</option>)}
            </select>
          </label>
          <label className="text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.provisioning.kind', { ns: NS })}
            <select className={`${selectCls} block`} value={provKind} onChange={(e) => setProvKind(e.target.value)} data-track="ui.admin.access_requests.provisioning_kind">
              <option value="">{t('progressiveAccess.admin.all', { ns: NS })}</option>
              {PROV_KINDS.map((k) => <option key={k} value={k}>{t(`progressiveAccess.provisioning.kinds.${k}`, { ns: NS, defaultValue: k })}</option>)}
            </select>
          </label>
          <label className="text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.owner', { ns: NS })}
            <select className={`${selectCls} block`} value={provOwner} onChange={(e) => setProvOwner(e.target.value)} data-track="ui.admin.access_requests.provisioning_owner_filter">
              {['all', 'mine', 'unassigned'].map((o) => <option key={o} value={o}>{t(`progressiveAccess.admin.ownerFilter.${o}`, { ns: NS })}</option>)}
            </select>
          </label>
          <label className="text-sm text-gray-700 dark:text-gray-200">
            {t('progressiveAccess.admin.provisioning.routing.team', { ns: NS })}
            <select className={`${selectCls} block`} value={provTeam} onChange={(e) => setProvTeam(e.target.value)} data-track="ui.admin.access_requests.provisioning_team_filter">
              <option value="">{t('progressiveAccess.admin.all', { ns: NS })}</option>
              {PROV_TEAMS.map((tm) => <option key={tm} value={tm}>{t(`progressiveAccess.provisioning.teams.${tm}`, { ns: NS, defaultValue: tm })}</option>)}
            </select>
          </label>
        </div>
        {(provTracker || provTrackerFailed) && (() => {
          // G17-B9: the issuance filter narrows the tracker rows already
          // loaded (the server caps each list at 100); it is not a queue
          // query, so it never hides rows the tracker did not return.
          const trackerExceptions = (provTracker?.exceptions || [])
            .filter((ex) => !provTrackerIssuance || ex.issuanceStatus === provTrackerIssuance);
          const trackerStalled = (provTracker?.stalled || [])
            .filter((r) => !provTrackerIssuance || r.issuanceStatus === provTrackerIssuance);
          const trackerEmpty = (provTracker?.exceptions.length || 0) === 0
            && (provTracker?.stalled.length || 0) === 0;
          const trackerRowCls = 'block w-full rounded-md px-2 py-1.5 text-start text-xs text-fg-gray hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-400 disabled:opacity-85 dark:text-gray-300 dark:hover:bg-gray-800';
          return (
          <div className="mb-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('progressiveAccess.admin.provisioning.tracker.title', { ns: NS })}</p>
              {provTracker && !trackerEmpty && (
                <label className="text-xs text-gray-700 dark:text-gray-200">
                  {t('progressiveAccess.admin.provisioning.tracker.issuanceFilter', { ns: NS })}
                  <select className={`${selectCls} block`} value={provTrackerIssuance} onChange={(e) => setProvTrackerIssuance(e.target.value)} data-track="ui.admin.access_requests.provisioning_tracker_issuance_filter">
                    <option value="">{t('progressiveAccess.admin.all', { ns: NS })}</option>
                    {['not_started', 'pending', 'issued', 'failed'].map((s) => (
                      <option key={s} value={s}>{t(`progressiveAccess.provisioning.issuance.${s}`, { ns: NS })}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {provTrackerFailed ? (
              <div role="alert" className="mt-2 space-y-2 text-sm">
                <p className="text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.provisioning.tracker.loadFailed', { ns: NS })}</p>
                <button type="button" onClick={() => loadProvTracker()} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:text-gray-100" data-track="ui.admin.access_requests.provisioning_tracker_retry">{t('progressiveAccess.actions.retry', { ns: NS })}</button>
              </div>
            ) : trackerEmpty ? (
              <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.provisioning.tracker.empty', { ns: NS })}</p>
            ) : trackerExceptions.length === 0 && trackerStalled.length === 0 ? (
              <p className="mt-1 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.provisioning.tracker.filteredEmpty', { ns: NS })}</p>
            ) : (
              <>
                {trackerExceptions.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.provisioning.tracker.open', { ns: NS })}</p>
                    {provTracker.exceptionsTruncated && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        {t('progressiveAccess.admin.provisioning.tracker.exceptionsTruncated', { ns: NS, shown: trackerExceptions.length, total: provTracker.exceptionsTotal })}
                      </p>
                    )}
                    <ul className="mt-1 space-y-1">
                      {trackerExceptions.map((ex) => (
                        <li key={ex.id}>
                          <button type="button" disabled={provTrackerCaseBusy === ex.requestId} onClick={() => openProvTrackerCase(ex.requestId)} aria-label={t('progressiveAccess.admin.provisioning.tracker.openCase', { ns: NS })} className={trackerRowCls} data-track="ui.admin.access_requests.provisioning_tracker_open">
                            <span dir="auto">{ex.reason}</span>
                            {` · ${t(`progressiveAccess.provisioning.kinds.${ex.kind}`, { ns: NS, defaultValue: ex.kind })}`}
                            {ex.issuanceStatus ? ` · ${t(`progressiveAccess.provisioning.issuance.${ex.issuanceStatus}`, { ns: NS, defaultValue: ex.issuanceStatus })}` : ''}
                            {ex.applicantName ? ` · ${ex.applicantName}` : ''}
                            {ex.reportedAt ? ` · ${formatDate(ex.reportedAt, i18n.language)}` : ''}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {trackerStalled.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{t('progressiveAccess.admin.provisioning.tracker.stalled', { ns: NS })}</p>
                    {provTracker.stalledTruncated && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        {t('progressiveAccess.admin.provisioning.tracker.stalledTruncated', { ns: NS, shown: trackerStalled.length, total: provTracker.stalledTotal })}
                      </p>
                    )}
                    <ul className="mt-1 space-y-1">
                      {trackerStalled.map((r) => (
                        <li key={r.id}>
                          <button type="button" disabled={provTrackerCaseBusy === r.id} onClick={() => openProvTrackerCase(r.id)} aria-label={t('progressiveAccess.admin.provisioning.tracker.openCase', { ns: NS })} className={trackerRowCls} data-track="ui.admin.access_requests.provisioning_tracker_open">
                            {t(`progressiveAccess.provisioning.kinds.${r.kind}`, { ns: NS, defaultValue: r.kind })}
                            {r.issuanceStatus ? ` · ${t(`progressiveAccess.provisioning.issuance.${r.issuanceStatus}`, { ns: NS, defaultValue: r.issuanceStatus })}` : ''}
                            {r.applicantName ? ` · ${r.applicantName}` : ''}
                            {r.handoffAt ? ` · ${t('progressiveAccess.admin.provisioning.tracker.stalledFor', { ns: NS, days: Math.max(0, Math.floor((Date.now() - new Date(r.handoffAt).getTime()) / 86400000)) })}` : ''}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
            {provTrackerCase && (
              <div className="mt-3 border-t border-gray-200 pt-3 dark:border-gray-700">
                <div className="mb-2 flex justify-end">
                  <button type="button" onClick={() => setProvTrackerCase(null)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:text-gray-100" data-track="ui.admin.access_requests.provisioning_tracker_close_case">{t('progressiveAccess.admin.provisioning.tracker.closeCase', { ns: NS })}</button>
                </div>
                <ul>
                  <ProvisioningRow
                    key={provTrackerCase.id}
                    t={t}
                    locale={i18n.language}
                    req={provTrackerCase}
                    provBusy={provBusy}
                    provNotes={provNotes}
                    setProvNotes={setProvNotes}
                    decideProvisioning={decideProvisioning}
                    onChanged={async () => { await loadProvisioning(); openProvTrackerCase(provTrackerCase.id); }}
                  />
                </ul>
              </div>
            )}
          </div>
          );
        })()}
        {provOutOfScope && (
          <p className="mb-3 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.provisioning.outOfScope', { ns: NS })}</p>
        )}
        {provTotal != null && !provFailed && !provOutOfScope && (
          <p className="mb-3 text-xs text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.triage.total', { ns: NS, count: provTotal })}</p>
        )}
        {provFailed ? (
          <div role="alert" className="space-y-2 text-sm">
            <p className="text-fg-gray dark:text-gray-300">{t('progressiveAccess.loadFailed', { ns: NS })}</p>
            <button type="button" onClick={() => loadProvisioning()} className="rounded-lg border border-gray-300 px-3 py-1.5 dark:border-gray-600" data-track="ui.admin.access_requests.provisioning_retry">{t('progressiveAccess.actions.retry', { ns: NS })}</button>
          </div>
        ) : provRequests.length === 0 && provLoading ? (
          <p className="text-sm text-fg-gray dark:text-gray-300" role="status">{t('progressiveAccess.loading', { ns: NS })}</p>
        ) : provRequests.length === 0 ? (
          <p className="text-sm text-fg-gray dark:text-gray-300">{t('progressiveAccess.admin.provisioning.empty', { ns: NS })}</p>
        ) : (
          <ul className="space-y-3">
            {provRequests.map((req) => (
              <ProvisioningRow
                key={req.id}
                t={t}
                locale={i18n.language}
                req={req}
                provBusy={provBusy}
                provNotes={provNotes}
                setProvNotes={setProvNotes}
                decideProvisioning={decideProvisioning}
                onChanged={() => loadProvisioning()}
              />
            ))}
          </ul>
        )}
        {provCursor && (
          <button type="button" disabled={provLoading} onClick={() => loadProvisioning(provCursor)} className="mt-3 rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-85" data-track="ui.admin.access_requests.provisioning_more">
            {t('progressiveAccess.admin.loadMore', { ns: NS })}
          </button>
        )}
      </section>

      {/* D-1064..D-1068 (Group 17 slice 8, Review changes): the
        grant-change queue — suspended, expiring and expired grants,
        reinstatement follow-ups, and recent changes. */}
      <GrantChangesSection t={t} locale={i18n.language} />

      {/* D-1069..D-1073 (Group 17 slice 9, Manage policy): the policy
        surface — current policy, change preview, eligibility audit,
        recorded versions, applicant copy, and rollback plans. */}
      <PolicySection t={t} i18n={i18n} />

      {/* D-1074..D-1078 (Group 17 slice 10, Track operations): the
        operations reports — queue age, decision volume, pending
        information, provisioning delay, and decision quality sampling. */}
      <ReportsSection t={t} i18n={i18n} />
    </div>
  );
}
