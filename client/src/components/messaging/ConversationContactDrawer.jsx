import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import api from '../../api/axios';
import ReportModal from '../ReportModal';
import MsgBlockForm from './MsgBlockForm';
import SectionLoadError from '../SectionLoadError';
import './MsgTrust.css';

export default function ConversationContactDrawer({
  open,
  onClose,
  conversationId,
  guestSessionId = null,
}) {
  const { t } = useTranslation();
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  // Slice F (items 51, 52): block with reason/duration + report user live
  // in the drawer next to the contact details.
  const [trust, setTrust] = useState(null);
  const [trustError, setTrustError] = useState(false);
  const [trustRetry, setTrustRetry] = useState(0);
  const [showReport, setShowReport] = useState(false);

  useEffect(() => {
    if (!open || !conversationId) return undefined;
    let cancelled = false;
    api.get(`/messages/conversations/${conversationId}/trust`)
      .then(({ data }) => { if (!cancelled) { setTrust(data); setTrustError(false); } })
      .catch(() => { if (!cancelled) setTrustError(true); });
    return () => { cancelled = true; };
  }, [open, conversationId, trustRetry]);

  useEffect(() => {
    if (!open || (!conversationId && !guestSessionId)) return undefined;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        if (conversationId) {
          const { data } = await api.get(`/messages/conversations/${conversationId}/meta`);
          if (!cancelled) setMeta(data);
        } else if (guestSessionId) {
          const { data } = await api.get(`/messages/guest-inquiries/${guestSessionId}`);
          if (!cancelled) {
            setMeta({
              other_name: data?.guest_name,
              guest_session_id: guestSessionId,
              quote_ids: data?.quote_ids || [],
              booking_ids: data?.booking_ids || [],
            });
          }
        }
      } catch {
        if (!cancelled) setError(t('messages.contactDrawer.loadFailed'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, conversationId, guestSessionId, t]);

  if (!open) return null;

  const name = meta?.other_name || meta?.customer_name || meta?.guest_name || '—';
  const quotes = meta?.quote_ids || meta?.linked_quote_ids || [];
  const bookings = meta?.booking_ids || meta?.linked_booking_ids || [];

  return (
    <aside className="conversation-contact-drawer" role="dialog" aria-label={t('messages.contactDrawer.title')}>
      <header className="conversation-contact-drawer-head">
        <h3>{t('messages.contactDrawer.title')}</h3>
        <button type="button" onClick={onClose} aria-label={t('common.close')} data-track="ui.4942202b29.1">
          <X size={16} aria-hidden />
        </button>
      </header>
      {loading ? <p>{t('common.loading')}</p> : null}
      {error ? <p className="conversation-contact-error">{error}</p> : null}
      {!loading && !error ? (
        <dl className="conversation-contact-list">
          <div>
            <dt>{t('messages.contactDrawer.name')}</dt>
            <dd>{name}</dd>
          </div>
          <div>
            <dt>{t('messages.contactDrawer.quotes')}</dt>
            <dd>{quotes.length ? quotes.join(', ') : t('messages.contactDrawer.none')}</dd>
          </div>
          <div>
            <dt>{t('messages.contactDrawer.bookings')}</dt>
            <dd>{bookings.length ? bookings.join(', ') : t('messages.contactDrawer.none')}</dd>
          </div>
        </dl>
      ) : null}
      {conversationId && meta?.other_user_id ? (
        <div className="msg-trust-drawer-actions">
          <h4>{t('msgTrust.panel.title')}</h4>
          {trustError ? <SectionLoadError compact onRetry={() => setTrustRetry((n) => n + 1)} /> : null}
          <MsgBlockForm
            conversationId={conversationId}
            hasJob={Boolean(meta?.job_id)}
            currentBlock={trust?.block}
            disabled={trustError && !trust}
            onBlocked={async () => {
              try {
                const { data } = await api.get(`/messages/conversations/${conversationId}/trust`);
                setTrust(data);
                setTrustError(false);
              } catch { setTrustError(true); }
            }}
            onUnblocked={async () => {
              try {
                const { data } = await api.get(`/messages/conversations/${conversationId}/trust`);
                setTrust(data);
                setTrustError(false);
              } catch { setTrustError(true); }
            }}
          />
          <button type="button" className="msg-trust-btn msg-trust-btn-danger" onClick={() => setShowReport(true)} data-track="ui.4942202b29.2">
            {t('msgTrust.drawer.reportUser')}
          </button>
        </div>
      ) : null}
      {showReport && meta?.other_user_id ? (
        <ReportModal
          userId={meta.other_user_id}
          userName={name}
          conversationId={conversationId}
          onClose={() => setShowReport(false)}
          onSuccess={() => setShowReport(false)}
        />
      ) : null}
    </aside>
  );
}
