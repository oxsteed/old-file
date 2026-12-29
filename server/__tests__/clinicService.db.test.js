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
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('CLINIC_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;

const describeDatabase = database ? describe : describe.skip;

jest.setTimeout(60000);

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
    clinic = await svc.createClinic(users.owner.id, {
      name: `Clinic ${runId}`, commune: 'Delmas', department: 'Ouest',
    });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.clinician.id, role: 'clinician' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.receptionist.id, role: 'receptionist' });
    await svc.addStaffMember(clinic.id, users.owner.id,
      { userId: users.admin.id, role: 'admin' });
  });

  afterAll(async () => {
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
      patientId: patient.id, visitType: 'walk_in',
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

    const ghost = await svc.checkInVisit(clinic.id, users.receptionist.id, {
      patientId: patient.id,
    });
    await svc.transitionVisit(clinic.id, users.receptionist.id, ghost.id, 'no_show');
    await expect(svc.recordEncounter(clinic.id, users.clinician.id, ghost.id, {
      diagnosis: 'Should not stick',
    })).rejects.toMatchObject({ status: 409 });
  });

  test('appointments: book, list, arrive into the queue, cancel, no-show', async () => {
    const patient = await svc.registerPatient(clinic.id, users.receptionist.id, {
      firstName: 'Rose', lastName: 'Casseus', phone: '3888 0404',
    });
    const today = new Date().toISOString().slice(0, 10);
    // Past bookings are refused.
    await expect(svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: '2020-01-01',
    })).rejects.toMatchObject({ status: 400 });
    const appt = await svc.bookAppointment(clinic.id, users.receptionist.id, {
      patientId: patient.id, date: today, time: '09:30', reason: 'Prenatal check',
    });
    expect(appt.status).toBe('scheduled');
    expect(appt.patientCode).toBe(patient.patientCode);
    expect(appt.reason).toBe('Prenatal check');
    const listed = await svc.listAppointments(clinic.id, users.receptionist.id, today);
    expect(listed.map((a) => a.id)).toContain(appt.id);
    // Arrival converts to a same-day appointment visit in the queue.
    const { appointment, visit } = await svc.arriveAppointment(
      clinic.id, users.receptionist.id, appt.id);
    expect(appointment.status).toBe('arrived');
    expect(appointment.arrivedVisitId).toBe(visit.id);
    expect(visit.visitType).toBe('appointment');
    expect(visit.chiefComplaint).toBe('Prenatal check');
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
