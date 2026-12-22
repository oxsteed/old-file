import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Maximize2, Minus, Paperclip, Send, X } from 'lucide-react';
import api from '../../api/axios';
import OxSteedIcon from '../OxSteedIcon';
import { useCookieConsentContext } from '../../context/CookieConsentContext';

/**
 * Essential footer for the messages list pane (mobile refactor v2).
 *
 * The marketing footer never renders under the thread. The only
 * always-visible footer is this collapsed legal bar at the end of the
 * list pane: copyright with an expand arrow on the left, Help on the
 * right. Expanded state is remembered per user. Every legal link opens
 * in the site legal modal (LegalModalHost intercepts plain clicks);
 * Manage Cookies opens the shared cookie preferences.
 *
 * Help opens a simple support modal, not a ticket form and not the AI
 * widget: greeting, quick links, and a composer. The first send creates
 * the support ticket through the existing chat-escalation endpoint;
 * later sends reply on that ticket. The conversation is preserved per
 * user across minimize and reload, and Expand hands off to the full
 * escalation page.
 */

const LEGAL_LINKS = [
  ['/terms', 'footer.terms'],
  ['/legal/credit-terms', 'footer.creditTerms'],
  ['/privacy', 'footer.privacy'],
  ['/security', 'footer.security'],
  ['/cookie-policy', 'footer.cookiePolicy'],
  ['/do-not-sell', 'footer.doNotSell'],
  ['/accessibility', 'footer.accessibility'],
];

function storageKey(kind, userId) {
  return `oxs:msg-${kind}:${userId || 'anon'}`;
}

function readStored(kind, userId, fallback) {
  try {
    const raw = localStorage.getItem(storageKey(kind, userId));
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeStored(kind, userId, value) {
  try {
    localStorage.setItem(storageKey(kind, userId), JSON.stringify(value));
  } catch {
    // Storage unavailable: the footer and help still work for the session.
  }
}

export default function MessagesListFooter({ userId = null }) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { openSettings } = useCookieConsentContext();
  const [expanded, setExpanded] = useState(() => readStored('legal-footer-open', userId, false) === true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [help, setHelp] = useState(() => readStored('help-conversation', userId, null) || {
    ticketId: null,
    clientRequestId: null,
    messages: [],
  });
  const [draft, setDraft] = useState(() => readStored('help-draft', userId, '') || '');
  const [attachment, setAttachment] = useState(null); // { name, dataUrl }
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [sentNote, setSentNote] = useState(false);
  const fileRef = useRef(null);
  const year = new Date().getFullYear();

  useEffect(() => { writeStored('legal-footer-open', userId, expanded); }, [expanded, userId]);
  useEffect(() => {
    const openHelp = () => setHelpOpen(true);
    const expandLegal = () => setExpanded(true);
    window.addEventListener('oxs:msg-open-help', openHelp);
    window.addEventListener('oxs:msg-expand-legal', expandLegal);
    return () => {
      window.removeEventListener('oxs:msg-open-help', openHelp);
      window.removeEventListener('oxs:msg-expand-legal', expandLegal);
    };
  }, []);
  useEffect(() => { writeStored('help-conversation', userId, help); }, [help, userId]);
  useEffect(() => { writeStored('help-draft', userId, draft); }, [draft, userId]);
  useEffect(() => {
    if (!helpOpen) return undefined;
    const onKeyDown = (event) => { if (event.key === 'Escape') setHelpOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [helpOpen]);

  const pickAttachment = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    // D-2467: validate before reading. The escalation endpoint accepts
    // one png/jpeg/webp screenshot; anything else failed silently or
    // was dropped on reply.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setSendError(t('msgShell.supportAttachInvalid'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { setSendError(''); setAttachment({ name: file.name, dataUrl: String(reader.result || '') }); };
    reader.onerror = () => setSendError(t('msgShell.supportAttachInvalid'));
    reader.readAsDataURL(file);
  };

  const sendHelp = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    if (attachment && help.ticketId) {
      // The reply endpoint carries no image; never silently drop it.
      setSendError(t('msgShell.supportAttachFirstOnly'));
      return;
    }
    setSending(true);
    setSendError('');
    setSentNote(false);
    try {
      let ticketId = help.ticketId;
      if (ticketId) {
        await api.post(`/support/my-tickets/${ticketId}/reply`, {
          content,
          sender_language: i18n.language || 'en',
          clientMessageId: crypto.randomUUID(),
        });
      } else {
        const clientRequestId = help.clientRequestId || crypto.randomUUID();
        const { data } = await api.post('/support/chat-escalation', {
          subject: 'Messages help',
          transcript: [{ role: 'user', content }],
          page: location.pathname,
          language: i18n.language || 'en',
          clientRequestId,
          ...(attachment?.dataUrl ? { image: attachment.dataUrl } : {}),
        });
        ticketId = data?.ticket_id || null;
        setHelp((prev) => ({ ...prev, clientRequestId }));
      }
      setHelp((prev) => ({
        ...prev,
        ticketId,
        messages: [...prev.messages, { role: 'user', content }].slice(-50),
      }));
      setDraft('');
      setAttachment(null);
      setSentNote(true);
    } catch {
      setSendError(t('msgShell.supportFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <footer className="msg-list-legal-footer">
      <div className="msg-list-legal-bar">
        <button
          type="button"
          className="msg-list-legal-toggle"
          aria-expanded={expanded}
          aria-label={expanded ? t('msgShell.collapseLegal') : t('msgShell.expandLegal')}
          onClick={() => setExpanded((value) => !value)}
          data-track-private
        >
          <span>{`© ${year} ${t('footer.copyrightSuffix')}`}</span>
          <ChevronDown size={14} aria-hidden className={expanded ? 'is-open' : ''} />
        </button>
        <button
          type="button"
          className="msg-list-help-btn"
          onClick={() => setHelpOpen(true)}
          data-track-private
        >
          {t('msgShell.help')}
        </button>
      </div>
      {expanded && (
        <div className="msg-list-legal-expanded">
          <p>{`© ${year} ${t('footer.copyrightSuffix')}`}</p>
          <nav aria-label={t('msgShell.legal')}>
            {LEGAL_LINKS.map(([to, labelKey]) => (
              <Link key={to} to={to} data-track-private>{t(labelKey)}</Link>
            ))}
            <button type="button" onClick={openSettings} data-track-private>
              {t('footer.manageCookies')}
            </button>
          </nav>
        </div>
      )}
      {helpOpen && createPortal(
        <div className="msg-help-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setHelpOpen(false);
        }}>
          <section className="msg-help-modal" role="dialog" aria-modal="true" aria-label={t('msgShell.supportTitle')}>
            <header className="msg-help-head">
              <span className="msg-help-avatar" aria-hidden><OxSteedIcon size={22} /></span>
              <div>
                <h2>{t('msgShell.supportTitle')}</h2>
                <p>{t('msgShell.supportReplyTime')}</p>
              </div>
              <Link
                to="/support/escalation"
                className="msg-help-icon-btn"
                aria-label={t('msgShell.supportExpand')}
                title={t('msgShell.supportExpand')}
                data-track-private
              >
                <Maximize2 size={16} aria-hidden />
              </Link>
              <button
                type="button"
                className="msg-help-icon-btn"
                aria-label={t('msgShell.supportMinimize')}
                title={t('msgShell.supportMinimize')}
                onClick={() => setHelpOpen(false)}
                data-track-private
              >
                <Minus size={16} aria-hidden />
              </button>
              <button
                type="button"
                className="msg-help-icon-btn"
                aria-label={t('common.close')}
                title={t('common.close')}
                onClick={() => setHelpOpen(false)}
                data-track-private
              >
                <X size={16} aria-hidden />
              </button>
            </header>
            <div className="msg-help-body">
              <p className="msg-help-bubble theirs">{t('msgShell.supportGreeting')}</p>
              {help.messages.map((message, index) => (
                <p key={index} className="msg-help-bubble mine">{message.content}</p>
              ))}
              {sentNote && <p className="msg-help-note" role="status">{t('msgShell.supportSent')}</p>}
              {sendError && <p className="msg-help-error" role="alert">{sendError}</p>}
              <nav className="msg-help-links" aria-label={t('msgShell.help')}>
                <Link to="/support" data-track-private>{t('footer.helpCenter')}</Link>
                <Link to="/terms" data-track-private>{t('footer.terms')}</Link>
                <Link to="/privacy" data-track-private>{t('footer.privacy')}</Link>
              </nav>
            </div>
            <div className="msg-help-composer">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={pickAttachment}
                aria-label={t('msgShell.supportAttach')}
              />
              {!help.ticketId && (
                <button
                  type="button"
                  className="msg-help-icon-btn"
                  aria-label={t('msgShell.supportAttach')}
                  title={t('msgShell.supportAttach')}
                  onClick={() => fileRef.current?.click()}
                  data-track-private
                >
                  <Paperclip size={16} aria-hidden />
                </button>
              )}
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={t('msgShell.supportPlaceholder')}
                aria-label={t('msgShell.supportPlaceholder')}
                rows={1}
                maxLength={4000}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    sendHelp();
                  }
                }}
              />
              <button
                type="button"
                className="msg-help-send"
                aria-label={t('msgShell.supportSend')}
                title={t('msgShell.supportSend')}
                disabled={sending || !draft.trim()}
                onClick={sendHelp}
                data-track-private
              >
                <Send size={16} aria-hidden />
              </button>
            </div>
            {attachment && (
              <p className="msg-help-attachment">{t('msgShell.supportAttached', { name: attachment.name })}</p>
            )}
          </section>
        </div>,
        document.body,
      )}
    </footer>
  );
}
