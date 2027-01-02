import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquare } from 'lucide-react';
import api from '../../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';

export function RestaurantUnread({ businessId, active }) {
  const { t } = useTranslation();
  const [unread, setUnread] = useState(null);
  useEffect(() => {
    const epoch = currentAuthEpoch();
    let controller;
    let timer;
    async function refresh() {
      if (document.hidden || !isCurrentAuthEpoch(epoch)) return;
      controller?.abort();
      const request = new AbortController();
      controller = request;
      try {
        const { data } = await api.get(`/businesses/${businessId}/messages/unread-count`, { signal: request.signal });
        if (request.signal.aborted || !isCurrentAuthEpoch(epoch)) return;
        setUnread(String(data?.businessId) === String(businessId) && Number.isSafeInteger(data?.unread) ? data.unread : null);
      } catch {
        if (!request.signal.aborted) setUnread(null);
      }
    }
    function afterRead() {
      clearTimeout(timer);
      timer = setTimeout(refresh, 500);
    }
    refresh();
    const interval = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('oxsteed:messages-read', afterRead);
    return () => {
      controller?.abort();
      clearTimeout(timer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('oxsteed:messages-read', afterRead);
    };
  }, [businessId, active]);
  return unread > 0 ? (
    <span className="ros-unread" data-track-private>
      <span className="sr-only">{t('common:customerWorkspace.statuses.unread')} </span>
      {unread > 99 ? '99+' : unread}
    </span>
  ) : null;
}

export function OrderMessageButton({ businessId, restaurantId, orderId, onOpen }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function open() {
    if (pending.current) return;
    const epoch = currentAuthEpoch();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setFailed(false);
    try {
      const { data } = await api.post(
        `/businesses/${businessId}/messages/restaurants/${restaurantId}/orders/${orderId}`,
        {}, { signal: request.signal },
      );
      if (request.signal.aborted || !isCurrentAuthEpoch(epoch)) return;
      if (String(data?.businessId) !== String(businessId) || String(data?.orderId) !== String(orderId) ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data?.conversationId)) {
        throw new Error('Invalid order conversation');
      }
      onOpen('messages', { conversationId: data.conversationId });
    } catch {
      if (!request.signal.aborted && isCurrentAuthEpoch(epoch)) setFailed(true);
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="fd-btn fd-btn-secondary" onClick={open}
        disabled={busy} aria-busy={busy} data-track-private>
        <MessageSquare size={16} aria-hidden="true" /> {t('common:businessOperations.open.messages')}
      </button>
      {failed && <p role="alert">{t('messages.loadFailed')}</p>}
    </>
  );
}
