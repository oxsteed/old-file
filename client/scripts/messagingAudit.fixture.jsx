// In-memory transports only. Every page runs the actual workspace, hooks and composer.
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, useNavigate } from 'react-router-dom';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../src/locales/en.json';
import ar from '../src/locales/ar.json';
import fr from '../src/locales/fr.json';
import { buildQuoteMarker } from '../src/components/helperProfile/chat/messengerQuotes';
import routes from 'mounted-message-routes';

const helper = location.pathname.startsWith('/helper/') || location.pathname.startsWith('/business/') || new URLSearchParams(location.search).has('lead');
window.user = { id: helper ? 'provider' : 'customer' };
const first = { id: 'one', customer_id: 'customer', helper_id: 'provider',
  other_user_id: helper ? 'customer' : 'provider', other_user_name: helper ? 'Jamie' : 'Morgan',
  status: 'active', last_message_at: '2026-01-01', last_message_preview: 'Hello' };
const conversations = [first, { ...first, id: 'two', other_user_id: 'third', other_user_name: 'Sky' }];
const messages = [];
const reactionRows = new Map();
const forViewer = rows => rows.map(row => ({ ...row, user_reacted: row.users.some(u => u.user_id === user.id) }));
const quote = { kind: 'helper', id: 'fixture', title: 'Test estimate', total_cents: 1200, currency:'USD',currency_code:'USD',status: 'sent' };
window.shares = [];
window.payments = [];
const merchant = {
  id: 'counter', business_id: 41, conversation_type: 'customer', customer_name: 'Jamie',
  customer_id: 'customer', subject: 'Pickup inquiry', legacy_conversation_id: 'one',
  status: 'active', unread_count: 2, last_message: 'Pickup time', last_message_at: '2026-01-04',
};
const staff = { ...merchant, id: 'staff', conversation_type: 'team', subject: 'Staff huddle',
  customer_id: null, customer_name: null, legacy_conversation_id: null, unread_count: 0 };
window.merchant = {
  reads: [], offsets: [], regularRequests: [], guestRequests: [], canReply: !location.search.includes('viewer'), posts: [],
  rail: { state: 'single', order: { id: 'order1', status: 'preparing', paymentStatus: 'paid',
    queueNumber: 7, fulfillmentType: 'pickup', pickupCodeState: 'pending', totalCents: 2599, currencyCode: 'HTG',
    items: [{ name: 'Fixture plate', quantity: 2, lineTotalCents: 2599 }] } },
};
window.teamActionsFixture=location.search.includes('teamActions')?{
 rows:[{id:'team-own',sender_id:user.id,sender_name:'Fixture teammate',sender_type:'team_member',message_type:'text',content:'Own team message',created_at:'2026-01-01T00:00:00Z',teamActionAllowed:true,teamReportAllowed:true,reactions:[]},
 {id:'team-other',sender_id:'another-staff',sender_name:'Other teammate',sender_type:'team_member',message_type:'text',content:'Other team message',created_at:'2026-01-01T00:00:01Z',teamActionAllowed:true,teamReportAllowed:true,reactions:[]}],writes:[]}:null;
window.deliveryInboxReads=[];
window.deliveryInboxData=location.search.includes('delivery-chat-only')||location.search.includes('delivery-chat')
 ? {enabled:true,hasMore:false,assignments:[{jobId:'21',reservationId:'42',reference:'DLV-FIXTURE',status:'assigned',role:helper?'driver':'customer'}]}
 : {enabled:false,assignments:[],hasMore:false};
window.api = {
  async get(url, { params = {} } = {}) {
    if(url==='/delivery/assignment-chats'){
      window.deliveryInboxReads.push(params.side);return {data:window.deliveryInboxData};
    }
    const shop = window.merchant;
    const permissions = { canReply: shop.canReply, all: false, canAssign: false };
    if (url === '/businesses/41/messages') {
      shop.offsets.push(params.offset);
      shop.regularRequests.push(params);
      const list = location.search.includes('pages') ? [merchant, ...Array.from({ length: 99 }, (_, i) =>
        ({ ...staff, id: 'row' + i, subject: 'Fixture ' + i })), staff] : [merchant, staff];
      return { data: { permissions, conversations: list.slice(params.offset, params.offset + params.limit), total: list.length } };
    }
    if (url === '/messages/guest-inquiries') {
      const list = location.search.includes('guestPages') && String(params.business_id) === '41'
        ? Array.from({length: 51}, (_, i) => ({
            id: 'guest-inquiry-' + i, is_guest_inquiry: true, business_id: 41,
            helper_id: user.id, status: 'active', other_user_name: 'Guest fixture ' + i,
            last_message_at: '2026-01-03', last_message: 'Guest inquiry', unread_count: 0,
          })) : [];
      shop.guestRequests.push(params);
      return {data: list.slice(params.offset || 0, (params.offset || 0) + (params.limit || 100))};
    }
    if (url.startsWith('/businesses/41/messages/')) {
      shop.reads.push(params);
      const team = url.endsWith('/staff');
      return { data: { ...(team ? staff : merchant), permissions, order_rail: team ? null : shop.rail, teamMessageActions:team&&shop.canReply&&Boolean(window.teamActionsFixture), messages:team&&window.teamActionsFixture?window.teamActionsFixture.rows:[...messages] } };
    }
    let data = {};
    if (url === '/chat/payments/credit-hint') data = { partnerEligible: true, canPay: !!window.eligible };
    if (url === '/messages/conversations') data = { conversations:location.search.includes('delivery-chat-only')?[]:conversations };
    if (url.endsWith('/meta')) data = conversations.find(c => url.includes('/' + c.id + '/'));
    if (url === '/messages/conversations/one') data = messages.map(m => ({...m, ...(window.enableReactionFixture ? {reactions:forViewer(reactionRows.get(m.id)||[])} : {})}));
    if (url.includes('guest-inquiries/')) data = url.endsWith('/messages') ? [] : { other_user_name: 'Guest' };
    if (url === '/chat/quotes/list') data = { quotes: [],newQuoteCurrency:'USD' };
    if (url === '/chat/quotes/helper/fixture') data = quote;
    return { data };
  },
  async post(url, body, options = {}) {
    if(window.teamActionsFixture&&url.startsWith('/businesses/41/messages/staff/messages/')){
      teamActionsFixture.writes.push({url,body});
      if(url.endsWith('/report'))return {data:{success:true,reportId:'fixture-report'}};
      const row=teamActionsFixture.rows.find(m=>m.id===url.split('/').at(-2));row.reactions=[{reaction:body.reaction,count:1,user_reacted:true}];return {data:{allReactions:row.reactions}};
    }
    if (window.enableReactionFixture && url.endsWith('/reactions')) {
      const id=url.split('/').at(-2);
      const byReaction=new Map((reactionRows.get(id)||[]).map(r=>[r.reaction,r.users]));
      const users=byReaction.get(body.reaction)||[];
      if(!users.some(u=>u.user_id===user.id))users.push({user_id:user.id,name:helper?'Provider':'Customer'});
      byReaction.set(body.reaction,users);
      const all=[...byReaction].map(([reaction,users])=>({reaction,users,count:users.length}));
      reactionRows.set(id,all);
      await relay('message:reaction',{conversationId:'one',messageId:id,allReactions:all});
      return {data:{allReactions:forViewer(all)}};
    }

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
    if (url === '/businesses/41/messages/counter/attachments') {
      return { data: { key: 'chat-attachments/c-one/b-41/c-counter/' + 'a'.repeat(32) + '.pdf',
        url: 'https://fixture.invalid/receipt', name: 'fixture.pdf', mimeType: 'application/pdf', size: 10 } };
    }
    if (url.startsWith('/businesses/41/messages/')) {
      window.merchant.posts.push({ url, body });
      const message = { id: 'shop-post', content: body.content, sender_id: user.id, created_at: new Date().toISOString() };
      messages.push(message);
      return { data: message };
    }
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
  async delete(url,{data}={}) {
    const id=url.split('/').at(-2);
    const all=(reactionRows.get(id)||[]).map(r=>({...r,users:r.reaction===data.reaction?r.users.filter(u=>u.user_id!==user.id):r.users})).map(r=>({...r,count:r.users.length})).filter(r=>r.count);
    reactionRows.set(id,all);
    await relay('message:reaction_removed',{conversationId:'one',messageId:id,allReactions:all});
    return {data:{allReactions:forViewer(all)}};
  },
  async patch() { return { data: {} }; },
  async put(url,body) {
    if(window.teamActionsFixture&&url==='/businesses/41/messages/staff/messages/team-own'){
      teamActionsFixture.writes.push({url,body});const row=teamActionsFixture.rows[0];Object.assign(row,{content:body.content,edited_at:'2026-01-01T00:00:03Z'});return {data:row};
    }
    return { data: {} };
  },
};
const listeners = new Map();
window.receive = (event, data) => {
  if (window.enableReactionFixture && data.conversationId==='one') {
    if (event==='message:new' && !messages.some(m=>m.id===data.message.id)) messages.push(data.message);
    if (event==='message:reaction' || event==='message:reaction_removed') reactionRows.set(data.messageId,data.allReactions);
  }
  listeners.get(event)?.forEach(fn => fn(data));
};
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
    setTimeout(() => {
      this.ondataavailable?.({ data: new Blob(['synthetic audio'], { type: 'audio/webm' }) });
      this.onstop?.();
    }, 20);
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
i18n.use(initReactI18next).init({ resources: { en: { translation: en }, ar: { translation: ar }, fr: { translation: fr } },
  lng: document.documentElement.lang, fallbackLng: 'en', interpolation: { escapeValue: false } })
  .then(() => createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><BrowserRouter><App /></BrowserRouter></QueryClientProvider>));
