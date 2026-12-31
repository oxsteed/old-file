import { createMessageRequestId } from '../lib/messageRequestId';
// Group 11 Slice 2e: disputes on a tool-rental booking (586, 589, 590).
// Damage claims (record-only money, D-257), the rental-specific escalation
// thread, and the deposit-resolution acknowledgment. All actions are
// party-checked on the server; the panel only shows the actions the
// current side may take.
import { Fragment, useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { toolRentalsApi } from '../api/toolRentals';
import { formatRentalMoney } from '../utils/toolRentalMoney';
import SectionLoadError from './SectionLoadError';
import {
  AuxiliaryThreadPanel,
  AuxiliaryThreadBubble,
  AuxiliaryThreadComposer,
  AuxiliaryThreadDaySeparator,
} from './messaging/AuxiliaryMessengerThread';
import { dayKeyOf, describeDay } from './messaging/msgThreadHelpers';
import './messaging/SharedMessengerShell.css';

export default function RentalDisputesPanel({ booking, isOwner, currentUserId, onChanged }) {
  const { t, i18n } = useTranslation();
  const [claims, setClaims] = useState([]);
  const [escalations, setEscalations] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [claimDraft, setClaimDraft] = useState({ amount: '', description: '', evidenceReportId: '' });
  const [resolveDraft, setResolveDraft] = useState({});
  const [escDraft, setEscDraft] = useState({ category: 'damage', message: '' });
  const [escReply, setEscReply] = useState({});
  // G11-B10 (D-630): the booking's condition reports, so a damage
  // claim can link the report the damage was found on.
  const [reports, setReports] = useState([]);
  const [reportPhotoCounts, setReportPhotoCounts] = useState({});

  const [loadError, setLoadError] = useState(false);
  const load = async () => {
    try {
      const [c, e, ops] = await Promise.all([
        toolRentalsApi.getDamageClaims(booking.id),
        toolRentalsApi.getEscalations(booking.id),
        toolRentalsApi.getEquipmentBooking(booking.id),
      ]);
      setLoadError(false);
      setClaims(c.claims || []);
      setEscalations(e.escalations || []);
      if (ops) {
        setReports(ops.reports || []);
        const counts = {};
        for (const photo of ops.evidence || []) {
          counts[photo.report_id] = (counts[photo.report_id] || 0) + 1;
        }
        setReportPhotoCounts(counts);
      }
    } catch { setLoadError(true); }
    setLoaded(true);
  };

  useEffect(() => { load(); }, [booking.id]);

  const refresh = () => { load(); onChanged?.(); };
  const claimable = ['payment_confirmed', 'returned', 'completed'].includes(booking.status);
  const openClaim = claims.find((c) => c.status === 'open');
  const depositResolved = ['returned', 'partially_withheld', 'withheld'].includes(booking.deposit_status)
    && booking.deposit_resolved_at;
  const depositAckPending = depositResolved && booking.deposit_ack_status === 'pending';

  const handleFileClaim = async () => {
    const amount = Number(claimDraft.amount);
    if (!Number.isFinite(amount) || amount <= 0 || !claimDraft.description.trim()) {
      toast.error(t('toolRentals.damageClaimInvalid') || 'Enter an amount over 0 and describe the damage.');
      return;
    }
    try {
      // G11-B10 (D-630): link the claim to the condition report the
      // damage was found on, when the filer picks one. The server
      // already accepts and validates evidence_report_id.
      await toolRentalsApi.fileDamageClaim(booking.id, {
        amount,
        description: claimDraft.description.trim(),
        evidence_report_id: claimDraft.evidenceReportId || undefined,
      });
      setClaimDraft({ amount: '', description: '', evidenceReportId: '' });
      toast.success(t('toolRentals.damageClaimFiled') || 'Damage claim filed');
      refresh();
    } catch (err) {
      toast.error(t('toolRentals.damageClaimFailed'));
    }
  };

  const handleResolveClaim = async (claim) => {
    const draft = resolveDraft[claim.id] || { decision: 'agreed', amount: '', reason: '' };
    try {
      await toolRentalsApi.resolveDamageClaim(booking.id, claim.id, {
        decision: draft.decision,
        agreed_amount: draft.decision === 'agreed' ? Number(draft.amount) : undefined,
        reason: draft.reason || undefined,
      });
      toast.success(t('toolRentals.damageClaimResolved') || 'Damage claim resolved');
      refresh();
    } catch (err) {
      toast.error(t('toolRentals.damageClaimFailed'));
    }
  };

  const handleAckClaim = async (claim, decision) => {
    try {
      await toolRentalsApi.acknowledgeDamageClaim(booking.id, claim.id, decision);
      toast.success(decision === 'acknowledged'
        ? (t('toolRentals.resolutionAcknowledged') || 'Resolution acknowledged')
        : (t('toolRentals.resolutionDisputed') || 'Resolution disputed; the claim is open again'));
      refresh();
    } catch (err) {
      toast.error(t('toolRentals.damageClaimFailed'));
    }
  };

  const handleAckDeposit = async (decision) => {
    try {
      await toolRentalsApi.acknowledgeDepositResolution(booking.id, decision);
      toast.success(decision === 'acknowledged'
        ? (t('toolRentals.resolutionAcknowledged') || 'Resolution acknowledged')
        : (t('toolRentals.resolutionDisputed') || 'Resolution disputed'));
      refresh();
    } catch (err) {
      toast.error(t('toolRentals.depositResolveFailed'));
    }
  };

  const handleOpenEscalation = async () => {
    if (!escDraft.message.trim()) {
      toast.error(t('toolRentals.escalationMessageRequired') || 'Write what support should look into.');
      return;
    }
    try {
      await toolRentalsApi.openEscalation(booking.id, { category: escDraft.category, message: escDraft.message.trim() });
      setEscDraft({ category: 'damage', message: '' });
      toast.success(t('toolRentals.escalationOpened') || 'Escalation opened');
      refresh();
    } catch (err) {
      toast.error(t('toolRentals.escalationFailed'));
    }
  };

  const replyLocks = useRef(new Set());
  const replyIds = useRef(new Map());
  const [replySending, setReplySending] = useState({});
  const handleEscReply = async (esc) => {
    const message = (escReply[esc.id] || '').trim();
    if (!message || replyLocks.current.has(esc.id)) return;
    replyLocks.current.add(esc.id);
    setReplySending(prev => ({...prev,[esc.id]:true}));
    const key = replyIds.current.get(esc.id) || createMessageRequestId();
    replyIds.current.set(esc.id, key);
    try {
      const result = await toolRentalsApi.postEscalationMessage(esc.id, message, key);
      if (!result?.message?.id) throw new Error('reply_not_confirmed');
      replyIds.current.delete(esc.id);
      setEscReply((prev) => prev[esc.id]?.trim() === message ? ({ ...prev, [esc.id]: '' }) : prev);
      refresh();
    } catch (err) {
      if (err?.response?.data?.code === 'idempotency_conflict') replyIds.current.delete(esc.id);
      toast.error(t(err?.response?.data?.code === 'idempotency_conflict' ? 'messages.retrySavedConflict' : err?.response?.data?.code === 'state_conflict' ? 'messages.replyClosedDraftKept' : 'toolRentals.escalationFailed'));
    } finally {
      replyLocks.current.delete(esc.id);
      setReplySending(prev => ({...prev,[esc.id]:false}));
    }
  };

  // Wave 3 (589, D-569): either party accepts or disputes an admin-closed
  // escalation; a dispute reopens the thread.
  const handleAckEscalation = async (esc, decision) => {
    try {
      await toolRentalsApi.acknowledgeEscalation(esc.id, decision);
      toast.success(decision === 'acknowledged'
        ? (t('toolRentals.resolutionAcknowledged') || 'Resolution acknowledged')
        : (t('toolRentals.resolutionDisputed') || 'Resolution disputed; the escalation is open again'));
      refresh();
    } catch (err) {
      toast.error(t('toolRentals.escalationFailed'));
    }
  };

  // Wave 3 (589, D-572): the escalation section is always visible, even
  // on a pending booking with no history. The server never gated opening
  // an escalation by booking status, but the panel hid the form until a
  // claim, an escalation, or a claimable status existed (G11-B9).
  const escalationDayLabel = (createdAt: string) => {
    const block = describeDay(createdAt, new Date());
    const shortDate = block.date.toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' });
    if (block.isToday) return `${t('msgThread.today')}, ${shortDate}`;
    if (block.isYesterday) return `${t('msgThread.yesterday')}, ${shortDate}`;
    return block.date.toLocaleDateString(i18n.language, {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
  };
  const escalationIsMine = (role: string) => (
    (isOwner && role === 'owner') || (!isOwner && role === 'renter')
  );

  const escalationSection = (
    <>
      <AuxiliaryThreadPanel
        className="booking-disputes-messages"
        titleId={`rental-escalation-${booking.id}`}
        title={t('toolRentals.escalationTitle') || 'Support escalation'}
        scrollMinHeight="240px"
      >
        {escalations.map((esc) => {
          let dayCursor = '';
          return (
            <div key={esc.id} className="messages-aux-escalation-card">
              <p className="messages-aux-thread-sub">
                {t(`toolRentals.escalationCategory_${esc.category}`) || esc.category}
                {' · '}{t(`toolRentals.escalationStatus_${esc.status}`) || esc.status}
                {esc.status === 'resolved' && esc.ack_status ? ` · ${t(`toolRentals.escalationAck_${esc.ack_status}`) || esc.ack_status}` : ''}
              </p>
              {(esc.messages || []).map((m) => {
                const dk = dayKeyOf(m.created_at);
                const showDay = Boolean(dk && dk !== dayCursor);
                if (showDay) dayCursor = dk;
                const roleLabel = t(`toolRentals.escalationRole_${m.author_role}`) || m.author_role;
                return (
                  <Fragment key={m.id}>
                    {showDay && m.created_at ? (
                      <AuxiliaryThreadDaySeparator label={escalationDayLabel(m.created_at)} />
                    ) : null}
                    <AuxiliaryThreadBubble
                      mine={escalationIsMine(m.author_role)}
                      time={m.created_at}
                      locale={i18n.language}
                      senderLabel={escalationIsMine(m.author_role) ? null : roleLabel}
                    >
                      {m.body}
                    </AuxiliaryThreadBubble>
                  </Fragment>
                );
              })}
              {esc.status !== 'resolved' ? (
                <AuxiliaryThreadComposer
                  canSubmit={() => !replySending[esc.id] && Boolean((escReply[esc.id] || "").trim())}
                  inputId={`esc-reply-${esc.id}`}
                  value={escReply[esc.id] || ''}
                  onChange={(e) => setEscReply((prev) => ({ ...prev, [esc.id]: e.target.value }))}
                  onSubmit={(e) => { e.preventDefault(); void handleEscReply(esc); }}
                  placeholder={t('toolRentals.escalationReply') || 'Reply'}
                  sendLabel={t('toolRentals.escalationSend') || t('messages.sendMessage')}
                  maxLength={2000}
                />
              ) : null}
              {esc.status === 'resolved' && esc.ack_status === 'pending' ? (
                <div>
                  <p>{t('toolRentals.escalationAckPrompt') || 'An admin closed this escalation. Accept the resolution, or dispute it to reopen the thread.'}</p>
                  <div className="booking-card-actions">
                    <button type="button" onClick={() => handleAckEscalation(esc, 'acknowledged')} className="booking-action-btn booking-action-approve" data-track-private>
                      {t('toolRentals.resolutionAcknowledge') || 'Accept resolution'}
                    </button>
                    <button type="button" onClick={() => handleAckEscalation(esc, 'disputed')} className="booking-action-btn booking-action-decline" data-track-private>
                      {t('toolRentals.resolutionDispute') || 'Dispute resolution'}
                    </button>
                  </div>
                </div>
              ) : null}
              {esc.status === 'resolved' && esc.ack_status === 'acknowledged' ? (
                <p>{t('toolRentals.resolutionAcknowledgedNote') || 'Resolution acknowledged by the other party.'}</p>
              ) : null}
              {esc.ack_status === 'disputed' ? (
                <p>{t('toolRentals.escalationAckDisputedNote') || 'The resolution was disputed. The escalation is open again for admin review.'}</p>
              ) : null}
            </div>
          );
        })}
      </AuxiliaryThreadPanel>
      <div className="booking-card-actions">
        <label>
          {t('toolRentals.escalationCategory') || 'Category'}
          <select value={escDraft.category} onChange={(e) => setEscDraft((prev) => ({ ...prev, category: e.target.value }))}>
            <option value="damage">{t('toolRentals.escalationCategory_damage') || 'Damage'}</option>
            <option value="deposit">{t('toolRentals.escalationCategory_deposit') || 'Deposit'}</option>
            <option value="condition">{t('toolRentals.escalationCategory_condition') || 'Condition'}</option>
            <option value="other">{t('toolRentals.escalationCategory_other') || 'Other'}</option>
          </select>
        </label>
        <label>
          {t('toolRentals.escalationMessage') || 'What happened?'}
          <input
            type="text" maxLength={2000} value={escDraft.message}
            onChange={(e) => setEscDraft((prev) => ({ ...prev, message: e.target.value }))}
          />
        </label>
        <button type="button" onClick={handleOpenEscalation} className="booking-action-btn booking-action-approve" data-track-private>
          {t('toolRentals.escalationOpen') || 'Open escalation'}
        </button>
      </div>
      <p><Link to="/support">{t('toolRentals.escalationSupportLink') || 'Contact support'}</Link></p>
    </>
  );

  if (!loaded) return null;
  if (loadError && !claims.length && !escalations.length) {
    return (
      <div className="booking-card-note" data-testid={`booking-disputes-${booking.id}`}>
        <SectionLoadError compact onRetry={load} />
      </div>
    );
  }
  const showPanel = claims.length > 0 || escalations.length > 0 || claimable || depositAckPending;
  if (!showPanel) {
    return (
      <div className="booking-card-note" data-testid={`booking-disputes-${booking.id}`}>
        {escalationSection}
      </div>
    );
  }

  return (
    <div className="booking-card-note" data-testid={`booking-disputes-${booking.id}`}>
      <h4>{t('toolRentals.damageClaimTitle') || 'Damage claims & support'}</h4>
      {loadError ? <SectionLoadError compact onRetry={load} /> : null}
      {claims.map((claim) => {
        const isFiler = String(claim.filed_by) === String(currentUserId);
        const draft = resolveDraft[claim.id] || { decision: 'agreed', amount: '', reason: '' };
        return (
          <div key={claim.id}>
            <p>
              {t('toolRentals.damageClaimAmount') || 'Claim'}: {formatRentalMoney(claim.amount, booking.currency)}
              {' · '}{t(`toolRentals.damageClaimStatus_${claim.status}`) || claim.status}
              {claim.status !== 'open' && claim.agreed_amount != null && (
                <> · {t('toolRentals.damageClaimAgreed') || 'Agreed'}: {formatRentalMoney(claim.agreed_amount, booking.currency)}</>
              )}
              {claim.resolution_reason && <> · {claim.resolution_reason}</>}
            </p>
            <p>{claim.description}</p>
            {claim.ack_status === 'acknowledged' && (
              <p>{t('toolRentals.resolutionAcknowledgedNote') || 'Resolution acknowledged by the other party.'}</p>
            )}
            {claim.status === 'open' && !isFiler && (
              <div className="booking-card-actions">
                <label>
                  {t('toolRentals.damageClaimDecision') || 'Decision'}
                  <select
                    value={draft.decision}
                    onChange={(e) => setResolveDraft((prev) => ({ ...prev, [claim.id]: { ...draft, decision: e.target.value } }))}
                  >
                    <option value="agreed">{t('toolRentals.damageClaimAgree') || 'Agree an amount'}</option>
                    <option value="declined">{t('toolRentals.damageClaimDecline') || 'Decline'}</option>
                  </select>
                </label>
                {draft.decision === 'agreed' && (
                  <label>
                    {t('toolRentals.damageClaimAgreedAmount') || 'Agreed amount'}
                    <input
                      type="number" step="0.01" min="0" max={Number(claim.amount)}
                      value={draft.amount}
                      onChange={(e) => setResolveDraft((prev) => ({ ...prev, [claim.id]: { ...draft, amount: e.target.value } }))}
                    />
                  </label>
                )}
                <label>
                  {t('toolRentals.damageClaimReason') || 'Reason'}
                  <input
                    type="text" maxLength={2000} value={draft.reason}
                    onChange={(e) => setResolveDraft((prev) => ({ ...prev, [claim.id]: { ...draft, reason: e.target.value } }))}
                  />
                </label>
                <button type="button" onClick={() => handleResolveClaim(claim)} className="booking-action-btn booking-action-approve" data-track-private>
                  {t('toolRentals.damageClaimResolve') || 'Resolve claim'}
                </button>
              </div>
            )}
            {claim.status !== 'open' && claim.ack_status === 'pending' && isFiler && (
              <div className="booking-card-actions">
                <button type="button" onClick={() => handleAckClaim(claim, 'acknowledged')} className="booking-action-btn booking-action-approve" data-track-private>
                  {t('toolRentals.resolutionAcknowledge') || 'Accept resolution'}
                </button>
                <button type="button" onClick={() => handleAckClaim(claim, 'disputed')} className="booking-action-btn booking-action-decline" data-track-private>
                  {t('toolRentals.resolutionDispute') || 'Dispute resolution'}
                </button>
              </div>
            )}
            {claim.status !== 'open' && claim.ack_status === 'pending' && !isFiler && (
              <p>{t('toolRentals.resolutionWaitingOther') || 'Waiting for the other party to accept the resolution.'}</p>
            )}
          </div>
        );
      })}
      {claimable && !openClaim && (
        <div className="booking-card-actions">
          <label>
            {t('toolRentals.damageClaimAmount') || 'Claim'}
            <input
              type="number" step="0.01" min="0"
              value={claimDraft.amount}
              onChange={(e) => setClaimDraft((prev) => ({ ...prev, amount: e.target.value }))}
            />
          </label>
          <label>
            {t('toolRentals.damageClaimDescription') || 'What was damaged?'}
            <input
              type="text" maxLength={2000} value={claimDraft.description}
              onChange={(e) => setClaimDraft((prev) => ({ ...prev, description: e.target.value }))}
            />
          </label>
          {/* G11-B10 (D-630): link the claim to a condition report so
              the damage is tied to the report (and its photos) that
              found it. Optional; no report means the claim stands alone. */}
          {reports.length > 0 && (
            <label>
              {t('toolRentals.damageClaimReport') || 'Condition report (optional)'}
              <select
                value={claimDraft.evidenceReportId}
                onChange={(e) => setClaimDraft((prev) => ({ ...prev, evidenceReportId: e.target.value }))}
              >
                <option value="">{t('toolRentals.damageClaimNoReport') || 'No report'}</option>
                {reports.map((r) => (
                  <option key={r.id} value={r.id}>
                    {`${r.phase === 'return' ? t('equipmentOperations.returnReport') : t('equipmentOperations.pickupReport')} v${r.version}${reportPhotoCounts[r.id] ? ` · ${reportPhotoCounts[r.id]} ${t('equipmentOperations.photos')}` : ''}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" onClick={handleFileClaim} className="booking-action-btn booking-action-approve" data-track-private>
            {t('toolRentals.damageClaimFile') || 'File damage claim'}
          </button>
          <p>{t('toolRentals.damageClaimOffPlatformNote') || 'The platform only records the claim. Any money moves directly between you, off-platform.'}</p>
        </div>
      )}
      {depositAckPending && !isOwner && (
        <div>
          <p>{t('toolRentals.depositAckPrompt') || 'The owner resolved the deposit. Accept the decision, or dispute it.'}</p>
          <div className="booking-card-actions">
            <button type="button" onClick={() => handleAckDeposit('acknowledged')} className="booking-action-btn booking-action-approve" data-track-private>
              {t('toolRentals.resolutionAcknowledge') || 'Accept resolution'}
            </button>
            <button type="button" onClick={() => handleAckDeposit('disputed')} className="booking-action-btn booking-action-decline" data-track-private>
              {t('toolRentals.resolutionDispute') || 'Dispute resolution'}
            </button>
          </div>
        </div>
      )}
      {depositResolved && booking.deposit_ack_status === 'disputed' && (
        <p>{t('toolRentals.depositAckDisputedNote') || 'The deposit decision was disputed. Support can review it in an escalation below.'}</p>
      )}
      {escalationSection}
    </div>
  );
}
