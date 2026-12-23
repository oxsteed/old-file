import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ClipboardList, FileText, Download } from 'lucide-react';
import { deliverablesApi } from '../api/consultantDeliverables';
import { changesApi } from '../api/consultantChanges';
import { confidentialityApi, downloadEngagementRecord } from '../api/consultantConfidentiality';
import { closeoutApi } from '../api/consultantCloseout';
import { moneyMinor } from '../lib/moneyExact';
import { feeAmountMinor, feeAmountStep, feeInvoiceStateKey } from '../lib/consultingFee';

// Group 10 Slice F (531-535): the change-request, history, and pause
// UI for one engagement. Either party files a request; the other party
// decides it. Approval applies the change (scope text, due date, or a
// sent invoice for an additional fee, in the fee currency) and re-opens an accepted
// milestone when its scope or deadline changes.
function EngagementChanges({ sessionId, deliverables, sessionStatus, onChanged }) {
  const { t } = useTranslation();
  const tx = (key, fallback, options) => t(key, { defaultValue: fallback, ...options });
  const [requests, setRequests] = useState([]);
  const [events, setEvents] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [formType, setFormType] = useState('scope_revision');
  const [formDeliverable, setFormDeliverable] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formDueDate, setFormDueDate] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formReason, setFormReason] = useState('');
  const [rejectReasons, setRejectReasons] = useState({});
  const [pauseReason, setPauseReason] = useState('');
  const [busy, setBusy] = useState('');
  const [feeCurrency, setFeeCurrency] = useState(null);

  const load = async () => {
    try {
      const [reqRes, histRes] = await Promise.all([
        changesApi.listContractorChangeRequests(sessionId),
        changesApi.getContractorHistory(sessionId),
      ]);
      setFeeCurrency(reqRes.data?.feeCurrency || histRes.data?.feeCurrency || null);
      setRequests(Array.isArray(reqRes.data?.changeRequests) ? reqRes.data.changeRequests : []);
      setEvents(Array.isArray(histRes.data?.events) ? histRes.data.events : []);
    } catch {
      toast.error(t('common.errorLoading'));
    }
  };

  useEffect(() => { load(); }, [sessionId]);

  const runAction = async (key, fn, successKey) => {
    setBusy(key);
    try {
      await fn();
      if (successKey) toast.success(t(successKey));
      await load();
      if (onChanged) await onChanged();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {
      setBusy('');
    }
  };

  const submitRequest = () => {
    const payload = {
      request_type: formType,
      // Group 10 Slice E (G10-30 residual, D-1427): an engagement
      // deadline move has no milestone; the server 400s one.
      deliverable_id: formType === 'engagement_deadline' ? null : (formDeliverable || null),
      title: null,
      reason: formReason.trim(),
      new_title: formTitle.trim() || null,
      new_description: formDescription.trim() || null,
      new_due_date: formDueDate || null,
      amount_cents: formType === 'additional_fee' ? feeAmountMinor(formAmount, feeCurrency) : null,
      currency: feeCurrency,
    };
    return runAction('submit-request', () => changesApi.createContractorChangeRequest(sessionId, payload), 'consultantChange.requested').then(() => {
      setShowForm(false);
      setFormTitle('');
      setFormDescription('');
      setFormDueDate('');
      setFormAmount('');
      setFormReason('');
    });
  };

  const paused = sessionStatus === 'paused';

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line-gray-800 bg-surf-gray-900/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-fg-white">{tx('consultantChange.title', 'Changes')}</h4>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowForm((prev) => !prev)}
            className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5" data-track="ui.d91e4e0189.13"
          >
            {tx('consultantChange.requestChange', 'Request a change')}
          </button>
          {paused ? (
            <button
              type="button"
              onClick={() => runAction('resume', () => changesApi.resumeContractorEngagement(sessionId), 'consultantChange.resumed')}
              disabled={busy === 'resume'}
              className="rounded-xl bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85"
              data-track="ui.d91e4e0189.12"
            >
              {tx('consultantChange.resume', 'Resume engagement')}
            </button>
          ) : (
            <span className="inline-flex items-center gap-2">
              <input
                type="text"
                value={pauseReason}
                onChange={(event) => setPauseReason(event.target.value)}
                placeholder={tx('consultantChange.pauseReasonPlaceholder', 'Why pause? (at least 10 characters)')}
                aria-label={tx('consultantChange.pauseReasonPlaceholder', 'Why pause? (at least 10 characters)')}
                className="w-[220px] rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
              />
              <button
                type="button"
                onClick={() => runAction('pause', () => changesApi.pauseContractorEngagement(sessionId, pauseReason.trim()), 'consultantChange.paused')}
                disabled={busy === 'pause' || pauseReason.trim().length < 10}
                className="rounded-xl border border-amber-600 px-3 py-2 text-xs font-semibold text-fg-amber hover:bg-amber-600/10 disabled:opacity-85"
                data-track="ui.d91e4e0189.11"
              >
                {tx('consultantChange.pause', 'Pause engagement')}
              </button>
            </span>
          )}
        </div>
      </div>
      {paused && (
        <p className="rounded-lg bg-amber-600/10 px-3 py-2 text-xs text-fg-amber">
          {tx('consultantChange.pausedNotice', 'This engagement is paused. Milestone work and change approvals are on hold until it resumes.')}
        </p>
      )}
      {showForm && (
        <div className="space-y-2 rounded-xl border border-line-gray-800 p-3">
          <select
            value={formType}
            onChange={(event) => setFormType(event.target.value)}
            className="w-full rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-2 text-xs text-fg-gray-strong"
            aria-label={tx('consultantChange.requestType', 'Change type')}
          >
            <option value="scope_revision">{tx('consultantChange.types.scope_revision', 'Scope revision')}</option>
            <option value="deadline_adjustment">{tx('consultantChange.types.deadline_adjustment', 'Deadline adjustment')}</option>
            <option value="engagement_deadline">{t('consultantChange.types.engagement_deadline')}</option>
            <option value="additional_fee">{tx('consultantChange.types.additional_fee', 'Additional fee')}</option>
          </select>
          {formType !== 'additional_fee' && formType !== 'engagement_deadline' && (
            <select
              value={formDeliverable}
              onChange={(event) => setFormDeliverable(event.target.value)}
              className="w-full rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-2 text-xs text-fg-gray-strong"
              aria-label={tx('consultantChange.milestone', 'Milestone')}
            >
              <option value="">{tx('consultantChange.wholeEngagement', 'Whole engagement')}</option>
              {(deliverables || []).map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          )}
          {formType === 'scope_revision' && (
            <>
              <input
                type="text"
                value={formTitle}
                onChange={(event) => setFormTitle(event.target.value)}
                placeholder={tx('consultantChange.newTitlePlaceholder', 'New milestone title (optional)')}
                className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
              />
              <textarea
                value={formDescription}
                onChange={(event) => setFormDescription(event.target.value)}
                placeholder={tx('consultantChange.newDescriptionPlaceholder', 'New scope or description')}
                rows={2}
                className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
              />
            </>
          )}
          {(formType === 'deadline_adjustment' || formType === 'engagement_deadline') && (
            <input
              type="date"
              value={formDueDate}
              onChange={(event) => setFormDueDate(event.target.value)}
              className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
              aria-label={tx('consultantChange.newDueDate', 'New due date')}
            />
          )}
          {formType === 'additional_fee' && (
            <input
              type="number"
              min="0"
              step={feeAmountStep(feeCurrency)}
              value={formAmount}
              onChange={(event) => setFormAmount(event.target.value)}
              placeholder={t('consultantChange.amountPlaceholderCurrency', { currency: feeCurrency || '' })}
              className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
            />
          )}
          <textarea
            value={formReason}
            onChange={(event) => setFormReason(event.target.value)}
            placeholder={tx('consultantChange.reasonPlaceholder', 'Why is this change needed? (at least 10 characters)')}
            rows={2}
            className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
          />
          <button
            type="button"
            onClick={submitRequest}
            disabled={busy === 'submit-request' || formReason.trim().length < 10
              || (formType === 'additional_fee' && feeAmountMinor(formAmount, feeCurrency) == null)}
            className="rounded-xl bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"
            data-track="ui.d91e4e0189.7"
          >
            {tx('consultantChange.submitRequest', 'Send change request')}
          </button>
        </div>
      )}
      {requests.length === 0 && events.length === 0 && (
        <p className="text-xs text-fg-gray-muted">{tx('consultantChange.empty', 'No changes yet.')}</p>
      )}
      {requests.map((request) => (
        <div key={request.id} className="rounded-xl border border-line-gray-800 p-3">
          <p className="text-sm font-semibold text-fg-white">
            {tx(`consultantChange.types.${request.requestType}`, request.requestType.replace(/_/g, ' '))}
            {request.deliverableName ? ` • ${request.deliverableName}` : ''}
          </p>
          <p className="mt-0.5 text-xs text-fg-gray-muted">
            {tx(`consultantChange.status.${request.status}`, request.status)}
            {' • '}
            {tx('consultantChange.requestedBy', 'Requested by {{role}}', { role: tx(`consultantChange.roles.${request.requestedByRole}`, request.requestedByRole) })}
            {request.amountCents != null ? ` • ${moneyMinor(request.amountCents, request.currency || feeCurrency)}` : ''}
            {request.newDueDate ? ` • ${tx('consultantDeliverable.dueLabel', 'due {{date}}', { date: request.newDueDate })}` : ''}
          </p>
          {feeInvoiceStateKey(request) && (
            <p className="mt-1 text-xs leading-5 text-fg-gray-muted">
              {t(feeInvoiceStateKey(request), { invoiceNumber: request.invoiceNumber || '' })}
            </p>
          )}
          {request.reason && <p className="mt-1 text-xs leading-5 text-fg-gray-muted">{request.reason}</p>}
          {request.decisionReason && (
            <p className="mt-1 text-xs leading-5 text-fg-gray-muted">
              {tx('consultantChange.decisionReason', 'Decision: {{reason}}', { reason: request.decisionReason })}
            </p>
          )}
          {request.status === 'pending' && request.requestedByRole === 'client' && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => runAction(`approve-${request.id}`, () => changesApi.approveContractorChangeRequest(sessionId, request.id), 'consultantChange.approved')}
                disabled={busy === `approve-${request.id}`}
                className="rounded-xl bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85"
                data-track="ui.d91e4e0189.8"
              >
                {tx('consultantChange.approve', 'Approve')}
              </button>
              <input
                type="text"
                value={rejectReasons[request.id] || ''}
                onChange={(event) => setRejectReasons((prev) => ({ ...prev, [request.id]: event.target.value }))}
                placeholder={tx('consultantChange.rejectReasonPlaceholder', 'Reason for declining (required)')}
                className="min-w-[200px] flex-1 rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
              />
              <button
                type="button"
                onClick={() => runAction(`reject-${request.id}`, () => changesApi.rejectContractorChangeRequest(sessionId, request.id, (rejectReasons[request.id] || '').trim()), 'consultantChange.rejected')}
                disabled={busy === `reject-${request.id}` || (rejectReasons[request.id] || '').trim().length < 10}
                className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85"
                data-track="ui.d91e4e0189.9"
              >
                {tx('consultantChange.reject', 'Decline')}
              </button>
            </div>
          )}
          {request.status === 'pending' && request.requestedByRole === 'consultant' && (
            <button
              type="button"
              onClick={() => runAction(`withdraw-${request.id}`, () => changesApi.withdrawContractorChangeRequest(sessionId, request.id), 'consultantChange.withdrawn')}
              disabled={busy === `withdraw-${request.id}`}
              className="mt-2 rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85"
              data-track="ui.d91e4e0189.10"
            >
              {tx('consultantChange.withdraw', 'Withdraw request')}
            </button>
          )}
        </div>
      ))}
      {events.length > 0 && (
        <div>
          <h5 className="text-xs font-semibold text-fg-gray">{tx('consultantChange.history', 'Change history')}</h5>
          <ul className="mt-1 space-y-1">
            {events.map((event) => (
              <li key={event.id} className="text-xs text-fg-gray-muted">
                {event.summary}
                {' • '}
                {event.createdAt ? String(event.createdAt).slice(0, 10) : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Group 10 Slice G (536-540): participants, confidentiality
// acknowledgment, document sharing, and the record export for one
// engagement. The consultant adds participants by email, acknowledges
// for themselves, and changes document sharing; participants read the
// board and the documents shared with them.
function EngagementConfidentiality({ sessionId, deliverables, onChanged }) {
  const { t } = useTranslation();
  const tx = (key, fallback, options) => t(key, { defaultValue: fallback, ...options });
  const [participants, setParticipants] = useState(null);
  const [confidentiality, setConfidentiality] = useState(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('site_contact');
  const [busy, setBusy] = useState('');
  const [expiryDrafts, setExpiryDrafts] = useState({});
  const [clearedExpiry, setClearedExpiry] = useState({});
  const [visibilityDrafts, setVisibilityDrafts] = useState({});
  const [shareDrafts, setShareDrafts] = useState({});

  const load = async () => {
    try {
      const [partRes, confRes] = await Promise.all([
        confidentialityApi.listContractorParticipants(sessionId),
        confidentialityApi.getContractorConfidentiality(sessionId),
      ]);
      setParticipants(partRes.data);
      setConfidentiality(confRes.data);
    } catch {
      toast.error(t('common.errorLoading'));
    }
  };

  useEffect(() => { load(); }, [sessionId]);

  const runAction = async (key, fn, successKey) => {
    setBusy(key);
    try {
      await fn();
      if (successKey) toast.success(t(successKey));
      await load();
      if (onChanged) await onChanged();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {
      setBusy('');
    }
  };

  const addParticipant = () => runAction(
    'add-participant',
    () => confidentialityApi.addContractorParticipant(sessionId, { email: email.trim(), role }),
    'consultantConfidentiality.added',
  ).then(() => setEmail(''));

  const removeParticipant = (participantId) => runAction(
    `remove-${participantId}`,
    () => confidentialityApi.removeContractorParticipant(sessionId, participantId),
    'consultantConfidentiality.removed',
  );

  const acknowledge = () => runAction(
    'acknowledge',
    () => confidentialityApi.acknowledgeContractorConfidentiality(sessionId),
    'consultantConfidentiality.acknowledged',
  );

  const exportRecord = async () => {
    setBusy('export');
    try {
      const { data } = await confidentialityApi.exportContractorRecord(sessionId);
      downloadEngagementRecord(data, sessionId);
      toast.success(t('consultantConfidentiality.exported'));
    } catch {
      toast.error(t('consultantConfidentiality.exportError'));
    } finally {
      setBusy('');
    }
  };

  const allDocs = (deliverables || []).flatMap((item) => (item.documents || []).map((doc) => ({ ...doc, deliverableId: item.id })));
  const parties = [
    ...(participants?.core || []),
    ...(participants?.participants || []).filter((party) => party.active),
  ];
  const myAck = (confidentiality?.parties || []).find((party) => party.role === 'consultant');
  const pending = (confidentiality?.parties || []).filter((party) => !party.acknowledgedAt);
  const fmtName = (party) => [party.firstName, party.lastName].filter(Boolean).join(' ') || party.email || party.userId;

  const saveSharing = (doc) => {
    const visibility = visibilityDrafts[doc.id] || doc.visibility;
    const payload = { visibility };
    if (clearedExpiry[doc.id]) {
      payload.expires_at = null;
    } else if (expiryDrafts[doc.id]) {
      payload.expires_at = new Date(`${expiryDrafts[doc.id]}T23:59:59.999Z`).toISOString();
    }
    if (visibility === 'limited') {
      payload.shared_with = shareDrafts[doc.id] ?? doc.sharedWith ?? [];
    }
    return runAction(
      `sharing-${doc.id}`,
      () => confidentialityApi.updateContractorDocumentSharing(sessionId, doc.deliverableId, doc.id, payload),
      'consultantConfidentiality.sharingUpdated',
    );
  };

  const toggleShare = (doc, userId) => {
    setShareDrafts((prev) => {
      const current = new Set(prev[doc.id] ?? doc.sharedWith ?? []);
      if (current.has(userId)) current.delete(userId);
      else current.add(userId);
      return { ...prev, [doc.id]: [...current] };
    });
  };

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line-gray-800 bg-surf-gray-900/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-fg-white">{tx('consultantConfidentiality.title', 'Confidentiality')}</h4>
        <button
          type="button"
          onClick={exportRecord}
          disabled={busy === 'export'}
          className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85" data-track="ui.d91e4e0189.14"
        >
          {tx('consultantConfidentiality.export', 'Export engagement record')}
        </button>
      </div>

      <div>
        <h5 className="text-xs font-semibold text-fg-gray">{tx('consultantConfidentiality.participantsTitle', 'Participants')}</h5>
        <ul className="mt-1 space-y-1">
          {parties.map((party) => (
            <li key={party.userId} className="flex items-center justify-between gap-2 text-xs text-fg-gray">
              <span>
                {fmtName(party)}
                {' • '}
                {tx(`consultantConfidentiality.roles.${party.role}`, party.role.replace(/_/g, ' '))}
              </span>
              {party.id && (
                <button
                  type="button"
                  onClick={() => removeParticipant(party.id)}
                  disabled={busy === `remove-${party.id}`}
                  className="font-semibold text-fg-gray-muted hover:text-fg-red disabled:opacity-85" data-track="ui.d91e4e0189.15"
                >
                  {tx('consultantConfidentiality.remove', 'Remove')}
                </button>
              )}
            </li>
          ))}
        </ul>
        {parties.length === 0 && (
          <p className="mt-1 text-xs text-fg-gray-muted">{tx('consultantConfidentiality.participantsEmpty', 'Only the client and the consultant are on this engagement.')}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder={tx('consultantConfidentiality.participantEmailPlaceholder', 'Participant email')}
            aria-label={tx('consultantConfidentiality.participantEmailPlaceholder', 'Participant email')}
            className="min-w-[200px] flex-1 rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
          />
          <select
            value={role}
            onChange={(event) => setRole(event.target.value)}
            className="rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-2 text-xs text-fg-gray-strong"
            aria-label={tx('consultantConfidentiality.participantRole', 'Role')}
          >
            <option value="site_contact">{tx('consultantConfidentiality.roles.site_contact', 'Site contact')}</option>
            <option value="observer">{tx('consultantConfidentiality.roles.observer', 'Observer')}</option>
          </select>
          <button
            type="button"
            onClick={addParticipant}
            disabled={busy === 'add-participant' || !email.trim()}
            className="rounded-xl bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85" data-track="ui.d91e4e0189.16"
          >
            {tx('consultantConfidentiality.addParticipant', 'Add participant')}
          </button>
        </div>
      </div>

      <div>
        <h5 className="text-xs font-semibold text-fg-gray">{tx('consultantConfidentiality.title', 'Confidentiality')}</h5>
        {pending.length === 0 ? (
          <p className="mt-1 text-xs text-fg-emerald">{tx('consultantConfidentiality.ackDone', 'Everyone on this engagement has acknowledged confidentiality.')}</p>
        ) : (
          <p className="mt-1 text-xs text-fg-gray-muted">
            {pending.map((party) => tx('consultantConfidentiality.ackPending', 'Still waiting on {{name}}.', { name: fmtName(party) })).join(' ')}
          </p>
        )}
        {myAck && !myAck.acknowledgedAt && (
          <div className="mt-2 space-y-2">
            <p className="text-xs leading-5 text-fg-gray-muted">{tx('consultantConfidentiality.ackStatement', 'I will keep this engagement\u2019s information confidential and share it only with the people on this engagement.')}</p>
            <button
              type="button"
              onClick={acknowledge}
              disabled={busy === 'acknowledge'}
              className="rounded-xl bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85" data-track="ui.d91e4e0189.17"
            >
              {tx('consultantConfidentiality.acknowledge', 'Acknowledge confidentiality')}
            </button>
          </div>
        )}
        {myAck && myAck.acknowledgedAt && (
          <p className="mt-1 text-xs text-fg-emerald">{tx('consultantConfidentiality.ackYou', 'You have acknowledged confidentiality.')}</p>
        )}
      </div>

      {allDocs.length > 0 && (
        <div>
          <h5 className="text-xs font-semibold text-fg-gray">{tx('consultantDeliverable.attachDocument', 'Attach a document')}</h5>
          <ul className="mt-1 space-y-2">
            {allDocs.map((doc) => {
              const visibility = visibilityDrafts[doc.id] || doc.visibility;
              const expiry = expiryDrafts[doc.id] ?? (doc.expired ? '' : (doc.expiresAt ? String(doc.expiresAt).slice(0, 10) : ''));
              return (
                <li key={doc.id} className="rounded-xl border border-line-gray-800 p-3">
                  <p className="text-xs font-semibold text-fg-white">{doc.originalName}</p>
                  <p className="mt-0.5 text-xs text-fg-gray-muted">
                    {tx(`consultantConfidentiality.visibility${visibility === 'shared' ? 'Shared' : visibility === 'client_only' ? 'ClientOnly' : visibility === 'consultant_only' ? 'ConsultantOnly' : visibility === 'limited' ? 'Limited' : 'Internal'}`, visibility.replace(/_/g, ' '))}
                    {doc.expired ? (
                      <span className="text-fg-red">{` • ${tx('consultantConfidentiality.docExpired', 'Access expired')}`}</span>
                    ) : doc.expiresAt ? (
                      <span>{` • ${tx('consultantConfidentiality.docExpiry', 'Access until {{date}}', { date: String(doc.expiresAt).slice(0, 10) })}`}</span>
                    ) : (
                      <span>{` • ${tx('consultantConfidentiality.docNoExpiry', 'No expiry')}`}</span>
                    )}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <select
                      value={visibility}
                      onChange={(event) => setVisibilityDrafts((prev) => ({ ...prev, [doc.id]: event.target.value }))}
                      className="rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-1 text-xs text-fg-gray-strong"
                      aria-label={tx('consultantConfidentiality.visibility', 'Who can see this')}
                    >
                      <option value="shared">{tx('consultantConfidentiality.visibilityShared', 'Shared with client')}</option>
                      <option value="consultant_only">{tx('consultantConfidentiality.visibilityConsultantOnly', 'Consultant only')}</option>
                      <option value="limited">{tx('consultantConfidentiality.visibilityLimited', 'Named people only')}</option>
                    </select>
                    <input
                      type="date"
                      value={expiry}
                      onChange={(event) => {
                        setExpiryDrafts((prev) => ({ ...prev, [doc.id]: event.target.value }));
                        setClearedExpiry((prev) => ({ ...prev, [doc.id]: false }));
                      }}
                      className="rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-1 text-xs text-fg-gray-strong"
                      aria-label={tx('consultantConfidentiality.setExpiry', 'Set expiry')}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setExpiryDrafts((prev) => ({ ...prev, [doc.id]: '' }));
                        setClearedExpiry((prev) => ({ ...prev, [doc.id]: true }));
                      }}
                      className="rounded-lg border border-line-gray-700 px-2 py-1 text-xs text-fg-gray hover:bg-veil/5" data-track="ui.d91e4e0189.18"
                    >
                      {tx('consultantConfidentiality.clearExpiry', 'Clear expiry')}
                    </button>
                    <button
                      type="button"
                      onClick={() => saveSharing(doc)}
                      disabled={busy === `sharing-${doc.id}`}
                      className="rounded-xl bg-solid-orange px-3 py-1.5 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85" data-track="ui.d91e4e0189.19"
                    >
                      {tx('consultantConfidentiality.saveSharing', 'Save sharing')}
                    </button>
                  </div>
                  {visibility === 'limited' && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {parties.map((party) => {
                        const selected = (shareDrafts[doc.id] ?? doc.sharedWith ?? []).includes(party.userId);
                        return (
                          <label key={party.userId} className="inline-flex items-center gap-1 text-xs text-fg-gray">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleShare(doc, party.userId)} data-track="ui.d91e4e0189.20"
                            />
                            {fmtName(party)}
                          </label>
                        );
                      })}
                    </div>
                  )}
                  {visibility === 'limited' && (
                    <p className="mt-1 text-xs text-fg-gray-muted">
                      {tx('consultantConfidentiality.sharedWithCount', 'Shared with {{count}} people', { count: (shareDrafts[doc.id] ?? doc.sharedWith ?? []).length })}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// Group 10 Slice H (541-545): close the engagement. The final
// deliverable checklist, closeout confirmation, follow-up schedule,
// client feedback request, and archive, for one engagement. Only a
// completed engagement can close; only a closed engagement can archive.
// An archived engagement freezes work mutations, so the action buttons
// hide and only the unarchive button stays.
function EngagementCloseout({ sessionId, sessionStatus, onChanged }) {
  const { t } = useTranslation();
  const [closeout, setCloseout] = useState(null);
  const [busy, setBusy] = useState('');
  const [followUpDue, setFollowUpDue] = useState('');
  const [followUpKind, setFollowUpKind] = useState('check_in');
  const [followUpNote, setFollowUpNote] = useState('');
  const [confirmNote, setConfirmNote] = useState('');

  const load = async () => {
    try {
      const { data } = await closeoutApi.getContractorCloseout(sessionId);
      setCloseout(data);
    } catch {
      toast.error(t('consultantCloseout.loadError'));
    }
  };

  useEffect(() => { load(); }, [sessionId]);

  const runAction = async (key, fn, successKey) => {
    setBusy(key);
    try {
      await fn();
      if (successKey) toast.success(t(successKey));
      await load();
      if (onChanged) await onChanged();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {
      setBusy('');
    }
  };

  const archived = sessionStatus === 'archived';
  const completed = sessionStatus === 'completed';
  const record = closeout?.closeout || null;
  const items = closeout?.checklist?.items || [];
  const myConfirmed = Boolean(record?.consultantConfirmedAt);
  // S-D3 (D-765): the confirm button stays disabled until the work
  // items are met — the server refuses the confirm otherwise, and the
  // checklist above already names what is still missing. The two
  // confirmation items are excluded: this button is what satisfies them.
  const closeoutReady = items
    .filter((item) => item.required && item.key !== 'consultant_confirmed' && item.key !== 'client_confirmed')
    .every((item) => item.met);
  const canConfirm = completed && !archived && !myConfirmed && closeoutReady;
  const feedbackRequest = closeout?.feedbackRequest || null;
  const feedbackReceived = Boolean(closeout?.checklist?.items?.find((item) => item.key === 'feedback_received')?.met);
  const scheduledFollowUps = (closeout?.followUps || []).filter((item) => item.status === 'scheduled');

  const scheduleFollowUp = () => runAction(
    'schedule-follow-up',
    () => closeoutApi.createContractorFollowUp(sessionId, {
      due_at: followUpDue ? new Date(followUpDue).toISOString() : null,
      kind: followUpKind,
      note: followUpNote.trim() || null,
    }),
    'consultantCloseout.followUpScheduled',
  ).then(() => { setFollowUpDue(''); setFollowUpNote(''); });

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line-gray-800 bg-surf-gray-900/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-fg-white">{t('consultantCloseout.title')}</h4>
        {archived && (
          <span className="rounded-xl bg-surf-gray-700/40 px-3 py-2 text-xs font-semibold text-fg-gray">
            {t('consultantCloseout.archived')}
          </span>
        )}
      </div>

      {record?.closedAt && (
        <p className="rounded-lg bg-emerald-600/10 px-3 py-2 text-xs text-fg-emerald">
          {t('consultantCloseout.closedNote')}
        </p>
      )}

      <div>
        <h5 className="text-xs font-semibold text-fg-gray">{t('consultantCloseout.checklistTitle')}</h5>
        <ul className="mt-1 space-y-1">
          {items.map((item) => (
            <li key={item.key} className="flex items-start justify-between gap-2 text-xs text-fg-gray">
              <span>
                {item.met ? '✓ ' : '• '}
                {t(`consultantCloseout.item_${item.key}`)}
                {' — '}
                <span className="text-fg-gray-muted">{item.required ? t('consultantCloseout.required') : t('consultantCloseout.recommended')}</span>
              </span>
              <span className={item.met ? 'font-semibold text-fg-emerald' : 'font-semibold text-fg-amber'}>
                {item.met ? t('consultantCloseout.met') : t('consultantCloseout.unmet')}
              </span>
            </li>
          ))}
        </ul>
        {closeout?.checklist?.archiveEligible && !archived && (
          <p className="mt-1 text-xs text-fg-emerald">{t('consultantCloseout.archiveEligible')}</p>
        )}
        {!closeout?.checklist?.archiveEligible && !archived && (
          <p className="mt-1 text-xs text-fg-gray-muted">{t('consultantCloseout.archiveNotEligible')}</p>
        )}
      </div>

      {!record?.closedAt && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={confirmNote}
            onChange={(event) => setConfirmNote(event.target.value)}
            placeholder={t('consultantCloseout.confirmNotePlaceholder')}
            aria-label={t('consultantCloseout.confirmNotePlaceholder')}
            disabled={!canConfirm}
            className="min-w-[200px] flex-1 rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500 disabled:opacity-85"
          />
          <button
            type="button"
            onClick={() => runAction('confirm', () => closeoutApi.confirmContractorCloseout(sessionId, { note: confirmNote.trim() || null }), 'consultantCloseout.confirmedToast')}
            disabled={!canConfirm || busy === 'confirm'}
            className="rounded-xl bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85" data-track="ui.d91e4e0189.21"
          >
            {t('consultantCloseout.confirm')}
          </button>
        </div>
      )}
      {!completed && !archived && (
        <p className="text-xs text-fg-gray-muted">{t('consultantCloseout.notCompleted')}</p>
      )}
      {record?.closedAt && !myConfirmed && !archived && (
        <p className="text-xs text-fg-gray-muted">{t('consultantCloseout.waitingOther')}</p>
      )}

      <div>
        <h5 className="text-xs font-semibold text-fg-gray">{t('consultantCloseout.feedbackTitle')}</h5>
        {feedbackReceived ? (
          <p className="mt-1 text-xs text-fg-emerald">{t('consultantCloseout.feedbackReceived')}</p>
        ) : feedbackRequest ? (
          <p className="mt-1 text-xs text-fg-gray-muted">{t('consultantCloseout.feedbackPending')}</p>
        ) : (
          <button
            type="button"
            onClick={() => runAction('request-feedback', () => closeoutApi.requestContractorFeedback(sessionId, {}), 'consultantCloseout.feedbackRequested')}
            disabled={!completed || archived || busy === 'request-feedback'}
            className="mt-1 rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85" data-track="ui.d91e4e0189.22"
          >
            {t('consultantCloseout.requestFeedback')}
          </button>
        )}
      </div>

      <div>
        <h5 className="text-xs font-semibold text-fg-gray">{t('consultantCloseout.followUpTitle')}</h5>
        {scheduledFollowUps.length === 0 && (
          <p className="mt-1 text-xs text-fg-gray-muted">{t('consultantCloseout.noFollowUps')}</p>
        )}
        <ul className="mt-1 space-y-1">
          {scheduledFollowUps.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 text-xs text-fg-gray">
              <span>
                {t(`consultantCloseout.followUpKind${item.kind === 'check_in' ? 'CheckIn' : item.kind === 'review' ? 'Review' : item.kind === 'renewal' ? 'Renewal' : 'Other'}`)}
                {' • '}
                {t('consultantCloseout.dueLabel', { date: String(item.dueAt).slice(0, 10) })}
                {item.note ? ` • ${item.note}` : ''}
              </span>
              <span className="flex gap-2">
                <button
                  type="button"
                  onClick={() => runAction(`follow-up-done-${item.id}`, () => closeoutApi.updateContractorFollowUp(sessionId, item.id, { status: 'done' }), 'consultantCloseout.followUpDone')}
                  disabled={archived || busy === `follow-up-done-${item.id}`}
                  className="font-semibold text-fg-emerald hover:text-fg-emerald-strong disabled:opacity-85" data-track="ui.d91e4e0189.23"
                >
                  {t('consultantCloseout.markDone')}
                </button>
                <button
                  type="button"
                  onClick={() => runAction(`follow-up-cancel-${item.id}`, () => closeoutApi.updateContractorFollowUp(sessionId, item.id, { status: 'cancelled' }), 'consultantCloseout.followUpCancelled')}
                  disabled={archived || busy === `follow-up-cancel-${item.id}`}
                  className="font-semibold text-fg-gray-muted hover:text-fg-red disabled:opacity-85" data-track="ui.d91e4e0189.24"
                >
                  {t('consultantCloseout.cancel')}
                </button>
              </span>
            </li>
          ))}
        </ul>
        {completed && !archived && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              value={followUpDue}
              onChange={(event) => setFollowUpDue(event.target.value)}
              aria-label={t('consultantCloseout.dueLabel', { date: '' })}
              className="rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
            />
            <select
              value={followUpKind}
              onChange={(event) => setFollowUpKind(event.target.value)}
              aria-label={t('consultantCloseout.followUpTitle')}
              className="rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-2 text-xs text-fg-gray-strong"
            >
              <option value="check_in">{t('consultantCloseout.followUpKindCheckIn')}</option>
              <option value="review">{t('consultantCloseout.followUpKindReview')}</option>
              <option value="renewal">{t('consultantCloseout.followUpKindRenewal')}</option>
              <option value="other">{t('consultantCloseout.followUpKindOther')}</option>
            </select>
            <input
              type="text"
              value={followUpNote}
              onChange={(event) => setFollowUpNote(event.target.value)}
              placeholder={t('consultantCloseout.followUpTitle')}
              aria-label={t('consultantCloseout.followUpTitle')}
              className="min-w-[160px] flex-1 rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
            />
            <button
              type="button"
              onClick={scheduleFollowUp}
              disabled={!followUpDue || busy === 'schedule-follow-up'}
              className="rounded-xl bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85" data-track="ui.d91e4e0189.25"
            >
              {t('consultantCloseout.scheduleFollowUp')}
            </button>
          </div>
        )}
      </div>

      <div>
        {archived ? (
          <button
            type="button"
            onClick={() => runAction('unarchive', () => closeoutApi.unarchiveContractorEngagement(sessionId), 'consultantCloseout.unarchivedToast')}
            disabled={busy === 'unarchive'}
            className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85" data-track="ui.d91e4e0189.26"
          >
            {t('consultantCloseout.unarchive')}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => runAction('archive', () => closeoutApi.archiveContractorEngagement(sessionId), 'consultantCloseout.archivedToast')}
              disabled={!closeout?.checklist?.archiveEligible || busy === 'archive'}
              className="rounded-xl bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85" data-track="ui.d91e4e0189.27"
            >
              {t('consultantCloseout.archive')}
            </button>
            <p className="mt-1 text-xs text-fg-gray-muted">{t('consultantCloseout.archiveHint')}</p>
          </>
        )}
      </div>
    </div>
  );
}

// Group 10 audit cycle, slice D (G10-C1, item 17): add a milestone
// mid-engagement. The board was seed-only; this form posts the
// consultant-only add endpoint and the new row starts 'pending'. Hidden
// while the engagement is paused or archived (the server 409s there).
const DELIVERABLE_TYPE_OPTIONS = ['sop', 'contract', 'financial_tracker', 'marketing_plan', 'team_structure', 'operational_manual', 'other'];

function AddMilestoneForm({ sessionId, sessionStatus, onAdded }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [deliverableType, setDeliverableType] = useState('other');
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  if (sessionStatus === 'paused' || sessionStatus === 'archived') return null;

  const submit = async () => {
    if (!name.trim()) {
      toast.error(t('consultantDeliverable.addMilestone.nameRequired'));
      return;
    }
    try {
      setBusy(true);
      await deliverablesApi.addDeliverable(sessionId, {
        name: name.trim(),
        deliverable_type: deliverableType,
        due_date: dueDate || null,
        description: description.trim() || null,
      });
      toast.success(t('consultantDeliverable.milestoneAdded'));
      setName('');
      setDueDate('');
      setDescription('');
      setDeliverableType('other');
      setOpen(false);
      if (onAdded) await onAdded();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5"
        data-track="ui.d91e4e0189.30"
      >
        {t('consultantDeliverable.addMilestone.title')}
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-line-gray-800 bg-surf-gray-900/50 p-3">
      <input
        type="text"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={t('consultantDeliverable.addMilestone.namePlaceholder')}
        aria-label={t('consultantDeliverable.addMilestone.namePlaceholder')}
        maxLength={255}
        className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
      />
      <div className="flex flex-wrap gap-2">
        <select
          value={deliverableType}
          onChange={(event) => setDeliverableType(event.target.value)}
          className="rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-1 text-xs text-fg-gray-strong"
          aria-label={t('consultantDeliverable.addMilestone.type')}
        >
          {DELIVERABLE_TYPE_OPTIONS.map((option) => (
            <option key={option} value={option}>{t(`consultantProposal.deliverableTypes.${option}`)}</option>
          ))}
        </select>
        <input
          type="date"
          value={dueDate}
          onChange={(event) => setDueDate(event.target.value)}
          aria-label={t('consultantDeliverable.addMilestone.dueDate')}
          className="rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-1 text-xs text-fg-gray-strong"
        />
      </div>
      <textarea
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder={t('consultantDeliverable.addMilestone.descriptionPlaceholder')}
        aria-label={t('consultantDeliverable.addMilestone.descriptionPlaceholder')}
        rows={2}
        maxLength={5000}
        className="w-full rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className="rounded-xl bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"
          data-track="ui.d91e4e0189.31"
        >
          {t('consultantDeliverable.addMilestone.submit')}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={busy}
          className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85"
          data-track="ui.d91e4e0189.32"
        >
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

// Group 10 Slice E (526-530): the consultant's milestone board. Each
// engagement session shows the deliverables seeded from the approved
// proposal; the consultant moves milestones forward, delivers drafts
// with a note, and exchanges documents on a milestone (visibility +
// signed downloads). The client accepts milestones from their own board.
export default function ConsultantEngagementsSection() {
  const { t } = useTranslation();
  const tx = (key, fallback, options) => t(key, { defaultValue: fallback, ...options });
  const [engagements, setEngagements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);
  const [boards, setBoards] = useState({});
  const [busy, setBusy] = useState('');
  const [draftNotes, setDraftNotes] = useState({});
  const [uploadVisibility, setUploadVisibility] = useState({});
  // Group 10 Slice H (541-545): archived engagements are hidden by
  // default; the toggle loads them instead. Follow-ups due in the next
  // 30 days sit above the board so the consultant sees them first.
  const [showArchived, setShowArchived] = useState(false);
  const [dueFollowUps, setDueFollowUps] = useState([]);

  const load = async () => {
    try {
      setLoading(true);
      const { data } = await deliverablesApi.listMyEngagements({ archived: showArchived });
      setEngagements(Array.isArray(data?.engagements) ? data.engagements : []);
    } catch {
      toast.error(t('common.errorLoading'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [showArchived]);

  const loadDueFollowUps = async () => {
    try {
      // G10-C2 (item 19, D-1421): the server reads due_before, not
      // due_within_days, so pass today + 30 days explicitly. The old
      // call passed due_within_days: 30 and the server silently ignored
      // it, returning every scheduled follow-up under "due soon".
      const dueBefore = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const { data } = await closeoutApi.listContractorFollowUps({ due_before: dueBefore });
      setDueFollowUps(Array.isArray(data?.followUps) ? data.followUps : []);
    } catch {
      setDueFollowUps([]);
    }
  };

  useEffect(() => { loadDueFollowUps(); }, []);

  const loadBoard = async (sessionId) => {
    const { data } = await deliverablesApi.listContractorDeliverables(sessionId);
    setBoards((prev) => ({ ...prev, [sessionId]: Array.isArray(data?.deliverables) ? data.deliverables : [] }));
  };

  const toggleExpand = async (sessionId) => {
    if (expandedId === String(sessionId)) {
      setExpandedId(null);
      return;
    }
    setExpandedId(String(sessionId));
    try {
      await loadBoard(sessionId);
    } catch {
      toast.error(t('common.errorLoading'));
    }
  };

  const runAction = async (key, fn, successKey) => {
    setBusy(key);
    try {
      await fn();
      if (successKey) toast.success(t(successKey));
      await load();
      if (expandedId) await loadBoard(expandedId);
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {
      setBusy('');
    }
  };

  const markDueFollowUpDone = async (item) => {
    setBusy(`due-done-${item.id}`);
    try {
      await closeoutApi.updateContractorFollowUp(item.sessionId, item.id, { status: 'done' });
      toast.success(t('consultantCloseout.followUpDone'));
      await loadDueFollowUps();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.errorUpdating'));
    } finally {
      setBusy('');
    }
  };

  const moveStatus = (sessionId, deliverableId, status) => runAction(
    `status-${deliverableId}`,
    () => deliverablesApi.updateDeliverableStatus(sessionId, deliverableId, status),
    'consultantDeliverable.moved',
  );

  const deliverDraft = (sessionId, deliverable) => runAction(
    `draft-${deliverable.id}`,
    () => deliverablesApi.deliverDraft(sessionId, deliverable.id, draftNotes[deliverable.id] || ''),
    'consultantDeliverable.draftDelivered',
  );

  const uploadDocument = async (event, sessionId, deliverable) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    form.append('visibility', uploadVisibility[deliverable.id] || 'shared');
    await runAction(
      `upload-${deliverable.id}`,
      () => deliverablesApi.attachContractorDocument(sessionId, deliverable.id, form),
      'consultantDeliverable.documentUploaded',
    );
    event.target.value = '';
  };

  const downloadDocument = async (document) => {
    try {
      const { data } = await deliverablesApi.downloadContractorDocument(document.id);
      if (data?.url) window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch {
      toast.error(t('common.errorLoading'));
    }
  };

  const fmtTitle = (row) => {
    if (row.referral_business_name) return row.referral_business_name;
    return row.email || '';
  };

  const fmtDue = (value) => (value ? String(value).slice(0, 10) : '-');

  if (loading) {
    return <p className="text-sm text-fg-gray-muted">{tx('common.loading', 'Loading…')}</p>;
  }
  if (!engagements.length) {
    return (
      <p className="text-sm leading-6 text-fg-gray-muted">
        {tx('consultantDeliverable.empty', 'No engagements started yet. Start an engagement from an approved proposal and its milestones will appear here.')}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowArchived((prev) => !prev)}
          className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5" data-track="ui.d91e4e0189.28"
        >
          {showArchived ? t('consultantCloseout.hideArchived') : t('consultantCloseout.showArchived')}
        </button>
      </div>
      {dueFollowUps.length > 0 && (
        <div className="rounded-2xl border border-line-gray-800 bg-surf-hex-111318 p-4">
          <h4 className="text-sm font-semibold text-fg-white">{t('consultantCloseout.dueSoonTitle')}</h4>
          <ul className="mt-2 space-y-1">
            {dueFollowUps.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 text-xs text-fg-gray">
                <span>
                  {item.businessName || item.clientName || item.sessionId}
                  {' • '}
                  {t('consultantCloseout.dueLabel', { date: String(item.dueAt).slice(0, 10) })}
                  {item.note ? ` • ${item.note}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => markDueFollowUpDone(item)}
                  disabled={busy === `due-done-${item.id}`}
                  className="font-semibold text-fg-emerald hover:text-fg-emerald-strong disabled:opacity-85" data-track="ui.d91e4e0189.29"
                >
                  {t('consultantCloseout.markDone')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {engagements.map((engagement) => {
        const sessionId = String(engagement.id);
        const board = boards[sessionId] || [];
        const expanded = expandedId === sessionId;
        return (
          <div key={sessionId} className="rounded-2xl border border-line-gray-800 bg-surf-hex-111318 p-4">
            <button
              type="button"
              onClick={() => toggleExpand(sessionId)}
              className="flex w-full items-center justify-between gap-3 text-left"
              aria-expanded={expanded}
              data-track="ui.d91e4e0189.1"
            >
              <span>
                <span className="block text-sm font-semibold text-fg-white">{fmtTitle(engagement)}</span>
                <span className="mt-0.5 block text-xs text-fg-gray-muted">
                  {tx(`consultantDeliverable.sessionStatus.${engagement.status}`, engagement.status)}
                  {' • '}
                  {tx('consultantDeliverable.acceptedCount', '{{accepted}} of {{total}} milestones accepted', { accepted: engagement.accepted_count ?? 0, total: engagement.deliverable_count ?? 0 })}
                  {engagement.status === 'archived' && (
                    <>
                      {' • '}
                      <span className="font-semibold text-fg-gray">{t('consultantCloseout.archived')}</span>
                    </>
                  )}
                </span>
              </span>
              <span className="text-xs font-semibold text-fg-orange-muted">{expanded ? '−' : '+'}</span>
            </button>
            {expanded && (
              <div className="mt-3 space-y-3 border-t border-line-gray-800 pt-3">
                {board.length === 0 && (
                  <p className="text-sm text-fg-gray-muted">{tx('consultantDeliverable.noMilestones', 'No milestones on this engagement yet.')}</p>
                )}
                {board.map((item) => (
                  <div key={item.id} className="rounded-xl border border-line-gray-800 bg-surf-gray-900/50 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-fg-white">{item.name}</p>
                        <p className="mt-0.5 text-xs text-fg-gray-muted">
                          {tx(`consultantProposal.deliverableTypes.${item.deliverable_type}`, (item.deliverable_type || 'other').replace(/_/g, ' '))}
                          {' • '}
                          {tx('consultantDeliverable.dueLabel', 'due {{date}}', { date: fmtDue(item.due_date) })}
                          {' • '}
                          {tx(`consultantDeliverable.status.${item.status}`, item.status.replace(/_/g, ' '))}
                        </p>
                        {item.description && <p className="mt-1 text-xs leading-5 text-fg-gray-muted">{item.description}</p>}
                        {item.draft_note && (
                          <p className="mt-1 text-xs leading-5 text-fg-gray">
                            {tx('consultantDeliverable.draftNote', 'Draft note: {{note}}', { note: item.draft_note })}
                          </p>
                        )}
                        {item.feedback_count > 0 && (
                          <p className="mt-1 text-xs text-fg-gray-muted">
                            {tx('consultantDeliverable.feedbackCount', '{{count}} feedback notes', { count: item.feedback_count })}
                            {item.latest_rating ? ` • ${tx('consultantDeliverable.latestRating', 'latest rating {{rating}}/5', { rating: item.latest_rating })}` : ''}
                          </p>
                        )}
                      </div>
                    </div>
                    {(item.documents || []).length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {item.documents.map((doc) => (
                          <li key={doc.id} className="flex items-center gap-2 text-xs text-fg-gray">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-fg-gray-muted" />
                            <span className="min-w-0 flex-1 truncate">{doc.originalName}</span>
                            <button
                              type="button"
                              onClick={() => downloadDocument(doc)}
                              className="inline-flex shrink-0 items-center gap-1 font-semibold text-fg-orange-muted hover:text-fg-orange"
                              data-track="ui.d91e4e0189.6"
                            >
                              <Download className="h-3.5 w-3.5" />
                              {tx('consultantDeliverable.download', 'Download')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-2 text-xs text-fg-gray-muted">
                        <ClipboardList className="h-3.5 w-3.5" />
                        <input
                          type="file"
                          onChange={(event) => uploadDocument(event, sessionId, item)}
                          disabled={busy === `upload-${item.id}`}
                          accept="image/*,application/pdf,.doc,.docx"
                          aria-label={tx('consultantDeliverable.attachDocument', 'Attach a document')}
                        />
                      </label>
                      <select
                        value={uploadVisibility[item.id] || 'shared'}
                        onChange={(event) => setUploadVisibility((prev) => ({ ...prev, [item.id]: event.target.value }))}
                        className="rounded-lg border border-line-gray-700 bg-surf-gray-900 px-2 py-1 text-xs text-fg-gray-strong"
                        aria-label={tx('consultantDeliverable.visibility', 'Who can see the document')}
                      >
                        <option value="shared">{tx('consultantDeliverable.visibilityShared', 'Shared with client')}</option>
                        <option value="consultant_only">{tx('consultantDeliverable.visibilityConsultantOnly', 'Consultant only')}</option>
                      </select>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {item.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => moveStatus(sessionId, item.id, 'in_progress')}
                          disabled={busy === `status-${item.id}`}
                          className="rounded-xl bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"
                          data-track="ui.d91e4e0189.2"
                        >
                          {tx('consultantDeliverable.startWork', 'Start work')}
                        </button>
                      )}
                      {item.status === 'in_progress' && (
                        <>
                          <input
                            type="text"
                            value={draftNotes[item.id] || ''}
                            onChange={(event) => setDraftNotes((prev) => ({ ...prev, [item.id]: event.target.value }))}
                            placeholder={tx('consultantDeliverable.draftNotePlaceholder', 'Draft note for the client…')}
                            aria-label={tx('consultantDeliverable.draftNotePlaceholder', 'Draft note for the client…')}
                            className="min-w-[200px] flex-1 rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs text-fg-white outline-none focus:border-line-orange-500"
                          />
                          <button
                            type="button"
                            onClick={() => deliverDraft(sessionId, item)}
                            disabled={busy === `draft-${item.id}`}
                            className="rounded-xl bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85"
                            data-track="ui.d91e4e0189.3"
                          >
                            {tx('consultantDeliverable.deliverDraft', 'Deliver draft')}
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStatus(sessionId, item.id, 'completed')}
                            disabled={busy === `status-${item.id}`}
                            className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85"
                            data-track="ui.d91e4e0189.4"
                          >
                            {tx('consultantDeliverable.markComplete', 'Mark complete')}
                          </button>
                        </>
                      )}
                      {item.status === 'draft_delivered' && (
                        <>
                          <button
                            type="button"
                            onClick={() => moveStatus(sessionId, item.id, 'completed')}
                            disabled={busy === `status-${item.id}`}
                            className="rounded-xl bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85"
                            data-track="ui.d91e4e0189.4"
                          >
                            {tx('consultantDeliverable.markComplete', 'Mark complete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStatus(sessionId, item.id, 'in_progress')}
                            disabled={busy === `status-${item.id}`}
                            className="rounded-xl border border-line-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray-strong hover:bg-veil/5 disabled:opacity-85"
                            data-track="ui.d91e4e0189.5"
                          >
                            {tx('consultantDeliverable.revise', 'Back to in progress')}
                          </button>
                        </>
                      )}
                      {item.status === 'accepted' && (
                        <span className="rounded-xl bg-emerald-600/15 px-3 py-2 text-xs font-semibold text-fg-emerald">
                          {tx('consultantDeliverable.accepted', 'Accepted by the client')}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
                <AddMilestoneForm
                  sessionId={sessionId}
                  sessionStatus={engagement.status}
                  onAdded={async () => { await load(); if (expandedId) await loadBoard(expandedId); }}
                />
                <EngagementChanges
                  sessionId={sessionId}
                  deliverables={board}
                  sessionStatus={engagement.status}
                  onChanged={async () => { await load(); if (expandedId) await loadBoard(expandedId); }}
                />
                <EngagementConfidentiality
                  sessionId={sessionId}
                  deliverables={board}
                  onChanged={async () => { await load(); if (expandedId) await loadBoard(expandedId); }}
                />
                <EngagementCloseout
                  sessionId={sessionId}
                  sessionStatus={engagement.status}
                  onChanged={async () => { await load(); if (expandedId) await loadBoard(expandedId); }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
