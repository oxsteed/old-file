'use strict';

const mockQuery = jest.fn();
const mockTx = jest.fn();
jest.mock('../db', () => ({
  query: (...args) => mockQuery(...args),
  connect: async () => ({ query: (...args) => mockTx(...args), release: jest.fn() }),
}));
jest.mock('../utils/encryption', () => ({
  encrypt: (plaintext, aad) => JSON.stringify({ plaintext, aad }),
  decrypt: (ciphertext, aad) => {
    const parsed = JSON.parse(ciphertext);
    if (JSON.stringify(parsed.aad) !== JSON.stringify(aad)) throw Error('AAD mismatch');
    return parsed.plaintext;
  },
}));
jest.mock('../utils/blindIndex', () => ({ blindIndex: (_, __, value) => 'index:' + value }));
const svc = require('../services/clinicService');
const C = '11111111-1111-4111-8111-111111111111';
const U = '22222222-2222-4222-8222-222222222222';
const S = '33333333-3333-4333-8333-333333333333';
const T = '44444444-4444-4444-8444-444444444444';
const AP = '55555555-5555-4555-8555-555555555555';
const enc = (object, purpose, column, rowId) => JSON.stringify({
  plaintext: JSON.stringify(object), aad: { purpose, table: 'clinic_patients', column, rowId }
});
function chart(id, clinical = {}, details = {}) {
  const {sex='unknown',dateOfBirth=null,ageYears=null,bloodType=null,...legacy}=details;
  return {id,clinic_id:C,sex:'unknown',age_years:null,date_of_birth:null,blood_type:null,
    identity_encrypted:enc({firstName:'Test',lastName:'Patient',sex,dateOfBirth,ageYears},'contact','identity_encrypted',id),
    clinical_profile_encrypted:enc({...clinical,bloodType},'identity','clinical_profile_encrypted',id),
    ...legacy};
}
const matches = text => mockTx.mock.calls.filter(([sql]) => sql.includes(text));
function configureMerge(source, target) {
  mockTx.mockImplementation(async (sql) => {
    if (sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:C}]};
    if (sql.includes('FROM clinic_staff')) return { rows: [{ role: 'admin' }] };
    if (sql.includes('ORDER BY id FOR UPDATE')) return { rows: [source, target] };
    if (sql.includes('AS inconsistent_scope')) return { rows: [{ inconsistent_scope: false }] };
    return { rows: [], rowCount: 1 };
  });
}
beforeEach(() => {
  mockQuery.mockReset(); mockTx.mockReset();
  mockQuery.mockResolvedValue({ rows: [{ role: 'admin' }] });
});
test('merge reencrypts standing clinical profile with target AAD before moving all history', async () => {
  configureMerge(chart(S, { allergies: 'synthetic allergy', chronicConditions: 'synthetic condition' },
    { bloodType: 'O+', dateOfBirth:'2000-01-01', ageYears:25, sex:'female' }), chart(T, { notes: 'synthetic note' }));
  const result = await svc.mergePatients(C, U, S, T);
  expect(result.moved).toEqual({ visits: 1, appointments: 1, prescriptions: 1,
    dispenses: 1, lab_orders: 1, invoices: 1, reminders: 1 });
  const [, params] = matches('UPDATE clinic_patients SET identity_encrypted')[0];
  const stored = JSON.parse(params[1]);
  expect(stored.aad.rowId).toBe(T);
  expect(JSON.parse(stored.plaintext)).toEqual({
    allergies: 'synthetic allergy', chronicConditions: 'synthetic condition', notes: 'synthetic note', bloodType:'O+',
  });
  const contact=JSON.parse(params[0]);expect(contact.aad.rowId).toBe(T);
  expect(JSON.parse(contact.plaintext)).toMatchObject({sex:'female',dateOfBirth:'2000-01-01',ageYears:25});
  expect(params.slice(3,7)).toEqual(['unknown',null,null,null]);
  expect(matches('INSERT INTO clinic_access_log')).toHaveLength(2);
  expect(matches('COMMIT')).toHaveLength(1);
});
test.each([
  [chart(S, {}, { bloodType: 'A+' }), chart(T, {}, { bloodType: 'O+' }), 'bloodType'],
  [chart(S, { allergies: 'none' }), chart(T, { allergies: 'synthetic allergy' }), 'allergies'],
  [chart(S, {}, { dateOfBirth: '2000-01-01' }), chart(T, {}, { dateOfBirth: '2001-01-01' }), 'dateOfBirth'],
])('conflicting charts abort before mutation', async (source, target, key) => {
  configureMerge(source, target);
  await expect(svc.mergePatients(C, U, S, T)).rejects.toMatchObject({
    status: 409, code: 'CLINIC_CHART_RECONCILIATION_REQUIRED',
    message: expect.stringContaining(key),
  });
  expect(matches('UPDATE clinic_')).toHaveLength(0);
  expect(matches('ROLLBACK')).toHaveLength(1);
});
test('legacy nonempty demographics refuse merge before touching source or target',async()=>{
  configureMerge(chart(S,{}, {date_of_birth:'2000-01-01'}),chart(T));
  await expect(svc.mergePatients(C,U,S,T)).rejects.toMatchObject({status:409});
  expect(matches('UPDATE clinic_')).toHaveLength(0);expect(matches('ROLLBACK')).toHaveLength(1);
});
test('delete checks all patient history under the patient lock and refuses appointment-only chart', async () => {
  mockTx.mockImplementation(async (sql) => {
    if (sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:C}]};
    if (sql.includes('FROM clinic_staff')) return { rows: [{ role: 'admin' }] };
    if (sql.includes('FOR UPDATE')) return { rows: [{ id: S }] };
    if (sql.includes('SELECT * FROM clinic_patients')) return { rows: [chart(S)] };
    if (sql.includes('AS has_history')) return { rows: [{ has_history: true }] };
    return { rows: [] };
  });
  await expect(svc.deletePatient(C,U,S)).rejects.toMatchObject({ status: 409 });
  const [query] = matches('AS has_history')[0];
  for (const table of ['clinic_visits','clinic_appointments','clinic_reminders','clinic_prescriptions',
    'clinic_dispenses','clinic_invoices','clinic_lab_orders']) expect(query).toContain(table);
  expect(matches('FOR UPDATE')).toHaveLength(1);
  expect(matches('SET deleted_at')).toHaveLength(0);
});
test('standing clinical-only chart cannot be deleted', async () => {
  mockTx.mockImplementation(async (sql) => {
    if (sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:C}]};
    if (sql.includes('FROM clinic_staff')) return { rows: [{ role: 'admin' }] };
    if (sql.includes('FOR UPDATE')) return { rows: [{ id: S }] };
    if (sql.includes('SELECT * FROM clinic_patients')) return { rows: [chart(S, { allergies: 'synthetic allergy' })] };
    return { rows: [] };
  });
  await expect(svc.deletePatient(C,U,S)).rejects.toMatchObject({ status: 409 });
  expect(matches('SET deleted_at')).toHaveLength(0);
});
test('receptionist cannot create or update standing clinical profile or blood type', async () => {
  mockQuery.mockResolvedValue({ rows: [{ role: 'receptionist' }] });
  const identity = { firstName: 'Test', lastName: 'Patient' };
  await expect(svc.registerPatient(C,U,{ ...identity, allergies:'synthetic' })).rejects.toMatchObject({ status: 403 });
  await expect(svc.registerPatient(C,U,{ ...identity, bloodType:'O+' })).rejects.toMatchObject({ status: 403 });
  await expect(svc.updatePatient(C,U,S,{ bloodType:'O+' })).rejects.toMatchObject({ status: 403 });
  expect(mockTx).not.toHaveBeenCalled();
});
test('appointment board excludes unrelated roles; direct mutation cannot manufacture arrived status', async () => {
  mockQuery.mockResolvedValue({ rows: [{ role:'cashier' }] });
  mockTx.mockImplementation(async sql=>{
    if(sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:C}]};
    if(sql.includes('FROM clinic_staff')) return {rows:[{role:'cashier'}]};
    if(sql==='BEGIN'||sql==='ROLLBACK') return {rows:[]};
    throw Error('unexpected patient/child access');
  });
  await expect(svc.listAppointments(C,U,'2026-12-29')).rejects.toMatchObject({ status:403 });
  await expect(svc.listOverdueAppointments(C,U)).rejects.toMatchObject({ status:403 });
  await expect(svc.setAppointmentStatus(C,U,AP,'arrived')).rejects.toMatchObject({ status:400 });
  expect(matches('ROLLBACK')).toHaveLength(2);
  expect(matches('clinic_appointments')).toHaveLength(0);
});
test('appointment booking and check-in reject an inactive patient before any child insert', async () => {
  mockTx.mockImplementation(async sql => {
    if (sql.includes('SELECT id FROM clinics WHERE')) return {rows:[{id:C}]};
    if (sql.includes('FROM clinic_staff')) return {rows:[{role:'admin'}]};
    if (sql.includes('local_date')) return { rows: [{ local_date:'2026-12-29' }] };
    return { rows: [] };
  });
  await expect(svc.bookAppointment(C,U,{ patientId:S,date:'2026-12-29' })).rejects.toMatchObject({ status:404 });
  await expect(svc.checkInVisit(C,U,{ patientId:S })).rejects.toMatchObject({ status:404 });
  expect(matches('FOR UPDATE').filter(([sql])=>sql.includes('clinic_patients'))).toHaveLength(2);
  expect(matches('INSERT INTO clinic_')).toHaveLength(0);
});
test('staff mutation rechecks actor role after serializing with owner transfer', async () => {
  mockTx.mockImplementation(async sql => {
    if (sql.includes('FROM clinics')) return { rows: [{ id:C }] };
    if (sql.includes('FROM clinic_staff')) return { rows: [{ role:'admin' }] };
    return { rows: [] };
  });
  mockQuery.mockResolvedValue({ rows: [{ role:'owner' }] });
  await expect(svc.addStaffMember(C,U,{ userId:T,role:'admin' })).rejects.toMatchObject({ status:403 });
  expect(matches('FOR UPDATE')).toHaveLength(1);
  expect(matches('INSERT INTO clinic_staff')).toHaveLength(0);
});
