const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

// Runner Phase 1 (D-2318): runner mode + dispatch board fixture.
// Offer privacy (area only), presence truth, next stop/earnings/cash,
// manager board/roster/exceptions, decline undo, mobile + RTL no overflow.
// Phase 5 (D-2341..D-2344): advisory optimization section, fair offer
// rank/reasons, and honest ETA confidence/risk render with no auto-assign.
test('runner mode and dispatch board work on mobile and RTL', { timeout: 60000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const en = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json')));
  const ar = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/ar.json')));
  const bundle = await build({
    stdin: {
      resolveDir: root,
      loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { MemoryRouter, Routes, Route } from 'react-router-dom';
        import { createInstance } from 'i18next';
        import { I18nextProvider } from 'react-i18next';
        import RestaurantRunnerPage from './src/pages/food/RestaurantRunnerPage';
        const i = createInstance();
        await i.init({ lng: 'en', resources: {
          en: { translation: ${JSON.stringify(en)} },
          ar: { translation: ${JSON.stringify(ar)} },
        }});
        window.arabic = async () => {
          await i.changeLanguage('ar');
          document.documentElement.dir = 'rtl';
        };
        createRoot(document.getElementById('root')).render(
          <I18nextProvider i18n={i}>
            <MemoryRouter initialEntries={['/restaurants/runner/2']}>
              <Routes>
                <Route path="/restaurants/runner/:restaurantId" element={<RestaurantRunnerPage />} />
              </Routes>
            </MemoryRouter>
          </I18nextProvider>
        );`,
    },
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'runner-fixture',
      setup(p) {
        const mocks = {
          '../../api/axios': `
            window.calls = [];
            window.online = true;
            const task = {
              id: 11, order_reference: '#11', status: 'Assigned', status_key: 'assigned',
              store_name: 'Downtown', customer_name: 'Guest', delivery_address: '1 Main St, Springfield',
              delivery_area: 'Springfield, OH', cash_collection_required: true, cash_due_cents: 2000,
              delivery_fee_cents: 300, tip_cents: 400, currency_code: 'USD', item_count: 2,
              assigned_to: 'runner-1',
              eta_assessment: { confidence: 'high', risk: 'on_time' },
              allowed_actions: [{ action: 'mark_ready', to_status: 'Ready' }, { action: 'reassign' }, { action: 'unassign' }, { action: 'report_issue' }],
            };
            const offer = {
              id: 12, status: 'Ready', status_key: 'ready', store_name: 'Downtown',
              delivery_area: 'Springfield, OH', delivery_address: null, customer_name: null,
              cash_collection_required: false, cash_due_cents: 0, delivery_fee_cents: 300,
              tip_cents: 400, currency_code: 'USD', item_count: 1,
              fair_rank: 1, fair_reasons: ['ready_now', 'waiting_longest'],
              eta_assessment: { confidence: 'medium', risk: 'at_risk' },
              allowed_actions: [{ action: 'claim' }, { action: 'decline' }],
            };
            const context = () => ({
              restaurant: { id: 2, name: 'Phase1 Diner', currency_code: 'USD', timezone: 'America/New_York' },
              viewer: { user_id: 'manager-1', can_manage: true },
              presence: { online: window.online, explicit: true, gps_status: 'granted' },
              setup_blockers: window.online ? [] : ['offline'],
              lanes: { ready_pool: 1, assigned: 1, at_store: 0, picked_up: 0, en_route: 0, exception: 1, delivered_today: 3, cancelled: 0 },
              offers_available: window.online ? 1 : 0,
              earnings_today_cents: 700, delivered_today: 1, cash_owed_cents: 1500,
              open_settlements: 1, currency_code: 'USD', next_task: task,
            });
            const api = {
              get: async (url) => {
                if (url.endsWith('/runner/dashboard')) return { data: {
                  tasks: [task],
                  restaurant: { id: 2, name: 'Phase1 Diner', currency_code: 'USD', timezone: 'America/New_York' },
                  viewer: { user_id: 'manager-1', can_manage: true },
                }};
                if (url.endsWith('/runner/offers')) return { data: { offers: window.online ? [offer] : [] } };
                if (url.endsWith('/runner/context')) return { data: context() };
                if (url.endsWith('/runner/dispatch')) return { data: {
                  lanes: context().lanes,
                  tasks: [task],
                  roster: [
                    { user_id: 'runner-1', role: 'employee', display_name: 'Rita Runner', can_take_runner_work: true,
                      presence: { online: true, gps_status: 'granted' }, active_custody: 1, cash_outstanding_cents: 1500 },
                    { user_id: 'rep-1', role: 'representative', display_name: 'Rob Rep', can_take_runner_work: false,
                      presence: { online: false, gps_status: 'unknown' }, active_custody: 0, cash_outstanding_cents: 0 },
                    { user_id: 'indy-1', role: 'independent_runner', tier: 'independent', display_name: 'Indy Independent',
                      can_take_runner_work: true, independent_blockers: [], bond_currency: 'USD',
                      bond_free_cents: 48000, bond_reserved_cents: 2000,
                      presence: { online: true, gps_status: 'granted' }, active_custody: 1, cash_outstanding_cents: 2000 },
                  ],
                  optimization: {
                    enabled: true, mode: 'advisory', auto_assign: false,
                    manual_dispatch_available: true, ranked_task_ids: [12],
                    batch_suggestions: [{
                      task_ids: [12, 14], location_id: 1, store_name: 'Downtown',
                      delivery_area: 'Springfield, OH', currency_code: 'USD',
                      item_count: 3, cash_collection_required: true,
                      consent_required: true, auto_assign: false,
                      reasons: ['same_store', 'same_area', 'promised_window'],
                    }],
                    dispatch_suggestions: [{
                      task_id: 12, suggested_user_id: 'runner-1',
                      suggested_display_name: 'Rita Runner', active_custody_before: 1,
                      fair_rank: 1, auto_assign: false,
                      reasons: ['eligible', 'online', 'lowest_custody'],
                    }],
                  },
                  exceptions: [{ task_id: 13, issue_type: 'unsafe_location', severity: 'high',
                    note: 'Gate locked', owner_user_id: null, owner_name: null }],
                  viewer: { user_id: 'manager-1', can_manage: true },
                }};
                if (url.endsWith('/runner/settlements')) return { data: { settlements: [], viewer: { user_id: 'manager-1', can_manage: true } } };
                if (url.endsWith('/runner/independent/me')) return { data: { independent: null } };
                if (url.endsWith('/runner/independent/stores/2')) return { data: {
                  settings: { independent_offers_enabled: true, max_cash_cents: null, currency_code: 'USD' },
                  members: [{ user_id: 'indy-1', email: 'indy@example.invalid', store_status: 'active',
                    profile_status: 'active', vehicle_type: 'moto', vehicle_verified: true,
                    identity_verified: true, appeal_status: null, bond_currency: 'USD',
                    bond_available_cents: 50000, bond_reserved_cents: 2000, bond_free_cents: 48000,
                    live_reservations: 1, pending_slash_requests: 0 }],
                } };
                if (url.endsWith('/runner/independent/stores/2/bond')) return { data: {
                  reservations: [{ id: 5, task_id: 11, runner_user_id: 'indy-1', amount_cents: 2000,
                    slashed_cents: 0, currency_code: 'USD', status: 'reserved' }],
                  slash_requests: [],
                } };
                if (url.endsWith('/runner/independent/stores/2/reconciliation')) return { data: { reconciliation: {
                  totals: [{ currency_code: 'USD', earnings_cents: 700, paid_cents: 0,
                    pending_cents: 700, cash_owed_cents: 2000 }],
                  breaks: [], reconciled: true, truncated: false,
                } } };
                if (url.endsWith('/runner/independent/stores/2/fairness-audit')) return { data: { fairness: {
                  window_days: 30, decline_never_ranking_input: true,
                  summary: { assigned: 2, completed: 1, declines: 1, flags: 0 },
                  runners: [{ runner_user_id: 'indy-1', display_name: 'Indy Independent',
                    tier: 'independent', assigned: 2, declines: 1, avg_payout_cents: 700 }],
                  flags: [],
                } } };
                if (url.endsWith('/runner/offline/conflicts')) return { data: { conflicts: window.conflicts || [], viewer: { user_id: 'manager-1', can_manage: true } } };
                return { data: {} };
              },
              patch: async (url, body) => {
                window.calls.push({ method: 'patch', url, body });
                if (url.endsWith('/runner/presence')) {
                  if (typeof body.online === 'boolean') window.online = body.online;
                  return { data: { presence: { online: window.online, explicit: true, gps_status: body.gpsStatus || 'granted' },
                    setup_blockers: window.online ? [] : ['offline'] } };
                }
                return { data: {} };
              },
              post: async (url, body) => {
                window.calls.push({ method: 'post', url, body });
                if (url.endsWith('/runner/offline/devices')) {
                  return { data: { device: { device_id: body.deviceId, last_sequence: 0, last_event_hash: null, revoked: false } } };
                }
                if (url.endsWith('/runner/offline/sync')) {
                  return { data: {
                    results: body.events.map((e) => ({ event_id: e.event_id, result: 'applied', reason: null, applied_status: 'Ready' })),
                    device: { device_id: body.deviceId, last_sequence: body.events.length, last_event_hash: 'a'.repeat(64), revoked: false },
                  } };
                }
                if (url.includes('/offline/conflicts/')) {
                  window.conflicts = (window.conflicts || []).map((c) => ({ ...c, resolved: true, allowed_actions: [] }));
                  return { data: { resolved: true } };
                }
                return { data: {} };
              },
            };
            export default api;`,
          '../../api/food': `export const getFoodRestaurant = async () => ({ restaurant: { id: 2, name: 'Phase1 Diner', currency_code: 'USD' } });`,
          '../../hooks/useDisplayPoller': `
            import { useEffect, useRef } from 'react';
            export function useDisplayPoller(load) {
              const ref = useRef(load); ref.current = load;
              useEffect(() => { ref.current().catch(() => {}); }, []);
              return { offline: false, retryNow: () => ref.current().catch(() => {}) };
            }`,
          '../../components/PageShell': `
            import React from 'react';
            export default function PageShell({ children, hideNav, hideFooter }) {
              return <div data-hide-nav={String(Boolean(hideNav))} data-hide-footer={String(Boolean(hideFooter))}>
                {!hideNav && <nav>Consumer nav</nav>}{children}{!hideFooter && <footer>Marketing footer</footer>}
              </div>;
            }`,
          'react-hot-toast': `export default { success: () => {}, error: () => {} };`,
        };
        p.onResolve({ filter: /.*/ }, (a) => (mocks[a.path] ? { path: a.path, namespace: 'fixture' } : undefined));
        p.onLoad({ filter: /.*/, namespace: 'fixture' }, (a) => ({
          contents: mocks[a.path], loader: 'jsx', resolveDir: root,
        }));
      },
    }],
  });

  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (dialog) => dialog.accept(''));
    const css = fs.readFileSync(path.join(root, 'src/styles/FoodPages.css'), 'utf8');
    await page.route('http://localhost/**', (route) => (
      new URL(route.request().url()).pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text })
        : route.fulfill({
          contentType: 'text/html',
          body: `<style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script>`,
        })
    ));
    const tr = en.food.runner;
    await page.goto('http://localhost/');
    // Tenant identity contract: tenant name heading, workspace label
    // second, Powered by OxSteed footer, no consumer nav/footer.
    await page.getByRole('heading', { name: 'Phase1 Diner' }).waitFor();
    await page.getByText(tr.title, { exact: true }).first().waitFor();
    assert.equal(await page.getByText('Consumer nav').count(), 0);
    assert.equal(await page.getByText('Marketing footer').count(), 0);
    await page.getByText(en.tenantIdentity.poweredBy).waitFor();
    // Presence + home truth.
    await page.getByText(tr.visibleToDispatch, { exact: false }).waitFor();
    await page.getByText(tr.nextStop).waitFor();
    await page.getByText(tr.earningsToday).waitFor();
    await page.getByText(tr.cashOwed).waitFor();
    // Offer shows area only, never the full address.
    await page.getByText(new RegExp(tr.deliveryArea)).first().waitFor();
    assert.equal(await page.getByText(/1 Main St/).count(), 1); // assigned task only
    // Phase 5: fair rank/reasons + ETA truth on the offer, advisory
    // optimization on the board, and no auto-assign control anywhere.
    await page.getByText(new RegExp(tr.fairRank.replace('{{rank}}', '1'))).waitFor();
    await page.getByText(new RegExp(tr.fairReason_ready_now)).waitFor();
    await page.getByText(new RegExp(tr.etaConfidence)).first().waitFor();
    await page.getByText(tr.optimizationTitle).waitFor();
    await page.getByText(tr.optimizationAdvisory).waitFor();
    await page.getByText(tr.batchSuggestion).waitFor();
    await page.getByText(tr.batchConsent).waitFor();
    await page.getByText(tr.batchCash).waitFor();
    await page.getByText(new RegExp(tr.dispatchSuggestion)).waitFor();
    // Dispatch board: lanes, exception owner, roster; ineligible not assignable.
    await page.getByText(tr.dispatchBoard).waitFor();
    await page.getByText(/Gate locked/).waitFor();
    await page.locator('.fd-runner-roster-row strong', { hasText: 'Rita Runner' }).waitFor();
    const assignOptions = await page.getByLabel(tr.selectRunner).locator('option').allTextContents();
    assert.ok(assignOptions.some((o) => o.includes('Rita Runner')));
    assert.ok(!assignOptions.some((o) => o.includes('Rob Rep')));
    // Bond / payout / fairness remainder: independent roster row with
    // bond free cover, manager bond + reconciliation + fairness truth.
    await page.locator('.fd-runner-roster-row strong', { hasText: 'Indy Independent' }).waitFor();
    await page.getByText(tr.rosterIndependent, { exact: false }).first().waitFor();
    await page.getByText(tr.bondTitle).first().waitFor();
    await page.getByText(tr.reconTitle).waitFor();
    await page.getByText(tr.reconOk).waitFor();
    await page.getByText(tr.fairTitle).waitFor();
    await page.getByText(tr.fairNoFlags).waitFor();
    await page.getByRole('button', { name: tr.bondDeposit, exact: true }).waitFor();
    // Decline then undo.
    await page.getByRole('button', { name: tr.decline, exact: true }).click();
    await page.getByRole('button', { name: tr.undoDecline, exact: true }).waitFor();
    await page.getByRole('button', { name: tr.undoDecline, exact: true }).click();
    await page.waitForFunction(() => window.calls.some((c) => c.url.endsWith('/decline/undo')));
    // Phase 3 offline: panel + text-first, queue through network loss,
    // pending badge is honest, sync on reconnect applies and clears.
    await page.getByText(tr.offlineQueueTitle).waitFor();
    await page.getByRole('button', { name: tr.offlineTextFirst, exact: true }).click();
    assert.equal(await page.locator('.fd-runner-text-first').count(), 1);
    await page.getByRole('button', { name: tr.offlineTextFirst, exact: true }).click();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: tr.action_mark_ready, exact: true }).click();
    await page.getByText(new RegExp(tr.offlinePendingBadge)).waitFor();
    await page.getByText(tr.offlinePendingNote).waitFor();
    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => window.calls.some((c) => c.url.endsWith('/runner/offline/sync')));
    const syncCall = await page.evaluate(() => window.calls.find((c) => c.url.endsWith('/runner/offline/sync')));
    assert.equal(syncCall.body.events.length, 1);
    assert.equal(syncCall.body.events[0].action, 'status');
    assert.ok(syncCall.body.events[0].signature);
    assert.equal(syncCall.body.events[0].payload.expected_status, 'Assigned');
    await page.waitForFunction(
      (note) => !document.body.textContent.includes(note), tr.offlinePendingNote
    );

    // Go offline: setup truth names the blocker.
    await page.getByRole('button', { name: tr.goOffline, exact: true }).click();
    await page.getByText(tr.notVisibleToDispatch, { exact: false }).waitFor();
    // RTL + dark, no horizontal overflow on mobile.
    await page.evaluate(() => { document.documentElement.classList.add('dark'); });
    await page.evaluate(() => window.arabic());
    await page.getByText(ar.food.runner.dispatchBoard).waitFor();
    await page.getByText(ar.food.runner.optimizationTitle).waitFor();
    await page.getByText(ar.food.runner.bondTitle).first().waitFor();
    await page.getByText(ar.food.runner.fairTitle).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
