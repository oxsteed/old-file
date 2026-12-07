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
  const seenCountRef = useRef(0);
  const initializedRef = useRef(false);

  useEffect(() => {
    // The first render seeds the baseline so opening a thread does not read
    // out its whole history.
    if (!initializedRef.current) {
      seenCountRef.current = messages.length;
      initializedRef.current = true;
      return;
    }
    if (messages.length <= seenCountRef.current) return;
    const fresh = messages.slice(seenCountRef.current);
    seenCountRef.current = messages.length;
    const inbound = [...fresh].reverse().find((msg) => String(msg?.sender_id) !== String(userId));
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
