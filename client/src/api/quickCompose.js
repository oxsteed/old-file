import api from './axios';
import { deriveQuickFields } from '../shared/quickFields';

let configPromise = null;

// Voice / AI / vision availability. Voice stays off until a self-hosted
// transcriber exists (F-04); a failed read means "everything off".
export function getQuickComposeConfig() {
  if (!configPromise) {
    configPromise = api.get('/quick-compose/config', { timeout: 6000 })
      .then((res) => ({ voice: false, ai: false, vision: false, ...(res.data || {}) }))
      .catch(() => ({ voice: false, ai: false, vision: false }));
  }
  return configPromise;
}

// Server suggestion (keywords, plus the self-hosted model for signed-in
// users) with an instant local keyword fallback so typing never blocks.
export async function suggestQuickFields(domain, text, options = {}) {
  try {
    const { data } = await api.post('/quick-compose/suggest', { domain, text, options }, { timeout: 16000 });
    if (data?.fields) return { fields: data.fields, source: data.source || 'keywords' };
  } catch {
    /* fall through to the local keyword map */
  }
  return { fields: deriveQuickFields(domain, text, options), source: 'local' };
}

export async function parseMenuQuick({ text, photo }) {
  if (photo) {
    const fd = new FormData();
    fd.append('photo', photo);
    const { data } = await api.post('/quick-compose/menu/parse', fd, { timeout: 120000 });
    return data;
  }
  const { data } = await api.post('/quick-compose/menu/parse', { text }, { timeout: 20000 });
  return data;
}

export async function parseReceiptQuick({ text, photo }) {
  if (photo) {
    const fd = new FormData();
    fd.append('photo', photo);
    const { data } = await api.post('/quick-compose/receipt/parse', fd, { timeout: 120000 });
    return data;
  }
  const { data } = await api.post('/quick-compose/receipt/parse', { text }, { timeout: 20000 });
  return data;
}

// Mic → OxSteed's own transcriber. Only called when config.voice is true.
export async function transcribeQuickAudio(blob, language) {
  const fd = new FormData();
  fd.append('audio', blob, 'voice.webm');
  fd.append('language', ['en', 'es', 'fr', 'ht', 'ar'].includes(language) ? language : 'en');
  const { data } = await api.post('/chat/transcribe', fd, { timeout: 60000 });
  return String(data?.transcript || '');
}
