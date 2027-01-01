'use strict';

// Support hub contract (D-2749..D-2751): eight areas plus general
// fallback, honest staffing/waits, area SLA on intake, admin filter.
const fs = require('fs');
const path = require('path');
const { SUPPORT_AREAS, SUPPORT_AREA_IDS, supportSlaHours } = require('../validation/supportAreas');
const { getSupportAreas } = require('../services/supportAreaService');

const root = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const policyRows = () => SUPPORT_AREAS.flatMap(area=>Object.entries(area.slaHours).map(([priority,hours])=>({area:area.id,priority,first_response_minutes:hours*60})));

describe('support hub areas', () => {
  test('registry has the eight areas plus general fallback with skills/SLA/macros/escalation', () => {
    expect(SUPPORT_AREA_IDS).toEqual([
      'money_credit', 'jobs', 'food_restaurant', 'business',
      'account_verify', 'logistics_station', 'technical', 'safety', 'general',
    ]);
    for (const area of SUPPORT_AREAS) {
      expect(area.skills.length).toBeGreaterThan(0);
      expect(area.categories).toContain(area.id);
      for (const priority of ['urgent', 'high', 'normal', 'low']) {
        expect(area.slaHours[priority]).toBeGreaterThan(0);
      }
    }
    expect(supportSlaHours('safety', 'high')).toBe(2);
    expect(supportSlaHours('nope', 'normal')).toBe(24);
  });

  test('staffing truth: unstaffed area falls back to general, no invented wait', async () => {
    const query = async (sql) => {
      if (sql.includes('admin_permission_grants')) return { rows: [{ n: 2 }] };
      if (sql.includes('support_sla_policy')) return { rows: policyRows() };
      if (sql.includes('support_agents')) return { rows: [{ skill: 'technical', n: 1 }] };
      return { rows: SUPPORT_AREAS.flatMap((a) => a.categories).map((category) => ({ category, open_queue: 3, wait_minutes: [30, 50] })) };
    };
    let calls = 0; const counted = async (...a) => { calls += 1; return query(...a); };
    const { areas, generalStaffed } = await getSupportAreas(counted);
    expect(calls).toBe(4); // staff + skills + grouped queue + grouped policy query, never per-area
    expect(generalStaffed).toBe(true);
    const technical = areas.find((a) => a.id === 'technical');
    expect(technical).toMatchObject({ staffed: true, routedTo: 'technical', openQueue: 3, medianWaitMinutes: null });
    expect(technical.slaHours).toMatchObject({normal:24,high:4});
    const safety = areas.find((a) => a.id === 'safety');
    expect(safety.slaHours.high).toBe(2);
    expect(areas.find(a=>a.id==='business').slaHours.normal).toBe(48);
    expect(safety).toMatchObject({ staffed: false, routedTo: 'general', fallbackStaffed: true, escalation: 'general', macroCategory: 'safety' });
    const general = areas.find((a) => a.id === 'general');
    expect(general).toMatchObject({ staffed: true, staffedCount: 2, escalation: 'admin_sla' });
  });

  test('measured wait appears only with enough sample', async () => {
    const query = async (sql) => {
      if (sql.includes('admin_permission_grants')) return { rows: [{ n: 0 }] };
      if (sql.includes('support_sla_policy')) return { rows: policyRows() };
      if (sql.includes('support_agents')) return { rows: [] };
      return { rows: [{ category: 'money_credit', open_queue: 0, wait_minutes: [10, 20, 30, 35, 37.6, 50, 60, 70, 80] }, { category: 'billing', open_queue: 0, wait_minutes: [] }] };
    };
    const { areas, generalStaffed } = await getSupportAreas(query);
    expect(generalStaffed).toBe(false);
    expect(areas[0].medianWaitMinutes).toBe(38); // exact median of 9 samples
    expect(areas[0].fallbackStaffed).toBe(false);
  });

  test('the public reply target comes from the canonical policy, not the registry fallback', async () => {
    const query = jest.fn(async sql => {
      if(sql.includes('support_sla_policy'))return {rows:[{area:'technical',priority:'normal',first_response_minutes:90}]};
      return {rows:[]};
    });
    const {areas}=await getSupportAreas(query);
    expect(areas.find(a=>a.id==='technical').slaHours).toEqual({normal:1.5});
    expect(areas.find(a=>a.id==='technical').firstReplyMinutes).toEqual({normal:90});
    expect(areas.find(a=>a.id==='safety').slaHours).toEqual({});
    const policyCall=query.mock.calls.find(([sql])=>sql.includes('support_sla_policy'));
    expect(policyCall[0]).toContain('support_sla_policy(NULL::integer, a.area, a.area, p.priority)');
    expect(policyCall[1]).toEqual([SUPPORT_AREA_IDS]);
  });

  test('/support is a real hub page, intake routes by area, admin filters by area', () => {
    const app = read('client/src/App.jsx');
    expect(app).toContain('path="/support"');
    expect(app).toContain('<SupportHubPage />');
    expect(app).not.toContain('Navigate to="/support/escalation"');
    const hub = read('client/src/pages/SupportHubPage.jsx');
    // D-2941: one shared form for hub and chat-unavailable; the
    // hub's private copy is deleted.
    expect(hub).toContain('<SupportTicketForm');
    expect(hub).not.toContain("api.post('/support/request'");
    const form = read('client/src/components/support/SupportTicketForm.jsx');
    expect(form).toContain("api.get('/support/areas')");
    expect(form).toContain("api.post('/support/request'");
    expect(form).toContain('area: selected');
    const ctrl = read('server/controllers/supportController.js');
    expect(ctrl).toContain('supportAreaById(req.body.area)');
    // One Case (Phase 2): the door writes through the single case
    // creation path; policy lookup aligns the public estimate with the
    // authoritative per-case target rather than inventing a deadline.
    expect(ctrl).toContain('createSupportCase(client, {');
    expect(read('server/migrations/20270101113010_support_sla_lifecycle.sql')).toContain('support_sla_policy');
    expect(read('server/migrations/20270101113010_support_sla_lifecycle.sql')).toContain('materialize_support_sla_cycle');
    expect(read('server/routes/support.js')).toContain("router.get('/areas'");
    // One Case (Phase 4): the ticket list that filtered the admin
    // queue by area is deleted; the agent workspace queue is the
    // case queue and areas route intake only.
  });

  test('hub labels exist in five locales', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${lang}.json`));
      const hub = catalog.support.hub;
      expect(hub.title).toBeTruthy();
      for (const id of SUPPORT_AREA_IDS) expect(hub.areas[id]).toBeTruthy();
      expect(hub.generalFallback).toBeTruthy();
      expect(hub.noStaff).toBeTruthy();
    }
  });
});
