import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import MessageSettingsPanel from '../src/components/messaging/MessageSettingsPanel';
import { useMessageDisplayPrefs } from '../src/components/messaging/useMessageDisplayPrefs';

const initial = {
  regular: { prefs: { mode: 'incoming', targetLanguage: 'en', translateAll: false }, notification: { level: 'mentions', email_digest: true }, muted: false },
  guest: { prefs: { mode: 'all', targetLanguage: 'ar', translateAll: true }, notification: { level: 'all', email_digest: false }, muted: true },
};
window.fixture = {
  rows: structuredClone(initial), display: { largerText: false, highContrastBubbles: true, reducedMotion: false },
  dnd: { enabled: false, start_time: '22:00', end_time: '08:00', timezone: 'UTC', auto_reply_enabled: false, auto_reply_text: '' },
  away: { away: false, message: '' }, calls: [], fail: '', hold: false, release: null, callbacks: [],
};
function getChat(path) { return path.includes('guest-inquiries') ? 'guest' : 'regular'; }
window.api = {
  async get(path) {
    fixture.calls.push({ method: 'get', path });
    if (fixture.fail === path) throw Error('synthetic unavailable');
    if (path.endsWith('/display-prefs')) return { data: { prefs: { ...fixture.display } } };
    if (path.endsWith('/dnd')) return { data: { ...fixture.dnd } };
    if (path.endsWith('/away')) return { data: { ...fixture.away } };
    const row = fixture.rows[getChat(path)];
    return { data: path.endsWith('/translate-prefs') ? { prefs: { ...row.prefs } } : { ...row.notification } };
  },
  async put(path, body) { return write('put', path, body); },
  async patch(path, body) { return write('patch', path, body); },
};
async function write(method, path, body) {
  fixture.calls.push({ method, path, body });
  if (fixture.hold) await new Promise(resolve => { fixture.release = resolve; });
  if (fixture.fail === path) throw Error('synthetic rejected');
  if (path.endsWith('/display-prefs')) {
    Object.assign(fixture.display, body);
    return { data: { prefs: { ...fixture.display } } };
  }
  if (path.endsWith('/dnd') || path.endsWith('/away')) {
    const fields = fixture[path.split('/').at(-1)]; Object.assign(fields, body);
    return { data: { ...fields } };
  }
  const row = fixture.rows[getChat(path)];
  if (path.endsWith('/translate-prefs')) {
    Object.assign(row.prefs, body);
    if (body.mode) row.prefs.translateAll = body.mode === 'all';
    return { data: { prefs: { ...row.prefs } } };
  }
  Object.assign(row.notification, body);
  return { data: { ...row.notification } };
}

function Fixture() {
  const [kind, setKind] = useState('regular');
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const { prefs, savePrefs, loading, loadError, retry } = useMessageDisplayPrefs();
  window.switchChat = (next) => { setKind(next); setMuted(Boolean(fixture.rows[next]?.muted)); };
  return <>
    <button id="opener" onClick={() => setOpen(true)}>Open settings</button>
    <button id="background">background</button>
    <MessageSettingsPanel open={open} onClose={() => setOpen(false)}
      conversationId={kind === 'inbox' ? null : kind + '-fixture'} conversationKind={kind} showInboxNotifications={kind === 'inbox'}
      conversationName={kind === 'guest' ? 'Home Check' : 'Jean Philippe'}
      isOnline isMuted={muted} onMuteChange={async (next) => {
        if (fixture.fail === 'mute') throw Error('synthetic rejected');
        fixture.rows[kind].muted = next; setMuted(next); return next;
      }}
      displayPrefs={prefs} displayPrefsLoading={loading} displayPrefsError={loadError}
      onDisplayPrefsChange={savePrefs} onRetryDisplayPrefs={retry}
      onTranslatePrefsChange={(next) => fixture.callbacks.push({ kind, next })} />
  </>;
}
i18n.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: {} } }, interpolation: { escapeValue: false } }).then(() => createRoot(document.getElementById('root')).render(<Fixture />));
