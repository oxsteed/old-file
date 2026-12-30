// node --test scripts/messagingVoice.browser-check.cjs (installed Chrome, no API server)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
const src = path.resolve(__dirname, '../src');
const read = name => readFileSync(path.join(src, name), 'utf8');
let browser, js, css;
before(async () => {
  const routes = [...read('App.jsx').matchAll(/<Route path="(\/(?:helper\/)?messages[^"]*)"[^\n]*?<RouteErrorBoundary><(\w+) /g)];
  assert.equal(routes.length, 7);
  const modules = [...new Set(routes.map(m => m[2]))];
  const files = await build({
    entryPoints: [path.join(__dirname, 'messagingVoice.fixture.jsx')], bundle: true, write: false, outdir: 'unused',
    preserveSymlinks: true, minify: true, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    mainFields: ['browser', 'main', 'module'], loader: { '.js': 'jsx' }, logLevel: 'silent',
    plugins: [{ name: 'synthetic', setup(b) {
      b.onLoad({ filter: /locales\/(en|ar)\.json$/ }, args => {
        const all = JSON.parse(readFileSync(args.path, 'utf8'));
        const selected = Object.fromEntries(Object.entries(all).filter(([key]) =>
          /^(msg|messages|helperProfile|common|partsList)/.test(key)));
        return { loader: 'json', contents: JSON.stringify(selected) };
      });
      b.onResolve({ filter: /^(mounted-message-routes|.*\/(AuthContext|useSocket|axios|Navbar|Footer|PageMeta)(\.jsx?)?)$/ },
        args => ({ path: path.basename(args.path).split('.')[0], namespace: 'fixtures' }));
      b.onLoad({ filter: /.*/, namespace: 'fixtures' }, ({ path: id }) => ({
        loader: 'jsx', resolveDir: src, contents: ({
          'mounted-message-routes': modules.map(m => `import ${m} from './pages/${m}';`).join('\n')
            + "export default [" + routes.map(m => `['${m[1]}', ${m[2]}]`).join(',') + ']',
          AuthContext: 'export function useAuth(){ return {user: window.user, hasHelperAccess: window.user.id==="provider"} }',
          useSocket: 'export function subscribeSocketReconnect(fn){window.socket.on("reconnect", fn);return () => window.socket.off("reconnect", fn)} export function useSocket(){return {socket: window.socket, joinConversation() {}, leaveConversation() {}, connected:true}}',
          axios: 'export default new Proxy({}, {get: (_,key) => window.api[key]})',
          Navbar: 'export default () => <nav style={{flex:"0 0 56px"}}/>',
          Footer: 'export default () => <footer className="site-footer">Footer</footer>',
          PageMeta: 'export default () => null',
        })[id],
      }));
    } }],
  });
  js = files.outputFiles.find(f => f.path.endsWith('.js')).text;
  css = '*{box-sizing:border-box}body,h2,h3,p{margin:0}button,input{font:inherit}button{border:none}svg{max-width:20px;max-height:20px}'
    + read('index.css').replace(/^@.*$/gm, line => /^@(import|config)/.test(line) ? '' : line)
    + files.outputFiles.find(f => f.path.endsWith('.css')).text;
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
});
after(() => browser?.close());
async function open(t, route, width, height, rtl = false, pair = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  t.after(() => page.close());
  page.setDefaultTimeout(7000);
  page.on('pageerror', err => console.error(err.message.slice(0, 250)));
  const self = route.startsWith('/helper') ? 'helper' : 'customer';
  pair[self] = page;
  await page.exposeFunction('relay', (event, data) => {
    const other = pair[self === 'helper' ? 'customer' : 'helper'];
    if (other && !other.isClosed()) return other.evaluate(([e, d]) => window.receive(e, d), [event, data]);
  });
  await page.route('**/*', r => r.request().isNavigationRequest() && r.request().url() === 'https://fixture.invalid' + route
    ? r.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${rtl ? 'ar' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}" class="${rtl ? 'dark' : ''}"><meta name="viewport" content="width=device-width"><style>${css}</style><body><div id="root"></div></body></html>` })
    : r.abort());
  await page.goto('https://fixture.invalid' + route);
  await page.addScriptTag({ content: js });
  await page.locator('.messages-page').waitFor();
  return page;
}
async function visible(page, selector) {
  const result = await page.locator(selector).evaluate(el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const vv = window.visualViewport;
    return { left, right, top, bottom, reachable: top >= vv.offsetTop && bottom <= vv.height + vv.offsetTop
      && left >= 0 && right <= innerWidth && el.contains(document.elementFromPoint((left + right)/2, (top + bottom)/2)) };
  });
  assert.ok(result.reachable, selector + JSON.stringify(result));
}
test('voice recording cancel stops the microphone and ignores a delayed recorder stop', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await recorder.getByRole('button', { name: 'Cancel recording' }).click();
  await recorder.locator('.msg-voice-record-button').waitFor();
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders[0].state), 'inactive');
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
});


async function recordPreview(page) {
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  if (await recorder.locator('xpath=ancestor::*[contains(@class,"msg-mobile-sheet")]').count()) await page.waitForTimeout(1100);
  await recorder.getByRole('button', { name: 'Stop recording' }).click();
  const preview = page.locator('.msg-voice-recorder.preview:visible').first();
  await preview.getByRole('button', { name: 'Attach voice note' }).waitFor();
  return preview;
}

test('voice stop releases microphone immediately while delayed final data remains usable', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.evaluate(() => { voiceMedia.deferRecorderStop = true; });
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await recorder.getByRole('button', { name: 'Stop recording' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseRecorderStop === 'function');
  // A delayed hardware callback must not keep the mic live.
  assert.equal(await page.evaluate(() => tracks.every(t => t.stopped)), true);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
  await page.evaluate(() => voiceMedia.releaseRecorderStop());
  const preview = page.locator('.msg-voice-recorder.preview:visible').first();
  await preview.getByRole('button', { name: 'Attach voice note' }).waitFor();
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => voiceMedia.uploadCalls.length === 1);
});

test('voice missing stop callback times out safely and late data cannot replace a fresh recording', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.evaluate(() => { voiceMedia.deferRecorderStop = true; });
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await recorder.getByRole('button', { name: 'Stop recording' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseRecorderStop === 'function');
  assert.equal(await page.evaluate(() => tracks.every(t => t.stopped)), true);
  await recorder.getByRole('alert').filter({ hasText: 'Voice note: Failed' }).waitFor();
  await page.evaluate(() => voiceMedia.releaseRecorderStop());
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
  await page.evaluate(() => { voiceMedia.deferRecorderStop = false; });
  const preview = await recordPreview(page);
  await preview.getByRole('button', { name: 'Discard voice note' }).click();
  assert.equal(await page.evaluate(() => tracks.every(t => t.stopped)), true);
});

test('voice permission pending is single-flight and late permission after thread change releases mic', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.evaluate(() => { voiceMedia.deferMic = true; });
  const record = page.locator('.msg-voice-record-button:visible').first();
  await record.evaluate(button => { button.click(); button.click(); });
  await page.waitForFunction(() => typeof voiceMedia.releaseMic === 'function');
  assert.equal(await page.evaluate(() => voiceMedia.permissionRequests), 1);
  await page.getByRole('button', { name: 'Cancel recording' }).first().waitFor();
  await page.evaluate(() => go('/messages/two'));
  await page.locator('.messages-thread-name').filter({ hasText: 'Sky' }).first().waitFor();
  await page.evaluate(() => voiceMedia.releaseMic());
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders.length), 0);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
});

test('voice recorder start and runtime errors release tracks and allow a clean retry', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await page.evaluate(() => { voiceMedia.failStart = true; });
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.getByRole('alert').filter({ hasText: 'Voice note: Failed' }).waitFor();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
  await page.evaluate(() => { voiceMedia.failStart = false; });
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await page.evaluate(() => voiceMedia.recorders.at(-1).onerror?.());
  await recorder.getByRole('alert').filter({ hasText: 'Voice note: Failed' }).waitFor();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await page.evaluate(() => tracks.at(-1).dispatchEvent(new Event('ended')));
  await recorder.getByRole('alert').filter({ hasText: 'Voice note: Failed' }).waitFor();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
  const preview = await recordPreview(page);
  await preview.getByRole('button', { name: 'Discard voice note' }).click();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
});

test('registered voice attachment failure retains preview, double press does not duplicate, retry attaches once', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.failedUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).evaluate(button => { button.click(); button.click(); });
  await preview.getByRole('alert').filter({ hasText: 'Upload failed' }).waitFor();
  assert.equal(await page.evaluate(() => voiceMedia.uploadCalls.length), 1);
  await page.evaluate(() => { voiceMedia.failedUpload = false; voiceMedia.missingUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => voiceMedia.uploadCalls.length === 2);
  await preview.getByRole('alert').filter({ hasText: 'Upload failed' }).waitFor();
  await page.evaluate(() => { voiceMedia.missingUpload = false; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.waitFor({ state: 'detached' });
  await page.waitForFunction(() => voiceMedia.uploadCalls.length === 3);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
});

test('switching threads during voice upload aborts it and discards the scoped preview', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.deferUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseUpload === 'function');
  await page.evaluate(() => go('/messages/two'));
  await page.locator('.messages-thread-name').filter({ hasText: 'Sky' }).first().waitFor();
  await page.evaluate(() => voiceMedia.releaseUpload());
  await page.waitForFunction(() => voiceMedia.uploadAborted === true);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
  assert.equal(await page.getByText(/voice-note.*\.webm/).count(), 0);
});


test('mobile guest voice upload failure retains recording and confirmed retry stays in that inquiry', async t => {
  const id = '11111111-1111-4111-8111-111111111111';
  const page = await open(t, '/helper/messages/guest/' + id, 375, 640);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.failedUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.getByRole('alert').filter({ hasText: 'Upload failed' }).waitFor();
  assert.equal(await page.evaluate(() => voiceMedia.uploadCalls.length), 1);
  await page.evaluate(() => { voiceMedia.failedUpload = false; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.waitFor({ state: 'detached' });
  const calls = await page.evaluate(() => voiceMedia.uploadCalls);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.url === `/messages/guest-inquiries/${id}/attachments` && call.size > 0));
  await page.getByText(/voice-note.*\.webm/).first().waitFor();
});

test('switching guest inquiry while voice upload is pending cannot populate the next guest', async t => {
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  const page = await open(t, '/helper/messages/guest/' + first, 375, 640);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.deferUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseUpload === 'function');
  await page.evaluate(id => go('/helper/messages/guest/' + id), second);
  await page.waitForURL('**/' + second);
  await page.locator('.msg-voice-record-button:visible').first().waitFor();
  await page.evaluate(() => voiceMedia.releaseUpload());
  await page.waitForFunction(() => voiceMedia.uploadAborted === true);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
  assert.equal(await page.getByText(/voice-note.*\.webm/).count(), 0);
});


test('voice cancel while permission is pending stops a late granted microphone without starting recorder', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.evaluate(() => { voiceMedia.deferMic = true; });
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await page.waitForFunction(() => typeof voiceMedia.releaseMic === 'function');
  await recorder.getByRole('button', { name: 'Cancel recording' }).click();
  await page.evaluate(() => voiceMedia.releaseMic());
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders.length), 0);
  await recorder.locator('.msg-voice-record-button').waitFor();
});

test('320 px registered composer keeps voice preview and discard controls reachable', async t => {
  const page = await open(t, '/messages/one', 320, 568);
  const preview = await recordPreview(page);
  await visible(page, '.msg-voice-recorder.preview:visible button[aria-label="Attach voice note"]');
  await visible(page, '.msg-voice-recorder.preview:visible button[aria-label="Discard voice note"]');
  assert.equal(await page.locator('.msg-mobile-sheet textarea:visible').count(), 0);
  assert.equal(await page.locator('.msg-mobile-sheet button[type=submit]:visible').count(), 0);
  await page.evaluate(() => { voiceMedia.deferUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseUpload === 'function');
  await preview.getByRole('button', { name: 'Discard voice note' }).click();
  await page.evaluate(() => voiceMedia.releaseUpload());
  await page.waitForFunction(() => voiceMedia.uploadAborted === true);
  assert.equal(await page.getByText(/voice-note.*\.webm/).count(), 0);
  await page.locator('.msg-voice-record-button:visible').first().waitFor();
});


test('rotating from desktop to mobile never leaves the hidden voice recorder capturing', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const record = page.locator('.msg-voice-record-button:visible').first();
  await record.click();
  await page.locator('.msg-voice-dot:visible').waitFor();
  await page.setViewportSize({ width: 375, height: 640 });
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders[0].state), 'inactive');
  await page.locator('.msg-voice-record-button:visible').first().waitFor();
});


test('mobile voice recorder preserves the supported MP4 container on retryable attach', async t => {
  const page = await open(t, '/messages/one', 375, 640);
  await page.evaluate(() => { voiceMedia.supportedTypes = ['video/mp4']; });
  const preview = await recordPreview(page);
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.waitFor({ state: 'detached' });
  const [uploaded] = await page.evaluate(() => voiceMedia.uploadCalls);
  assert.equal(uploaded.mimeType, 'video/mp4');
  assert.match(uploaded.name, /\.mp4$/);
});
