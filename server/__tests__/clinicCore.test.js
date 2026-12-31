'use strict';

/**
 * Clinic module Phase 1 (goal_9dcda01bcd86): phone normalization, patient
 * validation, vitals allowlist, registration wiring (sequence code,
 * encrypted payload, blind index), queue transitions and role gates,
 * plus the registry contract: clinic tables add envelope-encrypted and
 * hashed columns and ZERO plaintext debt.
 */

const fs = require('fs');
const path = require('path');

const mockQuery = jest.fn();
const mockClientQuery = jest.fn();

jest.mock('../db', () => ({
  query: (...args) => mockQuery(...args),
  connect: async () => ({
    query: (...args) => mockClientQuery(...args),
    release: jest.fn(),
  }),
}));

jest.mock('../utils/encryption', () => ({
  encrypt: (plaintext) => `enc:${plaintext}`,
  decrypt: (ciphertext) => String(ciphertext).replace(/^enc:/, ''),
}));

jest.mock('../utils/blindIndex', () => ({
  blindIndex: (purpose, kind, value) => `bi:${purpose}:${value}`,
}));

const { normalizeHaitiPhone, formatHaitiPhone } = require('../utils/haitiPhone');
const clinic = require('../services/clinicService');

const CLINIC_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  mockQuery.mockReset();
  mockClientQuery.mockReset();
});

describe('haitiPhone', () => {
  test('normalizes the shapes staff actually write', () => {
    expect(normalizeHaitiPhone('3456 7890')).toBe('+50934567890');
    expect(normalizeHaitiPhone('3456-7890')).toBe('+50934567890');
    expect(normalizeHaitiPhone('+509 3456 7890')).toBe('+50934567890');
    expect(normalizeHaitiPhone('50934567890')).toBe('+50934567890');
    expect(normalizeHaitiPhone('(509) 3456-7890')).toBe('+50934567890');
    expect(normalizeHaitiPhone('2345 6789')).toBe('+50923456789');
  });

  test('rejects numbers that cannot be Haitian', () => {
    expect(normalizeHaitiPhone('12345')).toBeNull();
    expect(normalizeHaitiPhone('+1 202 555 0123')).toBeNull();
    expect(normalizeHaitiPhone('8765 4321')).toBeNull();
    expect(normalizeHaitiPhone('50987654321')).toBeNull();
    expect(normalizeHaitiPhone('')).toBeNull();
    expect(normalizeHaitiPhone(null)).toBeNull();
  });

  test('formats for display and print', () => {
    expect(formatHaitiPhone('+50934567890')).toBe('+509 3456 7890');
    expect(formatHaitiPhone('nope')).toBeNull();
  });
});

describe('validatePatientInput', () => {
  test('requires both names', () => {
    expect(() => clinic.validatePatientInput({ firstName: 'Marie' }))
      .toThrow(expect.objectContaining({ status: 400 }));
  });

  test('rejects a non-Haitian phone instead of storing it mangled', () => {
    expect(() => clinic.validatePatientInput({
      firstName: 'Marie', lastName: 'Jean', phone: '+1 202 555 0123',
    })).toThrow(expect.objectContaining({ status: 400 }));
  });

  test('normalizes phones into the encrypted identity payload', () => {
    const v = clinic.validatePatientInput({
      firstName: 'Marie', lastName: 'Jean', phone: '3456 7890',
    });
    expect(v.identity.phone).toBe('+50934567890');
  });
});

describe('sanitizeVitals', () => {
  test('keeps only allowlisted numeric keys', () => {
    expect(clinic.sanitizeVitals({
      temperatureC: '37.5', pulseBpm: 80, note: 'free text', spo2Pct: 98,
    })).toEqual({ temperatureC: 37.5, pulseBpm: 80, spo2Pct: 98 });
  });

  test('rejects a non-numeric vital', () => {
    expect(() => clinic.sanitizeVitals({ weightKg: 'heavy' }))
      .toThrow(expect.objectContaining({ status: 400 }));
  });
});

describe('registerPatient', () => {
  test('assigns the clinic sequence code, encrypts identity, indexes phone', async () => {
    mockQuery.mockResolvedValue({ rows: [{ role: 'clinician' }] });
    mockClientQuery.mockImplementation(async (sql, params) => {
      if (sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:CLINIC_ID}]};
      if (sql.includes('FROM clinic_staff')) return { rows: [{ role: 'clinician' }] };
      if (sql.includes('UPDATE clinics')) return { rows: [{ seq: 7 }] };
      if (sql.includes('gen_random_uuid')) return { rows: [{ id: '44444444-4444-4444-8444-444444444444' }] };
      if (sql.includes('INSERT INTO clinic_patients')) {
        return {
          rows: [{
            id: params[0], clinic_id: params[1], patient_code: params[2],
            identity_encrypted: params[3], phone_blind_index: params[4],
            clinical_profile_encrypted: params[5], sex: params[6],
            date_of_birth: params[7], age_years: params[8],
            blood_type: params[9], created_at: new Date(), updated_at: new Date(),
          }],
        };
      }
      return { rows: [] };
    });

    const patient = await clinic.registerPatient(CLINIC_ID, USER_ID, {
      firstName: 'Marie', lastName: 'Jean', phone: '3456 7890',
      allergies: 'Penicillin', sex:'female', dateOfBirth:'2000-01-01',ageYears:25,bloodType:'O+',
    });

    expect(patient.patientCode).toBe('P-00007');
    expect(patient.firstName).toBe('Marie');
    expect(patient.phone).toBe('+50934567890');
    expect(patient.allergies).toBe('Penicillin');
    expect(patient).toMatchObject({sex:'female',dateOfBirth:'2000-01-01',ageYears:25,bloodType:'O+'});

    const insert = mockClientQuery.mock.calls
      .find(([sql]) => sql.includes('INSERT INTO clinic_patients'));
    // Identity travels only inside the encrypted payload parameter.
    expect(insert[1][3]).toMatch(/^enc:/);
    expect(insert[1][4]).toBe('bi:contact-phone:+50934567890');
    expect(JSON.parse(insert[1][3].slice(4))).toMatchObject({sex:'female',dateOfBirth:'2000-01-01',ageYears:25});
    expect(JSON.parse(insert[1][5].slice(4))).toMatchObject({bloodType:'O+'});
    expect(insert[1].slice(6,10)).toEqual(['unknown',null,null,null]);
    // No parameter carries the raw phone outside the ciphertext payload.
    expect(insert[1].filter((p) => p === '+50934567890')).toHaveLength(0);
  });

  test('a non-member cannot register a patient', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await expect(clinic.registerPatient(CLINIC_ID, USER_ID, {
      firstName: 'Marie', lastName: 'Jean',
    })).rejects.toMatchObject({ status: 403 });
  });
});

describe('transitionVisit', () => {
  function visitRow(status) {
    return {
      id: '33333333-3333-4333-8333-333333333333', clinic_id: CLINIC_ID, patient_id: '44444444-4444-4444-8444-444444444444',
      visit_date: '2026-12-29', queue_token: 3, visit_type: 'walk_in',
      status, encounter_encrypted: null, vitals: {},
      clinician_user_id: null, checked_in_at: new Date(),
      started_at: null, completed_at: null,
    };
  }

  test('waiting cannot jump straight to completed', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (sql.includes('FROM clinic_staff')) return { rows: [{ role: 'clinician' }] };
      if (sql.includes('FROM clinic_visits')) return { rows: [visitRow('waiting')] };
      return { rows: [] };
    });
    mockClientQuery.mockImplementation(async (sql)=>{
      if(sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:CLINIC_ID}]};
      if(sql.includes('FROM clinic_patients')) return {rows:[{id:visitRow('waiting').patient_id}]};
      return mockQuery(sql);
    });
    await expect(clinic.transitionVisit(CLINIC_ID, USER_ID, '33333333-3333-4333-8333-333333333333', 'completed'))
      .rejects.toMatchObject({ status: 409 });
  });

  test('reception cannot start a consultation, a clinician can', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (sql.includes('FROM clinic_staff')) return { rows: [{ role: 'receptionist' }] };
      if (sql.includes('FROM clinic_visits')) return { rows: [visitRow('waiting')] };
      return { rows: [] };
    });
    await expect(clinic.transitionVisit(CLINIC_ID, USER_ID, '33333333-3333-4333-8333-333333333333', 'in_consultation'))
      .rejects.toMatchObject({ status: 403 });

    mockQuery.mockImplementation(async (sql, params) => {
      if (sql.includes('FROM clinic_staff')) return { rows: [{ role: 'clinician' }] };
      if (sql.includes('FROM clinic_visits')) return { rows: [visitRow('waiting')] };
      if (sql.includes('UPDATE clinic_visits')) {
        // Atomic compare-and-swap params: [status, visitId, clinicId,
        // expectedStatus, actorUserId].
        expect(params[3]).toBe('waiting');
        return { rows: [{ ...visitRow('in_consultation'), clinician_user_id: params[4] }] };
      }
      return { rows: [] };
    });
    mockClientQuery.mockImplementation(async (sql,params)=>{
      if(sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:CLINIC_ID}]};
      if(sql.includes('FROM clinic_patients')) return {rows:[{id:visitRow('waiting').patient_id}]};
      return mockQuery(sql,params);
    });
    const started = await clinic.transitionVisit(
      CLINIC_ID, USER_ID, '33333333-3333-4333-8333-333333333333', 'in_consultation');
    expect(started.status).toBe('in_consultation');
    expect(started.clinicianUserId).toBe(USER_ID);
  });
});

describe('findPatientByPhone', () => {
  test('rejects a non-Haitian phone before any lookup', async () => {
    mockQuery.mockResolvedValue({ rows: [{ role: 'nurse' }] });
    await expect(clinic.findPatientByPhone(CLINIC_ID, USER_ID, '202 555 0123'))
      .rejects.toMatchObject({ status: 400 });
  });
});

describe('registry contract', () => {
  const registry = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'security', 'dataClassificationRegistry.json'), 'utf8'));

  test('clinic patient payloads are envelope-encrypted, phones hashed', () => {
    const patients = registry.tables['public.clinic_patients'];
    expect(patients.identity_encrypted[1]).toBe('encrypted');
    expect(patients.clinical_profile_encrypted[1]).toBe('encrypted');
    expect(patients.phone_blind_index[1]).toBe('hashed');
    const visits = registry.tables['public.clinic_visits'];
    expect(visits.encounter_encrypted[1]).toBe('encrypted');
  });

  test('the clinic module adds zero plaintext debt', () => {
    expect(registry.header.summary.byProtection['plaintext-debt']).toBe(5599); // exact public-reference classification delta preserved
    const clinicDebt = (registry.debtBaseline || [])
      .filter((key) => key.includes('clinic'));
    expect(clinicDebt).toEqual([]);
  });

  test('no clinic table stores a plaintext name or phone column', () => {
    for (const table of ['public.clinic_patients', 'public.clinic_visits']) {
      for (const column of Object.keys(registry.tables[table])) {
        expect(column).not.toMatch(/^(first_name|last_name|phone|address|diagnosis|notes)$/);
      }
    }
  });
});
