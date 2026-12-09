import api from './axios';

// Newsletter subscribe. The server endpoint lands separately; this client
// codes against the agreed contract: POST /api/newsletter/subscribe with
// { email, locale, source } returns 200 { ok: true } on success and a 4xx
// { error } on failure. The caller reads err.response.data.error for the
// server's message and falls back to a localized generic error.
export const subscribeNewsletter = (email, { locale = 'en', source = 'footer' } = {}) =>
  api.post('/newsletter/subscribe', { email, locale, source }).then((response) => response.data);
