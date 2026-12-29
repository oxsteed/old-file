import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';

const CallContext = createContext(null);

export function MessageCallActions({ conversationId, name }) {
  const ctx = useContext(CallContext);
  const { t } = useTranslation();
  if (!ctx?.ready || ctx.call) return null;
  return ['audio', 'video'].map((mode) => {
    const Icon = mode === 'audio' ? Phone : Video;
    const label = t(mode === 'audio' ? 'msgMoney.call' : 'msgShell.inbox.video');
    return (
      <button key={mode} type="button" className="inbox-call" aria-label={label} title={label}
        onClick={() => ctx.invite({ mode, conversationId, name })} data-track-private>
        <Icon size={15} aria-hidden /><span>{label}</span>
      </button>
    );
  });
}

// Send one complete description in each direction. No arbitrary candidate
// forwarding, renegotiation or media before the recipient accepts.
async function describe(peer, description) {
  await peer.setLocalDescription(description);
  if (peer.iceGatheringState !== 'complete') {
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        peer.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => { if (peer.iceGatheringState === 'complete') done(); };
      const timer = setTimeout(done, 6500);
      peer.addEventListener('icegatheringstatechange', check);
    });
  }
  return peer.localDescription;
}

function Media({ stream, local = false }) {
  const element = useRef(null);
  useEffect(() => {
    const video = element.current;
    video.srcObject = stream;
    return () => { video.srcObject = null; };
  }, [stream]);
  return <video ref={element} muted={local} className={local ? 'local' : 'remote'} autoPlay playsInline />;
}

export function CallControls({ compact = false }) {
  const ctx = useContext(CallContext);
  const { t } = useTranslation();
  if (!ctx?.call) return null;
  const { call, accept, end, patch, toggle } = ctx;
  const incoming = call.state === 'incoming';
  const title = call.name || t('msgMoney.panel.unknownContact');
  const video = call.mode === 'video';
  const status = t(video ? 'msgShell.inbox.video' : 'msgMoney.call') + ' · ' + t(`msgShell.inbox.${call.state}`);
  const control = (key, Icon, action, props = {}) => {
    const label = t(`msgShell.inbox.${key}`);
    return <button type="button" aria-label={label} title={label} onClick={action} {...props} data-track-private>
      <Icon size={18} aria-hidden />
    </button>;
  };
  const switchTracks = (key, tracks) => {
    tracks.forEach(track => { track.enabled = Boolean(call[key]); });
    patch({ [key]: !call[key] });
  };
  return (
    <div className="inbox-call-controls" data-track-private>
      <div role="status" aria-live="polite"><strong dir="auto">{title}</strong><span>{status}</span></div>
      {incoming && control('accept', Phone, accept)}
      {call.local && control('mute', call.muted ? MicOff : Mic,
        () => switchTracks('muted', call.local.getAudioTracks()), { 'aria-pressed': !!call.muted })}
      {video && call.local && control('camera', call.cameraOff ? VideoOff : Video,
        () => switchTracks('cameraOff', call.local.getVideoTracks()), { 'aria-pressed': !!call.cameraOff })}
      {!compact && !incoming && control(call.minimized ? 'restoreCall' : 'minimizeCall',
        call.minimized ? Maximize2 : Minimize2, toggle,
        { className: 'inbox-call-toggle', 'aria-expanded': !call.minimized })}
      {control(incoming ? 'decline' : 'end', PhoneOff, end, { className: 'inbox-end' })}
    </div>
  );
}

export function MessageCallProvider({ socket, connected, enabled, onReturn, children }) {
  const { t } = useTranslation();
  const [display, setDisplay] = useState(null);
  const active = useRef(null);
  const ready = Boolean(enabled && connected && socket && typeof RTCPeerConnection !== 'undefined'
    && navigator.mediaDevices?.getUserMedia);
  const update = (call, patch) => {
    if (active.current !== call) return;
    Object.assign(call, patch);
    setDisplay({ ...call });
  };
  const finish = (notify = true, error = false) => {
    const call = active.current;
    if (!call) return;
    active.current = null;
    clearTimeout(call.timer);
    clearTimeout(call.disconnectTimer);
    call.peer?.close();
    call.remote?.getTracks().forEach((track) => track.stop());
    call.local?.getTracks().forEach((track) => track.stop());
    if (notify && call.id && socket.connected) socket.emit('call:end', call.id);
    setDisplay(null);
    if (error) toast.error(t('msgShell.inbox.unavailable'));
  };
  const invite = (request) => {
    if (active.current || !socket.connected) return;
    const call = { ...request, state: 'ringing' };
    active.current = call;
    setDisplay({ ...call });
    socket.timeout(10000).emit('call:invite', { mode: call.mode, conversationId: call.conversationId }, (err, id) => {
      if (active.current !== call) {
        if (id && socket.connected) socket.emit('call:end', id);
      } else if (err || !id) finish(false, true);
      else update(call, { id });
    });
  };

  useEffect(() => {
    if (!ready) return undefined;
    const incoming = (request) => {
      if (active.current?.id === request.id) return;
      if (active.current) return socket.emit('call:end', request.id);
      active.current = { ...request, state: 'incoming' };
      setDisplay({ ...active.current });
    };
    const signal = async ({ id, type, sdp }) => {
      const call = active.current;
      if (!call || call.id !== id || call.state === 'incoming') return;
      if (type !== (call.expected || 'accept')) return;
      call.expected = type === 'accept' ? 'answer' : 'done';
      try {
        if (type === 'answer') {
          await call.peer.setRemoteDescription({ type, sdp });
          return;
        }
        update(call, { state: 'connecting' });
        call.timer = setTimeout(() => { if (active.current === call) finish(true, true); }, 30000);
        const local = await navigator.mediaDevices.getUserMedia({ video: call.mode === 'video', audio: true });
        if (call !== active.current) {
          local.getTracks().forEach((track) => track.stop());
          return;
        }
        update(call, { local });
        const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
        call.peer = peer;
        local.getTracks().forEach(track => track.addEventListener('ended', () => {
          if (active.current === call) finish(true, true);
        }, { once: true }));
        peer.ontrack = ({ streams }) => update(call, { remote: streams[0] });
        peer.onconnectionstatechange = () => {
          if (call !== active.current) return;
          if (peer.connectionState === 'connected') {
            clearTimeout(call.timer);
            clearTimeout(call.disconnectTimer);
            call.disconnectTimer = null;
            update(call, { state: 'connected' });
          } else if (peer.connectionState === 'disconnected' && !call.disconnectTimer) {
            update(call, { state: 'connecting' });
            call.disconnectTimer = setTimeout(() => {
              if (active.current === call) finish(true, true);
            }, 8000);
          } else if (['failed', 'closed'].includes(peer.connectionState)) finish(true, true);
        };
        local.getTracks().forEach((track) => peer.addTrack(track, local));
        if (type === 'offer') await peer.setRemoteDescription({ type, sdp });
        const description = await describe(peer, type === 'offer' ? await peer.createAnswer() : await peer.createOffer());
        if (active.current === call) socket.emit('call:signal', { id, type: description.type, sdp: description.sdp });
      } catch {
        if (active.current === call) finish(true, true);
      }
    };
    const ended = ({ id, reason }) => { if (active.current?.id === id) finish(false, reason === 'unavailable'); };
    const disconnect = () => finish(false, true);
    const leave = () => finish();
    window.addEventListener('pagehide', leave);
    window.addEventListener('offline', leave);
    socket.on('call:incoming', incoming);
    socket.on('call:signal', signal);
    socket.on('call:ended', ended);
    socket.on('disconnect', disconnect);
    socket.emit('call:ready', true);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('offline', leave);
      socket.off('call:incoming', incoming);
      socket.off('call:signal', signal);
      socket.off('call:ended', ended);
      socket.off('disconnect', disconnect);
      if (socket.connected) socket.emit('call:ready', false);
      finish(false);
    };
  }, [socket, ready]);

  const patch = (changes) => { if (active.current) update(active.current, changes); };
  const toggle = () => {
    if (display.minimized) onReturn(display.conversationId);
    patch({ minimized: !display.minimized });
  };
  const accept = () => {
    const call = active.current;
    if (call?.state !== 'incoming' || !socket.connected) return;
    update(call, { state: 'connecting', expected: 'offer' });
    socket.emit('call:signal', { id: call.id, type: 'accept' });
  };
  return (
    <CallContext.Provider value={{ ready, invite, call: display, patch, toggle, accept, end: () => finish() }}>
      {display && (
        <section className="inbox-call-panel" aria-label={t('msgMoney.call')} data-track-private>
          <CallControls />
          <div className={display.mode === 'video' && !display.minimized ? 'inbox-video' : 'inbox-audio'}>
            {display.remote && <Media key="remote" stream={display.remote} />}
            {display.mode === 'video' && display.local && <Media key="local" stream={display.local} local />}
          </div>
        </section>
      )}
      {children}
    </CallContext.Provider>
  );
}
