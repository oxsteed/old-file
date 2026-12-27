// Browser-level coverage for the Phase 3 employee portal shell
// (Track A), the My tips / My pay panels (Track B), the
// Availability / Swaps panels (Track C), and Phase 0 honesty:
// narrow bootstrap header identity/role/store/time/sign-out, store
// picker, PIN/location only when required above the clock button,
// loading/error never showing a false clocked-out, ticking
// worked-so-far, break warn that never blocks clock-out, counts,
// availability saved state, period explanation, support entry, QR
// caption, tab keyboard pattern, Phase 4 execution home (tasks, ack, checklists, training, SOPs, handoff, safety).
//
// Member: the portal shows the restaurant's own brand (name, accent),
// the "Powered by OxSteed" footer exactly once, the five tabs, and the
// time clock mounted on the My shift tab. The My tips tab shows the
// employee's own tip summary, their pending cash-tip declaration, and
// the declare form (submitting posts a pending declaration); the My pay
// tab shows the period pay summary, the finalized pay stubs, and the
// stub detail from a finalized run. The Availability tab shows the
// weekly editor (adding hours and saving round-trips through the
// mocked replace/list calls); the Swaps tab shows the request form
// (my shift plus a staff target), the target inbox with accept, and
// the outgoing request list. Both pay tabs carry the "Employed by
// [restaurant]" line.
//
// Non-member: a restaurant the signed-in user is not a member of shows
// the not-a-member state and no clock. Membership comes from
// GET /food/my/restaurants, which only returns the caller's own
// restaurants, so the fixture stubs that call with a member list that
// does not contain the requested restaurant.
//
// The shell must mount without page errors in both cases.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const catalogs = Object.fromEntries(['en','ar'].map(language => {
  const legacy = JSON.parse(fs.readFileSync(path.join(root, `src/locales/${language}.json`)));
  return [language, { translation: Object.fromEntries(['food', 'common', 'restaurants', 'tenantIdentity', 'customerWorkspace'].map(key => [key, legacy[key]])) }];
}));

const fixtureApi = `export default {
  get: async (path, options) => {
    if (String(path).includes('/time-entries/mine')) {
      if (window.fixtureClockError) throw new Error('clock down');
      return { data: { entries: window.fixtureEntries, open_entry: window.fixtureOpenEntry } };
    }
    if (String(path).includes('/announcements')) return { data: { announcements: window.fixtureAnnouncements } };
    if (String(path).includes('/logbook')) return { data: { entries: window.fixtureLogbook } };
    if (String(path).includes('/shift/incidents')) return { data: { incidents: window.fixtureIncidents } };
    if (String(path).includes('/operations/stores')) return { data: { stores: [{ id: 71, name: 'Downtown', is_primary: true }], brandAccess: false } };
    if (String(path).includes('/crew/tasks')) {
      const status = options?.params?.status;
      return { data: { tasks: status ? window.fixtureTasks.filter((task) => task.status === status) : window.fixtureTasks } };
    }
    if (String(path).includes('/time-entry-corrections/mine')) return { data: window.fixtureCorrections };
    if (String(path).includes('/staff/shift-ledger/mine')) return { data: { events: window.fixtureLedgerEvents, next_before_id: null } };
    if (String(path).includes('/staff/shift-ledger-disputes')) return { data: { disputes: window.fixtureLedgerDisputes, viewer: { can_manage: false } } };
    if (String(path).includes('/staff/availability')) return { data: { windows: window.fixtureAvailability, saved_at: window.fixtureAvailabilitySavedAt || null } };
    if (String(path).includes('/staff/swap-targets')) return { data: { members: window.fixtureMembers } };
    if (String(path).includes('/staff/shift-swaps')) return { data: { requests: window.fixtureSwaps } };
    if (String(path).includes('/staff/shifts')) return { data: window.fixtureShifts };
    if (String(path).includes('/staff/time-off')) return { data: { requests: [] } };
    return { data: [] };
  },
  post: async (path, body) => {
    window.fixtureCalls.push({ method: 'post', path, body });
    if (String(path).includes('/logbook')) return { data: { entry: { id: 61, body: body.body, author_first_name: 'Sara', author_last_name: 'Server', created_at: new Date().toISOString() } } };
    if (String(path).includes('/shift/incidents')) return { data: { id: 71, category: 'safety', title: body.title, status: 'open', created_at: new Date().toISOString() } };
    return { data: { id: 9, status: 'pending' } };
  },
  patch: async (path, body) => {
    window.fixtureCalls.push({ method: 'patch', path, body });
    const task = window.fixtureTasks[0];
    return { data: { task: { ...task, status: body.status } } };
  },
  put: async (path, body) => {
    window.fixtureCalls.push({ method: 'put', path, body });
    if (String(path).includes('/staff/availability')) { window.fixtureAvailability = (body.windows || []).map(w => ({ ...w, start_time: w.start_time, end_time: w.end_time })); window.fixtureAvailabilitySavedAt = new Date().toISOString(); }
    return { data: { windows: window.fixtureAvailability, saved_at: window.fixtureAvailabilitySavedAt || null } };
  },
};`;

const fixtureFoodApi = `export const listMyFoodRestaurants = async () => window.fixtureRestaurants;
export const getEmployeePortalBootstrap = async () => {
  if (window.fixtureBootstrapError) { const e = new Error('nope'); e.response = { status: window.fixtureBootstrapError }; throw e; }
  return window.fixtureBootstrap;
};`;

const fixtureRestaurantsApi = `export const getMyTips = async () => window.fixtureTips;
export const getMyPay = async () => window.fixturePay;
export const listMyPayStubs = async () => window.fixtureStubs;
export const getMyPayStub = async () => window.fixtureStub;
export const listMyCashTips = async () => [];
export const declareMyCashTip = async (restaurantId, payload) => { window.fixtureCalls.push({ method: 'post', path: 'cash-declarations/mine', body: payload }); return { declaration: { id: 5, status: 'pending', amount_cents: payload.amountCents, business_date: payload.date }, replayed: false }; };
export const getMySchedule = async () => window.fixtureSchedule;
export const acknowledgeMyShift = async (restaurantId, shiftId) => { window.fixtureCalls.push({ method: 'post', path: 'schedule/mine/' + shiftId + '/acknowledge' }); return { shift_id: shiftId, acknowledgement_state: 'acknowledged', acknowledged_at: new Date().toISOString() }; };
export const confirmCashTipDeclaration = async () => null;
export const rejectCashTipDeclaration = async () => null;
export const listChecklists = async () => [{ id: 51, name: 'Opening checklist', checklist_type: 'opening', is_active: true, tasks: [{ id: 1, is_active: true }] }];
export const createChecklist = async () => null;
export const deleteChecklist = async () => null;
export const addChecklistTask = async () => null;
export const deleteChecklistTask = async () => null;
export const startChecklistRun = async () => null;
export const listChecklistRuns = async () => [];
export const getChecklistRun = async () => null;
export const listSops = async () => [{ id: 52, title: 'Handwashing SOP', category: 'food_safety', body: 'Wash for 20 seconds.' }];
export const createSop = async () => null;
export const updateSop = async () => null;
export const deleteSop = async () => null;
export const listInventoryItems = async () => [];
export const createInventoryItem = async () => null;
export const deleteInventoryItem = async () => null;
export const listStorageAreas = async () => [];
export const listTemperatureLogs = async () => [];
export const recordTemperatureLog = async () => null;
export const linkTemperatureCorrectiveAction = async () => null;
export const listCorrectiveActions = async () => [];
export const listTrainingModules = async () => [{ id: 53, title: 'Food safety basics' }];
export const createTrainingModule = async () => null;
export const updateTrainingModule = async () => null;
export const deleteTrainingModule = async () => null;
export const listRestaurantStaff = async () => [];
export const assignTrainingModule = async () => null;
export const listTrainingAssignments = async () => [{ id: 54, module_id: 53, module_title: 'Food safety basics', status: 'completed', passed: true, due_at: null, completion_expires_at: new Date(Date.now() + 86400000 * 30).toISOString() }];
export const startTrainingAssignment = async () => null;
export const listTrainingCompletions = async () => [];
export const listTrainingAutoAssignRules = async () => [];
export const createTrainingAutoAssignRule = async () => null;
export const deleteTrainingAutoAssignRule = async () => null;
export const listStaffDocumentPage = async () => ({ documents: [], total: 0 });
export const listSopAcknowledgementPage = async () => ({ acknowledgements: [], total: 0 });
export const uploadStaffDocument = async () => null;
export const downloadStaffDocument = async () => { throw Error('unexpected fixture download'); };
export const verifyStaffDocument = async () => null;
export const deleteStaffDocument = async () => null;
export const acknowledgeSop = async () => null;`;

const fixtureOfflineApi = `export const toggleRunItemOffline = async () => null;
export const completeChecklistRunOffline = async () => null;
export const adjustInventoryItemOffline = async () => null;
export const submitTrainingQuizOffline = async () => null;`;

const fixtureBusinessesApi = `export const listMembers = async () => window.fixtureMembers;`;

async function buildBundle(memberRestaurants, scenario = {}) {
  return build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {MemoryRouter, Routes, Route} from 'react-router-dom';
      import {createInstance} from 'i18next'; import {I18nextProvider} from 'react-i18next';
      import RestaurantEmployeePortalPage from './src/pages/food/RestaurantEmployeePortalPage.jsx';
      import {ThemeProvider} from './src/context/ThemeContext.jsx';
      const i18n=createInstance(); await i18n.init({lng:'en',fallbackLng:'en',resources:${JSON.stringify(catalogs)},interpolation:{escapeValue:false}});
      window.fixtureI18n=i18n;
      window.fixtureCalls=[];
      window.fixtureEntries=[];
      window.fixtureCorrections=[];
      window.fixtureLedgerEvents=[
        {id:3,event_type:'manager_edit',occurred_at:new Date(Date.now()-3600000).toISOString(),actor_role:'manager',actor_name:'Manny Manager',source:'manager',reason:null},
        {id:2,event_type:'clock_out',occurred_at:new Date(Date.now()-7200000).toISOString(),actor_role:'employee',source:'portal',reason:null},
        {id:1,event_type:'clock_in',occurred_at:new Date(Date.now()-18000000).toISOString(),actor_role:'employee',source:'offline_sync',reason:null},
      ];
      window.fixtureLedgerDisputes=[];
      window.fixtureAvailability=[];
      window.fixtureShifts=[{id:11,user_id:'emp-1',shift_date:new Date(Date.now()+86400000).toISOString().slice(0,10),start_time:'09:00:00',end_time:'17:00:00',role_label:'Server',status:'published'}];
      window.fixtureMembers=[{user_id:'emp-2',first_name:'Bob',last_name:'Target',status:'active',member_email:'bob@example.invalid'}];
      window.fixtureSwaps=[{id:21,business_id:42,shift_id:12,requester_user_id:'emp-2',target_user_id:'emp-1',status:'requested',note:null,shift_date:'2026-11-08',start_time:'09:00:00',end_time:'17:00:00',role_label:'Cook'}];
      window.fixtureRestaurants=${JSON.stringify(memberRestaurants)};
      window.fixtureScenario=${JSON.stringify(scenario)};
      window.fixtureOpenEntry=window.fixtureScenario.openEntry || null;
      window.fixtureClockError=Boolean(window.fixtureScenario.clockError);
      window.fixtureBootstrapError=window.fixtureScenario.bootstrapError || null;
      window.fixtureTasks=[{id:31,title:'Restock napkins',detail:'Front counter',status:'not_started',due_at:'2026-11-08T12:00:00Z'}];
      window.fixtureAnnouncements=[{id:41,title:'Holiday hours',body:'Closed Thanksgiving',created_at:'2026-11-01T12:00:00Z',acknowledged_by_me:false}];
      window.fixtureLogbook=[{id:60,body:'86 oat milk until delivery',author_first_name:'Manny',author_last_name:'Manager',created_at:new Date().toISOString()}];
      window.fixtureIncidents=[{id:70,category:'safety',title:'Loose floor tile',status:'open',created_at:new Date().toISOString()}];
      window.fixtureBootstrap=window.fixtureScenario.bootstrap || {
        restaurant:{id:7,business_id:42,display_name:'Test Bistro',logo_url:'',brand_accent_hex:'#0e7490',currency_code:'USD',timezone:'America/New_York'},
        employee:{name:'Sara Server',role:'employee'},
        locations:[{id:71,name:'Downtown',is_primary:true,timezone:'America/New_York',pin_required:false,location_required:false}],
        my_restaurants:[{id:7,display_name:'Test Bistro'}],
      };
      window.fixtureTips={from_date:'2026-10-05',to_date:'2026-11-03',timezone:'America/New_York',currencies:[{currency:'USD',pooling_enabled:false,gross_tips_cents:2000,tip_out_cents:0,tip_in_cents:0,net_tips_cents:2000}],cash_tips:[{id:5,business_date:'2026-10-06',amount_cents:3000,currency_code:'USD',status:'pending',note:null}]};
      window.fixturePay={from_date:'2026-10-05',to_date:'2026-11-03',timezone:'America/New_York',currency:'USD',currency_minor_unit_decimals:2,employee:{user_id:'emp-1',hours:10,regular_hours:10,overtime_hours:0,doubletime_hours:0,hourly_wage_cents:1500,regular_wages_cents:15000,overtime_wages_cents:0,doubletime_wages_cents:0,wages_cents:15000,meal_break_premium_cents:0,predictability_premium_cents:0,gross_tips_cents:2000,net_tips_cents:2000,total_pay_cents:17000}};
      window.fixtureSchedule=[{id:11,shift_date:new Date(Date.now()+86400000).toISOString().slice(0,10),start_time:'09:00',end_time:'17:00',role_label:'Server',location_id:71,location_name:'Downtown',timezone:'America/New_York',expected_hours:8,published_at:new Date().toISOString(),changed_after_publish:true,premium_due:true,acknowledgement_state:'needs_acknowledgement',acknowledged_at:null}];
      window.fixtureStubs=[{pay_run_id:12,period_from:'2026-10-05',period_to:'2026-10-11',status:'finalized',finalized_at:'2026-10-12T12:00:00Z',staff_label:'Test Worker',total_pay_cents:17000}];
      window.fixtureStub={pay_run:{id:12,period_from:'2026-10-05',period_to:'2026-10-11',status:'finalized',finalized_at:'2026-10-12T12:00:00Z',totals:{currency:'USD'}},line:{staff_label:'Test Worker',regular_hours:10,overtime_hours:0,doubletime_hours:0,hourly_wage_cents:1500,regular_wages_cents:15000,overtime_wages_cents:0,doubletime_wages_cents:0,wages_cents:15000,meal_break_premium_cents:0,predictability_premium_cents:0,gross_tips_cents:2000,net_tips_cents:2000,total_pay_cents:17000}};
      createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><ThemeProvider><MemoryRouter initialEntries={['/restaurants/7/portal']}><Routes><Route path="/restaurants/:restaurantId/portal" element={<RestaurantEmployeePortalPage />} /></Routes></MemoryRouter></ThemeProvider></I18nextProvider>);`, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', format: 'esm', loader: { '.css': 'css', '.svg': 'dataurl' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'phase3-portal-fixture', setup(plugin) {
      const mocks = {
        '../../api/axios': fixtureApi,
        '../../api/food': fixtureFoodApi,
        '../../api/restaurants': fixtureRestaurantsApi,
        '../../api/businesses': fixtureBusinessesApi,
        '../../api/restaurantsOffline': fixtureOfflineApi,
        '../../context/AuthContext': `import React from 'react'; export const AuthContext=React.createContext({}); export const useAuth=()=>({user:{id:'emp-1',role:'customer'},logout:async()=>{window.fixtureCalls.push({method:'logout'});}});`,
      };
      plugin.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'phase3-portal-fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'phase3-portal-fixture' }, args => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
    }}],
  });
}

async function serve(bundle) {
  const css = '*{box-sizing:border-box}body{margin:0}button{font:inherit}' + fs.readFileSync(path.join(root, 'src/index.css'), 'utf8').replace(/^@(?:import|config).*$/gm, '') + '\n' + (bundle.outputFiles.find((f) => f.path.endsWith('.css'))?.text || '');
  const js = bundle.outputFiles.find((f) => f.path.endsWith('.js'));
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(js.contents); }
    else if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server;
}

test('member sees their restaurant brand, the time clock, and the availability and swap panels', { timeout: 120_000 }, async () => {
  const bundle = await buildBundle([
    { id: 7, business_id: 42, display_name: 'Test Bistro', logo_url: '', brand_accent_hex: '#0e7490', currency_code: 'USD' },
  ]);
  const server = await serve(bundle);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    // Restaurant brand first: the name heads the page.
    await page.getByRole('heading', { name: 'Test Bistro' }).waitFor({ state: 'visible', timeout: 10_000 });
    // OxSteed appears exactly once, small, in the footer.
    assert.equal(await page.getByText('Powered by OxSteed').count(), 1);
    // All five tabs exist; My shift is the default tab with the clock.
    for (const tab of ['My shift', 'My schedule', 'My pay', 'Availability', 'Swaps']) {
      assert.equal(await page.getByRole('tab', { name: tab }).count(), 1);
    }
    await page.getByRole('button', { name: 'Clock in' }).waitFor({ state: 'visible', timeout: 10_000 });
    // Phase 0 header: identity, role, store, sign out, page title.
    await page.getByText('Sara Server').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByRole('button', { name: 'Sign out' }).count(), 1);
    assert.equal(await page.title(), 'Test Bistro · Employee portal');
    // No PIN/location ask when the store does not require them.
    assert.equal(await page.getByLabel(/Staff PIN/).count(), 0);
    // Phase 4 execution home: actionable tasks, announcement ack,
    // checklists, training with expiry, SOPs, handoff, safety report.
    await page.getByText('My open tasks (1)').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Restock napkins').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Announcements (1)').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Holiday hours').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Opening checklist').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Food safety basics').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/Valid until|valid until/).first().waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Handwashing SOP').first().waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('86 oat milk until delivery').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Loose floor tile').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/must never be punished/).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'Start', exact: true }).first().click();
    await page.getByRole('button', { name: 'Mark done' }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'Acknowledge' }).click();
    await page.getByText('Seen', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByLabel('Shift note').fill('Ice machine cleaned at close');
    await page.getByRole('button', { name: 'Leave handoff note' }).click();
    await page.getByText('Ice machine cleaned at close').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByLabel('What happened?').fill('Wet floor by the pass');
    await page.getByLabel('Details').fill('No wet floor sign');
    await page.getByRole('button', { name: 'Send safety report' }).click();
    await page.getByText('Sent. Your manager has been notified.').waitFor({ state: 'visible', timeout: 10_000 });
    const executionCalls = await page.evaluate(() => window.fixtureCalls.slice());
    assert.ok(executionCalls.some((c) => c.method === 'patch' && String(c.path).includes('/crew/tasks/31') && c.body?.status === 'in_progress'));
    assert.ok(executionCalls.some((c) => c.method === 'post' && String(c.path).includes('/announcements/41/acknowledge')));
    assert.ok(executionCalls.some((c) => c.method === 'post' && String(c.path).includes('/logbook') && c.body?.location_id === 71));
    assert.ok(executionCalls.some((c) => c.method === 'post' && String(c.path).includes('/shift/incidents') && c.body?.category === 'safety' && c.body?.location_id === 71));
    // Phase 1 shift ledger: own record in order, manager change named,
    // dispute posts to the event and never edits the record.
    await page.getByRole('heading', { name: 'My shift record' }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Manager changed this record').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/by Manny Manager/).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/synced from offline/).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'Dispute' }).first().click();
    await page.getByLabel(/Tell your manager what happened/).fill('Start time is still wrong');
    await page.getByRole('button', { name: 'Send dispute' }).click();
    await page.waitForFunction(
      () => window.fixtureCalls.some((c) => String(c.path).includes('/staff/shift-ledger/3/disputes')
        && c.body?.reason === 'Start time is still wrong'),
      null, { timeout: 10_000 }
    );
    // Support entry and captioned QR.
    assert.equal(await page.getByRole('button', { name: 'Get help' }).count(), 1);
    await page.getByText(/Scanning never clocks anyone in/).waitFor({ state: 'visible', timeout: 10_000 });
    // My schedule (D-2334): published-shift contract with changed and
    // premium evidence; acknowledging records the exact terms.
    // Tab pattern: arrow key moves selection and focus.
    await page.getByRole('tab', { name: 'My shift' }).focus();
    await page.keyboard.press('ArrowRight');
    await page.getByText(/Your published shifts/).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Changed after publishing').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Change premium due').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Not confirmed yet').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'I saw this shift' }).click();
    await page.getByText('Confirmed', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
    // My pay (D-2335): tips folded in under the shared period, with the
    // pending cash-tip declaration and the Employed by lines.
    await page.getByRole('tab', { name: 'My pay' }).click();
    await page.getByText(/Current period means the last 30 days/).first().waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('Net tips').first().waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByText('$20.00').count(), 4);
    assert.equal(await page.getByText('Pending', { exact: true }).count(), 1);
    await page.waitForFunction(() => [...document.querySelectorAll('.ep-employed-by')].filter((n) => n.textContent.trim() === 'Employed by Test Bistro').length === 2);
    assert.equal(await page.getByText('Employed by Test Bistro').count(), 2);
    // Declaring a cash tip posts a pending declaration.
    await page.getByLabel('Amount (USD)').fill('25');
    await page.getByRole('button', { name: 'Declare cash tip' }).click();
    await page.getByText('Cash tip declared. It counts toward your pay after a manager confirms it.').waitFor({ state: 'visible', timeout: 10_000 });
    const calls = await page.evaluate(() => window.fixtureCalls.filter((c) => c.method === 'post'));
    assert.equal(calls.length, 6);
    assert.match(String(calls[3].path), /shift-ledger\/3\/disputes/);
    assert.equal(calls[4].path, 'schedule/mine/11/acknowledge');
    assert.equal(calls[5].path, 'cash-declarations/mine');
    assert.equal(calls[5].body.amountCents, 2500);
    // My pay (Track B): the period pay summary, the finalized stubs,
    // and the stub detail from the finalized run.
    await page.getByRole('tab', { name: 'My pay' }).click();
    await page.getByText('Total pay').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByText('$170.00').count(), 1);
    await page.getByText(/17,000.*minor units.*currency not recorded/i).waitFor({state:'visible'});
    await page.getByText('Pay stubs').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'View stub' }).click();
    await page.getByRole('heading', { name: 'Pay stub', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('.ep-pay-stub-detail').getByText('Finalized', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/Finalized on/).waitFor({ state: 'visible', timeout: 10_000 });
    // The stub detail carries its own Employed by line on top of the
    // panel's, so the open stub shows it twice.
    assert.equal(await page.getByText('Employed by Test Bistro').count(), 3);
    // Availability (Track C): the weekly editor. Adding Monday hours
    // and saving PUTs the windows and re-reads them, so the saved
    // values shown are the read-back, not optimistic state.
    await page.getByRole('tab', { name: 'Availability' }).click();
    await page.getByText('Tell the restaurant when you can usually work.').waitFor({ state: 'visible', timeout: 10_000 });
    const monday = page.locator('section[aria-label="Monday"]');
    await monday.getByRole('button', { name: 'Add hours' }).click();
    await monday.getByLabel('Start').fill('09:00');
    await monday.getByLabel('End').fill('17:00');
    await page.getByRole('button', { name: 'Save availability' }).click();
    await page.getByText('Availability saved.').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/Saved /).first().waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await monday.getByLabel('Start').inputValue(), '09:00');
    assert.equal(await monday.getByLabel('End').inputValue(), '17:00');
    const putCalls = await page.evaluate(() => window.fixtureCalls.filter((c) => c.method === 'put'));
    assert.equal(putCalls.length, 1);
    assert.deepEqual(putCalls[0].body.windows, [{ day_of_week: 1, start_time: '09:00', end_time: '17:00' }]);
    // Swaps (Track C): request a swap for my shift with Bob, then
    // accept the swap Bob asked me to take.
    await page.getByRole('tab', { name: 'Swaps' }).click();
    await page.getByText('Request a swap').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByLabel('My shift').selectOption('11');
    await page.getByLabel('Swap with').selectOption('emp-2');
    await page.getByRole('button', { name: 'Request swap' }).click();
    await page.getByText('Swap request sent. Bob Target needs to accept before a manager can approve it.').waitFor({ state: 'visible', timeout: 10_000 });
    const swapPosts = await page.evaluate(() => window.fixtureCalls.filter((c) => c.method === 'post' && String(c.path).includes('swap-requests')));
    assert.equal(swapPosts.length, 1);
    assert.equal(swapPosts[0].body.target_user_id, 'emp-2');
    await page.getByText('Swaps for me').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByText('From Bob Target').count(), 1);
    await page.getByRole('button', { name: 'Accept' }).click();
    await page.waitForFunction(() => window.fixtureCalls.some((c) => String(c.path).includes('/respond') && c.body?.action === 'accept'), null, { timeout: 10_000 });
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});

test('non-member sees the not-a-member state and no clock', { timeout: 120_000 }, async () => {
  const bundle = await buildBundle([
    { id: 9, business_id: 43, display_name: 'Other Place', logo_url: '', brand_accent_hex: '' },
  ], { bootstrapError: 404 });
  const server = await serve(bundle);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByText("You are not a member of this restaurant's team.").waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByRole('button', { name: 'Clock in' }).count(), 0);
    assert.equal(await page.getByRole('tab', { name: 'My shift' }).count(), 0);
    assert.equal(await page.getByText('Powered by OxSteed').count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});

test('phase 0: multi-store picker, PIN/location above button, clock error never false clocked-out', { timeout: 120_000 }, async () => {
  const bundle = await buildBundle([], {
    clockError: true,
    bootstrap: {
      restaurant: { id: 7, business_id: 42, display_name: 'Test Bistro', logo_url: '', brand_accent_hex: '#ff8c00', currency_code: 'USD', timezone: 'America/New_York' },
      employee: { name: 'Sara Server', role: 'manager' },
      locations: [
        { id: 71, name: 'Downtown', is_primary: true, timezone: 'America/New_York', pin_required: true, location_required: true },
        { id: 72, name: 'Uptown', is_primary: false, timezone: 'America/Chicago', pin_required: false, location_required: false },
      ],
      my_restaurants: [{ id: 7, display_name: 'Test Bistro' }],
    },
  });
  const server = await serve(bundle);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByRole('heading', { name: 'Test Bistro' }).waitFor({ state: 'visible', timeout: 10_000 });
    // Store picker present with both stores; manager role named.
    assert.equal(await page.locator('.ep-header-picker select').count(), 1);
    await page.getByText(/Manager/).first().waitFor({ state: 'visible', timeout: 10_000 });
    // Clock endpoint failed: error with retry, never "clocked out",
    // and no clock-in button to guess with.
    await page.getByText(/Could not check your clock status/).waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByText('You are clocked out.').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Clock in' }).count(), 0);
    // Other sections still render (allSettled): tasks visible.
    await page.getByText('Restock napkins').waitFor({ state: 'visible', timeout: 10_000 });
    // Heal the clock and retry: PIN and location why appear above the
    // Clock in button for the Downtown store.
    await page.evaluate(() => { window.fixtureClockError = false; });
    await page.getByRole('button', { name: 'Retry' }).first().click();
    const pin = page.getByLabel(/Staff PIN/);
    await pin.waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/checks your location when you clock in/).waitFor({ state: 'visible', timeout: 10_000 });
    const pinBox = await pin.boundingBox();
    const clockBox = await page.getByRole('button', { name: 'Clock in' }).boundingBox();
    assert.ok(pinBox.y < clockBox.y, 'PIN sits above the clock button');
    // Switching to Uptown drops both asks.
    await page.locator('.ep-header-picker select').selectOption('72');
    await page.getByText('Store: Uptown').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByLabel(/Staff PIN/).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});

test('phase 0: ticking worked-so-far and break warn never blocks clock-out', { timeout: 120_000 }, async () => {
  const now = Date.now();
  const bundle = await buildBundle([], {
    openEntry: {
      id: 55, user_id: 'emp-1', entry_date: '2026-11-07',
      clock_in_at: new Date(now - 2 * 3600 * 1000).toISOString(),
      clock_out_at: null, location_id: 71, hours: 1.75,
      breaks: [{ started_at: new Date(now - 45 * 60 * 1000).toISOString(), ended_at: new Date(now - 30 * 60 * 1000).toISOString() }],
    },
  });
  const server = await serve(bundle);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.bringToFront();
    await page.getByText(/Clocked in since/).waitFor({ state: 'visible', timeout: 10_000 });
    // Worked so far ticks and is labeled not final pay.
    await page.getByText(/Worked so far:/).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/not final pay hours/).waitFor({ state: 'visible', timeout: 10_000 });
    const firstTick = await page.locator('text=/1:4[0-9]:[0-9]{2}/').first().textContent();
    await page.waitForFunction(
      (first) => {
        const match = document.body.textContent.match(/1:4[0-9]:[0-9]{2}/);
        return match && match[0] !== first;
      },
      firstTick, { timeout: 10_000 }
    );
    // Reload on break: worked-so-far correctly freezes during a break.
    await page.evaluate(() => {
      const nowMs = Date.now();
      window.fixtureOpenEntry = {
        ...window.fixtureOpenEntry,
        breaks: [{ started_at: new Date(nowMs - 15 * 60 * 1000).toISOString(), ended_at: null }],
      };
    });
    await page.getByRole('tab', { name: 'My schedule' }).click();
    await page.getByRole('tab', { name: 'My shift' }).click();
    await page.getByText(/On break since/).waitFor({ state: 'visible', timeout: 10_000 });
    // Clock out stays enabled on break; warn dialog with reason, then
    // the attestation prompt (shift over 4h is false here at 2h, so
    // confirm posts straight through with the reason).
    const clockOut = page.getByRole('button', { name: 'Clock out', exact: true });
    assert.equal(await clockOut.isEnabled(), true);
    await clockOut.click();
    await page.getByText('Clock out while on break?').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByLabel(/Reason/).fill('Family emergency');
    await page.getByRole('button', { name: 'Clock out now' }).click();
    await page.waitForFunction(
      () => window.fixtureCalls.some((c) => String(c.path).includes('/clock-out/55')
        && c.body?.break_clock_out_reason === 'Family emergency'),
      null, { timeout: 10_000 }
    );
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});

test('phase 2: offline clock-in queues signed on device, labeled not confirmed', { timeout: 120_000 }, async () => {
  const bundle = await buildBundle([
    { id: 7, business_id: 42, display_name: 'Test Bistro', logo_url: '', brand_accent_hex: '#0e7490', currency_code: 'USD' },
  ]);
  const server = await serve(bundle);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByRole('button', { name: 'Clock in' }).waitFor({ state: 'visible', timeout: 10_000 });
    // Network drops: the tap queues instead of erroring or vanishing.
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Clock in' }).click();
    await page.getByText(/queued on this device/).first()
      .waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText(/Not confirmed yet/).first()
      .waitFor({ state: 'visible', timeout: 10_000 });
    // The queued shift can keep moving: break and clock-out offered,
    // and no second clock-in to double-queue.
    assert.equal(await page.getByRole('button', { name: 'Clock in' }).count(), 0);
    await page.getByRole('button', { name: 'Start break' })
      .waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'Clock out', exact: true })
      .waitFor({ state: 'visible', timeout: 10_000 });
    // Queue persists on the device under the employee scope, PIN-free.
    const queued = await page.evaluate(() => {
      const key = Object.keys(localStorage)
        .find((k) => k.startsWith('oxsteed.portalPunchOffline.v1.'));
      const state = key ? JSON.parse(localStorage.getItem(key)) : null;
      return state ? {
        pending: state.pending.length,
        action: state.pending[0]?.action,
        signed: Boolean(state.pending[0]?.signature),
        hasPin: JSON.stringify(state.pending).includes('staff_pin'),
      } : null;
    });
    assert.deepEqual(queued, {
      pending: 1, action: 'clock_in', signed: true, hasPin: false,
    });
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});

// Real portal CSS at a phone viewport: no fake punches, verify layout and keyboard interaction.
test('personal employee portal touch navigation and clock-first layout', { timeout: 120_000 }, async () => {
  const bundle = await buildBundle([{ id: 7, business_id: 42, display_name: 'Test Bistro' }]);
  const server = await serve(bundle);
  let browser;
  const artifactDir = process.env.WORKFORCE_ARTIFACT_DIR || '/tmp/workforce-phase4-qa';
  fs.mkdirSync(artifactDir, { recursive: true });
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const clock = page.getByRole('button', { name: 'Clock in' });
    await clock.waitFor();
    assert.ok((await clock.boundingBox()).height >= 52, 'primary clock action is large: '+JSON.stringify(await clock.evaluate((n)=>({height:n.getBoundingClientRect().height,minHeight:getComputedStyle(n).minHeight,classes:n.parentElement.className,styles:[...document.styleSheets].map(s=>s.cssRules.length)}))));
    const next = page.locator('.tc-next-card');
    await next.waitFor();
    const tasks = page.getByText('My open tasks (1)', { exact: true });
    await tasks.waitFor();
    assert.ok((await next.boundingBox()).y < (await tasks.boundingBox()).y, 'next shift precedes execution tasks');
    assert.ok((await tasks.boundingBox()).y < (await page.locator('.tc-records-card').boundingBox()).y, 'execution tasks precede historical records');
    const nav = page.getByRole('tablist');
    assert.equal(await nav.locator('[role=tab]').count(), 5);
    assert.equal(await nav.evaluate((n) => getComputedStyle(n).position), 'fixed');
    assert.ok((await nav.boundingBox()).height >= 44);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: path.join(artifactDir, 'employee-myshift-mobile.png') });
    await page.getByRole('tab', { name: 'My schedule' }).click();
    await page.getByText(/Your published shifts/).waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(artifactDir, 'employee-schedule-mobile.png') });
    await page.evaluate(async () => {
      await window.fixtureI18n.changeLanguage('ar');
      document.documentElement.dir = 'rtl';
      document.documentElement.lang = 'ar';
      window.dispatchEvent(new StorageEvent('storage', { key: 'theme', newValue: 'dark' }));
    });
    await page.locator('#ep-tab-myshift').click();
    await page.locator('.tc-clock-card').waitFor();
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: path.join(artifactDir, 'employee-myshift-mobile-dark-rtl.png') });
    // RTL arrow navigation moves visually right from My shift to the last tab.
    await page.locator('#ep-tab-myshift').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.getElementById('ep-tab-swaps')?.getAttribute('aria-selected') === 'true');
    // The soft keyboard must not be covered by a fixed navigation bar.
    await page.evaluate(() => document.documentElement.classList.add('pwa-keyboard-open'));
    assert.equal(await nav.evaluate((n) => getComputedStyle(n).position), 'static');
    assert.equal(await page.evaluate(() => window.fixtureCalls.filter((c) => c.method === 'post' && String(c.path).includes('/clock-in')).length), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
