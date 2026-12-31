import { Fragment, useEffect, useState, useRef } from 'react';
import { useParams }                   from 'react-router-dom';
import { useTranslation }              from 'react-i18next';
import { Upload, AlertTriangle } from 'lucide-react';
import { useAuth }                     from '../../hooks/useAuth';
import { useSocket }                   from '../../hooks/useSocket';
import api                             from '../../api/axios';
import { createMessageRequestId }       from '../../lib/messageRequestId';
import Navbar                          from '../../components/Navbar';
import Footer                          from '../../components/Footer';
import {
  AuxiliaryThreadPanel,
  AuxiliaryThreadBubble,
  AuxiliaryThreadComposer,
  AuxiliaryThreadDaySeparator,
} from '../../components/messaging/AuxiliaryMessengerThread';
import { dayKeyOf, describeDay } from '../../components/messaging/msgThreadHelpers';
import '../../components/messaging/SharedMessengerShell.css';

function DisputePartyAvatar({ name, avatar, className = '' }) {
  const [broken, setBroken] = useState(false);
  const initial = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  const src = typeof avatar === 'string' && avatar.trim() ? avatar.trim() : '';
  const fallbackClass = `inline-flex items-center justify-center rounded-full border border-line-gray-800 bg-surf-gray-800/80 text-sm font-semibold text-fg-gray-strong ${className}`;
  if (!src || broken) {
    return <span className={fallbackClass} aria-hidden>{initial}</span>;
  }
  return (
    <img
      src={src}
      alt=""
      className={`rounded-full object-cover border border-line-gray-800 ${className}`}
      onError={() => setBroken(true)}
    />
  );
}

export default function DisputeDetail() {
  const { id:disputeId } = useParams();
  const { user } = useAuth();
  return <DisputeDetailCase key={JSON.stringify([disputeId, user?.id])} />;
}

function mergeMessages(previous, incoming) {
  return [...new Map([...previous, ...incoming].filter(row => row?.id != null).map(row => [String(row.id), row])).values()]
    .sort((a,b) => Date.parse(a.created_at || '') - Date.parse(b.created_at || ''));
}

function DisputeDetailCase() {
  const { id: disputeId }          = useParams();
  const { t, i18n }              = useTranslation();
  const { user }                 = useAuth();
  const { socket }               = useSocket();
  const [dispute,   setDispute]  = useState(null);
  const [evidence,  setEvidence] = useState([]);
  const [messages,  setMessages] = useState([]);
  const [message,   setMessage]  = useState('');
  const [evText,    setEvText]   = useState('');
  const [evFiles,   setEvFiles]  = useState([]);
  const [sending,   setSending]  = useState(false);
  const [submitting,setSubmitting] = useState(false);
  const [loading,   setLoading]  = useState(true);
  const [error,     setError]    = useState(null);
  const [messageSendError, setMessageSendError] = useState(null);
  // Slice C item 27/28: appeal intake + evidence visibility.
  const [appealReason, setAppealReason] = useState('');
  const [appealing, setAppealing] = useState(false);
  const [appealError, setAppealError] = useState(null);
  const [appealDone, setAppealDone] = useState(false);
  const [shareOnSubmit, setShareOnSubmit] = useState(false);
  const [togglingVisibility, setTogglingVisibility] = useState(null);
  const messagesEndRef           = useRef(null);
  const pendingMessageIdRef      = useRef(null);
  const pendingEvidenceRequestRef = useRef(null);

  const mounted = useRef(true);
  const historyVersion = useRef(0);
  const sendLock = useRef(false);
  const evidenceLock = useRef(false);
  const latestEvidence=useRef(null);
  latestEvidence.current={evText,evFiles,shareOnSubmit};
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const fetchDispute = async () => {
    const version = ++historyVersion.current;
    try {
      const { data } = await api.get(`/disputes/${disputeId}`);
      if (!mounted.current || version !== historyVersion.current) return;
      if (String(data?.dispute?.id) !== String(disputeId)) throw new Error("dispute_scope_mismatch");
      setDispute(data.dispute);
      setEvidence(Array.isArray(data.evidence) ? data.evidence : []);
      setMessages(prev => mergeMessages(Array.isArray(data.messages) ? data.messages : [], prev));
    } catch (err) {
      if (mounted.current && version === historyVersion.current) setError(t('disputes.detail.notFound'));
    } finally {
      if (mounted.current && version === historyVersion.current) setLoading(false);
    }
  };

  useEffect(() => { fetchDispute(); }, [disputeId]);

  // Real-time messages
  useEffect(() => {
    if (!socket) return;
    const onMessage = ({ disputeId: dId, message: msg }) => {
      if (String(dId) === String(disputeId)) {
        setMessages(prev => prev.some(item => String(item.id) === String(msg?.id))
          ? prev
          : [...prev, msg]);
      }
    };
    socket.on('dispute:message', onMessage);
    return () => socket.off('dispute:message', onMessage);
  }, [socket, disputeId]);

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!message.trim() || sendLock.current || String(dispute?.id) !== String(disputeId)) return;
    sendLock.current = true;
    const submitted = message.trim();
    setSending(true);
    setMessageSendError(null);
    const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
    pendingMessageIdRef.current = clientMessageId;
    try {
      const { data } = await api.post(`/disputes/${disputeId}/messages`, {
        message: submitted,
        clientMessageId,
      });
      if (!mounted.current) return;
      if (!data?.disputeMessage?.id) throw new Error('message_not_confirmed');
      setMessages(prev => mergeMessages(prev, [data.disputeMessage]));
      setMessage(current => current.trim() === submitted ? '' : current);
      pendingMessageIdRef.current = null;
    } catch (err) {
      if (err.response?.data?.code === 'message_idempotency_conflict') {pendingMessageIdRef.current = null;fetchDispute();}
      setMessageSendError(t(err.response?.data?.code === 'message_idempotency_conflict' ? 'messages.retrySavedConflict' : err.response?.data?.code === 'dispute_closed' ? 'messages.replyClosedDraftKept' : 'disputes.detail.failedSend'));
    } finally {
      sendLock.current = false;
      setSending(false);
    }
  };

  const handleSubmitEvidence = async (e) => {
    e.preventDefault();
    if (evidenceLock.current || String(dispute?.id) !== String(disputeId)) return;
    if (!evText.trim() && !evFiles.length) {
      setError(t('disputes.detail.evidenceRequired'));
      return;
    }
    evidenceLock.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const form = new FormData();
      const filesFingerprint = evFiles.map(file => ({
        name: file.name,
        size: file.size,
        lastModified: file.lastModified,
      }));
      const fingerprint = JSON.stringify({ content: evText.trim(), files: filesFingerprint });
      const pending = pendingEvidenceRequestRef.current;
      const clientRequestId = pending?.fingerprint === fingerprint
        ? pending.clientRequestId
        : createMessageRequestId();
      pendingEvidenceRequestRef.current = { clientRequestId, fingerprint };
      if (evText.trim()) form.append('content', evText.trim());
      evFiles.forEach(f => form.append('files', f));
      form.append('clientRequestId', clientRequestId);
      // Slice C item 28: evidence is admin-only by default; the
      // submitter may share a specific item with the other party.
      if (shareOnSubmit) form.append('visibility', 'shared');

      const {data}=await api.post(`/disputes/${disputeId}/evidence`, form, {
        headers: {
          'Content-Type': 'multipart/form-data',
          'Idempotency-Key': clientRequestId,
        }
      });
      if (!mounted.current) return;
      if(!Array.isArray(data?.evidence)||!data.evidence.length||data.evidence.some(row=>row?.id==null))throw Error("evidence_not_confirmed");
      const latest=latestEvidence.current;
      if(latest.evText===evText && latest.evFiles===evFiles && latest.shareOnSubmit===shareOnSubmit){setEvText('');setEvFiles([]);setShareOnSubmit(false);}
      pendingEvidenceRequestRef.current = null;
      fetchDispute();
    } catch (err) {
      // G18-A4: the server enforces the evidence deadline; surface that
      // refusal in the reader's language and refresh into the closed state.
      if (err.response?.data?.code === 'evidence_visibility_conflict') {
        setError(t('messages.evidenceVisibilityConflict'));fetchDispute();
      } else if (err.response?.data?.code === 'evidence_deadline_passed') {
        setError(t('disputes.detail.evidenceDeadlinePassed'));
        fetchDispute();
      } else {
        setError(t('disputes.detail.failedEvidence'));
      }
    } finally {
      evidenceLock.current = false;
      setSubmitting(false);
    }
  };

  // Slice C item 27: appeal a resolved dispute. The appeal is decided
  // by a different admin than the one who decided the dispute; an
  // approved appeal reopens the dispute for a fresh decision and moves
  // no money by itself.
  const handleSubmitAppeal = async (e) => {
    e.preventDefault();
    if (appealReason.trim().length < 20) {
      setAppealError(t('disputes.detail.appealReasonRequired'));
      return;
    }
    setAppealing(true);
    setAppealError(null);
    try {
      await api.post(`/disputes/${disputeId}/appeal`, { reason: appealReason.trim() });
      setAppealDone(true);
      setAppealReason('');
      fetchDispute();
    } catch (err) {
      setAppealError(t('disputes.detail.appealFailed'));
    } finally {
      setAppealing(false);
    }
  };

  // Slice C item 28: share (or unshare) one evidence item with the
  // other party. Only the submitter can change their own item here;
  // admins change visibility from the admin detail page.
  const handleToggleVisibility = async (item) => {
    const next = item.visibility === 'shared' ? 'admin_only' : 'shared';
    setTogglingVisibility(item.id);
    try {
      await api.post(`/disputes/${disputeId}/evidence/${item.id}/visibility`, { visibility: next });
      fetchDispute();
    } catch (err) {
      setError(t('disputes.detail.failedEvidence'));
    } finally {
      setTogglingVisibility(null);
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-surf-gray-950 flex flex-col">
      <Navbar />
      <div className="flex-1 flex items-center justify-center text-fg-gray-muted">
        {t('disputes.detail.loading')}
      </div>
      <Footer />
    </div>
  );

  if (error && !dispute) return (
    <div className="min-h-screen bg-surf-gray-950 flex flex-col">
      <Navbar />
      <div className="flex-1 flex items-center justify-center">
        <p className="text-fg-red-muted">{error}</p>
      </div>
      <Footer />
    </div>
  );

  const isOpen    = ['open','under_review'].includes(dispute.status);
  // G-21: a business manager reads the dispute and answers with evidence;
  // dispute messages stay between the original parties and admin.
  const isBusinessReader = Boolean(user && dispute && ![dispute.opened_by, dispute.against_user, dispute.client_id, dispute.assigned_helper_id]
    .some((id) => id != null && String(id) === String(user.id)));
  const myRole    = dispute.client_id === user?.id ? 'client' : 'helper';
  const deadlinePassed = new Date(dispute.evidence_deadline) < new Date();
  const dayLabel = (createdAt) => {
    const block = describeDay(createdAt, new Date());
    const shortDate = block.date.toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' });
    if (block.isToday) return `${t('msgThread.today')}, ${shortDate}`;
    if (block.isYesterday) return `${t('msgThread.yesterday')}, ${shortDate}`;
    return block.date.toLocaleDateString(i18n.language, {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
  };
  let disputeMsgDayKey = '';

  return (
    <div className="min-h-screen bg-surf-gray-950 flex flex-col">
      <Navbar />
      <main className="flex-1">
        <div className="max-w-4xl mx-auto px-4 py-8">

        {/* Header */}
        <div className="bg-surf-gray-900/90 border border-line-gray-800 rounded-2xl p-6 mb-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle size={18} className="text-fg-orange-muted" />
                <span className="text-xs font-semibold text-orange-600 uppercase tracking-wide">
                  {t('disputes.detail.disputeNumber', { number: disputeId.split('-')[0] })}
                </span>
              </div>
              <h1 className="text-xl font-bold text-fg-white">
                {dispute.job_title}
              </h1>
              <p className="text-sm text-fg-gray-muted mt-1 capitalize">
                {t('disputes.detail.reason', { reason: dispute.reason.replace(/_/g, ' ') })}
              </p>
            </div>
            <div className="text-right">
              <DisputeStatusBadge status={dispute.status} />
              {dispute.job_amount && (
                <p className="text-lg font-bold text-fg-gray-strong mt-2">
                  ${parseFloat(dispute.job_amount).toFixed(2)}
                </p>
              )}
            </div>
          </div>

          {/* Description */}
          <div className="mt-4 bg-surf-gray-800/50 rounded-xl p-4">
            <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider mb-1">
              {t('disputes.detail.originalDescription')}
            </p>
            <p className="text-sm text-fg-gray leading-relaxed">
              {dispute.description}
            </p>
          </div>

          {/* Parties */}
          <div className="mt-4 grid grid-cols-2 gap-3">
            {[
              { label: t('disputes.detail.filedBy'), name: dispute.opened_by_name,
                avatar: dispute.opened_by_avatar,
                role: dispute.opened_by_role },
              { label: t('disputes.detail.against'),  name: dispute.against_user_name,
                avatar: dispute.against_user_avatar,
                role: dispute.opened_by_role === 'client' ? 'helper' : 'client' }
            ].map(({ label, name, avatar, role }) => (
              <div key={label}
                   className="flex items-center gap-3 bg-surf-gray-800/50 rounded-xl p-3">
                <DisputePartyAvatar name={name} avatar={avatar} className="w-9 h-9" />
                <div>
                  <p className="text-xs text-fg-gray-muted">{label}</p>
                  <p className="text-sm font-semibold text-fg-gray-strong">{name}</p>
                  <p className="text-xs text-fg-gray-muted capitalize">{role}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Resolution (if resolved) */}
          {dispute.resolution && (
            <div className="mt-4 bg-green-500/10 border border-line-green-500/65 rounded-xl p-4">
              <p className="text-xs font-semibold text-fg-green-muted uppercase tracking-wider mb-1">
                {t('disputes.detail.resolutionTitle')}
              </p>
              <p className="text-sm font-semibold text-fg-green-strong capitalize">
                {dispute.resolution.replace(/_/g, ' ')}
              </p>
              {dispute.resolution_summary && (
                <p className="text-sm text-fg-green leading-relaxed mt-2 whitespace-pre-wrap">
                  {dispute.resolution_summary}
                </p>
              )}
              {dispute.refund_amount && (
                <p className="text-sm font-bold text-fg-green-strong mt-1">
                  {t('disputes.detail.refund', { amount: parseFloat(dispute.refund_amount).toFixed(2) })}
                </p>
              )}
              <p className="text-xs text-fg-green-muted mt-2">
                {t('disputes.detail.resolvedBy', { name: dispute.resolved_by_name })} · {new Date(dispute.resolved_at).toLocaleString(i18n.language)}
              </p>
            </div>
          )}

          {/* Slice C item 27: appeal a resolved dispute. */}
          {dispute.status === 'resolved' && !isBusinessReader && (
            <div className="mt-4 bg-amber-500/10 border border-line-amber-500/55 rounded-xl p-4">
              <p className="text-xs font-semibold text-fg-amber-muted uppercase tracking-wider mb-1">
                {t('disputes.detail.appealTitle')}
              </p>
              <p className="text-sm text-fg-amber leading-relaxed mb-3">
                {t('disputes.detail.appealBody')}
              </p>
              {appealDone ? (
                <p className="text-sm font-semibold text-fg-amber-strong">
                  {t('disputes.detail.appealSubmitted')}
                </p>
              ) : dispute.appeal_already_decided ? (
                <p className="text-sm font-semibold text-fg-amber-strong">
                  {t('disputes.detail.appealAlreadyDecided')}
                </p>
              ) : (
                <form onSubmit={handleSubmitAppeal}>
                  <textarea
                    value={appealReason}
                    onChange={e => { setAppealReason(e.target.value); setAppealError(null); }}
                    rows={3}
                    maxLength={2000}
                    placeholder={t('disputes.detail.appealPh')}
                    className="w-full px-3 py-2.5 border border-line-amber-800 bg-surf-gray-900 text-fg-gray rounded-lg text-sm focus:ring-2 focus:ring-line-amber-400 focus:outline-none resize-none mb-2"
                  />
                  {appealError && (
                    <p className="text-xs text-fg-red-muted mb-2">{appealError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={appealing || appealReason.trim().length < 20}
                    className="px-4 py-2 bg-solid-amber text-on-solid text-sm font-semibold rounded-lg hover:bg-solid-amber-hover disabled:opacity-85 transition"
                  >
                    {appealing ? t('disputes.detail.submitting') : t('disputes.detail.submitAppeal')}
                  </button>
                </form>
              )}
            </div>
          )}

          {dispute.status === 'appeal_pending' && (
            <div className="mt-4 bg-amber-500/10 border border-line-amber-500/55 rounded-xl p-4">
              <p className="text-sm text-fg-amber leading-relaxed">
                {t('disputes.detail.appealPending')}
              </p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

          {/* ── Evidence Panel ── */}
          <div className="space-y-4">
            <h2 className="font-semibold text-fg-white">
              {t('disputes.detail.evidenceTitle', { count: evidence.length })}
            </h2>

            {evidence.length === 0 ? (
              <div className="bg-surf-gray-800/50 border border-line-gray-800 rounded-xl p-6 text-center text-fg-gray-muted text-sm">
                {t('disputes.detail.noEvidence')}
              </div>
            ) : (
              <div className="space-y-3">
                {evidence.map(item => (
                  <div key={item.id}
                       className={`border rounded-xl p-4 ${
                    item.submitted_by === user?.id
                      ? 'border-line-orange-500/55 bg-orange-500/10'
                      : 'border-line-gray-800 bg-surf-gray-900/80'
                  }`}>
                    <div className="flex items-center gap-2 mb-2">
                      <DisputePartyAvatar
                        name={item.submitted_by_name}
                        avatar={item.submitted_by_avatar}
                        className="w-6 h-6"
                      />
                      <p className="text-xs font-semibold text-fg-gray">
                        {item.submitted_by_name}
                      </p>
                      <span className={`text-xs px-1.5 py-0.5 rounded-full capitalize ml-auto ${
                        item.submitter_role === 'client'
                          ? 'bg-blue-500/15 text-fg-blue-muted'
                          : item.submitter_role === 'admin'
                          ? 'bg-purple-500/15 text-fg-purple-muted'
                          : 'bg-green-500/15 text-fg-green-muted'
                      }`}>
                        {item.submitter_role}
                      </span>
                      {/* Slice C item 28: per-evidence visibility. */}
                      <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                        item.visibility === 'shared'
                          ? 'bg-teal-500/15 text-fg-teal-muted'
                          : 'bg-surf-gray-700 text-fg-gray-muted'
                      }`}>
                        {item.visibility === 'shared'
                          ? t('disputes.detail.evidenceShared')
                          : t('disputes.detail.evidenceAdminOnly')}
                      </span>
                      {item.submitted_by === user?.id && (
                        <button
                          type="button"
                          onClick={() => handleToggleVisibility(item)}
                          disabled={togglingVisibility === item.id}
                          className="text-xs font-semibold text-orange-600 hover:text-orange-700 disabled:opacity-85"
                        >
                          {togglingVisibility === item.id
                            ? '...'
                            : item.visibility === 'shared'
                              ? t('disputes.detail.unshareEvidence')
                              : t('disputes.detail.shareEvidence')}
                        </button>
                      )}
                    </div>

                    {item.type === 'text' && item.content && (
                      <p className="text-sm text-fg-gray leading-relaxed">
                        {item.content}
                      </p>
                    )}

                    {['image','video'].includes(item.type) && item.file_url && (
                      <a href={item.file_url}
                         target="_blank"
                         rel="noopener noreferrer"
                         className="block mt-2">
                        {item.type === 'image' ? (
                          <img
                            src={item.file_url}
                            alt={item.file_name}
                            className="w-full max-h-48 object-cover rounded-lg border border-line-gray-800"
                          />
                        ) : (
                          <div className="bg-surf-gray-900 text-fg-white text-xs rounded-lg px-3 py-2 flex items-center gap-2">
                            🎥 {item.file_name}
                          </div>
                        )}
                      </a>
                    )}

                    {item.type === 'document' && item.file_url && (
                      <a href={item.file_url}
                         target="_blank"
                         rel="noopener noreferrer"
                         className="flex items-center gap-2 mt-2 text-xs text-orange-600 hover:text-orange-700 font-medium transition">
                        📄 {item.file_name}
                      </a>
                    )}

                    <p className="text-xs text-fg-gray-muted mt-2">
                      {new Date(item.created_at).toLocaleString(i18n.language)}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {/* Submit evidence form */}
            {isOpen && !deadlinePassed && (
              <form onSubmit={handleSubmitEvidence}
                    className="bg-surf-gray-900/90 border border-line-gray-800 rounded-xl p-4">
                <p className="text-sm font-semibold text-fg-gray-strong mb-3">
                  {t('disputes.detail.submitEvidence')}
                </p>

                <textarea
                  value={evText}
                  onChange={e => setEvText(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder={t('disputes.detail.evidencePh')}
                  className="w-full px-3 py-2.5 border border-line-gray-700 bg-surf-gray-900 text-fg-gray rounded-lg text-sm focus:ring-2 focus:ring-line-orange-400 focus:outline-none resize-none mb-3"
                />

                {/* File upload */}
                <label className="flex items-center gap-2 text-sm text-fg-gray-muted cursor-pointer mb-3 hover:text-fg-orange-muted transition">
                  <Upload size={15} />
                  {t('disputes.detail.attachFiles')}
                  <input
                    type="file"
                    multiple
                    accept="image/*,video/*,.pdf,.doc,.docx"
                    className="hidden"
                    onChange={e => setEvFiles(Array.from(e.target.files))}
                  />
                </label>

                {evFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {evFiles.map((f, i) => (
                      <span key={i}
                            className="text-xs bg-orange-500/10 text-fg-orange-muted px-2 py-0.5 rounded-full border border-line-orange-500/55">
                        {f.name}
                      </span>
                    ))}
                  </div>
                )}

                {error && (
                  <p className="text-xs text-fg-red-muted mb-3">{error}</p>
                )}

                {/* Slice C item 28: share this evidence with the other party, or keep it admin-only. */}
                <label className="flex items-center gap-2 text-xs text-fg-gray mb-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shareOnSubmit}
                    onChange={e => setShareOnSubmit(e.target.checked)}
                    className="accent-orange-500"
                  />
                  {t('disputes.detail.shareWithOtherParty')}
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 bg-solid-orange text-on-solid text-sm font-semibold rounded-lg hover:bg-solid-orange-hover disabled:opacity-85 transition"
                >
                  {submitting ? t('disputes.detail.submitting') : t('disputes.detail.submitEvidence')}
                </button>
              </form>
            )}

            {deadlinePassed && isOpen && (
              <div className="bg-surf-gray-800/50 border border-line-gray-800 rounded-xl p-4 text-center text-sm text-fg-gray-muted">
                {t('disputes.detail.evidenceClosed')}
              </div>
            )}
          </div>

          {/* ── Message Thread ── */}
          <AuxiliaryThreadPanel
            titleId="dispute-messages-title"
            title={t('disputes.detail.messagesTitle')}
            scrollMinHeight="400px"
            footer={(
              <>
                {isOpen && !isBusinessReader ? (
                  <AuxiliaryThreadComposer
                    inputId="dispute-message-input"
                    value={message}
                    onChange={(e) => { setMessage(e.target.value); setMessageSendError(null); }}
                    onSubmit={handleSendMessage}
                    sending={sending}
                    placeholder={t('disputes.detail.typeMessage')}
                    sendLabel={t('messages.sendMessage')}
                    maxLength={1000}
                    error={messageSendError}
                    onRetry={() => { void handleSendMessage({ preventDefault: () => {} }); }}
                  />
                ) : null}
                {isOpen && isBusinessReader ? (
                  <p className="text-xs text-fg-gray-muted px-1 py-2">{t('disputes.detail.businessReaderNote')}</p>
                ) : null}
              </>
            )}
          >
            {messages.length === 0 ? (
              <p className="text-center text-fg-gray-muted text-sm py-8">
                {t('disputes.detail.noMessages')}
              </p>
            ) : messages.map((msg) => {
              const isMe = msg.sender_id === user?.id;
              const dk = dayKeyOf(msg.created_at);
              const showDay = dk && dk !== disputeMsgDayKey;
              if (showDay) disputeMsgDayKey = dk;
              const adminBadge = msg.sender_role === 'admin'
                ? t('disputes.detail.adminSupportBadge')
                : null;
              return (
                <Fragment key={msg.id}>
                  {showDay ? <AuxiliaryThreadDaySeparator label={dayLabel(msg.created_at)} /> : null}
                  <AuxiliaryThreadBubble
                    mine={isMe}
                    time={msg.created_at}
                    locale={i18n.language}
                    senderLabel={isMe ? null : msg.sender_name}
                    badge={!isMe ? adminBadge : null}
                  >
                    {msg.message}
                  </AuxiliaryThreadBubble>
                </Fragment>
              );
            })}
            <div ref={messagesEndRef} />
          </AuxiliaryThreadPanel>
        </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function DisputeStatusBadge({ status }) {
  const map = {
    open:         'bg-yellow-500/15 text-fg-yellow-muted',
    under_review: 'bg-blue-500/15 text-fg-blue-muted',
    resolved:     'bg-green-500/15 text-fg-green-muted',
    appeal_pending: 'bg-amber-500/15 text-fg-amber-muted',
    closed:       'bg-surf-gray-800 text-fg-gray-muted',
  };
  return (
    <span className={`inline-flex px-3 py-1 rounded-full text-xs font-semibold capitalize ${
      map[status] || 'bg-gray-100 text-fg-gray-muted'
    }`}>
      {status.replace('_', ' ')}
    </span>
  );
}
