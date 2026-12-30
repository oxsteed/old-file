// In-memory transports only. Every page runs the actual workspace, hooks and composer.
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, useNavigate } from 'react-router-dom';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../src/locales/en.json';
import ar from '../src/locales/ar.json';
import routes from 'mounted-message-routes';

const helper = location.pathname.startsWith('/helper/') || location.pathname.startsWith('/business/');
window.user = { id: helper ? 'provider' : 'customer' };
const first = { id: 'one', customer_id: 'customer', helper_id: 'provider',
  other_user_id: helper ? 'customer' : 'provider', other_user_name: helper ? 'Jamie' : 'Morgan',
  status: 'active', last_message_at: '2026-01-01', last_message_preview: 'Hello' };
const conversations = [first, { ...first, id: 'two', other_user_id: 'third', other_user_name: 'Sky' }];
const messages = [];
window.api = {
  async get(url, { params = {} } = {}) {
    let data = {};
    if (url === '/chat/payments/credit-hint') data = { partnerEligible: true, canPay: !!window.eligible };
    if (url === '/messages/conversations') data = { conversations };
    if (url.endsWith('/meta')) data = conversations.find(c => url.includes('/' + c.id + '/'));
    if (url === '/messages/conversations/one') data = [...messages];
    if (url.includes('guest-inquiries/')) data = url.endsWith('/messages') ? [] : { other_user_name: 'Guest' };
    if (url === '/chat/quotes/list') data = { quotes: [],newQuoteCurrency:'USD' };
    return { data };
  },
  async post(url, body, options = {}) {
    if (/^\/messages\/(conversations|guest-inquiries)\/[^/]+\/attachments$/.test(url)) {
      const file = body.get('file');
      voiceMedia.uploadCalls.push({ url, name: file.name, size: file.size, mimeType: file.type });
      options.signal?.addEventListener('abort', () => { voiceMedia.uploadAborted = true; }, { once: true });
      if (voiceMedia.deferUpload) await new Promise(resolve => { voiceMedia.releaseUpload = resolve; });
      if (voiceMedia.failedUpload) throw Error('synthetic upload failure');
      if (voiceMedia.missingUpload) return { data: {} };
      return { data: { url: 'https://fixture.invalid/voice-note', key: 'chat-attachments/fixture/' + file.name,
        name: file.name, mimeType: file.type, size: file.size } };
    }
    if (url === '/messages/conversations/one') {
      const message = { id: 'posted', sender_id: user.id, content: body.content,
        client_message_id: body.clientMessageId, created_at: new Date().toISOString() };
      messages.push(message);
      await relay('message:new', { conversationId: 'one', message });
      return { data: message };
    }
    return { data: {} };
  },
  async patch() { return { data: {} }; },
  async put() { return { data: {} }; },
};
const listeners = new Map();
window.receive = (event, data) => listeners.get(event)?.forEach(fn => fn(data));
window.socket = {
  connected: true,
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return this;
  },
  off(event, fn) { listeners.get(event)?.delete(fn); return this; },
  timeout() { return this; },
  emit(event, data, ack) {
    if (event === 'call:invite') {
      ack(null, window.busy ? null : 'fixture');
      if (!window.busy) relay('call:incoming', { ...data, name: 'Morgan', id: 'fixture' });
    }
    if (event === 'call:signal') relay(event, data);
    if (event === 'call:end') relay('call:ended', { id: data });
    return this;
  },
};
window.tracks = [];
window.voiceMedia = { recorders: [], uploadCalls: [], failedUpload: false };
window.MediaRecorder = class {
  static isTypeSupported(type) { return (voiceMedia.supportedTypes || ['audio/webm;codecs=opus', 'audio/webm', 'video/webm']).includes(type); }
  constructor(stream, options) {
    this.stream = stream;
    this.mimeType = options?.mimeType || 'audio/webm';
    this.state = 'inactive';
    voiceMedia.recorders.push(this);
  }
  start() {
    if (voiceMedia.failStart) throw Error('synthetic recording start failure');
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    const finish = () => {
      this.ondataavailable?.({ data: new Blob(['synthetic audio'], { type: 'audio/webm' }) });
      this.onstop?.();
    };
    if (voiceMedia.deferRecorderStop) voiceMedia.releaseRecorderStop = finish;
    else setTimeout(finish, 20);
  }
};
Object.defineProperty(navigator, 'mediaDevices', { value: {
  async getUserMedia({ video }) {
    voiceMedia.permissionRequests = (voiceMedia.permissionRequests || 0) + 1;
    if (voiceMedia.deferMic) await new Promise(resolve => { voiceMedia.releaseMic = resolve; });
    if (window.denied) throw Error('denied');
    const list = (video ? ['audio', 'video'] : ['audio']).map(kind => {
      const track = Object.assign(new EventTarget(), { kind, enabled: true, stop() { this.stopped = true; } });
      tracks.push(track);
      return track;
    });
    const stream = new MediaStream();
    return Object.assign(stream, { getTracks: () => list, getAudioTracks: () => list.slice(0, 1), getVideoTracks: () => list.slice(1) });
  },
} });
window.RTCPeerConnection = class {
  iceGatheringState = 'complete';
  constructor() { window.peer = this; }
  addTrack() {}
  close() { this.closed = true; }
  setLocalDescription(value) { this.localDescription = value; }
  setRemoteDescription(value) { if (value.type === 'answer') this.connect(); }
  connect() {
    this.ontrack({ streams: [new MediaStream()] });
    this.connectionState = 'connected';
    this.onconnectionstatechange();
  }
  createOffer() { return { type: 'offer', sdp: 'v=0' }; }
  createAnswer() { this.connect(); return { type: 'answer', sdp: 'v=0' }; }
};
function App() {
  window.go = useNavigate();
  return <Routes>{routes.map(([path, Page]) => <Route key={path} path={path} element={<Page />} />)}</Routes>;
}
i18n.use(initReactI18next).init({ resources: { en: { translation: en }, ar: { translation: ar } },
  lng: document.documentElement.lang, fallbackLng: 'en', interpolation: { escapeValue: false } })
  .then(() => createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><BrowserRouter><App /></BrowserRouter></QueryClientProvider>));
