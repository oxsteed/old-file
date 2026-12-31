const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
let browser, files;
before(async () => {
  files = (await build({
    entryPoints: [path.join(__dirname, 'messageSettingsV2.fixture.jsx')], bundle: true, write: false, outdir: 'unused',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    mainFields: ['browser', 'main', 'module'], loader: { '.js': 'jsx' }, logLevel: 'silent',
    plugins: [{ name: 'synthetic', setup(b) {
      b.onResolve({ filter: /\/axios(\.js)?$/ }, () => ({ path: 'axios', namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export default new Proxy({}, {get: (_, key) => window.api[key]})' }));
    } }],
  })).outputFiles;
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
});
after(() => browser?.close());
async function open(t) {
  const p = await browser.newPage({ viewport: { width: 375, height: 640 } });
  t.after(() => p.close());
  await p.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>');
  await p.addStyleTag({ content: files.find(f => f.path.endsWith('.css')).text });
  await p.addScriptTag({ content: files.find(f => f.path.endsWith('.js')).text });
  await p.locator('#opener').click();
  await p.locator('dialog:modal').waitFor();
  await p.getByRole('radio', { name: 'msgA11y.translateIncoming' }).waitFor();
  await p.waitForFunction(() => document.querySelector('input[value=incoming]')?.checked);
  return p;
}
test('regular/guest mode, notification patches, account display and failure recovery use confirmed state', async t => {
  const p = await open(t);
  const mode = value => p.locator(`input[value=${value}]`);
  const level = p.getByRole('combobox', { name: 'msgNotify.desktopAlerts' });
  const digest = p.getByRole('switch', { name: /msgNotify.emailDigestTitle/ });
  assert.equal(await level.inputValue(), 'mentions');
  assert.equal(await digest.isChecked(), true);
  await p.evaluate(() => { fixture.hold = true; });
  await mode('all').click();
  await p.waitForFunction(() => fixture.release);
  assert.equal(await mode('incoming').isChecked(), true);
  assert.equal(await mode('off').isDisabled(), true);
  await p.evaluate(() => { fixture.hold = false; fixture.release(); });
  await p.waitForFunction(() => document.querySelector('input[value=all]').checked);
  assert.deepEqual(await p.evaluate(() => fixture.rows.regular.prefs), { mode: 'all', targetLanguage: 'en', translateAll: true });
  await level.selectOption('none');
  await p.waitForFunction(() => fixture.rows.regular.notification.level === 'none');
  assert.equal(await digest.isChecked(), true);
  await p.getByRole('switch', { name: 'msgA11y.largerText' }).click();
  await p.waitForFunction(() => fixture.display.largerText);
  assert.equal(await p.getByRole('switch', { name: 'msgA11y.highContrast' }).isChecked(), true);
  await p.evaluate(() => { fixture.fail = '/messages/conversations/regular-fixture/translate-prefs'; });
  await mode('off').click();
  await p.getByText('msgA11y.translatePrefsFailed', { exact: true }).waitFor();
  assert.equal(await mode('all').isChecked(), true);
  assert.equal(await mode('off').isDisabled(), true);
  await p.evaluate(() => { fixture.fail = ''; });
  await p.getByRole('button', { name: 'common.retry' }).click();
  await p.waitForFunction(() => !document.querySelector('input[value=off]').disabled);
  await p.evaluate(() => { fixture.hold = true; fixture.release = null; });
  await mode('off').click();
  await p.waitForFunction(() => fixture.release);
  await p.evaluate(() => window.switchChat('guest'));
  await p.waitForFunction(() => document.querySelector('select[aria-label="msgA11y.translateTo"]').value === 'ar');
  await p.evaluate(() => { fixture.hold = false; fixture.release(); });
  await p.waitForFunction(() => fixture.rows.regular.prefs.mode === 'off');
  assert.equal(await mode('all').isChecked(), true);
  assert.equal(await level.inputValue(), 'all');
  assert.equal(await digest.isChecked(), false);
  assert.equal(await p.getByRole('switch', { name: 'msgA11y.largerText' }).isChecked(), true);
  assert.equal(await p.evaluate(() => fixture.callbacks.at(-1).kind), 'guest');
  await mode('incoming').click();
  await p.waitForFunction(() => fixture.rows.guest.prefs.mode === 'incoming');
  await digest.click();
  await p.waitForFunction(() => fixture.rows.guest.notification.email_digest);
  assert.deepEqual(await p.evaluate(() => fixture.calls.filter(c => c.method === 'patch').map(c => c.body)), [{ mode: 'incoming' }, { email_digest: true }]);
  const mute = p.getByRole('switch', { name: 'msgNotify.muteNotifications' });
  await p.evaluate(() => { fixture.fail = 'mute'; });
  await mute.click();
  await p.getByText('msgNotify.saveFailed', { exact: true }).waitFor();
  assert.equal(await mute.isChecked(), true);
  await p.evaluate(() => { fixture.fail = ''; });
  await mute.click();
  await p.waitForFunction(() => !fixture.rows.guest.muted);
  assert.equal(await mute.isChecked(), false);
  const motion = p.getByRole('switch', { name: 'msgA11y.reducedMotion' });
  await p.evaluate(() => { fixture.fail = '/messages/display-prefs'; });
  await motion.click();
  await p.getByRole('button', { name: 'common.retry' }).waitFor();
  assert.equal(await motion.isChecked(), false);
  assert.equal(await motion.isDisabled(), true);
  await p.evaluate(() => { fixture.fail = ''; fixture.display.highContrastBubbles = false; });
  await p.getByRole('button', { name: 'common.retry' }).click();
  await motion.click();
  await p.waitForFunction(() => fixture.display.reducedMotion);
  assert.equal(await p.getByRole('switch', { name: 'msgA11y.highContrast' }).isChecked(), false);
});
test('native modal traps background interaction and fits short viewport, restores focus on Escape', async t => {
  const p = await open(t);
  await p.setViewportSize({ width: 320, height: 350 });
  await p.getByRole('switch', { name: 'msgA11y.reducedMotion' }).scrollIntoViewIfNeeded();
  const rect = await p.locator('.msg-a11y-settings').evaluate(el => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom, width: el.scrollWidth, client: el.clientWidth }));
  assert.ok(rect.top >= 0 && rect.bottom <= 350 + 1 && rect.width <= rect.client, JSON.stringify(rect));
  for (let n = 0; n < 12; n++) {
    await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(() => document.querySelector('dialog').contains(document.activeElement)), true);
  }
  await p.keyboard.press('Escape');
  await p.locator('dialog').waitFor({ state: 'detached' });
  assert.equal(await p.evaluate(() => document.activeElement.id), 'opener');
});

test('inbox-only sound, DND and away remain separate from per-chat settings and failed saves do not persist', async t => {
  const p = await open(t);
  await p.evaluate(() => window.switchChat('inbox'));
  const dnd = p.getByRole('checkbox', { name: 'msgNotify.dndEnabled' });
  const away = p.getByRole('checkbox', { name: 'msgNotify.awayEnabled' });
  await dnd.waitFor();
  assert.equal(await p.getByRole('radio', { name: 'msgA11y.translateIncoming' }).count(), 0);
  await p.evaluate(() => { fixture.fail = '/messages/notify/dnd'; });
  await dnd.click();
  await p.getByRole('button', { name: 'common.retry' }).waitFor();
  assert.equal(await dnd.isChecked(), false);
  assert.equal(await dnd.isDisabled(), true);
  await p.evaluate(() => { fixture.fail = ''; });
  await p.getByRole('button', { name: 'common.retry' }).click();
  await dnd.click();
  await p.waitForFunction(() => fixture.dnd.enabled);
  await away.click();
  await p.waitForFunction(() => fixture.away.away);
  assert.equal(await p.getByRole('button', { name: /msgNotify.sound/ }).count(), 1);
  assert.equal(await p.evaluate(() => fixture.rows.regular.prefs.mode), 'incoming');
});
