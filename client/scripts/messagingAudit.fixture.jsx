// In-memory transports only. Every page runs the actual workspace, hooks and composer.
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, useNavigate } from 'react-router-dom';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../src/locales/en.json';
import ar from '../src/locales/ar.json';
import { buildQuoteMarker } from '../src/components/helperProfile/chat/messengerQuotes';
import routes from 'mounted-message-routes';

const helper = location.pathname.startsWith('/helper/');
window.user = { id: helper ? 'provider' : 'customer' };
const first = { id: 'one', customer_id: 'customer', helper_id: 'provider',
  other_user_id: helper ? 'customer' : 'provider', other_user_name: helper ? 'Jamie' : 'Morgan',
  status: 'active', last_message_at: '2026-01-01', last_message_preview: 'Hello' };
const conversations = [first, { ...first, id: 'two', other_user_id: 'third', other_user_name: 'Sky' }];
const messages = [];
const quote = { kind: 'helper', id: 'fixture', title: 'Test estimate', total_cents: 1200, currency:'USD',currency_code:'USD',status: 'sent' };
window.shares = [];
window.payments = [];
window.api = {
  async get(url) {
    let data = {};
    if (url === '/chat/payments/credit-hint') data = { partnerEligible: true, canPay: !!window.eligible };
    if (url === '/messages/conversations') data = { conversations };
    if (url.endsWith('/meta')) data = conversations.find(c => url.includes('/' + c.id + '/'));
    if (url === '/messages/conversations/one') data = [...messages];
    if (url.includes('guest-inquiries/')) data = url.endsWith('/messages') ? [] : { other_user_name: 'Guest' };
    if (url === '/chat/quotes/list') data = { quotes: [],newQuoteCurrency:'USD' };
    if (url === '/chat/quotes/helper/fixture') data = quote;
    return { data };
  },
  async post(url, body) {
    if (url === '/chat/payments/oxsteed-credit') {
      payments.push(body.idempotencyKey);
      return { data: {} }; // ambiguous response must never produce success
    }
    if (url === '/chat/quotes/share') {
      shares.push(body);
      await new Promise(resolve => setTimeout(resolve, 80));
      if (window.failShare) return { data: {} };
      const content = buildQuoteMarker({ ...quote, totalCents: 1200 });
      const message = { id: 'shared', content, sender_id: user.id, created_at: new Date().toISOString() };
      messages.push(message);
      return { data: { message, quote, content } };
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
Object.defineProperty(navigator, 'mediaDevices', { value: {
  async getUserMedia({ video }) {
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
