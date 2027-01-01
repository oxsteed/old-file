import { useEffect, useState } from 'react';
import api from '../api/axios';
import {useSocket} from './useSocket';
import {ACCESS_CHANGED_EVENT} from './useAccessProjection';

// Key the rendered snapshot as well as cancelling its request. A workspace or
// account switch must never paint the previous viewer's activity for one frame.
export function useBusinessOperations(businessId, viewerId, scope = '') {
  const [attempt, setAttempt] = useState(0);
  const {socket}=useSocket();
  const key = `${viewerId || ''}:${businessId || ''}:${scope}:${attempt}`;
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (!businessId || !viewerId) return undefined;
    const controller = new AbortController();
    api.get(`/businesses/${businessId}/operations-summary`, { signal: controller.signal, timeout: 15000 })
      .then(response => {
        if (!controller.signal.aborted) {
          if (!response.data?.data?.sections) throw new Error('Activity unavailable');
          setSnapshot({ key, data: response.data.data, error: false });
        }
      })
      .catch(() => { if (!controller.signal.aborted) setSnapshot({ key, data: null, error: true }); });
    return () => controller.abort();
  }, [businessId, viewerId, key]);
  useEffect(()=>{
    let timer;
    const refresh=()=>{clearTimeout(timer);timer=setTimeout(()=>setAttempt(v=>v+1),150);};
    const businessRefresh=event=>{if(String(event?.detail?.businessId)===String(businessId))refresh();};
    const events=['booking:new','booking:updated','booking:chat_updated','business_inbox:conversation','business_inbox:message','profile_chat:new_message'];
    events.forEach(event=>socket?.on(event,refresh));
    window.addEventListener('business:operations-changed',businessRefresh);
    window.addEventListener(ACCESS_CHANGED_EVENT,refresh);
    return()=>{clearTimeout(timer);events.forEach(event=>socket?.off(event,refresh));window.removeEventListener('business:operations-changed',businessRefresh);window.removeEventListener(ACCESS_CHANGED_EVENT,refresh);};
  },[socket,businessId]);
  const current = snapshot?.key === key ? snapshot : null;
  return { data: current?.data || null, error: current?.error || false,
    loading: !current, retry: () => setAttempt(value => value + 1) };
}
