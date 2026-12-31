'use strict';

/**
 * Clinic service behavior against a real migrated disposable PostgreSQL
 * (goal_9dcda01bcd86): the 2026-12-29 review fix batch. Covers patient
 * correction with its role split, atomic visit transitions, the queue
 * projection (a damaged encounter row cannot take the board down), staff
 * owner protections and deactivation, and input validation that must
 * fail as 400s rather than database 500s. Real envelope encryption via
 * the shared test key from __tests__/setup.js.
 */

jest.unmock('pg');
const {randomUUID}=require('node:crypto');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('CLINIC_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;

const describeDatabase = database ? describe : describe.skip;

jest.setTimeout(60000);

// Service date rules use the clinic's calendar (not the runner's UTC day).
// Extract that local day first, then add civil days without DST hour math.
function clinicCalendarDate(timezone, offset = 0, instant = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instant).map(({ type, value }) => [type, value]));
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1,
    Number(parts.day) + offset)).toISOString().slice(0, 10);
}

test.each([
  ['America/Port-au-Prince', '2026-12-30T00:43:59Z', 0, '2026-12-29'],
  ['America/Port-au-Prince', '2026-12-30T00:43:59Z', -1, '2026-12-28'],
  ['America/New_York', '2026-03-08T04:30:00Z', 2, '2026-03-09'],
  ['Asia/Tokyo', '2026-12-31T16:00:00Z', 0, '2027-01-01'],
])('clinic fixture calendar day in %s at %s plus %i is %s', (timezone, instant, offset, expected) => {
  expect(clinicCalendarDate(timezone, offset, new Date(instant))).toBe(expected);
});

test('clinic service DB tests require an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('clinic service (real DB)', () => {
  let pool;
  let clinic;
  const svc = require('../services/clinicService');
  const { blindIndex } = require('../utils/blindIndex');
  const runId = `clisvc-${Date.now().toString(36)}`;
  const users = {};
  const clinicDay = (offset = 0) => clinicCalendarDate(clinic.timezone, offset);

  async function makeUser(key, firstName) {
    const email = `${runId}-${key}@example.invalid`;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, email_blind_index)
       VALUES ($1, 'x', $2, 'Test', $3) RETURNING id`,
      [email, firstName, blindIndex('contact-email', 'email', email)]
    );
    users[key] = { id: rows[0].id, email };
    return users[key];
  }

  beforeAll(async () => {
    pool = require('../db');
    await makeUser('owner', 'Owner');
    await makeUser('admin', 'Admin');
    await makeUser('clinician', 'Claire');
    await makeUser('receptionist', 'Rita');
    await makeUser('secondAdmin', 'Second');
    await makeUser('pharmacist', 'Pharma');
    await makeUser('cashier', 'Katia');
    await makeUser('lab', 'Lubin');
    await makeUser('nurse', 'Nadia');
    clinic = await svc.createClinic(users.owner.id, {
      name: `Clinic ${runId}`, commune: 'Delmas', department: 'Ouest',
    });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.clinician.id, role: 'clinician' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.receptionist.id, role: 'receptionist' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.admin.id, role: 'admin' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.pharmacist.id, role: 'pharmacist' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.cashier.id, role: 'cashier' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.lab.id, role: 'lab' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.nurse.id, role: 'nurse' });
  });

  afterAll(async () => {
    await pool.query('DELETE FROM clinic_payments WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_invoice_lines WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_access_log WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_reminders WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_lab_result_amendments WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_lab_orders WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_lab_tests WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_invoices WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_stock_movements WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_dispenses WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_stock_lots WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_prescriptions WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_medications WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_appointments WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_visits WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_patients WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_daily_counters WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinic_staff WHERE clinic_id = $1', [clinic.id]);
    await pool.query('DELETE FROM clinics WHERE id = $1', [clinic.id]);
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${runId}-%`]);
    await pool.end();
  });

  test('staff: email resolution, owner protections, deactivation ends access', async () => {
    // Add by email resolves through the blind index.
    const added = await svc.addStaffMember(clinic.id, users.owner.id,
      { email: users.secondAdmin.email, role: 'nurse' });
    expect(added.role).toBe('nurse');
    // Nobody can grant the owner role through this API.
    await expect(svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.secondAdmin.id, role: 'owner' }))
      .rejects.toMatchObject({ status: 403 });
    // An admin cannot demote the owner or grant admin.
    await expect(svc.addStaffMember(clinic.id, users.admin.id,
      { userId: users.owner.id, role: 'nurse' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.addStaffMember(clinic.id, users.admin.id,
      { userId: users.secondAdmin.id, role: 'admin' }))
      .rejects.toMatchObject({ status: 403 });
    // The owner can grant admin.
    const promoted = await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.secondAdmin.id, role: 'admin' });
    expect(promoted.role).toBe('admin');
    // Staff list is visible to owner and admin.
    const staff = await svc.listStaff(clinic.id, users.owner.id);
    expect(staff.map((s) => s.role)).toContain('owner');
    expect(staff.find((s) => s.userId === users.clinician.id).firstName).toBe('Claire');
    // Deactivation ends access immediately.
    await svc.deactivateStaffMember(clinic.id, users.owner.id, users.secondAdmin.id);
    await expect(svc.listQueue(clinic.id, users.secondAdmin.id))
      .rejects.toMatchObject({ status: 403 });
    // The owner row cannot be deactivated.
    await expect(svc.deactivateStaffMember(clinic.id, users.admin.id, users.owner.id))
      .rejects.toMatchObject({ status: 403 });
  });

  test('patient correction: role split, allergy update, phone re-keying', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Marie', lastName: 'Jean', phone: '3456 7890',
    });
    expect(patient.patientCode).toMatch(/^P-\d{5}$/);
    // Front desk cannot touch the clinical profile.
    await expect(svc.updatePatient(clinic.id, users.receptionist.id, patient.id,
      { allergies: 'Penicillin' })).rejects.toMatchObject({ status: 403 });
    // Clinical staff record the allergy learned during care.
    const updated = await svc.updatePatient(clinic.id, users.clinician.id, patient.id,
      { allergies: 'Penicillin' });
    expect(updated.allergies).toBe('Penicillin');
    // Front desk corrects the phone; the blind index follows.
    const rekeyed = await svc.updatePatient(clinic.id, users.receptionist.id, patient.id,
      { phone: '4456 7890' });
    expect(rekeyed.phone).toBe('+50944567890');
    const byNew = await svc.findPatientByPhone(clinic.id, users.receptionist.id, '44567890');
    expect(byNew.map((p) => p.id)).toContain(patient.id);
    const byOld = await svc.findPatientByPhone(clinic.id, users.receptionist.id, '34567890');
    expect(byOld.map((p) => p.id)).not.toContain(patient.id);
  });

  test('validation fails as 400, not as a database 500', async () => {
    await expect(svc.createClinic(users.owner.id,
      { name: 'Bad TZ', timezone: 'Not/AZone' }))
      .rejects.toMatchObject({ status: 400 });
    await expect(svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Future', lastName: 'Baby', dateOfBirth: '2999-01-01',
    })).rejects.toMatchObject({ status: 400 });
    await expect(svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Bad', lastName: 'Blood', bloodType: 'X-',
    })).rejects.toMatchObject({ status: 400 });
    await expect(svc.getPatient(clinic.id, users.owner.id, 'not-a-uuid'))
      .rejects.toMatchObject({ status: 400 });
    await expect(svc.listQueue(clinic.id, users.owner.id, '29/12/2026'))
      .rejects.toMatchObject({ status: 400 });
  });

  test('transitions are atomic: complete and cancel cannot both win', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Jean', lastName: 'Baptiste', phone: '3555 0101',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, visitType: 'walk_in', chiefComplaint: 'Headache',
    });
    // Out-of-range vitals are refused at check-in.
    await expect(svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, vitals: { temperatureC: 900 },
    })).rejects.toMatchObject({ status: 400 });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    const results = await Promise.allSettled([
      svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'completed'),
      svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'cancelled'),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0].reason).toMatchObject({ status: 409 });
    const visits = await svc.listPatientVisits(clinic.id, users.clinician.id, patient.id);
    const finalVisit = visits.find((v) => v.id === visit.id);
    expect(finalVisit.status).toBe(won[0].value.status);
  });

  test('encounter: vitals merge, no-show visits are closed to edits', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Anaise', lastName: 'Pierre', phone: '3666 0202',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Fever',
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    let saved = await svc.recordEncounter(clinic.id, users.clinician.id, visit.id, {
      vitals: { temperatureC: 38.4 },
    });
    expect(saved.vitals.temperatureC).toBe(38.4);
    saved = await svc.recordEncounter(clinic.id, users.clinician.id, visit.id, {
      vitals: { pulseBpm: 96 },
    });
    expect(saved.vitals.temperatureC).toBe(38.4);
    expect(saved.vitals.pulseBpm).toBe(96);
    const {rows:[stored]}=await pool.query('SELECT encounter_encrypted,vitals FROM clinic_visits WHERE id=$1',[visit.id]);
    expect(stored.vitals).toEqual({});
    const {decrypt}=require('../utils/encryption');
    expect(JSON.parse(decrypt(stored.encounter_encrypted,{purpose:'identity',table:'clinic_visits',column:'encounter_encrypted',rowId:visit.id}))).toMatchObject({
      chiefComplaint:'Fever',vitals:{temperatureC:38.4,pulseBpm:96}
    });
    await expect(pool.query("UPDATE clinic_visits SET vitals='{\"pulseBpm\":96}'::jsonb WHERE id=$1",[visit.id]))
      .rejects.toMatchObject({code:'23514'});
    const metadata=await svc.listPatientVisits(clinic.id,users.receptionist.id,patient.id);
    expect(metadata.find(x=>x.id===visit.id)).not.toHaveProperty('vitals');
    const clinical=await svc.listPatientVisits(clinic.id,users.clinician.id,patient.id);
    expect(clinical.find(x=>x.id===visit.id).vitals).toEqual({temperatureC:38.4,pulseBpm:96});

    const ghost = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, allowDuplicate: true,
    });
    await svc.transitionVisit(clinic.id, users.receptionist.id, ghost.id, 'no_show');
    await expect(svc.recordEncounter(clinic.id, users.clinician.id, ghost.id, {
      diagnosis: 'Should not stick',
    })).rejects.toMatchObject({ status: 409 });
  });

  test('settings: owner and admin correct the clinic profile; bad values refused', async () => {
    const saved = await svc.updateClinicSettings(clinic.id, users.admin.id, {
      name: 'Clinique Espoir Renamed', commune: 'Pétion-Ville',
      defaultCurrency: 'USD', timezone: 'America/New_York',
    });
    expect(saved.name).toBe('Clinique Espoir Renamed');
    expect(saved.commune).toBe('Pétion-Ville');
    expect(saved.default_currency).toBe('USD');
    expect(saved.timezone).toBe('America/New_York');
    await expect(svc.updateClinicSettings(clinic.id, users.admin.id, {
      timezone: 'Not/AZone',
    })).rejects.toMatchObject({ status: 400 });
    await expect(svc.updateClinicSettings(clinic.id, users.admin.id, {
      defaultCurrency: 'EUR',
    })).rejects.toMatchObject({ status: 400 });
    await expect(svc.updateClinicSettings(clinic.id, users.receptionist.id, {
      name: 'Nope',
    })).rejects.toMatchObject({ status: 403 });
    // Restore the values the rest of the suite assumes.
    await svc.updateClinicSettings(clinic.id, users.owner.id, {
      name: 'Clinique Espoir', commune: 'Delmas',
      defaultCurrency: 'HTG', timezone: 'America/Port-au-Prince',
    });
  });

  test('ownership: only the owner transfers, to an active staff member', async () => {
    // A separate clinic so the shared fixture clinic keeps its owner.
    const clinic2 = await svc.createClinic(users.secondAdmin.id, {
      name: 'Clinique Transfert', defaultCurrency: 'HTG',
    });
    try {
      await svc.addStaffMember(clinic2.id, users.secondAdmin.id, {
        userId: users.cashier.id, role: 'cashier',
      });
      // An admin who is not the owner cannot transfer.
      await expect(svc.transferClinicOwnership(clinic2.id, users.admin.id,
        users.cashier.id)).rejects.toMatchObject({ status: 403 });
      // The new owner must already be on staff.
      await expect(svc.transferClinicOwnership(clinic2.id, users.secondAdmin.id,
        users.lab.id)).rejects.toMatchObject({ status: 409 });
      const result = await svc.transferClinicOwnership(
        clinic2.id, users.secondAdmin.id, users.cashier.id);
      expect(result.ownerUserId).toBe(users.cashier.id);
      const cashierClinics = await svc.listMyClinics(users.cashier.id);
      expect(cashierClinics.find((c) => c.id === clinic2.id).role).toBe('owner');
      const formerClinics = await svc.listMyClinics(users.secondAdmin.id);
      expect(formerClinics.find((c) => c.id === clinic2.id).role).toBe('admin');
      // The former owner cannot transfer it back.
      await expect(svc.transferClinicOwnership(clinic2.id, users.secondAdmin.id,
        users.secondAdmin.id)).rejects.toMatchObject({ status: 403 });
    } finally {
      await pool.query('DELETE FROM clinics WHERE id = $1', [clinic2.id]);
    }
  });

  test('patients: merge moves the whole history; delete only takes an empty chart', async () => {
    const survivor = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Survivor', lastName: 'Chart', phone: '3777 4141',
    });
    const duplicate = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Survivor', lastName: 'Chart', phone: '3777 4141',
    });
    await svc.updatePatient(clinic.id, users.clinician.id, duplicate.id,
      { allergies: 'Synthetic allergy', chronicConditions: 'Synthetic condition' });
    const dupVisit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: duplicate.id, chiefComplaint: 'Fever',
    });
    // A chart with history refuses deletion and names the merge path.
    await expect(svc.deletePatient(clinic.id, users.admin.id, duplicate.id))
      .rejects.toMatchObject({ status: 409 });
    // Reception cannot merge or delete.
    await expect(svc.mergePatients(clinic.id, users.receptionist.id,
      duplicate.id, survivor.id)).rejects.toMatchObject({ status: 403 });
    const merged = await svc.mergePatients(clinic.id, users.admin.id,
      duplicate.id, survivor.id);
    expect(merged.moved.visits).toBe(1);
    const survivorVisits = await svc.listPatientVisits(
      clinic.id, users.clinician.id, survivor.id);
    expect(survivorVisits.map((v) => v.id)).toContain(dupVisit.id);
    const mergedChart = await svc.getPatient(clinic.id, users.clinician.id, survivor.id);
    expect(mergedChart.allergies).toBe('Synthetic allergy');
    expect(mergedChart.chronicConditions).toBe('Synthetic condition');
    // The source chart no longer opens; its code answers with the
    // surviving chart's id through the merge pointer.
    await expect(svc.getPatient(clinic.id, users.clinician.id, duplicate.id))
      .rejects.toMatchObject({ status: 404 });
    const byCode = await svc.findPatientByCode(
      clinic.id, users.receptionist.id, duplicate.patientCode);
    expect(byCode.mergedIntoPatientId).toBe(survivor.id);
    // Merging again, or into itself, is refused.
    await expect(svc.mergePatients(clinic.id, users.admin.id,
      duplicate.id, survivor.id)).rejects.toMatchObject({ status: 409 });
    await expect(svc.mergePatients(clinic.id, users.admin.id,
      survivor.id, survivor.id)).rejects.toMatchObject({ status: 400 });

    // An empty chart deletes cleanly.
    const empty = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Mistake', lastName: 'Entry', phone: '3777 4343',
    });
    const deleted = await svc.deletePatient(clinic.id, users.owner.id, empty.id);
    expect(deleted.deleted).toBe(true);
    await expect(svc.getPatient(clinic.id, users.clinician.id, empty.id))
      .rejects.toMatchObject({ status: 404 });
  });

  test('check-in: a second open visit the same day needs an explicit override', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Double', lastName: 'Desk', phone: '3777 3131',
    });
    const first = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id,
    });
    const dup = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id,
    }).catch((e) => e);
    expect(dup.status).toBe(409);
    expect(dup.code).toBe('DUPLICATE_CHECKIN');
    expect(dup.details.tokenNumber).toBe(first.queueToken);
    const second = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, allowDuplicate: true,
    });
    expect(second.queueToken).toBe(first.queueToken + 1);
    // Once both visits close, a fresh check-in needs no override.
    await svc.transitionVisit(clinic.id, users.receptionist.id, first.id, 'no_show');
    await svc.transitionVisit(clinic.id, users.receptionist.id, second.id, 'no_show');
    const third = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id,
    });
    expect(third.queueToken).toBe(second.queueToken + 1);
  });

  test('encounter: concurrent nurse and clinician saves both survive', async () => {
    // Second review finding 1: the merge must serialize on the visit
    // row lock, so a vitals save and a notes save issued at the same
    // moment merge onto each other's committed state.
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Manno', lastName: 'Charles', phone: '3777 0303',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Cough',
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    await Promise.all([
      svc.recordEncounter(clinic.id, users.nurse.id, visit.id, {
        vitals: { temperatureC: 39.1, pulseBpm: 110 },
      }),
      svc.recordEncounter(clinic.id, users.clinician.id, visit.id, {
        diagnosis: 'Pneumonia', treatmentNotes: 'Amoxicillin 500mg',
      }),
    ]);
    const visits = await svc.listPatientVisits(clinic.id, users.clinician.id, patient.id);
    const saved = visits.find((v) => v.id === visit.id);
    expect(saved.vitals.temperatureC).toBe(39.1);
    expect(saved.vitals.pulseBpm).toBe(110);
    expect(saved.diagnosis).toBe('Pneumonia');
    expect(saved.treatmentNotes).toBe('Amoxicillin 500mg');
    expect(saved.chiefComplaint).toBe('Cough');
  });

  test('patient lifecycle: conflicting evidence remains intact, appointment/delete and duplicate check-in serialize', async () => {
    const source = await svc.registerPatient(clinic.id, users.clinician.id, {
      firstName: 'Conflict', lastName: 'Chart', bloodType: 'A+', allergies: 'Synthetic allergy',
    });
    const target = await svc.registerPatient(clinic.id, users.clinician.id, {
      firstName: 'Conflict', lastName: 'Chart', bloodType: 'O+',
    });
    await expect(svc.mergePatients(clinic.id, users.owner.id, source.id, target.id))
      .rejects.toMatchObject({ status: 409, code: 'CLINIC_CHART_RECONCILIATION_REQUIRED' });
    expect((await svc.getPatient(clinic.id, users.clinician.id, source.id)).allergies)
      .toBe('Synthetic allergy');
    expect((await svc.getPatient(clinic.id, users.clinician.id, target.id)).bloodType).toBe('O+');

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Appointment', lastName: 'Race',
    });
    const future = '2099-01-01';
    const concurrent = await Promise.allSettled([
      svc.bookAppointment(clinic.id, users.receptionist.id, { patientId: patient.id, date: future }),
      svc.deletePatient(clinic.id, users.owner.id, patient.id),
    ]);
    expect(concurrent.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect([404,409]).toContain(concurrent.find(r => r.status === 'rejected').reason.status);
    const state = await pool.query(
      `SELECT p.deleted_at, EXISTS (SELECT 1 FROM clinic_appointments a
        WHERE a.patient_id = p.id) AS booked
        FROM clinic_patients p WHERE p.id = $1`, [patient.id]);
    expect(Boolean(state.rows[0].deleted_at)).toBe(!state.rows[0].booked);

    const checkins = await Promise.allSettled([
      svc.checkInVisit(clinic.id, users.receptionist.id, { patientId: target.id }),
      svc.checkInVisit(clinic.id, users.receptionist.id, { patientId: target.id }),
    ]);
    expect(checkins.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(checkins.find(r => r.status === 'rejected').reason)
      .toMatchObject({ status: 409, code: 'DUPLICATE_CHECKIN' });
  });

  test('appointments: book, list, arrive into the queue, cancel, no-show', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Rose', lastName: 'Casseus', phone: '3888 0404',
    });
    const today = clinicDay();
    // Past bookings are refused.
    await expect(svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: '2020-01-01',
    })).rejects.toMatchObject({ status: 400 });
    const appt = await svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: today, time: '09:30', reason: 'Prenatal check',
    });
    expect(appt.status).toBe('scheduled');
    expect(appt.patientCode).toBe(patient.patientCode);
    expect(appt.reason).toBeNull();
    const listed = await svc.listAppointments(clinic.id, users.receptionist.id, today);
    expect(listed.map((a) => a.id)).toContain(appt.id);
    expect(listed.find(a=>a.id===appt.id).reason).toBeNull();
    const clinicalAppointments=await svc.listAppointments(clinic.id,users.clinician.id,today);
    expect(clinicalAppointments.find(a=>a.id===appt.id).reason).toBe('Prenatal check');
    // Arrival converts to a same-day appointment visit in the queue.
    const { appointment, visit } = await svc.arriveAppointment(
      clinic.id, users.receptionist.id, appt.id);
    expect(appointment.status).toBe('arrived');
    expect(appointment.arrivedVisitId).toBe(visit.id);
    expect(visit.visitType).toBe('appointment');
    expect(visit).not.toHaveProperty('chiefComplaint');
    const clinicalHistory=await svc.listPatientVisits(clinic.id, users.clinician.id, patient.id);
    expect(clinicalHistory.find(x=>x.id===visit.id).chiefComplaint).toBe('Prenatal check');
    const queue = await svc.listQueue(clinic.id, users.receptionist.id);
    expect(queue.map((v) => v.id)).toContain(visit.id);
    // A second arrival is refused.
    await expect(svc.arriveAppointment(clinic.id, users.receptionist.id, appt.id))
      .rejects.toMatchObject({ status: 409 });
    // Cancel and no-show are one-way from scheduled.
    const second = await svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: today,
    });
    const cancelled = await svc.setAppointmentStatus(
      clinic.id, users.receptionist.id, second.id, 'cancelled');
    expect(cancelled.status).toBe('cancelled');
    await expect(svc.setAppointmentStatus(
      clinic.id, users.receptionist.id, second.id, 'no_show'))
      .rejects.toMatchObject({ status: 409 });
  });

  test('appointments: double arrival creates one visit; cancel and no-show close the reminder', async () => {
    const reminders = require('../services/clinicReminderService');
    const daysFromNow = clinicDay;

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Guerda', lastName: 'Toussaint', phone: '3999 0808',
    });
    const appt = await svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: daysFromNow(1), time: '09:30', reason: 'Dressing change',
    });
    // Two front-desk staff arrive the patient at the same moment:
    // exactly one visit lands on the queue (second review finding 5).
    const results = await Promise.allSettled([
      svc.arriveAppointment(clinic.id, users.receptionist.id, appt.id),
      svc.arriveAppointment(clinic.id, users.receptionist.id, appt.id),
    ]);
    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toMatchObject({ status: 409 });
    const queue = await svc.listQueue(clinic.id, users.receptionist.id);
    expect(queue.filter((v) => v.patientId === patient.id)).toHaveLength(1);
    // Arrival closed the booking's reminder (finding 6).
    let mine = await reminders.listPatientReminders(clinic.id, users.receptionist.id, patient.id);
    const apptReminder = mine.find((r) => r.appointmentId === appt.id);
    expect(apptReminder.status).toBe('done');

    // A cancelled appointment takes its reminder down with it.
    const appointmentInput={operationId:randomUUID(),patientId:patient.id,date:daysFromNow(2),time:'10:00'};
    const appt2 = await svc.bookAppointment(clinic.id, users.receptionist.id, appointmentInput);
    expect(await svc.bookAppointment(clinic.id,users.receptionist.id,appointmentInput)).toMatchObject({id:appt2.id,replayed:true});
    await svc.setAppointmentStatus(clinic.id, users.receptionist.id, appt2.id, 'cancelled');
    mine = await reminders.listPatientReminders(clinic.id, users.receptionist.id, patient.id);
    expect(mine.find((r) => r.appointmentId === appt2.id).status).toBe('cancelled');
    const due = await reminders.listDueReminders(clinic.id, users.receptionist.id, { days: 7 });
    expect(due.map((r) => r.appointmentId)).not.toContain(appt2.id);

    // Same for a no-show.
    const appt3 = await svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: daysFromNow(3), time: '11:00',
    });
    await expect(svc.setAppointmentStatus(clinic.id, users.receptionist.id, appt3.id, 'no_show')).rejects.toMatchObject({status:409});
    await pool.query('UPDATE clinic_appointments SET appointment_date=$2 WHERE id=$1',[appt3.id,daysFromNow(-1)]);
    await svc.setAppointmentStatus(clinic.id, users.receptionist.id, appt3.id, 'no_show');
    mine = await reminders.listPatientReminders(clinic.id, users.receptionist.id, patient.id);
    expect(mine.find((r) => r.appointmentId === appt3.id).status).toBe('cancelled');
  });

  test('stale work surfaces: yesterday\'s open visits and missed appointments are listed', async () => {
    // Second review finding 8: both boards default to today, so
    // work left open overnight needs its own surface.
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Yvenie', lastName: 'Lafleur', phone: '3111 1212',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Late arrival',
    });
    const today = clinicDay();
    const appt = await svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: today, time: '08:00',
    });
    // Backdate both rows to yesterday, as the end of a clinic day
    // would leave them.
    await pool.query(
      `UPDATE clinic_visits SET visit_date = (NOW() AT TIME ZONE 'America/Port-au-Prince')::date - 1
        WHERE id = $1`, [visit.id]);
    await pool.query(
      `UPDATE clinic_appointments SET appointment_date = (NOW() AT TIME ZONE 'America/Port-au-Prince')::date - 1
        WHERE id = $1`, [appt.id]);
    const queueToday = await svc.listQueue(clinic.id, users.receptionist.id);
    expect(queueToday.map((v) => v.id)).not.toContain(visit.id);
    const stale = await svc.listStaleVisits(clinic.id, users.receptionist.id);
    const staleVisit = stale.find((v) => v.id === visit.id);
    expect(staleVisit).toBeTruthy();
    expect(staleVisit.patientCode).toBe(patient.patientCode);
    const overdue = await svc.listOverdueAppointments(clinic.id, users.receptionist.id);
    expect(overdue.map((a) => a.id)).toContain(appt.id);
    // The stale visit still works through the normal transitions.
    const closed = await svc.transitionVisit(clinic.id, users.receptionist.id, visit.id, 'no_show');
    expect(closed.status).toBe('no_show');
    const staleAfter = await svc.listStaleVisits(clinic.id, users.receptionist.id);
    expect(staleAfter.map((v) => v.id)).not.toContain(visit.id);
  });

  test('pharmacy: FEFO dispense, expired lots refused, void returns stock', async () => {
    const pharmacy = require('../services/clinicPharmacyService');
    const daysFromNow = clinicDay;
    // Catalog dedupe is case-insensitive on name + strength + form.
    const med = await pharmacy.createMedication(clinic.id, users.pharmacist.id, {
      name: 'Paracetamol', strength: '500mg', form: 'tablet',
      unitLabel: 'tablet', reorderThreshold: 25,
    });
    await expect(pharmacy.createMedication(clinic.id, users.pharmacist.id, {
      name: 'paracetamol', strength: '500mg', form: 'tablet',
    })).rejects.toMatchObject({ status: 409 });
    // Clinicians prescribe but do not run the stock room.
    await expect(pharmacy.receiveStock(clinic.id, users.clinician.id, med.id, {
      quantity: 5,
    })).rejects.toMatchObject({ status: 403 });

    const receiptInput={operationId:randomUUID(),quantity:50,batchNumber:'B-SOON',expiresOn:daysFromNow(10)};
    const lotSoon = await pharmacy.receiveStock(clinic.id, users.pharmacist.id, med.id, receiptInput);
    expect(await pharmacy.receiveStock(clinic.id,users.pharmacist.id,med.id,receiptInput)).toMatchObject({id:lotSoon.id,replayed:true});
    expect(await svc.lookupMutationReceipt(clinic.id,users.pharmacist.id,{kind:'receive',operationId:receiptInput.operationId})).toEqual({recorded:true,kind:'receive',operationId:receiptInput.operationId,status:'completed'});
    expect(await svc.lookupMutationReceipt(clinic.id,users.owner.id,{kind:'receive',operationId:receiptInput.operationId})).toEqual({recorded:false});
    await expect(pharmacy.receiveStock(clinic.id,users.pharmacist.id,med.id,{...receiptInput,quantity:51})).rejects.toMatchObject({status:409});
    const lotLater = await pharmacy.receiveStock(clinic.id, users.pharmacist.id, med.id, {
      quantity: 100, batchNumber: 'B-LATER', expiresOn: daysFromNow(200),
    });
    await pharmacy.receiveStock(clinic.id, users.pharmacist.id, med.id, {
      quantity: 40, batchNumber: 'B-OLD', expiresOn: daysFromNow(-1),
    });
    let catalog = await pharmacy.listMedications(clinic.id, users.pharmacist.id);
    let summary = catalog.find((m) => m.id === med.id);
    expect(summary.usableStock).toBe(150);
    expect(summary.expiredStock).toBe(40);

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Paul', lastName: 'Medecin', phone: '3999 0505',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Pain',
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    const rxInput={operationId:randomUUID(), medicationId:med.id, quantity:60,dosage:'1 tablet',frequency:'3x daily'};
    const rx = await pharmacy.prescribe(clinic.id, users.clinician.id, visit.id, rxInput);
    expect(await pharmacy.prescribe(clinic.id,users.clinician.id,visit.id,rxInput)).toMatchObject({id:rx.id,replayed:true});
    expect(rx.status).toBe('pending');
    expect(rx.instructions.dosage).toBe('1 tablet');

    // FEFO: the soonest-expiring usable lot empties first.
    const first = await pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx.id, quantity: 30,
    });
    expect(first.allocations).toEqual([{ lotId: lotSoon.id, quantity: 30 }]);
    expect(first.prescription.status).toBe('partially_dispensed');
    const second = await pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx.id, quantity: 30,
    });
    expect(second.allocations).toEqual([
      { lotId: lotSoon.id, quantity: 20 },
      { lotId: lotLater.id, quantity: 10 },
    ]);
    expect(second.prescription.status).toBe('dispensed');
    expect(second.prescription.quantityDispensed).toBe(60);
    // Nothing remains on the prescription.
    await expect(pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx.id, quantity: 1,
    })).rejects.toMatchObject({ status: 409 });

    // Over-dispensing against a fresh prescription is refused.
    const rx2 = await pharmacy.prescribe(clinic.id, users.clinician.id, visit.id, {
      medicationId: med.id, quantity: 10,
    });
    await expect(pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx2.id, quantity: 11,
    })).rejects.toMatchObject({ status: 400 });

    // A dispense the stock cannot satisfy fails closed: nothing moves.
    const rx3 = await pharmacy.prescribe(clinic.id, users.clinician.id, visit.id, {
      medicationId: med.id, quantity: 5000,
    });
    await expect(pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx3.id, quantity: 5000,
    })).rejects.toMatchObject({ status: 409 });
    catalog = await pharmacy.listMedications(clinic.id, users.pharmacist.id);
    summary = catalog.find((m) => m.id === med.id);
    expect(summary.usableStock).toBe(90);

    // Reception cannot dispense.
    await expect(pharmacy.dispense(clinic.id, users.receptionist.id, { operationId:randomUUID(),
      prescriptionId: rx2.id, quantity: 5,
    })).rejects.toMatchObject({ status: 403 });

    // Voiding returns units to the original lots and reopens the rx.
    const dispensed = await pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx2.id, quantity: 10,
    });
    expect(dispensed.prescription.status).toBe('dispensed');
    const voided = await pharmacy.voidDispense(clinic.id, users.pharmacist.id,
      dispensed.dispense.id, { reason: 'Patient declined' });
    expect(voided.dispense.status).toBe('voided');
    expect(voided.prescription.status).toBe('pending');
    expect(voided.prescription.quantityDispensed).toBe(0);
    catalog = await pharmacy.listMedications(clinic.id, users.pharmacist.id);
    summary = catalog.find((m) => m.id === med.id);
    expect(summary.usableStock).toBe(90);

    // Expired stock is never dispensed.
    const oldMed = await pharmacy.createMedication(clinic.id, users.pharmacist.id, {
      name: 'Old Syrup', form: 'syrup', unitLabel: 'bottle',
    });
    await pharmacy.receiveStock(clinic.id, users.pharmacist.id, oldMed.id, {
      quantity: 5, expiresOn: daysFromNow(-2),
    });
    const oldRx = await pharmacy.prescribe(clinic.id, users.clinician.id, visit.id, {
      medicationId: oldMed.id, quantity: 1,
    });
    await expect(pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: oldRx.id, quantity: 1,
    })).rejects.toMatchObject({ status: 409 });

    // Dispensing without a prescription is refused outright (second
    // review finding 15): an unlinked dispense could never be billed.
    await expect(pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      patientId: patient.id, medicationId: med.id, quantity: 1,
    })).rejects.toMatchObject({ status: 400 });

    // Expiring view: expired lots with stock show; the emptied soon
    // lot and the far-future lot correctly do not.
    const expiring = await pharmacy.listExpiring(clinic.id, users.pharmacist.id, 30);
    const expiringIds = expiring.map((l) => l.id);
    expect(expiring.some((l) => l.expired)).toBe(true);
    expect(expiringIds).not.toContain(lotLater.id);
    expect(expiringIds).not.toContain(lotSoon.id);

    // Adjustments need a reason and cannot take a lot below zero.
    await expect(pharmacy.adjustStock(clinic.id, users.pharmacist.id, lotLater.id, {
      quantityDelta: -1000, reason: 'Count correction',
    })).rejects.toMatchObject({ status: 409 });
    const adjusted = await pharmacy.adjustStock(clinic.id, users.pharmacist.id, lotLater.id, {
      quantityDelta: -5, reason: 'Broken bottles', waste: 'other',
    });
    expect(adjusted.quantityOnHand).toBe(85);
  });

  test('billing: cash invoices, unverified Credit denial, waivers, reconciliation', async () => {
    const pharmacy = require('../services/clinicPharmacyService');
    const billing = require('../services/clinicBillingService');

    const med = await pharmacy.createMedication(clinic.id, users.pharmacist.id, {
      name: 'Ibuprofen', strength: '200mg', form: 'tablet', unitLabel: 'tablet',
    });
    await pharmacy.setMedicationPrice(clinic.id, users.pharmacist.id, med.id, {
      salePrice: 50, saleCurrency: 'HTG',
    });
    await pharmacy.receiveStock(clinic.id, users.pharmacist.id, med.id, { quantity: 100 });

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Luc', lastName: 'Payeur', phone: '3111 0606',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Back pain',
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    const rx = await pharmacy.prescribe(clinic.id, users.clinician.id, visit.id, {
      medicationId: med.id, quantity: 10,
    });
    await pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx.id, quantity: 10,
    });

    // Invoice builds from the visit: the dispense becomes a priced line.
    let invoice = await billing.createInvoice(clinic.id, users.receptionist.id, {
      patientId: patient.id, visitId: visit.id,
    });
    expect(invoice.invoiceNumber).toMatch(/^INV-\d{5}$/);
    expect(invoice.currency).toBe('HTG');
    expect(invoice.subtotal).toBe(500);
    const built = await billing.getInvoice(clinic.id, users.cashier.id, invoice.id);
    expect(built.lines).toHaveLength(1);
    expect(built.lines[0].lineType).toBe('medication');
    expect(built.lines[0].unitAmount).toBe(50);

    // A later catalog price change never rewrites the built line.
    await pharmacy.setMedicationPrice(clinic.id, users.pharmacist.id, med.id, {
      salePrice: 75, saleCurrency: 'HTG',
    });
    const afterPriceChange = await billing.getInvoice(clinic.id, users.cashier.id, invoice.id);
    expect(afterPriceChange.lines[0].unitAmount).toBe(50);
    await pharmacy.setMedicationPrice(clinic.id, users.pharmacist.id, med.id, {
      salePrice: 50, saleCurrency: 'HTG',
    });

    const withConsult = await billing.addLine(clinic.id, users.receptionist.id, invoice.id, {
      lineType: 'consultation', description: 'Consultation', unitAmount: 250,
    });
    expect(withConsult.invoice.subtotal).toBe(750);

    // Payments cannot land on a draft; discounts need a reason and a
    // money role.
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoice.id, { operationId:randomUUID(),
      tender: 'cash_htg', amount: 100,
    })).rejects.toMatchObject({ status: 409 });
    await expect(billing.setDiscount(clinic.id, users.cashier.id, invoice.id, {
      percent: 20,
    })).rejects.toMatchObject({ status: 400 });
    await expect(billing.setDiscount(clinic.id, users.receptionist.id, invoice.id, {
      percent: 20, reason: 'Sliding scale',
    })).rejects.toMatchObject({ status: 403 });
    const discounted = await billing.setDiscount(clinic.id, users.cashier.id, invoice.id, {
      percent: 20, reason: 'Sliding scale',
    });
    expect(discounted.total).toBe(600);

    const issued = await billing.issueInvoice(clinic.id, users.receptionist.id, invoice.id);
    expect(issued.status).toBe('issued');
    // Wrong-currency cash and overpayment are refused.
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoice.id, { operationId:randomUUID(),
      tender: 'cash_usd', amount: 5,
    })).rejects.toMatchObject({ status: 400 });
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoice.id, { operationId:randomUUID(),
      tender: 'cash_htg', amount: 601,
    })).rejects.toMatchObject({ status: 400 });
    // A clinician cannot take money.
    await expect(billing.recordPayment(clinic.id, users.clinician.id, invoice.id, { operationId:randomUUID(),
      tender: 'cash_htg', amount: 100,
    })).rejects.toMatchObject({ status: 403 });
    const partial = await billing.recordPayment(clinic.id, users.cashier.id, invoice.id, { operationId:randomUUID(),
      tender: 'cash_htg', amount: 200,
    });
    expect(partial.invoice.status).toBe('partially_paid');
    const paid = await billing.recordPayment(clinic.id, users.cashier.id, invoice.id, { operationId:randomUUID(),
      tender: 'cash_htg', amount: 400,
    });
    expect(paid.invoice.status).toBe('paid');
    expect(paid.invoice.balance).toBe(0);

    // Second invoice: a rate and a reference do not verify Credit funds.
    const visit2 = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Refill', allowDuplicate: true,
    });
    const rx2 = await pharmacy.prescribe(clinic.id, users.clinician.id, visit2.id, {
      medicationId: med.id, quantity: 10,
    });
    await pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx2.id, quantity: 10,
    });
    let invoice2 = await billing.createInvoice(clinic.id, users.receptionist.id, {
      patientId: patient.id, visitId: visit2.id,
    });
    await billing.addLine(clinic.id, users.receptionist.id, invoice2.id, {
      lineType: 'consultation', description: 'Consultation', unitAmount: 150,
    });
    await billing.issueInvoice(clinic.id, users.receptionist.id, invoice2.id);
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoice2.id, { operationId:randomUUID(),
      tender: 'oxsteed_credit', amount: 2, reference: 'CR-TEST-1',
    })).rejects.toMatchObject({ status: 409 });
    await billing.setCreditRate(clinic.id, users.owner.id, { creditUsdHtgRate: 130 });
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoice2.id, { operationId:randomUUID(),
      tender: 'oxsteed_credit', amount: 2,
    })).rejects.toMatchObject({ status: 409 });
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoice2.id, { operationId:randomUUID(),
      tender: 'oxsteed_credit', amount: 2, reference: 'CR-TEST-1',
    })).rejects.toMatchObject({ status: 409 });
    const unchanged = await billing.getInvoice(clinic.id, users.cashier.id, invoice2.id);
    expect(unchanged.invoice?.balance ?? unchanged.balance).toBe(650);
    expect(unchanged.payments).toHaveLength(0);
    const cashPartial = await billing.recordPayment(clinic.id, users.cashier.id, invoice2.id, { operationId:randomUUID(),
      tender: 'cash_htg', amount: 260,
    });
    expect(cashPartial.invoice.status).toBe('partially_paid');
    const settled = await billing.recordPayment(clinic.id, users.cashier.id, invoice2.id, { operationId:randomUUID(),
      tender: 'cash_htg', amount: 390,
    });
    expect(settled.invoice.status).toBe('paid');

    // Voiding a payment reopens the balance; a paid invoice with
    // payments cannot be voided directly.
    const reopened = await billing.voidPayment(clinic.id, users.cashier.id,
      settled.payment.id, { reason: 'Wrong bill handed over' });
    expect(reopened.invoice.status).toBe('partially_paid');
    await expect(billing.voidInvoice(clinic.id, users.owner.id, invoice2.id, {
      reason: 'Duplicate',
    })).rejects.toMatchObject({ status: 409 });

    // The day reconciliation reads recorded tenders, per currency.
    const today = clinicDay();
    const rec = await billing.reconciliation(clinic.id, users.cashier.id, today);
    const cash = rec.tenders.find((row) => row.tender === 'cash_htg');
    const credit = rec.tenders.find((row) => row.tender === 'oxsteed_credit');
    expect(cash.tenderTotal).toBe(860);
    expect(credit).toBeUndefined();
    const outstanding = rec.outstanding.find((row) => row.currency === 'HTG');
    expect(outstanding.balance).toBe(390);
  });

  test('prescriptions: cancel stops dispensing, and a cancelled visit cancels its open prescriptions', async () => {
    const pharmacy = require('../services/clinicPharmacyService');

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Ketia', lastName: 'Moise', phone: '3222 1313',
    });
    const med = await pharmacy.createMedication(clinic.id, users.pharmacist.id, {
      name: 'Ibuprofen', strength: '400mg', form: 'tablet',
    });
    await pharmacy.receiveStock(clinic.id, users.pharmacist.id, med.id, { quantity: 20 });

    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Back pain',
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    const rx = await pharmacy.prescribe(clinic.id, users.clinician.id, visit.id, {
      medicationId: med.id, quantity: 6,
    });
    await pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx.id, quantity: 2,
    });
    // Partially dispensed: cancel stops the rest, the 2 out stay out.
    const cancelled = await pharmacy.cancelPrescription(clinic.id, users.clinician.id, rx.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.quantityDispensed).toBe(2);
    await expect(pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx.id, quantity: 1,
    })).rejects.toMatchObject({ status: 409 });
    await expect(pharmacy.cancelPrescription(clinic.id, users.clinician.id, rx.id))
      .rejects.toMatchObject({ status: 409 });
    await expect(pharmacy.cancelPrescription(clinic.id, users.cashier.id, rx.id))
      .rejects.toMatchObject({ status: 403 });

    // A visit cancelled at the front desk takes its pending
    // prescriptions with it.
    const visit2 = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Fever', allowDuplicate: true,
    });
    const rx2 = await pharmacy.prescribe(clinic.id, users.clinician.id, visit2.id, {
      medicationId: med.id, quantity: 3,
    });
    await svc.transitionVisit(clinic.id, users.receptionist.id, visit2.id, 'cancelled');
    const rows = await pharmacy.listVisitPrescriptions(clinic.id, users.clinician.id, visit2.id);
    expect(rows.find((r) => r.id === rx2.id).status).toBe('cancelled');
    const pending = await pharmacy.listPendingPrescriptions(clinic.id, users.pharmacist.id);
    expect(pending.map((r) => r.id)).not.toContain(rx2.id);
  });

  test('billing seams: void releases lines, billed dispense resists void, unverified Credit references never settle', async () => {
    const pharmacy = require('../services/clinicPharmacyService');
    const billing = require('../services/clinicBillingService');

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Sonia', lastName: 'Baptiste', phone: '3444 0606',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Malaria symptoms',
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    const med = await pharmacy.createMedication(clinic.id, users.pharmacist.id, {
      name: 'Artemether', strength: '80mg', form: 'tablet',
    });
    await pharmacy.receiveStock(clinic.id, users.pharmacist.id, med.id, { quantity: 10 });
    await pharmacy.setMedicationPrice(clinic.id, users.pharmacist.id, med.id, {
      salePrice: 100, saleCurrency: 'HTG',
    });
    const rx = await pharmacy.prescribe(clinic.id, users.clinician.id, visit.id, {
      medicationId: med.id, quantity: 2,
    });
    const dispensed = await pharmacy.dispense(clinic.id, users.pharmacist.id, { operationId:randomUUID(),
      prescriptionId: rx.id, quantity: 2,
    });

    // First invoice pulls the dispense; voiding it must release the
    // line so a corrected invoice can bill the same dispense again
    // (second review finding 2).
    const first = await billing.createInvoice(clinic.id, users.receptionist.id, {
      patientId: patient.id, visitId: visit.id,
    });
    const firstDetail = await billing.getInvoice(clinic.id, users.cashier.id, first.id);
    expect(firstDetail.lines.filter((l) => l.lineType === 'medication')).toHaveLength(1);
    await billing.voidInvoice(clinic.id, users.owner.id, first.id, { reason: 'Wrong patient file' });
    const second = await billing.createInvoice(clinic.id, users.receptionist.id, {
      patientId: patient.id, visitId: visit.id,
    });
    const secondDetail = await billing.getInvoice(clinic.id, users.cashier.id, second.id);
    expect(secondDetail.lines.filter((l) => l.lineType === 'medication')).toHaveLength(1);

    // While that invoice lives, the dispense cannot return to stock
    // (finding 4); once the invoice is voided, it can.
    await expect(pharmacy.voidDispense(clinic.id, users.pharmacist.id,
      dispensed.dispense.id, { reason: 'Patient returned the box' }))
      .rejects.toMatchObject({ status: 409 });
    await billing.voidInvoice(clinic.id, users.owner.id, second.id, { reason: 'Visit reopened' });
    const voided = await pharmacy.voidDispense(clinic.id, users.pharmacist.id,
      dispensed.dispense.id, { reason: 'Patient returned the box' });
    expect(voided.dispense.status).toBe('voided');

    // A caller-asserted Credit reference cannot settle either invoice.
    const invoiceA = await billing.createInvoice(clinic.id, users.receptionist.id, {
      patientId: patient.id,
    });
    await billing.addLine(clinic.id, users.receptionist.id, invoiceA.id, {
      lineType: 'consultation', description: 'Consult', quantity: 1, unitAmount: 130,
    });
    await billing.issueInvoice(clinic.id, users.receptionist.id, invoiceA.id);
    await billing.setCreditRate(clinic.id, users.owner.id, { creditUsdHtgRate: 130 });
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoiceA.id, { operationId:randomUUID(),
      tender: 'oxsteed_credit', amount: 1, reference: 'CR-SEAM-1',
    })).rejects.toMatchObject({ status: 409 });
    const other = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Ti', lastName: 'Jean', phone: '3555 0707',
    });
    const invoiceB = await billing.createInvoice(clinic.id, users.receptionist.id, {
      patientId: other.id,
    });
    await billing.addLine(clinic.id, users.receptionist.id, invoiceB.id, {
      lineType: 'consultation', description: 'Consult', quantity: 1, unitAmount: 130,
    });
    await billing.issueInvoice(clinic.id, users.receptionist.id, invoiceB.id);
    await expect(billing.recordPayment(clinic.id, users.cashier.id, invoiceB.id, { operationId:randomUUID(),
      tender: 'oxsteed_credit', amount: 1, reference: 'CR-SEAM-1',
    })).rejects.toMatchObject({ status: 409 });
  });

  test('lab: order, sample, result, and the resulted order bills once', async () => {
    const lab = require('../services/clinicLabService');
    const billing = require('../services/clinicBillingService');

    const test1 = await lab.createLabTest(clinic.id, users.lab.id, {
      name: 'Hemoglobin', code: 'HGB', unitLabel: 'g/dL',
      referenceRange: '12.0-15.5', price: 300, priceCurrency: 'HTG',
    });
    await expect(lab.createLabTest(clinic.id, users.lab.id, {
      name: 'hemoglobin',
    })).rejects.toMatchObject({ status: 409 });

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Nadia', lastName: 'Lab', phone: '3222 0707',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Fatigue',
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    // Cashier cannot order lab work; reception cannot collect.
    await expect(lab.orderLab(clinic.id, users.cashier.id, visit.id, {
      labTestId: test1.id,
    })).rejects.toMatchObject({ status: 403 });
    const order = await lab.orderLab(clinic.id, users.clinician.id, visit.id, {
      labTestId: test1.id,
    });
    expect(order.status).toBe('ordered');
    expect(order.sampleCode).toBeNull();
    await expect(lab.collectSample(clinic.id, users.receptionist.id, order.id))
      .rejects.toMatchObject({ status: 403 });
    // Resulting before collection is refused by the state machine.
    await expect(lab.resultLab(clinic.id, users.lab.id, order.id, {
      resultValue: '13.2', resultFlag: 'normal',
    })).rejects.toMatchObject({ status: 409 });
    const collected = await lab.collectSample(clinic.id, users.lab.id, order.id);
    expect(collected.status).toBe('sample_collected');
    expect(collected.sampleCode).toMatch(/^LAB-\d{5}$/);
    await expect(lab.collectSample(clinic.id, users.lab.id, order.id))
      .rejects.toMatchObject({ status: 409 });
    await expect(lab.resultLab(clinic.id, users.lab.id, order.id, {
      resultValue: '13.2', resultFlag: 'weird',
    })).rejects.toMatchObject({ status: 400 });
    const resulted = await lab.resultLab(clinic.id, users.lab.id, order.id, {
      resultValue: '13.2', resultFlag: 'normal', notes: 'No anemia',
    });
    expect(resulted.status).toBe('resulted');
    expect(resulted.resultValue).toBe('13.2');
    expect(resulted.resultNotes).toBe('No anemia');
    const worklist = await lab.listLabWorklist(clinic.id, users.lab.id);
    expect(worklist.map((o) => o.id)).not.toContain(order.id);

    // The resulted order bills onto the visit invoice exactly once.
    const invoice = await billing.createInvoice(clinic.id, users.receptionist.id, {
      patientId: patient.id, visitId: visit.id,
    });
    const detail = await billing.getInvoice(clinic.id, users.cashier.id, invoice.id);
    const labLines = detail.lines.filter((l) => l.lineType === 'lab');
    expect(labLines).toHaveLength(1);
    expect(labLines[0].unitAmount).toBe(300);

    // Cancellation is one-way from open states.
    const order2 = await lab.orderLab(clinic.id, users.clinician.id, visit.id, {
      labTestId: test1.id,
    });
    const cancelled = await lab.cancelLabOrder(clinic.id, users.lab.id, order2.id);
    expect(cancelled.status).toBe('cancelled');
    await expect(lab.cancelLabOrder(clinic.id, users.lab.id, order.id))
      .rejects.toMatchObject({ status: 409 });

    // Correcting a result (second review finding 3): the previous
    // value is preserved with its reason, the new value lands, and a
    // correction without a reason, from a non-lab role, or on an
    // unresulted order is refused.
    await expect(lab.amendLabResult(clinic.id, users.lab.id, order.id, {
      resultValue: '9.8', resultFlag: 'low',
    })).rejects.toMatchObject({ status: 400 });
    await expect(lab.amendLabResult(clinic.id, users.cashier.id, order.id, {
      resultValue: '9.8', resultFlag: 'low', reason: 'Transcription error',
    })).rejects.toMatchObject({ status: 403 });
    await expect(lab.amendLabResult(clinic.id, users.lab.id, order2.id, {
      resultValue: '9.8', resultFlag: 'low', reason: 'Transcription error',
    })).rejects.toMatchObject({ status: 409 });
    const amended = await lab.amendLabResult(clinic.id, users.lab.id, order.id, {
      resultValue: '9.8', resultFlag: 'low', reason: 'Transcription error',
      notes: 'Anemia confirmed on repeat',
    });
    expect(amended.resultValue).toBe('9.8');
    expect(amended.resultFlag).toBe('low');
    expect(amended.resultNotes).toBe('Anemia confirmed on repeat');
    expect(amended.amendments).toHaveLength(1);
    expect(amended.amendments[0].previousValue).toBe('13.2');
    expect(amended.amendments[0].previousFlag).toBe('normal');
    expect(amended.amendments[0].previousNotes).toBe('No anemia');
    expect(amended.amendments[0].reason).toBe('Transcription error');
    const chartOrders = await lab.listVisitLabOrders(clinic.id, users.clinician.id, visit.id);
    const chartOrder = chartOrders.find((o) => o.id === order.id);
    expect(chartOrder.amendments).toHaveLength(1);
  });

  test('reminders: bookings write their own, due list decrypts, sent is one-way', async () => {
    const reminders = require('../services/clinicReminderService');
    const daysFromNow = clinicDay;

    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Ruth', lastName: 'Rapel', phone: '3444 0808',
    });
    // Booking three days out writes a reminder due the day before.
    const appointment = await svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: daysFromNow(3), time: '09:30', reason: 'Checkup',
    });
    let mine = await reminders.listPatientReminders(
      clinic.id, users.receptionist.id, patient.id);
    const auto = mine.find((r) => r.appointmentId === appointment.id);
    expect(auto).toBeTruthy();
    expect(auto.kind).toBe('appointment');
    expect(auto.dueDate).toBe(daysFromNow(2));
    expect(auto.status).toBe('scheduled');

    // A manual follow-up with an encrypted message.
    await expect(reminders.createReminder(clinic.id, users.pharmacist.id, {
      patientId: patient.id, dueDate: daysFromNow(1), kind: 'follow_up',
    })).rejects.toMatchObject({ status: 403 });
    await expect(reminders.createReminder(clinic.id, users.nurse?.id || users.clinician.id, {
      patientId: patient.id, dueDate: daysFromNow(-1), kind: 'follow_up',
    })).rejects.toMatchObject({ status: 400 });
    const manual = await reminders.createReminder(clinic.id, users.clinician.id, {
      patientId: patient.id, dueDate: daysFromNow(1), kind: 'medication',
      message: 'Rapel: pran medikaman ou chak maten',
    });
    expect(manual.message).toBeNull();
    const clinicalReminders = await reminders.listPatientReminders(
      clinic.id, users.clinician.id, patient.id);
    expect(clinicalReminders.find(r => r.id === manual.id).message)
      .toBe('Rapel: pran medikaman ou chak maten');
    const due = await reminders.listDueReminders(clinic.id, users.receptionist.id, { days: 7 });
    const dueManual = due.find((r) => r.id === manual.id);
    expect(dueManual).toBeTruthy();
    expect(dueManual.phone).toBe('+50934440808');
    expect(dueManual.patientCode).toBe(patient.patientCode);
    expect(dueManual.message).toBeNull();

    const sent = await reminders.markReminderSent(
      clinic.id, users.receptionist.id, manual.id, { channel: 'whatsapp' });
    expect(sent.status).toBe('sent');
    expect(sent.channel).toBe('whatsapp');
    expect(sent.sentAt).toBeTruthy();
    await expect(reminders.markReminderSent(
      clinic.id, users.receptionist.id, manual.id, {}))
      .rejects.toMatchObject({ status: 409 });
    await expect(reminders.markReminderDone(
      clinic.id, users.receptionist.id, manual.id))
      .rejects.toMatchObject({ status: 409 });
    const done = await reminders.markReminderDone(
      clinic.id, users.receptionist.id, auto.id);
    expect(done.status).toBe('done');
    mine = await reminders.listPatientReminders(
      clinic.id, users.receptionist.id, patient.id);
    expect(mine.find((r) => r.id === manual.id).status).toBe('sent');
  });

  test('access: chart reads are role-scoped, lookups carry no clinical profile, opens are logged', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Secret', lastName: 'Chart', phone: '3555 0909',
    });
    await svc.updatePatient(clinic.id, users.clinician.id, patient.id, {
      allergies: 'Penicillin',
    });
    // Cashier and pharmacist cannot open the chart or the visit list.
    await expect(svc.getPatient(clinic.id, users.cashier.id, patient.id))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.getPatient(clinic.id, users.pharmacist.id, patient.id))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.listPatientVisits(clinic.id, users.lab.id, patient.id))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.listPatients(clinic.id, users.pharmacist.id, {}))
      .rejects.toMatchObject({ status: 403 });
    // Lookup still finds the patient for any member, but the clinical
    // profile is not in the lookup view.
    const found = await svc.findPatientByCode(
      clinic.id, users.cashier.id, patient.patientCode);
    expect(found.firstName).toBe('Secret');
    expect('allergies' in found).toBe(false);
    expect(found).not.toHaveProperty('phone');
    expect(found).not.toHaveProperty('address');
    const byPhone = await svc.findPatientByPhone(
      clinic.id, users.lab.id, '3555 0909');
    expect(byPhone[0].allergies).toBeUndefined();
    expect(byPhone[0]).not.toHaveProperty('phone');
    // Front desk receives identity only, while the clinician sees the audited profile.
    const identity = await svc.getPatient(clinic.id, users.receptionist.id, patient.id);
    for (const field of ['allergies','notes','chronicConditions','bloodType']) expect(identity).not.toHaveProperty(field);
    const chart = await svc.getPatient(clinic.id, users.clinician.id, patient.id);
    expect(chart.allergies).toBe('Penicillin');
    await expect(svc.listPatientAccessLog(clinic.id, users.clinician.id, patient.id))
      .rejects.toMatchObject({ status: 403 });
    const log = await svc.listPatientAccessLog(clinic.id, users.owner.id, patient.id);
    const chartOpens = log.filter(entry => entry.action === 'chart_open');
    expect(chartOpens).toHaveLength(1);
    expect(chartOpens[0].actorRole).toBe('clinician');
    expect(chartOpens[0].actorName).toBe('Claire Test');
    expect(log.some(x=>x.action==='chart_identity_read' && x.actorRole==='receptionist')).toBe(true);
    expect(log.some(entry => entry.action === 'clinical_profile_update')).toBe(true);

    // Second review group 5 (findings 7, 11, 12): reading the visit
    // history is itself an audited chart read; lab values, prescription
    // instructions, and money data are role-scoped; and only clinical
    // and front-desk roles move visits.
    const lab = require('../services/clinicLabService');
    const pharmacy = require('../services/clinicPharmacyService');
    const billing = require('../services/clinicBillingService');
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Check',
    });
    await svc.listPatientVisits(clinic.id, users.clinician.id, patient.id);
    const log2 = await svc.listPatientAccessLog(clinic.id, users.owner.id, patient.id);
    expect(log2.map((entry) => entry.action)).toContain('visit_history_read');
    await expect(lab.listLabWorklist(clinic.id, users.cashier.id))
      .rejects.toMatchObject({ status: 403 });
    await expect(lab.listLabWorklist(clinic.id, users.pharmacist.id))
      .rejects.toMatchObject({ status: 403 });
    await expect(pharmacy.listVisitPrescriptions(clinic.id, users.cashier.id, visit.id))
      .rejects.toMatchObject({ status: 403 });
    await expect(pharmacy.listPendingPrescriptions(clinic.id, users.lab.id))
      .rejects.toMatchObject({ status: 403 });
    await expect(billing.listInvoices(clinic.id, users.lab.id, {}))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.transitionVisit(clinic.id, users.cashier.id, visit.id, 'cancelled'))
      .rejects.toMatchObject({ status: 403 });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    await svc.recordEncounter(clinic.id, users.clinician.id, visit.id, { diagnosis: 'Fine' });
    const frontHistory=await svc.listPatientVisits(clinic.id, users.receptionist.id, patient.id);
    expect(frontHistory.find(x=>x.id===visit.id)).toBeDefined();
    for (const field of ['diagnosis','vitals','chiefComplaint']) expect(frontHistory.find(x=>x.id===visit.id)).not.toHaveProperty(field);
    // Start each request only once its rejection assertion is attached.
    // Starting all four promises before awaiting the first allowed a
    // faster 403 to surface as an unhandled rejection under slower CI I/O.
    for (const read of [
      () => lab.listLabWorklist(clinic.id, users.receptionist.id),
      () => lab.listVisitLabOrders(clinic.id, users.receptionist.id, visit.id),
      () => pharmacy.listVisitPrescriptions(clinic.id, users.receptionist.id, visit.id),
      () => pharmacy.listPendingPrescriptions(clinic.id, users.receptionist.id)
    ]) await expect(read()).rejects.toMatchObject({status:403});
    await expect(svc.transitionVisit(clinic.id, users.receptionist.id, visit.id, 'completed'))
      .rejects.toMatchObject({ status: 403 });
    const completed = await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'completed');
    expect(completed.status).toBe('completed');
  });

  test('a visit cannot complete on an empty encounter', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Vide', lastName: 'Encounter', phone: '3666 1010',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id,
    });
    await svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'in_consultation');
    await expect(svc.transitionVisit(clinic.id, users.clinician.id, visit.id, 'completed'))
      .rejects.toMatchObject({ status: 400 });
    await svc.recordEncounter(clinic.id, users.clinician.id, visit.id, {
      diagnosis: 'Migraine',
    });
    const completed = await svc.transitionVisit(
      clinic.id, users.clinician.id, visit.id, 'completed');
    expect(completed.status).toBe('completed');
  });

  test('queue projection: a damaged encounter row cannot take the board down', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Marc', lastName: 'Dorsainvil', phone: '3777 0303',
    });
    const visit = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id, chiefComplaint: 'Cough',
    });
    await pool.query(
      `UPDATE clinic_visits SET encounter_encrypted = 'not-real-ciphertext'
        WHERE id = $1`,
      [visit.id]
    );
    const queue = await svc.listQueue(clinic.id, users.receptionist.id);
    const row = queue.find((v) => v.id === visit.id);
    expect(row).toBeTruthy();
    expect(row.patientCode).toBe(patient.patientCode);
    expect(row.chiefComplaint).toBeUndefined();
  });
});
