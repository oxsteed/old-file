import useAppResume from './useAppResume';
import { useEffect, useRef, useState, useCallback } from 'react';
import { useAuth }                                  from './useAuth';
import { realtimeNamespaceUrl }                     from '../lib/realtime';
import { readSessionStorage }                        from '../utils/sessionStorage';

// PWA startup budget (2026-11-05): socket.io-client is ~27KB and was
// statically imported through the Navbar's notification hooks, so it rode
// the startup bundle. It loads on demand the first time a signed-in
// session needs realtime; the promise is shared so concurrent hook
// instances create one socket, not one each.
let socketClientPromise = null;
function loadSocketClient() {
  if (!socketClientPromise) {
    socketClientPromise = import('socket.io-client')
      .then((mod) => mod.io)
      .catch((err) => {
        socketClientPromise = null;
        throw err;
      });
  }
  return socketClientPromise;
}

// Module-level singleton - one socket per browser tab regardless of how many
// components call useSocket(). Re-created only on explicit disconnect/logout.
let socketInstance = null;
// The account the singleton socket authenticated as (D-2483). A socket
// is never reused across identities: account switch or logout tears it
// down so rooms, presence and badges cannot leak between people.
let socketOwnerId = null;
let hadPriorDisconnect = false;

function teardownSocket() {
  socketInstance?.disconnect();
  socketInstance = null;
  socketOwnerId = null;
  hadPriorDisconnect = false;
}

// Listeners registered globally so multiple hook instances can all react to
// connect/disconnect events without each needing its own listener.
const connListeners = new Set();

function notifyListeners(connected, connectionState = connected ? 'connected' : 'offline') {
  connListeners.forEach(fn => fn(connected, connectionState));
}

// PWA silent updates (D-446): after a reconnect the page holds a pre-drop
// snapshot. Reconnect listeners re-fetch their live data when the socket
// comes back; they run on `connect` only after a prior `disconnect`, never
// on the initial connect.
const reconnectListeners = new Set();

export function subscribeSocketReconnect(fn) {
  reconnectListeners.add(fn);
  return () => { reconnectListeners.delete(fn); };
}

function notifyReconnectListeners() {
  reconnectListeners.forEach((fn) => {
    try {
      fn();
    } catch (err) {
      console.error('[useSocket] reconnect listener failed', err);
    }
  });
}


export const useSocket = () => {
  const { user }    = useAuth();
  const [connected, setConnected] = useState(() => !!socketInstance?.connected);
  const [connectionState, setConnectionState] = useState(() => (
    socketInstance?.connected ? 'connected' : socketInstance?.active ? 'reconnecting' : 'idle'
  ));
  const socketRef   = useRef(socketInstance);

  useAppResume(() => { if (socketInstance && !socketInstance.connected) socketInstance.connect(); }, Boolean(user));

  // Keep each instance's connected state in sync with the singleton.
  useEffect(() => {
    const handler = (c, state) => {
      setConnected(c);
      setConnectionState(state || (c ? 'connected' : 'offline'));
    };
    connListeners.add(handler);
    return () => connListeners.delete(handler);
  }, []);

  useEffect(() => {
    if (!user) {
      // No signed-in session means realtime is idle, not offline. The
      // old 'offline' label told guests their connection was down.
      if (socketInstance) teardownSocket();
      socketRef.current = null;
      setConnected(false);
      setConnectionState('idle');
      notifyListeners(false, 'idle');
      return;
    }

    if (socketInstance && socketOwnerId !== String(user.id)) {
      teardownSocket();
      socketRef.current = null;
    }


    // Reuse existing connected socket - update ref and reflect current state.
    if (socketInstance?.connected) {
      socketRef.current = socketInstance;
      setConnected(true);
      setConnectionState('connected');
      return;
    }

    // If an instance exists but is disconnected, reconnect it.
    if (socketInstance && !socketInstance.connected) {
      socketInstance.connect();
      socketRef.current = socketInstance;
      setConnected(false);
      setConnectionState(socketInstance.active ? 'reconnecting' : 'connecting');
      notifyListeners(false, socketInstance.active ? 'reconnecting' : 'connecting');
      return;
    }

    // The access token travels via the httpOnly oxsteed_access cookie, which
    // the browser sends on the WebSocket handshake automatically. Only an
    // impersonation session passes its short-lived token explicitly.
    // The client loads here (see loadSocketClient above) instead of at
    // module scope, so the first realtime connection waits one chunk load.
    let cancelled = false;
    setConnected(false);
    setConnectionState('connecting');
    notifyListeners(false, 'connecting');
    loadSocketClient()
      .then((io) => {
        if (cancelled || socketInstance) return;
        socketOwnerId = String(user.id);
        const impersonationToken = readSessionStorage('oxs:impersonation_token');
        socketInstance = io(
          realtimeNamespaceUrl('chat'),
          {
            auth:                    impersonationToken ? { token: impersonationToken } : {},
            transports:              ['websocket'],
            reconnection:            true,
            // Cost audit 2026-11-04 item 18: reconnects hammered at 500ms to
            // a 4s plateau. The floor is now 2s and the cap 30s, so the delay
            // keeps climbing steeply after the first few attempts (2s, 4s,
            // 8s, 16s, 30s) instead of flattening at 4s.
            // PWA silent updates (D-446): attempts are unbounded, so a long
            // offline stretch still reconnects on its own; the 30s cap keeps
            // the retry rate bounded.
            reconnectionDelay:       2000,
            reconnectionDelayMax:    30000,
            reconnectionAttempts:    Infinity,    // never give up; the user never has to refresh
            timeout:                 10000,    // handshake timeout (ms)
          }
        );

        socketInstance.on('connect', () => {
          setConnected(true);
          setConnectionState('connected');
          notifyListeners(true, 'connected');
          if (hadPriorDisconnect) {
            hadPriorDisconnect = false;
            notifyReconnectListeners();
          }
        });

        socketInstance.on('disconnect', () => {
          hadPriorDisconnect = true;
          const nextState = socketInstance?.active ? 'reconnecting' : 'offline';
          setConnected(false);
          setConnectionState(nextState);
          notifyListeners(false, nextState);
        });

        socketInstance.on('connect_error', (err) => {
          console.error('[useSocket] Connection error:', err.message, err);
          const nextState = socketInstance?.active ? 'reconnecting' : 'offline';
          setConnected(false);
          setConnectionState(nextState);
          notifyListeners(false, nextState);
        });

        // Refresh the impersonation token before each reconnect attempt, if any.
        // The normal session re-authenticates via the httpOnly cookie.
        socketInstance.io.on('reconnect_attempt', () => {
          const impersonationToken = readSessionStorage('oxs:impersonation_token');
          if (socketInstance) {
            socketInstance.auth = impersonationToken ? { token: impersonationToken } : {};
          }
          setConnectionState('reconnecting');
          notifyListeners(false, 'reconnecting');
        });
        socketInstance.io.on('reconnect_failed', () => {
          setConnected(false);
          setConnectionState('offline');
          notifyListeners(false, 'offline');
        });

        // Server emits this when an admin bans or deactivates the account.
        socketInstance.on('force_logout', () => {
          localStorage.removeItem('accessToken');
          localStorage.removeItem('refreshToken');
          localStorage.removeItem('user');
          localStorage.removeItem('oxs:session-hint');
          teardownSocket();
          setConnectionState('idle');
          notifyListeners(false, 'idle');
          window.location.replace('/login');
        });

        socketRef.current = socketInstance;
      })
      .catch((err) => {
        console.error('[useSocket] Failed to load realtime client:', err);
        setConnected(false);
        setConnectionState('offline');
        notifyListeners(false, 'offline');
      });

    // No disconnect on unmount: keep socket alive across component unmounts.
    // Explicit disconnect happens only on logout (see disconnect() below).
    // The cleanup only cancels a still-pending client load.
    return () => { cancelled = true; };
  }, [user]);

  const joinConversation = useCallback((conversationId) => {
    socketRef.current?.emit('conversation:join', conversationId);
  }, []);

  const leaveConversation = useCallback((conversationId) => {
    socketRef.current?.emit('conversation:leave', conversationId);
  }, []);

  const joinJobRoom = useCallback((jobId) => {
    socketRef.current?.emit('job:join', jobId);
  }, []);

  const leaveJobRoom = useCallback((jobId) => {
    socketRef.current?.emit('job:leave', jobId);
  }, []);

  const disconnect = useCallback(() => {
    teardownSocket();
    socketRef.current = null;
    setConnected(false);
    setConnectionState('idle');
    notifyListeners(false, 'idle');
  }, []);

  // Return the ref so callers always access the current socket instance, but
  // `connected` is proper React state so re-renders happen on connect/disconnect.
  return {
    // Read the singleton directly: instances that mounted before the
    // client chunk loaded never had their ref assigned, and returning
    // the ref left them with a permanent null socket (false offline).
    socket:            user && socketOwnerId === String(user.id) ? socketInstance : null,
    connected,
    connectionState,
    joinConversation,
    leaveConversation,
    joinJobRoom,
    leaveJobRoom,
    disconnect,
  };
};
