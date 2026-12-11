// Settings Access consolidation: redirect param preservation, the
// needs-attention count derivation (D-1935), business Open rows, the
// identity row, and almost-ready from real activation data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  almostReadyModel, approvedDateBySector, attentionNextStep, businessOpenRows,
  identityModel, needsAttentionModel,
} from '../src/utils/accessAreas.js';
import { settingsAccessRedirectTarget } from '../src/utils/settingsAccessRedirect.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('the applications redirect preserves apply/request params and hash', () => {
  assert.equal(settingsAccessRedirectTarget('?apply=business.own', ''), '/settings/access?apply=business.own');
  assert.equal(settingsAccessRedirectTarget('?request=42', ''), '/settings/access?request=42');
  assert.equal(settingsAccessRedirectTarget('?apply=helper.offer_services&x=1', '#top'), '/settings/access?apply=helper.offer_services&x=1#top');
  assert.equal(settingsAccessRedirectTarget('', ''), '/settings/access');
  assert.equal(settingsAccessRedirectTarget('evil', 'evil'), '/settings/access');
  const app = read('src/App.jsx');
  // The redirect helper is imported statically by App, so it must not pull
  // the access-area models into the PWA startup bundle (PR #947 budget).
  assert.doesNotMatch(app, /from '\.\/utils\/accessAreas'/);
  assert.match(app, /path="\/settings\/access" element=\{<Guarded><ProtectedRoute><SettingsAccessPage \/>/);
  assert.match(app, /path="\/settings\/applications" element=\{<Guarded><ProtectedRoute><LegacyApplicationsRedirect \/>/);
});

test('needs-attention count equals the badge derivation; drafts listed, not counted', () => {
  const payload = {
    badgeCount: 2,
    items: [
      { id: 'a', status: 'draft', group: 'action', needsAction: true },
      { id: 'b', status: 'needs_information', group: 'action', needsAction: true },
      { id: 'c', status: 'invited', group: 'action', needsAction: true },
      { id: 'd', status: 'in_review', group: 'in_review', needsAction: false },
      { id: 'e', status: 'approved', group: 'approved', needsAction: false },
    ],
  };
  const model = needsAttentionModel(payload);
  assert.equal(model.count, 2);
  assert.equal(model.derivedCount, 2);
  assert.deepEqual(model.rows.map((r) => r.id), ['b', 'c', 'a', 'd']);
  assert.deepEqual([...model.countedIds].sort(), ['b', 'c']);
  // No server count: identical derivation, never the row count.
  assert.equal(needsAttentionModel({ items: payload.items }).count, 2);
  assert.equal(needsAttentionModel(null).count, 0);
  assert.deepEqual(needsAttentionModel(null).rows, []);
});

test('attention rows carry a real next step with its real date', () => {
  assert.deepEqual(
    attentionNextStep({ status: 'draft', createdAt: '2026-11-17T00:00:00Z' }),
    { key: 'access.settings.nextStep.draft', date: '2026-11-17T00:00:00Z' },
  );
  const needs = attentionNextStep({ status: 'needs_information', responseDueAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z' });
  assert.equal(needs.date, '2026-12-20T00:00:00Z');
  assert.equal(needs.due, true);
  assert.equal(attentionNextStep({ status: 'approved' }), null);
});

test('business Open rows come from owned businesses, nameless rows dropped', () => {
  const rows = businessOpenRows({
    sector: 'business_owner',
    businesses: [{ id: 11, name: 'to pare food' }, { id: 12, name: 'all car' }, { id: 13, name: ' ' }, { name: 'no id' }],
  });
  assert.deepEqual(rows, [
    { id: 11, name: 'to pare food', href: '/business/11/workspace' },
    { id: 12, name: 'all car', href: '/business/12/workspace' },
  ]);
  assert.deepEqual(businessOpenRows({ sector: 'helper' }), []);
});

test('identity row is email plus honest verification state', () => {
  assert.deepEqual(
    identityModel({ id: 1, email: 'test1@oxsteed.com', didit_status: 'verified' }),
    { email: 'test1@oxsteed.com', verified: true },
  );
  assert.deepEqual(
    identityModel({ id: 1, email: 'a@example.com', didit_status: 'pending' }),
    { email: 'a@example.com', verified: false },
  );
  assert.equal(identityModel(null), null);
  assert.equal(identityModel({}), null);
});

test('almost ready renders only from real incomplete activation', () => {
  assert.deepEqual(almostReadyModel(null), []);
  assert.deepEqual(almostReadyModel({ personal: ['helper.offer_services'], activation: {} }), []);
  assert.deepEqual(
    almostReadyModel({
      personal: ['helper.offer_services', 'consultant.accept_paying_clients'],
      activation: {
        'helper.offer_services': { ready: true, missing: [] },
        'consultant.accept_paying_clients': { ready: false, missing: ['payout_setup'] },
      },
    }),
    [{ capability: 'consultant.accept_paying_clients', missing: ['payout_setup'] }],
  );
});

test('approved dates map by sector from real decisions only', () => {
  assert.deepEqual(approvedDateBySector([
    { status: 'approved', sector: 'helper', decidedAt: '2026-11-30T00:00:00Z' },
    { status: 'draft', sector: 'consultant', decidedAt: '2026-11-30T00:00:00Z' },
    { status: 'approved', sector: 'business_owner', decidedAt: null },
  ]), { helper: '2026-11-30T00:00:00Z' });
});

test('account menu collapses to one Access row carrying the badge', () => {
  const nav = read('src/utils/personaNavigation.js');
  assert.match(nav, /link\('access', '\/settings\/access', 'nav\.access'/);
  assert.doesNotMatch(nav, /link\('applications'/);
  const navbar = read('src/components/Navbar.jsx');
  assert.match(navbar, /\{access && row\(access, \{\s+badgeCount: badge,/);
  assert.doesNotMatch(navbar, /row\(applications/);
});

test('settings access page wires identity, attention, almost ready, businesses', () => {
  const page = read('src/pages/Settings/SettingsAccessPage.jsx');
  assert.match(page, /needsAttentionModel\(payload\)/);
  assert.match(page, /access\.settings\.badgeNote/);
  assert.match(page, /almostReady\.length \? \(/);
  assert.match(page, /businessOpenRows\(area\)/);
  assert.match(page, /<ApplicationsPage embedded \/>/);
  assert.doesNotMatch(page, /defaultValue/);
  assert.doesNotMatch(page, /—/);
});

test('new access.settings strings exist in all five locales', () => {
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${lang}.json`));
    const settings = catalog.access.settings;
    assert.ok(settings, lang);
    for (const key of ['identityNotVerified', 'verifyIdentity', 'attentionEmpty', 'almostReadyTitle', 'whatNeeded', 'approvedOn', 'viewInvitation']) {
      assert.ok(settings[key]?.trim(), `${lang} access.settings.${key}`);
      assert.doesNotMatch(settings[key], /—/, `${lang} access.settings.${key}`);
    }
    assert.ok(settings.badgeNote_one.includes('{{count}}'), lang);
    assert.ok(settings.ownershipHolds_other.includes('{{count}}'), lang);
    assert.ok(settings.nextStep.draft, lang);
    assert.doesNotMatch(catalog.access.lead, /customer|cliente|client|kliyan|عميل/, `${lang} access.lead`);
  }
});
