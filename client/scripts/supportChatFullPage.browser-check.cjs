// Item 12 browser check: panel expands into /support/chat with the same
// conversation and draft, escalate carries the transcript, back returns
// to the originating page with the draft restored in the panel.
// Chrome is not installed here; run with the Playwright headless shell
// (temporarily swap `channel: 'chrome'` for
// `executablePath: '<headless-shell>'` per AGENTS.md, then restore.)
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const LABELS = {
  askAi: 'Ask AI',
  openAssistant: 'Open AI assistant',
  assistantTitle: 'OxSteed AI Assistant',
  assistantStatus: 'AI assistant',
  openFullPage: 'Open full page',
  backFromFullPage: 'Back',
  escalateSpecialist: 'Escalate to a specialist',
  escalateSpecialistHint: 'Need a human decision?',
  minimizeChat: 'Minimize chat',
  closeChat: 'Close chat',
  messageInput: 'Message input',
  sendMessage: 'Send message',
  messageLog: 'Messages',
  contactHuman: 'Contact a human',
  contactHumanAria: 'Contact human support',
  handoffPrefillHeader: 'Support chat transcript',
  handoffPrefillPage: 'Page: {{page}}',
  handoffPrefillRecent: 'Recent messages:',
  transcriptYou: 'You',
  transcriptAssistant: 'OxSteed AI',
};

function stubPlugin(root) {
  const stubs = {
    'react-i18next': `export const useTranslation = () => ({
      t: (key, opts) => {
        const short = key.split('.').pop();
        let text = ${JSON.stringify(LABELS)}[short] || short;
        if (opts && typeof opts.page === 'string') text = text.replace('{{page}}', opts.page);
        return text;
      },
      i18n: { language: 'en' },
    });`,
    'api-axios': `export default {
      get: async () => ({ data: {} }),
      post: async (url, body) => { window.__apiCalls.push({ url, body }); return { data: { reply: 'Stub reply' } }; },
      delete: async () => ({ data: {} }),
    };`,
    'useCapabilities': `export const useCapabilities = () => ({ isAvailable: () => true, loading: false });`,
    'AuthContext': `export const useAuth = () => ({ user: null, loading: false });`,
    'SpeechToTextInput': `export default function SpeechToTextInput() { return null; }`,
    'CookieConsentContext': `import { createContext } from 'react';
      export const CookieConsentContext = createContext(null);`,
  };
  return {
    name: 'support-fullpage-stubs',
    setup(b) {
      b.onResolve({ filter: /^react-i18next$/ }, () => ({ path: 'react-i18next', namespace: 'stub' }));
      b.onResolve({ filter: /api\/axios$/ }, () => ({ path: 'api-axios', namespace: 'stub' }));
      b.onResolve({ filter: /hooks\/useCapabilities$/ }, () => ({ path: 'useCapabilities', namespace: 'stub' }));
      b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: 'AuthContext', namespace: 'stub' }));
      b.onResolve({ filter: /SpeechToTextInput$/ }, () => ({ path: 'SpeechToTextInput', namespace: 'stub' }));
      b.onResolve({ filter: /context\/CookieConsentContext$/ }, () => ({ path: 'CookieConsentContext', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: stubs[args.path], loader: 'jsx', resolveDir: root }));
    },
  };
}

test('support panel expands to the full page and back with continuity', { timeout: 60000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await build({
    stdin: {
      resolveDir: root,
      loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
        import SupportWidget from './src/components/SupportWidget';
        window.__apiCalls = [];
        function Escalation() {
          const location = useLocation();
          return <main><h1>Escalation</h1><pre data-testid="prefill">{location.state?.prefillMessage || ''}</pre></main>;
        }
        function App() {
          const location = useLocation();
          const onChatPage = location.pathname === '/support/chat';
          return <>
            <Routes>
              <Route path="/dashboard" element={<main><h1>Dashboard</h1></main>} />
              <Route path="/support/chat" element={<main><SupportWidget variant="page" /></main>} />
              <Route path="/support/escalation" element={<Escalation />} />
            </Routes>
            {!onChatPage && location.pathname !== '/support/escalation' && <SupportWidget />}
          </>;
        }
        createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);`,
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    format: 'esm',
    loader: { '.css': 'empty' },
    plugins: [stubPlugin(root)],
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(bundle.outputFiles[0].contents);
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end('<html><head><style>body{margin:0}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await page.goto(`${base}/dashboard`);
    // Seed a guest conversation, then reload so the panel reads it.
    await page.evaluate(() => {
      localStorage.setItem('oxsteed_chat_history:guest', JSON.stringify([
        { role: 'assistant', content: 'Hi, how can we help?', ts: new Date().toISOString() },
        { role: 'user', content: 'My Saturday booking is still pending', ts: new Date().toISOString() },
        { role: 'assistant', content: 'The helper has until tomorrow morning to confirm.', ts: new Date().toISOString() },
      ]));
    });
    await page.reload();
    await page.getByRole('button', { name: 'Open AI assistant' }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByText('My Saturday booking is still pending').waitFor();
    // Expand sits beside minimize and close.
    const expand = page.getByRole('button', { name: 'Open full page' });
    await expand.waitFor();
    await page.getByRole('button', { name: 'Minimize chat' }).waitFor();
    await page.getByRole('button', { name: 'Close chat' }).waitFor();
    await page.getByLabel('Message input').fill('Can I move it to Sunday?');
    await expand.click();
    await page.waitForURL('**/support/chat');
    // Same conversation, same draft, no modal, no floating panel.
    await page.getByText('My Saturday booking is still pending').waitFor();
    assert.equal(await page.getByLabel('Message input').inputValue(), 'Can I move it to Sunday?');
    // Panel unmount is a render after navigation; wait for it instead
    // of counting in the same frame (support overlap race).
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Open AI assistant' }).waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Minimize chat' }).waitFor({ state: 'detached' });
    // Escalate as a guest: the conversation is carried into the handoff.
    await page.getByRole('button', { name: 'Escalate to a specialist' }).first().click();
    await page.waitForURL('**/support/escalation');
    const prefill = await page.getByTestId('prefill').textContent();
    assert.match(prefill, /My Saturday booking is still pending/);
    // Back to the chat page, then the back control returns to the dashboard.
    await page.goBack();
    await page.waitForURL('**/support/chat');
    await page.getByText('My Saturday booking is still pending').waitFor();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
    // Reopening the panel shows the same history and the carried draft.
    await page.getByRole('button', { name: 'Open AI assistant' }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByText('My Saturday booking is still pending').waitFor();
    assert.equal(await page.getByLabel('Message input').inputValue(), 'Can I move it to Sunday?');
    // Escalate from the panel strip too.
    await page.getByRole('button', { name: 'Escalate to a specialist' }).click();
    await page.waitForURL('**/support/escalation');
    assert.match(await page.getByTestId('prefill').textContent(), /My Saturday booking is still pending/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
