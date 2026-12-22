'use strict';

// Local Economy Backbone P1+P2+P3 (D-2496..D-2524): pure money/orderable rules
// plus the registration contract (feature/sector catalogs, admin SPA
// allowlist, destination route, encryption registry, growth exclusion).
const fs = require('fs');
const path = require('path');

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'a'.repeat(64);
const svc = require('../services/localEconomyService');
const { getFeatureDefinition } = require('../services/access/featureCatalog');
const { getSectorDefinition, sectorKeyForFeature } = require('../services/access/sectorCatalog');
const { isAdminSpaPath } = require('../utils/adminSpaRoutes');
const { ENCRYPTED_COLUMNS } = require('../security/encryptedColumns');
const classification = require('../security/dataClassification');

const repo = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');

describe('subsidy and tariff math (money fails closed)', () => {
  test('subsidy percent and cap never exceed the amount', () => {
    expect(svc.chargeMath(10000, { percent_bps: 2500 })).toEqual({
      amountMinor: 10000, subsidyMinor: 2500, dueMinor: 7500,
    });
    expect(svc.chargeMath(10000, { percent_bps: 10000, cap_minor: 3000 }).dueMinor).toBe(7000);
    expect(svc.chargeMath(500, { percent_bps: 10000 })).toEqual({
      amountMinor: 500, subsidyMinor: 500, dueMinor: 0,
    });
    expect(svc.chargeMath(500, null).dueMinor).toBe(500);
  });
  test('invalid amounts and percents fail closed', () => {
    expect(() => svc.chargeMath(-1, null)).toThrow();
    expect(() => svc.chargeMath(10.5, null)).toThrow();
    expect(() => svc.chargeMath(100, { percent_bps: 10001 })).toThrow();
    expect(() => svc.utilityBillMinor(-1, 100)).toThrow();
    expect(() => svc.utilityBillMinor(3, -5)).toThrow();
  });
  test('utility bill is exact usage x tariff snapshot', () => {
    expect(svc.utilityBillMinor(37, 125)).toBe(4625);
    expect(svc.utilityBillMinor(0, 125)).toBe(0);
  });
  test('meter reference is hash + last4 only', () => {
    const parts = svc.meterRefParts('METER-987654');
    expect(parts.last4).toBe('7654');
    expect(parts.hash).toHaveLength(64);
    expect(parts.hash).not.toContain('987654');
  });
});

describe('orderable-only projection', () => {
  const base = {
    town_status: 'active', operator_status: 'active',
    credential_status: 'verified', credential_expires_at: null,
    facility_status: 'open', offering_status: 'active',
    offering_kind: 'health_appointment', stock_item_id: null,
  };
  test('only completable services project', () => {
    expect(svc.isOrderable(base)).toBe(true);
    expect(svc.isOrderable({ ...base, town_status: 'emergency', facility_status: 'emergency' })).toBe(true);
    for (const patch of [
      { town_status: 'draft' }, { operator_status: 'pending' },
      { credential_status: 'unverified' }, { credential_status: 'expired' },
      { credential_expires_at: new Date(Date.now() - 1000) },
      { facility_status: 'closed' }, { facility_status: 'draft' },
      { offering_status: 'paused' }, { offering_status: 'draft' },
    ]) {
      expect(svc.isOrderable({ ...base, ...patch })).toBe(false);
    }
  });
  test('pharmacy stock must be on hand and unexpired', () => {
    const pharmacy = {
      ...base, offering_kind: 'pharmacy_order', stock_item_id: 'x',
      stock_status: 'active', quantity_on_hand: 2, stock_expires_on: null,
    };
    expect(svc.isOrderable(pharmacy)).toBe(true);
    expect(svc.isOrderable({ ...pharmacy, quantity_on_hand: 0 })).toBe(false);
    expect(svc.isOrderable({ ...pharmacy, stock_status: 'paused' })).toBe(false);
    expect(svc.isOrderable({
      ...pharmacy, stock_expires_on: new Date(Date.now() - 86400000),
    })).toBe(false);
  });
});

describe('P2 housing/agriculture/safety/civic rules', () => {
  test('every offering kind has a domain; safety kinds never charge', () => {
    for (const kind of svc.OFFERING_KINDS) {
      expect(svc.DOMAIN_BY_OFFERING[kind]).toBeTruthy();
      expect(svc.CONSENT_KIND_BY_OFFERING[kind]).toBeTruthy();
    }
    for (const kind of ['shelter_booking', 'incident_report', 'volunteer_shift',
      'housing_maintenance', 'utility_ticket']) {
      expect(svc.CHARGE_KIND_BY_OFFERING[kind]).toBeUndefined();
    }
    expect(svc.MILESTONE_OFFERING_KINDS).toEqual(['construction_project', 'produce_contract']);
    expect(svc.STOCK_OFFERING_KINDS).toContain('materials_order');
    expect(svc.STOCK_OFFERING_KINDS).toContain('farm_input');
    expect(svc.STOCK_OFFERING_KINDS).toContain('group_buy');
  });
  test('stock quantity math is exact and fails closed', () => {
    expect(svc.quantityMinor(3, 2500)).toBe(7500);
    expect(svc.requireQuantity(undefined)).toBe(1);
    expect(() => svc.quantityMinor(0, 100)).toThrow();
    expect(() => svc.quantityMinor(1001, 100)).toThrow();
    expect(() => svc.quantityMinor(2.5, 100)).toThrow();
    expect(() => svc.requireQuantity('x')).toThrow();
  });
  test('materials/farm stock must be on hand and unexpired to project', () => {
    const base = {
      town_status: 'active', operator_status: 'active',
      credential_status: 'verified', credential_expires_at: null,
      facility_status: 'open', offering_status: 'active',
      stock_item_id: 'x', stock_status: 'active',
      quantity_on_hand: 5, stock_expires_on: null,
    };
    for (const offering_kind of ['materials_order', 'farm_input', 'group_buy']) {
      expect(svc.isOrderable({ ...base, offering_kind })).toBe(true);
      expect(svc.isOrderable({ ...base, offering_kind, quantity_on_hand: 0 })).toBe(false);
    }
    // Shelter/incident/civic project on registry state alone.
    expect(svc.isOrderable({ ...base, offering_kind: 'shelter_booking', stock_item_id: null })).toBe(true);
    expect(svc.isOrderable({ ...base, offering_kind: 'civic_event', facility_status: 'closed' })).toBe(false);
  });
  test('P2 dates validate instead of reaching the database', () => {
    expect(svc.optionalDate('2026-12-25', 'dueOn')).toBe('2026-12-25');
    expect(svc.optionalDate('', 'dueOn')).toBeNull();
    expect(() => svc.optionalDate('25/12/2026', 'dueOn')).toThrow();
    expect(() => svc.optionalDateTime('not-a-date', 'startsAt')).toThrow();
  });
  test('milestone operator transitions cannot skip completion', () => {
    expect(svc.MILESTONE_OPERATOR_TRANSITIONS.proposed).toEqual(['approved', 'rejected']);
    expect(svc.MILESTONE_OPERATOR_TRANSITIONS.approved).not.toContain('completed');
    expect(svc.MILESTONE_OPERATOR_TRANSITIONS.in_progress).toEqual(['completed']);
    expect(svc.MILESTONE_OPERATOR_TRANSITIONS.completed).toEqual([]);
    expect(svc.MILESTONE_OPERATOR_TRANSITIONS.confirmed).toEqual([]);
  });
  test('P2 narrative encrypted, migration composes P1 tables', () => {
    expect(classification.ENCRYPTED_COLUMNS.has('public.le_contract_milestones.detail_ciphertext')).toBe(true);
    expect(classification.ENCRYPTED_COLUMNS.has('public.le_emergency_alerts.detail_ciphertext')).toBe(true);
    const migration = read('server/migrations/20261222194500_local_economy_p2.sql');
    for (const table of ['le_contract_milestones', 'le_emergency_alerts', 'le_market_prices']) {
      expect(migration).toContain(table);
    }
    expect(migration).not.toMatch(/INSERT INTO le_(towns|facilities|market_prices|emergency_alerts)/);
  });
});

describe('registration contract', () => {
  test('feature seeds invite-only unseen, sector registered', () => {
    const feature = getFeatureDefinition('localEconomy');
    expect(feature).toMatchObject({ defaultLevel: 'invite_only' });
    expect(feature.apiPrefixes).toEqual(['/api/local-economy']);
    expect(feature.clientRoutes).toEqual(['/local-economy']);
    expect(sectorKeyForFeature('localEconomy')).toBe('local_economy');
    const sector = getSectorDefinition('local_economy');
    expect(sector.apiPrefixes).toEqual(['/api/local-economy']);
    expect(sector.clientRoutes).toEqual(['/local-economy']);
    // Admin registry stays outside the resident gate prefixes.
    expect(feature.apiPrefixes).not.toContain('/api/admin/local-economy');
  });
  test('destination and admin SPA routes resolve', () => {
    expect(read('client/src/App.jsx')).toContain('path="/local-economy"');
    expect(read('client/src/admin/adminRouteManifest.js'))
      .toContain("defineRoute('/admin/local-economy', { grant: 'manage_operations' })");
    expect(isAdminSpaPath('/admin/local-economy')).toBe(true);
    expect(read('server/index.js')).toContain("app.use('/api/local-economy'");
    expect(read('server/index.js')).toContain("app.use('/api/admin/local-economy'");
  });
  test('sensitive narrative is encrypted and registered, no new debt', () => {
    for (const column of ['detail_ciphertext', 'reason_ciphertext']) {
      expect(ENCRYPTED_COLUMNS.some((e) => e.column === column
        && e.table.startsWith('public.le_'))).toBe(true);
    }
    expect(classification.ENCRYPTED_COLUMNS.has('public.le_tickets.detail_ciphertext')).toBe(true);
    const registry = JSON.parse(read('server/security/dataClassificationRegistry.json'));
    for (const [table, columns] of Object.entries(registry.tables)) {
      if (!table.startsWith('public.le_')) continue;
      for (const [column, entry] of Object.entries(columns)) {
        expect([table, column, entry[1]]).not.toEqual(
          expect.arrayContaining(['plaintext-debt']),
        );
      }
    }
  });
  test('growth exclusion: sensitive invite-only route is not tracked', () => {
    for (const file of ['client/src/growth/routes.json', 'server/growth/events/routes.json']) {
      expect(read(file)).not.toContain('local-economy');
    }
    expect(read('client/src/pages/LocalEconomyPage.jsx')).not.toContain('data-track');
  });
  test('five locales carry the namespace and sector labels', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${lang}.json`));
      expect(catalog.localEconomy.title).toBeTruthy();
      expect(catalog.localEconomy.emptyBody).toBeTruthy();
      expect(catalog.accessControl.sectors.local_economy).toBeTruthy();
      expect(catalog.accessControl.features.localEconomy).toBeTruthy();
      expect(catalog.access.areas.local_economy.title).toBeTruthy();
      expect(catalog.adminNav.localEconomy).toBeTruthy();
    }
  });
  test('tenant identity leads, no OxSteed operator substitute', () => {
    const page = read('client/src/pages/LocalEconomyPage.jsx');
    expect(page).toContain('TenantIdentity');
    expect(page).toContain('PoweredByOxSteed');
    expect(page).not.toContain('OxSteed operator');
    expect(page).not.toMatch(/style=\{\{/);
  });
});

describe('P3 elder/funeral/partner/disaster/offline rules', () => {
  test('every offering kind has domain and consent; plan/ticket kinds named', () => {
    for (const kind of svc.OFFERING_KINDS) {
      expect(svc.DOMAIN_BY_OFFERING[kind]).toBeTruthy();
      expect(svc.CONSENT_KIND_BY_OFFERING[kind]).toBeTruthy();
    }
    expect(svc.DOMAIN_BY_OFFERING.elder_care_plan).toBe('elder');
    expect(svc.DOMAIN_BY_OFFERING.funeral_savings).toBe('funeral');
    expect(svc.DOMAIN_BY_OFFERING.disaster_relief).toBe('safety');
    expect(svc.PLAN_OFFERING_KINDS).toEqual(['elder_care_plan', 'funeral_savings']);
    expect(svc.TICKET_OFFERING_KINDS).toContain('accessibility_support');
    expect(svc.STOCK_OFFERING_KINDS).toContain('cemetery_plot');
    // Accessibility and disaster relief never create a charge.
    expect(svc.CHARGE_KIND_BY_OFFERING.accessibility_support).toBeUndefined();
    expect(svc.CHARGE_KIND_BY_OFFERING.disaster_relief).toBeUndefined();
    expect(svc.CHARGE_KIND_BY_OFFERING.funeral_savings).toBeUndefined();
    expect(svc.PARTNER_SCOPES).toEqual([
      'permits_review', 'subsidies_manage', 'reports_read', 'records_read',
    ]);
    expect(svc.OFFLINE_KINDS).toEqual(['ticket', 'appointment', 'alert_ack']);
  });
  test('care plan transitions cannot skip activation state machine', () => {
    expect(svc.CARE_PLAN_OPERATOR_TRANSITIONS.pending).toEqual(['active', 'closed']);
    expect(svc.CARE_PLAN_OPERATOR_TRANSITIONS.active).toEqual(['paused', 'closed']);
    expect(svc.CARE_PLAN_OPERATOR_TRANSITIONS.closed).toEqual([]);
    expect(svc.CARE_PLAN_OPERATOR_TRANSITIONS.cancelled).toEqual([]);
  });
  test('cemetery plots are stock-backed in the orderable projection', () => {
    const base = {
      town_status: 'active', operator_status: 'active',
      credential_status: 'verified', credential_expires_at: null,
      facility_status: 'open', offering_status: 'active',
      offering_kind: 'cemetery_plot', stock_item_id: 'x',
      stock_status: 'active', quantity_on_hand: 2, stock_expires_on: null,
    };
    expect(svc.isOrderable(base)).toBe(true);
    expect(svc.isOrderable({ ...base, quantity_on_hand: 0 })).toBe(false);
    expect(svc.ORDERABLE_SQL).toContain('cemetery_plot');
  });
  test('P3 narrative encrypted, migration composes primitives, seeds nothing', () => {
    for (const column of [
      'public.le_care_plans.needs_ciphertext',
      'public.le_safety_checkins.detail_ciphertext',
      'public.le_partner_reviews.detail_ciphertext',
    ]) {
      expect(classification.ENCRYPTED_COLUMNS.has(column)).toBe(true);
      expect(ENCRYPTED_COLUMNS.some((e) => `public.${e.table.replace('public.', '')}.${e.column}` === column)).toBe(true);
    }
    const migration = read('server/migrations/20261222203000_local_economy_p3.sql');
    for (const table of ['le_care_plans', 'le_savings_plans', 'le_partner_grants',
      'le_partner_reviews', 'le_alert_acks', 'le_safety_checkins',
      'le_offline_submissions']) {
      expect(migration).toContain(table);
    }
    expect(migration).toContain('savings_minor');
    expect(migration).not.toMatch(/INSERT INTO le_(towns|facilities|partner_grants|care_plans|savings_plans)/);
    // Offline submissions store outcome only, never the queued payload.
    expect(migration).not.toMatch(/payload_(json|jsonb|text)/);
  });
  test('partner and offline routes stay inside the invite-only prefix', () => {
    const routes = read('server/routes/localEconomy.js');
    for (const marker of ['/partner/grants', '/partner/towns/:townId/overview',
      '/partner/permits/:id/review', '/partner/subsidies', '/offline/sync',
      '/offline/snapshot', '/care-plans', '/savings-plans', '/safety-checkins',
      '/alerts/:id/ack']) {
      expect(routes).toContain(marker);
    }
    const feature = getFeatureDefinition('localEconomy');
    expect(feature.apiPrefixes).toEqual(['/api/local-economy']);
    expect(read('server/routes/adminLocalEconomy.js')).toContain('/partner-grants');
  });
});
