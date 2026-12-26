import { useEffect, useMemo, useSyncExternalStore } from 'react';
import api from '../api/axios';
import { getAccountSnapshot, invalidateAccountSnapshots } from '../api/accountSnapshot';
import { useAuth } from '../context/AuthContext';
import { useSocket } from './useSocket';
import { notifyAccessChanged } from './useAccessProjection';
// Cost audit 2026-11-13 item 12 (fixed): the media tab used to show media
// rows among the latest 100 UNSCOPED notifications, filtered client-side,
// so it undercounted whenever more than 100 recent notifications preceded
// an unread media notification. The store is still keyed by userId only
// (one socket lifecycle per user), but it now holds TWO lists: the
// unscoped latest 100 for Navbar/Dashboard, and a scoped media latest
// 100 (GET /notifications?scope=media, its own limit) fetched when a
// media consumer mounts. Each scope shares one load among its consumers
// (the 5s getAccountSnapshot coalesce keys on params, so the two scopes
// never merge), and the server's scoped unread_count is the exact media
// badge count, not a count of the fetched window. The media type list
// lives server-side only now (notificationController.js); the client no
// longer filters by type.
// One unread rule (D-2197): unread while is_read is false, the same
// predicate the server unread_count uses. read_at is not consulted.
const unreadOf = (rows) => rows.filter(n => n.is_read === false).length;
const stores = new Map();
function getStore(userId) {
  const key = JSON.stringify([userId]);
  if (stores.has(key)) return stores.get(key);
  let state = {
    notifications: [], unreadCount: 0, loading: Boolean(userId), error: false,
    mediaNotifications: [], mediaUnreadCount: 0, mediaLoading: Boolean(userId), mediaError: false,
  };
  const listeners = new Set();
  const update = patch => { state = { ...state, ...patch }; listeners.forEach(fn => fn()); };
  // D-2743: mutation epoch. A list fetch that started before a
  // mark-read/delete must not land after it and resurrect the old
  // unread count (panel-open refresh racing the row click was how
  // the badge stayed at 6 after opening a notification). Fetches
  // capture the epoch; mutations bump it; stale results re-fetch.
  const store = { refs: 0, mediaRefs: 0, pending: null, mediaPending: null, loaded: false, mediaLoaded: false, epoch: 0,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    getSnapshot: () => state,
    refresh: async () => {
      if (!userId) return;
      if (store.pending) return store.pending;
      const epoch = store.epoch;
      store.pending = (async () => {
        try {
          const { data } = await getAccountSnapshot(userId, '/notifications', { limit: 100 });
          if (epoch !== store.epoch) { store.pending = null; return store.refresh(); }
          const rows = Array.isArray(data) ? data : data?.notifications || [];
          store.loaded = true;
          update({ notifications: rows, unreadCount: data?.unread_count ?? unreadOf(rows), loading: false, error: false });
        } catch { if (epoch === store.epoch) update({ loading: false, error: true }); }
        finally { if (epoch === store.epoch) store.pending = null; }
      })();
      return store.pending;
    },
    // Scoped media fetch: its own query and limit, so media rows outside
    // the latest-100 unscoped window are visible. Shares one load among
    // media consumers via mediaPending, like refresh does for unscoped.
    refreshMedia: async () => {
      if (!userId) return;
      if (store.mediaPending) return store.mediaPending;
      const epoch = store.epoch;
      store.mediaPending = (async () => {
        try {
          const { data } = await getAccountSnapshot(userId, '/notifications', { limit: 100, scope: 'media' });
          if (epoch !== store.epoch) { store.mediaPending = null; return store.refreshMedia(); }
          const rows = Array.isArray(data) ? data : data?.notifications || [];
          store.mediaLoaded = true;
          update({ mediaNotifications: rows, mediaUnreadCount: data?.unread_count ?? unreadOf(rows), mediaLoading: false, mediaError: false });
        } catch { if (epoch === store.epoch) update({ mediaLoading: false, mediaError: true }); }
        finally { if (epoch === store.epoch) store.mediaPending = null; }
      })();
      return store.mediaPending;
    },
    markAsRead: async id => {
      const { data } = await api.put(`/notifications/${id}/read`);
      store.epoch += 1;
      invalidateAccountSnapshots(userId);
      store.read(id);
      // The server count is authoritative; the local decrement in
      // read() is only the optimistic bridge until this lands.
      if (Number.isFinite(data?.unread_count)) update({ unreadCount: data.unread_count });
      if (store.refs) void store.refresh();
      if (store.mediaRefs) void store.refreshMedia();
      return data;
    },
    read: id => {
      const wasUnread = state.notifications.some(n => String(n.id) === String(id) && n.is_read === false);
      const wasUnreadMedia = state.mediaNotifications.some(n => String(n.id) === String(id) && n.is_read === false);
      const markRead = n => String(n.id) === String(id) ? { ...n, is_read: true, read_at: new Date().toISOString() } : n;
      update({
        notifications: state.notifications.map(markRead),
        unreadCount: Math.max(0, state.unreadCount - Number(wasUnread)),
        mediaNotifications: state.mediaNotifications.map(markRead),
        mediaUnreadCount: Math.max(0, state.mediaUnreadCount - Number(wasUnreadMedia)),
      });
    },
    markAllAsRead: async (scope) => {
      const { data } = await api.put('/notifications/read-all', null, { params: scope ? { scope } : undefined });
      store.epoch += 1;
      invalidateAccountSnapshots(userId);
      if (!scope && Number.isFinite(data?.unread_count)) update({ unreadCount: data.unread_count });
      if (scope === 'media' && Number.isFinite(data?.unread_count)) update({ mediaUnreadCount: data.unread_count });
      if (store.refs) await store.refresh();
      if (store.mediaRefs) await store.refreshMedia();
    },
    deleteNotification: async id => {
      const { data } = await api.delete(`/notifications/${id}`);
      store.epoch += 1;
      invalidateAccountSnapshots(userId);
      store.read(id); store.remove(id);
      if (Number.isFinite(data?.unread_count)) update({ unreadCount: data.unread_count });
    },
    remove: id => update({
      notifications: state.notifications.filter(n => String(n.id) !== String(id)),
      mediaNotifications: state.mediaNotifications.filter(n => String(n.id) !== String(id)),
    }),
    userId,
  };
  stores.set(key, store);
  for (const [k, s] of stores) if (s.userId !== userId && !s.refs && !s.mediaRefs) stores.delete(k);
  return store;
}
export default function useNotifications(scope = null) {
  const { user } = useAuth();
  const { socket } = useSocket();
  const userId = user?.id;
  const store = useMemo(() => getStore(userId), [userId]);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    if (!userId) return undefined;
    const isMedia = scope === 'media';
    if (isMedia) store.mediaRefs++; else store.refs++;
    if (store.refs + store.mediaRefs === 1) {
      const refreshActive = () => {
        if (document.visibilityState !== 'hidden') {
          if (store.refs) void store.refresh();
          if (store.mediaRefs) void store.refreshMedia();
        }
      };
      // G5-30 (299): a membership notice changes what the member can
      // reach. The socket payload carries the type; when it is one of
      // the membership-change types, re-read the access projection so
      // the switcher, hub and guards drop (or gain) the business
      // without a reload. The same handler is wired to connect /
      // visibilitychange / online, whose arguments carry no
      // notification — the shape guard keeps those paths to a list
      // refresh only.
      const changed = (notif) => {
        invalidateAccountSnapshots(userId);
        if (notif && typeof notif === 'object'
          && ['member_removed', 'member_rehired', 'member_role_changed'].includes(notif.type)) {
          notifyAccessChanged();
        }
        refreshActive();
      };
      refreshActive();
      socket?.on('notification:new', changed);
      socket?.on('connect', changed);
      document.addEventListener('visibilitychange', changed);
      window.addEventListener('online', changed);
      store.cleanup = () => {
        socket?.off('notification:new', changed); socket?.off('connect', changed);
        document.removeEventListener('visibilitychange', changed); window.removeEventListener('online', changed);
      };
    } else if (isMedia) {
      // A later media consumer only loads when the scope never loaded
      // (first mount fetches; read-backs must not re-fire, and the 5s
      // cache plus socket refreshes keep the list fresh otherwise).
      if (!store.mediaLoaded) void store.refreshMedia();
    } else {
      if (!store.loaded) void store.refresh();
    }
    return () => {
      if (isMedia) store.mediaRefs--; else store.refs--;
      if (store.refs + store.mediaRefs === 0) store.cleanup?.();
    };
  }, [store, socket, userId, scope]);
  const safe = action => (...args) => action(...args).catch(() => {});
  if (scope === 'media') {
    return { ...state, notifications: state.mediaNotifications, unreadCount: state.mediaUnreadCount, loading: state.mediaLoading, error: state.mediaError, refresh: store.refreshMedia, markAsRead: safe(store.markAsRead), markAllAsRead: safe(() => store.markAllAsRead(scope)), deleteNotification: safe(store.deleteNotification), markAsReadOrThrow: store.markAsRead };
  }
  // Review follow-up (D-2197): the safe wrappers swallow failures, which
  // left Activity's rollback dead. Expose the throwing versions too so a
  // caller that shows optimistic state can roll it back.
  return { ...state, refresh: store.refresh, markAsRead: safe(store.markAsRead), markAllAsRead: safe(() => store.markAllAsRead(null)), deleteNotification: safe(store.deleteNotification),
    markAsReadOrThrow: store.markAsRead, markAllAsReadOrThrow: () => store.markAllAsRead(null) };
}
