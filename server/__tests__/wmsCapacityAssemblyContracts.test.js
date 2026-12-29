'use strict';

const { preflight } = require('../staging/wms/capacityContracts');
const { planAssembly, decideQuality } = require('../staging/wms/assemblyQualityContracts');
const { assignOrderLines, assistedStationPreflight, reconcileMerchantSettlement } = require('../staging/wms/fulfillmentContracts');

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const baseCapacity = () => ({
  resourceKind: 'pallet', totalUnits: '4', requestedUnits: '2',
  startsAt: '2027-01-01T10:00:00.000Z', endsAt: '2027-01-02T10:00:00.000Z',
  currency: 'HTG', priceMinor: '13000', pricingVersion: 7, holds: [],
});
const baseAssembly = () => ({
  batchId: U(1), workstationId: U(2), operatorId: U(3), outputLotId: U(4),
  unit: 'EA', bomVersion: 2, outputUnits: '3',
  inputs: [{ skuId: U(5), lotId: U(6), units: '2' }, { skuId: U(7), lotId: U(8), units: '2' }],
});

test('capacity preflight counts only overlapping active holds', () => {
  const input = baseCapacity();
  input.holds = [
    { id: 'old', units: '2', startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-31T23:59:59.000Z', status: 'confirmed', currency: 'HTG', pricingVersion: 7 },
    { id: 'active', units: '1', startsAt: '2027-01-01T09:00:00.000Z', endsAt: '2027-01-01T12:00:00.000Z', status: 'held', currency: 'HTG', pricingVersion: 7 },
    { id: 'cancelled', units: '4', startsAt: '2027-01-01T00:00:00.000Z', endsAt: '2027-01-03T00:00:00.000Z', status: 'cancelled', currency: 'HTG', pricingVersion: 7 },
  ];
  const result = preflight(input);
  expect(result.availableUnits).toBe(3);
  expect(result.committedUnits).toBe(1);
  expect(result.activeHoldIds).toEqual(['active']);
  expect(result.canReserve).toBe(true);
});

test('capacity refuses competing quantity and stale pricing without writing', () => {
  const input = baseCapacity();
  input.holds = [{ id: 'hold', units: '3', startsAt: input.startsAt, endsAt: input.endsAt,
    status: 'occupied', currency: 'HTG', pricingVersion: 7 }];
  expect(() => preflight(input)).toThrow(expect.objectContaining({ code: 'wms_capacity_unavailable' }));
  input.holds[0].units = '1';
  input.holds[0].pricingVersion = 6;
  expect(() => preflight(input)).toThrow(expect.objectContaining({ code: 'wms_pricing_changed' }));
  expect(() => preflight({ ...baseCapacity(), startsAt: '2027-01-01T10:00:00Z' }))
    .toThrow(expect.objectContaining({ code: 'wms_date' }));
});

test('assembly preserves lot lineage and requires an independent reviewer', () => {
  const plan = planAssembly(baseAssembly());
  expect(plan.status).toBe('awaiting_quality');
  expect(plan.lineage.inputLots).toEqual([U(6), U(8)]);
  expect(() => decideQuality(plan, { reviewerId: U(3), checks: [{ name: 'seal', passed: true }], note: 'ok' }))
    .toThrow(expect.objectContaining({ code: 'wms_independent_reviewer' }));
  const checked = decideQuality(plan, {
    reviewerId: U(9), checks: [{ name: 'seal', passed: true }, { name: 'label', passed: true }], note: 'passed',
  });
  expect(checked).toMatchObject({ status: 'checks_passed', reviewerAuthorityVerified: false,
    canReleaseStock: false, publishable: false, qa: { reviewerId: U(9) } });
  expect(() => decideQuality(checked, { reviewerId: U(10), checks: [{ name: 'label', passed: true }], note: 'retry' }))
    .toThrow(expect.objectContaining({ code: 'wms_state' }));
});

test('QA rebuilds proposed lineage and discards unverified release or publication claims', () => {
  const batch = baseAssembly();
  const decision = { reviewerId: U(9), checks: [{ name: 'Seal', passed: true }], note: 'review' };
  const plan = planAssembly(batch);
  const result = decideQuality({ ...plan, lineage: { inputLots: [] }, stockReleaseId: U(14),
    yieldVerified: true, canConsumeInputs: true, publishable: true }, decision);
  expect(result).toMatchObject({ lineage: plan.lineage, yieldVerified: false, canConsumeInputs: false,
    canReleaseStock: false, publishable: false, evidenceOnly: true });
  expect(result).not.toHaveProperty('stockReleaseId');
  expect(() => decideQuality({ status: 'awaiting_quality', operatorId: U(3) }, decision))
    .toThrow(expect.objectContaining({ code: 'wms_id' }));
});

test('QA rejects empty checks, repeated labels, circular lots and quantities beyond the ledger range', () => {
  const batch = baseAssembly();
  const plan = planAssembly(batch);
  const inspect = checks => decideQuality(plan, { reviewerId: U(9), checks, note: 'review' });
  expect(() => inspect([])).toThrow(expect.objectContaining({ code: 'wms_checks' }));
  expect(() => planAssembly({ ...batch, inputs: new Array(1) }))
    .toThrow(expect.objectContaining({ code: 'wms_inputs' }));
  expect(() => inspect(new Array(1))).toThrow(expect.objectContaining({ code: 'wms_checks' }));
  expect(() => inspect([{ name: 'Seal', passed: true }, { name: ' seal ', passed: true }]))
    .toThrow(expect.objectContaining({ code: 'wms_duplicate_check' }));
  expect(() => planAssembly({ ...batch, outputLotId: batch.inputs[0].lotId }))
    .toThrow(expect.objectContaining({ code: 'wms_circular_lineage' }));
  expect(() => planAssembly({ ...batch, outputUnits: '9223372036854775808' }))
    .toThrow(expect.objectContaining({ code: 'wms_quantity' }));
});

test('failed QA quarantines output and malformed or excessive yield is refused', () => {
  const plan = planAssembly(baseAssembly());
  const held = decideQuality(plan, { reviewerId: U(9), checks: [{ name: 'seal', passed: false }], note: 'seal failed' });
  expect(held.status).toBe('quarantined');
  expect(() => decideQuality(held, { reviewerId: U(10), checks: [{ name: 'seal', passed: true }], note: 'retry' }))
    .toThrow(expect.objectContaining({ code: 'wms_state' }));
  expect(() => planAssembly({ ...baseAssembly(), outputUnits: '5' }))
    .toThrow(expect.objectContaining({ code: 'wms_yield' }));
  expect(() => planAssembly({ ...baseAssembly(), inputs: [...baseAssembly().inputs, ...baseAssembly().inputs] }))
    .toThrow(expect.objectContaining({ code: 'wms_duplicate_input' }));
});

test('stock assignment requires every order line to name a variant and site evidence', () => {
  const input = {
    orderId: '81', sellerBusinessId: 2, businessCountry: 'HT',
    lines: [{ lineId: '11', variantId: U(5), quantity: '3' }],
    allocations: [{ lineId: '11', custodyId: U(20), warehouseId: 1, variantId: U(5),
      quantity: '2', eligibleUnits: '2', policyVersion: 4, country: 'HT' },
    { lineId: '11', custodyId: U(21), warehouseId: 2, variantId: U(5),
      quantity: '1', eligibleUnits: '5', policyVersion: 2, country: 'HT' }],
  };
  const assignment = assignOrderLines(input);
  expect(assignment).toMatchObject({ status: 'quantities_matched', canAllocate: false });
  expect(assignment.allocations).toHaveLength(2);
  expect(() => assignOrderLines({ ...input, allocations: input.allocations.slice(0, 1) }))
    .toThrow(expect.objectContaining({ code: 'wms_assignment_incomplete' }));
  expect(() => assignOrderLines({ ...input, allocations: input.allocations.map(item => ({ ...item, eligibleUnits: '0' })) }))
    .toThrow(expect.objectContaining({ code: 'wms_stock_evidence' }));
});

test('a site and variant have one pool of eligible units across all lines', () => {
  const custodyId = 'abcdefab-1234-4123-8123-123456789abc';
  const lines = ['11','12'].map(lineId => ({ lineId, variantId: U(5), quantity: '2' }));
  const allocations = lines.map(line => ({ ...line, custodyId, warehouseId: 1,
    policyVersion: 3, country: 'HT', eligibleUnits: '4' }));
  const plan = parts => assignOrderLines({ orderId: '81', sellerBusinessId: 2, businessCountry: 'HT',
    lines, allocations: parts });
  expect(plan(allocations).allocations).toHaveLength(2);
  const second = patch => [allocations[0], { ...allocations[1], ...patch }];
  for (const parts of [
    allocations.map(item => ({ ...item, eligibleUnits: '3' })),
    second({ eligibleUnits: '5' }), second({ policyVersion: 4 }), second({ warehouseId: 2 }),
    second({ lineId: '11', custodyId: custodyId.toUpperCase() }),
    [...allocations, { ...allocations[1], lineId: '13' }], [...allocations, null],
    second({ quantity: '0' }), second({ quantity: 2 }), second({ quantity: '9223372036854775808' }),
  ]) expect(() => plan(parts)).toThrow(expect.objectContaining({ code: expect.stringMatching(/^wms_/) }));
});

test('an unverified session cannot issue a pickup code or release a parcel', () => {
  const input = { shipmentId: U(30), stationId: U(31), status: 'at_dest_station', destStationId: U(31),
    pendingHandoff: false, proof: { kind: 'recipient_session', sessionId: U(32), verifiedAt: '2027-01-03T10:00:00.000Z' },
    now: '2027-01-03T10:05:00.000Z' };
  const result = assistedStationPreflight(input);
  expect(result).toMatchObject({ mode: 'assisted_station', onlineRecheckRequired: true, offlineRelease: false });
  expect(result).toMatchObject({ assistedSessionVerified: false, canRequestPickupCode: false, canReleasePickup: false });
  expect(() => assistedStationPreflight({ ...input, pendingHandoff: null }))
    .toThrow(expect.objectContaining({ code: 'wms_handoff_pending' }));
  expect(() => assistedStationPreflight({ ...input, status: 'in_transit' }))
    .toThrow(expect.objectContaining({ code: 'wms_station_scope' }));
  expect(() => assistedStationPreflight({ ...input, proof: { ...input.proof, verifiedAt: '2027-01-03T10:06:00.000Z' } }))
    .toThrow(expect.objectContaining({ code: 'wms_proof' }));
});

test('settlement evidence calculates seller net and stays open on any mismatch', () => {
  const input = { currency: 'USD', orderStatus: 'completed', chargeStatus: 'succeeded', fulfillmentStatus: 'delivered',
    settlementStatus: 'posted', grossMinor: '10000', taxMinor: '1000', platformFeeMinor: '500',
    transportFeeMinor: '250', storageFeeMinor: '0', refundMinor: '750', expectedSellerNetMinor: '7500',
    postedSellerNetMinor: '7500' };
  expect(reconcileMerchantSettlement(input)).toMatchObject({ amountsMatch: true, calculatedSellerNetMinor: '7500',
    evidenceOnly: true, reconciled: false, canPostSettlement: false });
  const pending = reconcileMerchantSettlement({ ...input, fulfillmentStatus: 'packed', postedSellerNetMinor: '7000' });
  expect(pending.reconciled).toBe(false);
  expect(pending.amountsMatch).toBe(false);
  expect(pending.issues).toEqual(['fulfillment_unconfirmed', 'posted_net_mismatch']);
  expect(() => reconcileMerchantSettlement({ ...input, currency: 'HTG' }))
    .toThrow(expect.objectContaining({ code: 'checkout_currency_unsupported' }));
});
