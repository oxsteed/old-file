import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, ShieldAlert } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import MsgBlockForm from './MsgBlockForm';
import './MsgTrust.css';

// Trust panel for the thread header: block (item 51), pause (59), leave
// (56, team conversations only), mute words (55), share with support (60).
// Pause and leave are two-tap: the first tap arms the action, the second
// confirms it, so a stray tap never freezes or exits a conversation.
export default function MsgTrustPanel({ open, onClose, conversationId, trust, onTrustChange }) {
  const { t } = useTranslation();
  const [pauseArmed, setPauseArmed] = useState(false);
  const [leaveArmed, setLeaveArmed] = useState(false);
  const [wordsText, setWordsText] = useState('');
  const [filterEnabled, setFilterEnabled] = useState(false);
  const [savingWords, setSavingWords] = useState(false);
  const [transcriptUrl, setTranscriptUrl] = useState('');
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    setPauseArmed(false);
    setLeaveArmed(false);
    setTranscriptUrl('');
    setWordsText((trust?.muteWords?.words || []).join(', '));
    setFilterEnabled(Boolean(trust?.muteWords?.enabled));
    return undefined;
  }, [open, trust]);

  if (!open) return null;

  const paused = Boolean(trust?.pause);
  const isTeam = Boolean(trust?.isTeamConversation);

  const handlePause = async () => {
    if (!pauseArmed) { setPauseArmed(true); return; }
    try {
      await api.post(`/messages/conversations/${conversationId}/pause`);
      toast.success(t('msgTrust.pause.paused'));
      onTrustChange?.();
    } catch (error) {
      toast.error(error.response?.data?.error || t('msgTrust.pause.failed'));
    } finally {
      setPauseArmed(false);
    }
  };

  const handleResume = async () => {
    try {
      await api.post(`/messages/conversations/${conversationId}/resume`);
      toast.success(t('msgTrust.pause.resumed'));
      onTrustChange?.();
    } catch (error) {
      toast.error(error.response?.data?.error || t('msgTrust.pause.failed'));
    }
  };

  const handleLeave = async () => {
    if (!leaveArmed) { setLeaveArmed(true); return; }
    try {
      await api.post(`/messages/conversations/${conversationId}/leave`);
      toast.success(t('msgTrust.leave.left'));
      onTrustChange?.();
      onClose();
    } catch (error) {
      toast.error(error.response?.data?.error || t('msgTrust.leave.failed'));
    } finally {
      setLeaveArmed(false);
    }
  };

  const saveMuteWords = async () => {
    setSavingWords(true);
    try {
      const words = wordsText.split(',').map((word) => word.trim()).filter(Boolean);
      const { data } = await api.put(`/messages/conversations/${conversationId}/mute-words`, {
        words,
        enabled: filterEnabled,
      });
      toast.success(t('msgTrust.mute.saved'));
      onTrustChange?.(data);
    } catch {
      toast.error(t('msgTrust.mute.failed'));
    } finally {
      setSavingWords(false);
    }
  };

  const shareWithSupport = async () => {
    setSharing(true);
    try {
      const { data } = await api.post(`/messages/conversations/${conversationId}/support-transcript`);
      const fullUrl = `${window.location.origin}${data.url}`;
      setTranscriptUrl(fullUrl);
      try {
        await navigator.clipboard.writeText(fullUrl);
        toast.success(t('msgTrust.support.copied'));
      } catch {
        toast.success(t('msgTrust.support.created'));
      }
    } catch {
      toast.error(t('msgTrust.support.failed'));
    } finally {
      setSharing(false);
    }
  };

  return (
    <aside className="msg-trust-panel" role="dialog" aria-label={t('msgTrust.panel.title')}>
      <header className="msg-trust-panel-head">
        <h3>
          <ShieldAlert size={16} aria-hidden="true" />
          {t('msgTrust.panel.title')}
        </h3>
        <button type="button" onClick={onClose} aria-label={t('common.close')} data-track="ui.95878b5cf5.1">
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <section className="msg-trust-section">
        <h4>{t('msgTrust.block.title')}</h4>
        <MsgBlockForm
          conversationId={conversationId}
          hasJob={Boolean(trust?.jobId)}
          currentBlock={trust?.block}
          onBlocked={() => onTrustChange?.()}
          onUnblocked={() => onTrustChange?.()}
        />
      </section>

      <section className="msg-trust-section">
        <h4>{t('msgTrust.pause.title')}</h4>
        {paused ? (
          <>
            <p>{t('msgTrust.pause.active', { date: new Date(trust.pause.expiresAt).toLocaleString() })}</p>
            <button type="button" className="msg-trust-btn" onClick={handleResume} data-track="ui.95878b5cf5.2">
              {t('msgTrust.pause.resume')}
            </button>
          </>
        ) : (
          <>
            <p>{t('msgTrust.pause.body')}</p>
            <button type="button" className="msg-trust-btn msg-trust-btn-danger" onClick={handlePause} data-track="ui.95878b5cf5.3">
              {pauseArmed ? t('msgTrust.pause.confirm') : t('msgTrust.pause.pause')}
            </button>
          </>
        )}
      </section>

      {isTeam ? (
        <section className="msg-trust-section">
          <h4>{t('msgTrust.leave.title')}</h4>
          <p>{t('msgTrust.leave.body')}</p>
          <button type="button" className="msg-trust-btn msg-trust-btn-danger" onClick={handleLeave} data-track="ui.95878b5cf5.4">
            {leaveArmed ? t('msgTrust.leave.confirm') : t('msgTrust.leave.leave')}
          </button>
        </section>
      ) : null}

      <section className="msg-trust-section">
        <h4>{t('msgTrust.mute.title')}</h4>
        <label className="msg-trust-check">
          <input
            type="checkbox"
            checked={filterEnabled}
            onChange={(event) => setFilterEnabled(event.target.checked)} data-track="ui.95878b5cf5.5"
          />
          {t('msgTrust.mute.enable')}
        </label>
        <label className="msg-trust-label" htmlFor="msg-trust-mute-words">
          {t('msgTrust.mute.wordsLabel')}
        </label>
        <textarea
          id="msg-trust-mute-words"
          className="msg-trust-textarea"
          value={wordsText}
          onChange={(event) => setWordsText(event.target.value)}
          placeholder={t('msgTrust.mute.placeholder')}
          rows={2}
        />
        <button type="button" className="msg-trust-btn" onClick={saveMuteWords} disabled={savingWords} data-track="ui.95878b5cf5.6">
          {t('msgTrust.mute.save')}
        </button>
      </section>

      <section className="msg-trust-section">
        <h4>{t('msgTrust.support.title')}</h4>
        <p>{t('msgTrust.support.body')}</p>
        <button type="button" className="msg-trust-btn" onClick={shareWithSupport} disabled={sharing} data-track="ui.95878b5cf5.7">
          {t('msgTrust.support.share')}
        </button>
        {transcriptUrl ? (
          <p className="msg-trust-support-link">{transcriptUrl}</p>
        ) : null}
      </section>
    </aside>
  );
}
