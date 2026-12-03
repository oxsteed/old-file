'use strict';

const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('D-7: internal staff emails stay out of driver and participant reads', () => {
  const { listAdjustmentsForPayouts } = require('../services/deliveryPayoutAdjustmentService');

  test('payout adjustment attachments hide the adjuster email by default', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await listAdjustmentsForPayouts(db, [1]);
    expect(db.query.mock.calls[0][0]).toContain('NULL::text AS adjusted_by_email');
    expect(db.query.mock.calls[0][0]).not.toMatch(/u\.email/);
  });

  test('operations reads can opt in to the email', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await listAdjustmentsForPayouts(db, [1], { includeInternalEmail: true });
    expect(db.query.mock.calls[0][0]).toContain('u.email AS adjusted_by_email');
  });

  test('the participant dispute list and delivery receipt never select the driver email', () => {
    const controller = read('controllers/localDeliveryController.js');
    const disputes = controller.slice(controller.indexOf('exports.listJobDisputes'), controller.indexOf('exports.listMyDisputes'));
    expect(disputes).not.toMatch(/email/);
    const receipt = read('services/deliveryReceiptPdf.js');
    expect(receipt).not.toMatch(/driver_email|driverEmail|u\.email/);
  });

  test('only operations payout reads request the adjuster email', () => {
    const controller = read('controllers/localDeliveryController.js');
    const driverView = controller.slice(controller.indexOf('exports.getDriverPayout'), controller.indexOf('exports.getInternalDriverPayout'));
    expect(driverView).not.toMatch(/includeInternalEmail: true/);
    expect(controller).toMatch(/getInternalDriverPayout[\s\S]{0,400}includeInternalEmail: true/);
  });
});

describe('D-8: business staff modes do not self-admit as marketplace drivers', () => {
  const admission = require('../services/deliveryDriverAdmission');

  test('only helper identities are legacy delivery helpers', () => {
    expect([...admission.HELPER_MODES].sort()).toEqual(['helper', 'helper_pro']);
    for (const mode of ['business_owner', 'business_manager', 'business_representative', 'business_employee']) {
      expect(admission.isLegacyDeliveryHelper({ default_mode: mode, role: 'customer' })).toBe(false);
    }
    expect(admission.isLegacyDeliveryHelper({ default_mode: 'helper', role: 'customer' })).toBe(true);
  });

  test('the controller mirror of the set matches', () => {
    expect(read('controllers/localDeliveryController.js')).toMatch(/const HELPER_MODES = new Set\(\['helper', 'helper_pro'\]\);/);
  });
});

describe('P-6: a paired device does not serve a suspended restaurant', () => {
  test('device access refuses suspended restaurants before serving screens', () => {
    const src = read('controllers/restaurantScreensController.js');
    expect(src).toMatch(/restaurant\.status === "suspended"[\s\S]{0,160}restaurant_suspended/);
  });
});

describe('R-4: restaurant publish needs the owner Didit', () => {
  const gate = require('../services/access/businessGate');
  test('the gate exposes the identity message', () => {
    expect(gate.gateMessage({ code: 'identity_verification_required' })).toMatch(/identity/i);
    expect(gate.gateMessage({ code: 'access_required' })).toBe('This needs approved access first.');
  });
});
