'use strict';

/**
 * ADMIN-B3 (Emile approved 2026-12-11): verified non-Stripe evidence
 * path for driver payouts. One operator records destination + reference
 * for a payment made outside Stripe; a second, distinct operator must
 * attest before the payout closes as paid. Fails closed: missing
 * reference or destination, recorder equal to approver, and
 * same-person attestation are all refused. No money moves.
 *
 * Unit/mock only: a fake client answers the service queries.
 */

jest.mock('../db', () => ({}));

const {
  validateExternalEvidenceInput,
  recordExternalEvidence,
  attestExternalEvidence,
  withdrawExternalEvidence,
} = require('../services/deliveryDriverPayoutService');

const APPROVER = 'approver-1';
const RECORDER = 'recorder-1';
const ATTESTOR = 'attestor-1';

function makeClient({ payoutOverrides = {}, evidence = null, railEnabled = true } = {}) {
  const state = {
    payout: {
      id: 42,
      driver_user_id: 'driver-1',
      payout_cents: 2500,
      status: 'approved',
      approved_by_user_id: APPROVER,
      payment_reference: null,
      note: null,
      ...payoutOverrides,
    },
    evidence: evidence ? { ...evidence } : null,
  };
  const client = {
    state,
    query: async (sql, params) => {
      if (sql.includes('pg_advisory_xact_lock')) {
        return { rows: [] };
      }
      if (sql.includes('FROM feature_flags')) {
        return { rows: [{ is_enabled: railEnabled }] };
      }
      if (sql.includes('FROM credit_freeze') || sql.includes('freeze')) {
        return { rows: [] };
      }
      if (sql.includes('SELECT * FROM delivery_driver_payouts WHERE id = $1')) {
        return { rows: [state.payout] };
      }
      if (sql.includes('FROM delivery_driver_payouts') && sql.includes('payment_reference = $1')) {
        return { rows: [] };
      }
      if (sql.includes('FROM delivery_driver_payout_external_evidence') && sql.includes('reference = $1')) {
        return { rows: [] };
      }
      if (sql.includes('FROM delivery_driver_payout_external_evidence')) {
        return {
          rows: state.evidence && state.evidence.status === 'pending_attestation'
            ? [state.evidence] : [],
        };
      }
      if (sql.includes('INSERT INTO delivery_driver_payout_external_evidence')) {
        state.evidence = {
          id: 7,
          payout_id: params[0],
          method: params[1],
          destination: params[2],
          reference: params[3],
          note: params[4],
          amount_cents: params[5],
          status: 'pending_attestation',
          recorded_by_user_id: params[6],
        };
        return { rows: [state.evidence] };
      }
      if (sql.includes('UPDATE delivery_driver_payout_external_evidence')) {
        if (sql.includes("status = 'attested'")) {
          state.evidence = {
            ...state.evidence, status: 'attested', attested_by_user_id: params[1],
          };
        } else if (sql.includes("status = 'withdrawn'")) {
          state.evidence = {
            ...state.evidence, status: 'withdrawn', withdrawn_by_user_id: params[1],
          };
        }
        return { rows: [state.evidence] };
      }
      if (sql.includes('UPDATE delivery_driver_payouts')) {
        state.payout = {
          ...state.payout,
          status: 'paid',
          paid_by_user_id: params[1],
          payment_reference: params[2],
        };
        return { rows: [state.payout] };
      }
      throw new Error(`Unexpected query in fake client: ${sql.slice(0, 140)}`);
    },
  };
  return client;
}

const VALID = { method: 'venmo', destination: '@driver-handle', reference: 'venmo-txn-12345', amountCents: 2500 };

describe('ADMIN-B3 external evidence validation', () => {
  test('missing reference is rejected', () => {
    expect(() => validateExternalEvidenceInput({ ...VALID, reference: '' }))
      .toThrow(expect.objectContaining({ code: 'driver_payout_evidence_reference_required' }));
    expect(() => validateExternalEvidenceInput({ method: 'bank', destination: 'Bank last 4 1234' }))
      .toThrow(expect.objectContaining({ code: 'driver_payout_evidence_reference_required' }));
  });

  test('missing destination and unknown method are rejected', () => {
    expect(() => validateExternalEvidenceInput({ ...VALID, destination: ' ' }))
      .toThrow(expect.objectContaining({ code: 'driver_payout_evidence_destination_required' }));
    expect(() => validateExternalEvidenceInput({ ...VALID, method: 'cash' }))
      .toThrow(expect.objectContaining({ code: 'driver_payout_evidence_method_invalid' }));
  });

  test('a full account number as destination is refused, a label is fine', () => {
    expect(() => validateExternalEvidenceInput({
      method: 'bank', destination: '123456789012', reference: 'bank-ref-1',
    })).toThrow(expect.objectContaining({ code: 'driver_payout_evidence_destination_unsafe' }));
    expect(validateExternalEvidenceInput({
      method: 'bank', destination: 'Chase checking last 4 6789', reference: 'bank-ref-1', amountCents: 2500,
    }).destination).toBe('Chase checking last 4 6789');
  });

  test('a Stripe transfer id must use the verified Stripe path', () => {
    expect(() => validateExternalEvidenceInput({ ...VALID, reference: 'tr_abc123' }))
      .toThrow(expect.objectContaining({ code: 'driver_payout_evidence_reference_is_stripe' }));
  });
});

describe('ADMIN-B3 record and attest', () => {
  test('recording evidence does not close the payout', async () => {
    const client = makeClient();
    const evidence = await recordExternalEvidence(client, 42, RECORDER, VALID);
    expect(evidence.status).toBe('pending_attestation');
    expect(client.state.payout.status).toBe('approved');
    expect(client.state.payout.payment_reference).toBeNull();
  });

  test('the approver cannot record the evidence', async () => {
    const client = makeClient();
    await expect(recordExternalEvidence(client, 42, APPROVER, VALID))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_recorder_is_approver', statusCode: 403 });
  });

  test('evidence on a non-approved payout is refused', async () => {
    const client = makeClient({ payoutOverrides: { status: 'accrued' } });
    await expect(recordExternalEvidence(client, 42, RECORDER, VALID))
      .rejects.toMatchObject({ code: 'driver_payout_transition_invalid' });
  });

  test('same-person attestation is rejected and the payout stays open', async () => {
    const client = makeClient();
    await recordExternalEvidence(client, 42, RECORDER, VALID);
    await expect(attestExternalEvidence(client, 42, RECORDER))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_self_attestation', statusCode: 403 });
    expect(client.state.payout.status).toBe('approved');
    expect(client.state.evidence.status).toBe('pending_attestation');
  });

  test('second-person attestation closes the payout with the external reference', async () => {
    const client = makeClient();
    await recordExternalEvidence(client, 42, RECORDER, VALID);
    const { payout, evidence } = await attestExternalEvidence(client, 42, ATTESTOR);
    expect(evidence.status).toBe('attested');
    expect(evidence.attested_by_user_id).toBe(ATTESTOR);
    expect(payout.status).toBe('paid');
    expect(payout.payment_reference).toBe('venmo-txn-12345');
    expect(payout.paid_by_user_id).toBe(RECORDER);
  });

  test('attesting with no pending evidence fails closed', async () => {
    const client = makeClient();
    await expect(attestExternalEvidence(client, 42, ATTESTOR))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_not_found', statusCode: 404 });
    expect(client.state.payout.status).toBe('approved');
  });

  test('only the recorder can withdraw, and withdrawal frees a corrected record', async () => {
    const client = makeClient();
    await recordExternalEvidence(client, 42, RECORDER, VALID);
    await expect(withdrawExternalEvidence(client, 42, ATTESTOR))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_withdraw_forbidden', statusCode: 403 });
    const withdrawn = await withdrawExternalEvidence(client, 42, RECORDER);
    expect(withdrawn.status).toBe('withdrawn');
    const corrected = await recordExternalEvidence(client, 42, RECORDER, {
      ...VALID, reference: 'venmo-txn-99999',
    });
    expect(corrected.status).toBe('pending_attestation');
    expect(corrected.reference).toBe('venmo-txn-99999');
  });

  test('a second pending record for the same payout is refused', async () => {
    const client = makeClient();
    await recordExternalEvidence(client, 42, RECORDER, VALID);
    await expect(recordExternalEvidence(client, 42, ATTESTOR, {
      ...VALID, reference: 'venmo-txn-55555',
    })).rejects.toMatchObject({ code: 'driver_payout_evidence_pending', statusCode: 409 });
  });

  test('evidence amount is required and must match the payout', async () => {
    expect(() => validateExternalEvidenceInput({ ...VALID, amountCents: undefined }))
      .toThrow(expect.objectContaining({ code: 'driver_payout_evidence_amount_required' }));
    expect(() => validateExternalEvidenceInput({ ...VALID, amountCents: 25.5 }))
      .toThrow(expect.objectContaining({ code: 'driver_payout_evidence_amount_required' }));
    const client = makeClient();
    await expect(recordExternalEvidence(client, 42, RECORDER, { ...VALID, amountCents: 2400 }))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_amount_mismatch', statusCode: 409 });
    expect(client.state.evidence).toBeNull();
    expect(client.state.payout.status).toBe('approved');
  });

  test('attestation fails closed when the recorded amount no longer matches', async () => {
    const client = makeClient({
      evidence: {
        id: 7, payout_id: 42, method: 'venmo', destination: '@driver-handle',
        reference: 'venmo-txn-12345', amount_cents: 2400,
        status: 'pending_attestation', recorded_by_user_id: RECORDER,
      },
    });
    await expect(attestExternalEvidence(client, 42, ATTESTOR))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_amount_mismatch', statusCode: 409 });
    expect(client.state.payout.status).toBe('approved');
  });

  test('attestation fails closed on legacy evidence with no amount', async () => {
    const client = makeClient({
      evidence: {
        id: 7, payout_id: 42, method: 'venmo', destination: '@driver-handle',
        reference: 'venmo-txn-12345', amount_cents: null,
        status: 'pending_attestation', recorded_by_user_id: RECORDER,
      },
    });
    await expect(attestExternalEvidence(client, 42, ATTESTOR))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_amount_missing', statusCode: 409 });
    expect(client.state.payout.status).toBe('approved');
  });
});
