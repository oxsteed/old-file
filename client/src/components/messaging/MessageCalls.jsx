import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';

const CallContext = createContext(null);

export function MessageCallActions({ conversationId, name }) {
  const invite = useContext(CallContext);
  const { t } = useTranslation();
  if (!invite) return null;
  return ['audio', 'video'].map((mode) => {
    const Icon = mode === 'audio' ? Phone : Video;
    const label = t(mode === 'audio' ? 'msgMoney.call' : 'msgShell.inbox.video');
    return (
      <button key={mode} type="button" className="inbox-call" aria-label={label} title={label}
        onClick={() => invite({ mode, conversationId, name })} data-track-private>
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

function CallDialog({ call, accept, end }) {
  const { t } = useTranslation();
  const dialog = useRef(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  const video = call.mode === 'video';
  return (
    <dialog className="inbox-call-dialog" ref={dialog} onCancel={end} aria-labelledby="inbox-call-title">
      <h2 id="inbox-call-title">{call.name || t('msgMoney.panel.unknownContact')}</h2>
      <p role="status">{t(video ? 'msgShell.inbox.video' : 'msgMoney.call')} · {t(`msgShell.inbox.${call.state}`)}</p>
      <div className={video ? 'inbox-video' : 'inbox-audio'}>
        {call.remote && <Media stream={call.remote} />}
        {video && call.local && <Media stream={call.local} local />}
      </div>
      <div className="inbox-call-controls">
        {call.state === 'incoming' && <button type="button" onClick={accept} data-track-private>
          <Phone size={16} aria-hidden />{t('msgShell.inbox.accept')}
        </button>}
        {call.local && <button type="button" aria-label={t('msgShell.inbox.mute')} aria-pressed={muted}
          onClick={() => {
            call.local.getAudioTracks().forEach((track) => { track.enabled = muted; });
            setMuted(!muted);
          }} data-track-private>{muted ? <MicOff size={16} /> : <Mic size={16} />}</button>}
        {video && call.local && <button type="button" aria-label={t('msgShell.inbox.camera')} aria-pressed={cameraOff}
          onClick={() => {
            call.local.getVideoTracks().forEach((track) => { track.enabled = cameraOff; });
            setCameraOff(!cameraOff);
          }} data-track-private>{cameraOff ? <VideoOff size={16} /> : <Video size={16} />}</button>}
        <button type="button" className="inbox-end" onClick={end} data-track-private>
          <PhoneOff size={16} aria-hidden />{t(call.state === 'incoming' ? 'msgShell.inbox.decline' : 'msgShell.inbox.end')}
        </button>
      </div>
    </dialog>
  );
}

export function MessageCallProvider({ socket, connected, enabled, children }) {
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
    call.peer?.close();
    call.local?.getTracks().forEach((track) => track.stop());
    if (notify && call.id && socket.connected) socket.emit('call:end', call.id);
    setDisplay(null);
    if (error) toast.error(t('msgShell.inbox.unavailable'));
  };
  const invite = (request) => {
    if (active.current) return;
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
      if (active.current) return socket.emit('call:end', request.id);
      active.current = { ...request, state: 'incoming' };
      setDisplay({ ...active.current });
    };
    const signal = async ({ id, type, sdp }) => {
      const call = active.current;
      if (!call || call.id !== id || call.state === 'incoming') return;
      try {
        if (type === 'answer') {
          await call.peer.setRemoteDescription({ type, sdp });
          return;
        }
        update(call, { state: 'connecting' });
        const local = await navigator.mediaDevices.getUserMedia({ video: call.mode === 'video', audio: true });
        if (call !== active.current) {
          local.getTracks().forEach((track) => track.stop());
          return;
        }
        update(call, { local });
        const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
        call.peer = peer;
        call.timer = setTimeout(() => { if (active.current === call) finish(true, true); }, 30000);
        peer.ontrack = ({ streams }) => update(call, { remote: streams[0] });
        peer.onconnectionstatechange = () => {
          if (call !== active.current) return;
          if (peer.connectionState === 'connected') {
            clearTimeout(call.timer);
            update(call, { state: 'connected' });
          } else if (peer.connectionState === 'failed') finish(true, true);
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
    const disconnect = () => finish(false);
    socket.on('call:incoming', incoming);
    socket.on('call:signal', signal);
    socket.on('call:ended', ended);
    socket.on('disconnect', disconnect);
    socket.emit('call:ready', true);
    return () => {
      socket.off('call:incoming', incoming);
      socket.off('call:signal', signal);
      socket.off('call:ended', ended);
      socket.off('disconnect', disconnect);
      if (socket.connected) socket.emit('call:ready', false);
      finish(false);
    };
  }, [socket, ready]);

  return (
    <CallContext.Provider value={ready ? invite : null}>
      {children}
      {display && <CallDialog call={display} end={() => finish()} accept={() => {
        const call = active.current;
        if (call?.state !== 'incoming') return;
        update(call, { state: 'connecting' });
        socket.emit('call:signal', { id: call.id, type: 'accept' });
      }} />}
    </CallContext.Provider>
  );
}
