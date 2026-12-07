import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { announceTextForMessage, announceTypingText } from './messageKeyboardNav';

/**
 * Slice I (item 82): screen-reader announcements for the open thread.
 * New inbound messages are announced in an assertive live region (sender
 * name + first 200 characters); typing state is announced politely. The
 * region is visually hidden and never renders message content on screen.
 */
export default function MessageAnnouncer({ messages = [], otherTyping = false, otherName = '', userId = null }) {
  const { t } = useTranslation();
  const [assertiveText, setAssertiveText] = useState('');
  const [politeText, setPoliteText] = useState('');
  // Only messages created after the thread was opened count as "new": the
  // initial history load and "load earlier" pages are older than this and
  // must never be read out.
  const openedAtRef = useRef(Date.now());
  const announcedIdsRef = useRef(new Set());

  useEffect(() => {
    const fresh = messages.filter((msg) => {
      if (!msg || announcedIdsRef.current.has(msg.id)) return false;
      announcedIdsRef.current.add(msg.id);
      return true;
    });
    if (!fresh.length) return;
    const inbound = [...fresh].reverse().find((msg) => {
      if (String(msg?.sender_id) === String(userId)) return false;
      const created = new Date(msg?.created_at || 0).getTime();
      return Number.isFinite(created) && created >= openedAtRef.current;
    });
    if (!inbound) return;
    const text = announceTextForMessage({
      senderName: inbound.sender_name || otherName,
      text: inbound.content,
    });
    if (text) setAssertiveText(`${t('msgA11y.newMessageFrom')}: ${text}`);
  }, [messages, otherName, t, userId]);

  useEffect(() => {
    const name = announceTypingText({ senderName: otherName, typing: otherTyping });
    setPoliteText(name ? t('msgA11y.typingAnnouncement', { name }) : '');
  }, [otherTyping, otherName, t]);

  return (
    <>
      <div className="msg-a11y-sr-only" role="status" aria-live="assertive" aria-atomic="true">
        {assertiveText}
      </div>
      <div className="msg-a11y-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {politeText}
      </div>
    </>
  );
}
