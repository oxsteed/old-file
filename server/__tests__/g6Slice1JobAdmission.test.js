'use strict';
/**
 * Group 6 slice S1 (2026-12-12 audit A1/A2/B-6), mock-only, no DB.
 *
 * A1: declined crew keep full appointment access via workedAppointment.
 * A2: job-surface admission admitted any active member of the assigned
 *     helper's earliest-joined business (no expiry check), and the client
 *     could read/post internal team notes.
 * B-6: any active member could read/raise all job exceptions.
 *
 * The fake pool simulates the old queries semantically (so these tests
 * fail against the old code) and returns hand-derived candidate rows for
 * the new admission query; SQL-shape assertions pin the predicates the
 * database enforces (link, both expiry columns, declined-crew exclusion).
 */
jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('../utils/transaction', () => ({ withTransaction: async (pool, fn) => fn(pool) }));
jest.mock('../services/permissionsService', () => ({ getEffectivePermissions: jest.fn() }));

const pool = require('../db');
const { getEffectivePermissions } = require('../services/permissionsService');
const { workedAppointment } = require('../services/businessOwner/teamCommon');
const { canCrewMessageJob, isJobLinkedBusinessMember } = require('../services/jobCrewMessaging');
const workComms = require('../services/businessOwner/workCommsService');
const jobExceptions = require('../services/jobExceptionService');

const CLIENT = '11111111-1111-4111-8111-111111111111';
const HELPER = '22222222-2222-4222-8222-222222222222';
const CREW = '33333333-3333-4333-8333-333333333333';
const UNRELATED = '44444444-4444-4444-8444-444444444444';
const MANAGER = '55555555-5555-4555-8555-555555555555';
const OWNER = '66666666-6666-4666-8666-666666666666';
const JOB = { id: '77777777-7777-4777-8777-777777777777', client_id: CLIENT, assigned_helper_id: HELPER, status: 'accepted', title: 'Fix sink', metadata: { team_notes: [{ id: 'n1', author_id: HELPER, content: 'internal', created_at: '2026-12-12T00:00:00Z' }] } };

// Scenario state the fake pool reads.
let candidates; // rows the NEW admission query returns for the caller
let perms; // Set returned by getEffectivePermissions
let capturedSql;

function fakePool() {
  capturedSql = [];
  pool.query.mockImplementation(async (sql, params = []) => {
    capturedSql.push(sql);
    const s = String(sql);
    // New admission query: one candidate row per business the caller is
    // linked to (crew/task/booking) or manages (manager_candidate).
    if (s.includes('manager_candidate')) return { rows: candidates };
    // Old jobCrewBusinessId: helper's earliest active business (biz 7),
    // expiry-blind unless the SQL checks it.
    if (s.includes('ORDER BY bm.accepted_at')) return { rows: [{ id: 7 }] };
    // Old member-of-business check / old linked check: any active member
    // of biz 7 passed, including UNRELATED and expired members.
    if (s.includes('UNION ALL') && s.includes('business_members')) return { rows: [{ role: 'employee', membership_id: 11 }] };
    if (s.includes('business_team_tasks')) return { rows: [{ 1: 1 }] };
    if (s.includes('FROM jobs WHERE id')) return { rows: [JOB] };
    if (s.includes('SELECT metadata FROM jobs')) return { rows: [{ metadata: JOB.metadata }] };
    if (s.includes('UPDATE jobs SET metadata')) return { rows: [] };
    if (s.includes('SELECT b.user_id')) return { rows: [{ user_id: OWNER }] };
    if (s.includes('INSERT INTO job_exceptions')) {
      return { rows: [{ id: 1, job_id: JOB.id, raised_by: params[1], routed_to: params[2], kind: params[3], category: params[4], severity: params[5], description: params[6], status: 'open' }] };
    }
    if (s.includes('FROM job_exceptions e')) {
      return { rows: [{ id: 1, job_id: JOB.id, raised_by: HELPER, routed_to: OWNER, kind: 'exception', category: 'access_issue', severity: 'normal', description: 'Gate locked', status: 'open' }] };
    }
    if (s.includes('FROM users WHERE id = ANY')) return { rows: [{ id: HELPER, name: 'Helper' }] };
    return { rows: [] };
  });
  getEffectivePermissions.mockImplementation(async () => ({ permissions: perms }));
}

beforeEach(() => {
  jest.clearAllMocks();
  candidates = [];
  perms = new Set();
  fakePool();
});

describe('A1: declined crew lose appointment access', () => {
  const appt = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', business_id: 7, staff_id: HELPER, status: 'confirmed' };
  // Fake db simulating the crew-row filter the SQL expresses.
  const dbFor = (attendance) => ({
    query: jest.fn(async (sql) => {
      if (String(sql).includes('FROM business_appointments')) return { rows: [appt] };
      if (String(sql).includes('business_appointment_crew')) {
        if (attendance === 'declined' && String(sql).includes("attendance <> 'declined'")) return { rows: [] };
        return { rows: [{ role: 'member', attendance }] };
      }
      return { rows: [] };
    }),
  });

  test('declined crew member is denied (404)', async () => {
    await expect(workedAppointment(dbFor('declined'), 7, appt.id, CREW)).rejects.toMatchObject({ statusCode: 404 });
  });

  test('active crew member is allowed', async () => {
    const out = await workedAppointment(dbFor('confirmed'), 7, appt.id, CREW);
    expect(out.assignee).toBe(false);
    expect(out.crewRole).toBe('member');
  });

  test('assignee still allowed', async () => {
    const out = await workedAppointment(dbFor('declined'), 7, appt.id, HELPER);
    expect(out.assignee).toBe(true);
  });

  test('manager with allowManager still allowed even if also declined crew', async () => {
    const out = await workedAppointment(dbFor('declined'), 7, appt.id, CREW, { allowManager: true });
    expect(out.manager).toBe(true);
  });

  test('attendance-response path can still reach a declined crew row', async () => {
    const out = await workedAppointment(dbFor('declined'), 7, appt.id, CREW, { allowDeclinedCrew: true });
    expect(out.crewRole).toBe('member');
  });
});

describe('A2/B-6: job-surface admission is link-scoped with expiry', () => {
  test('unrelated active member of helper business is denied', async () => {
    candidates = []; // not crew/task/booking-linked, not a manager
    await expect(isJobLinkedBusinessMember(JOB, UNRELATED)).resolves.toBe(false);
  });

  test('linked crew member is admitted', async () => {
    candidates = [{ business_id: 7, role: 'employee', membership_id: 11, linked: true, manager_candidate: false }];
    await expect(isJobLinkedBusinessMember(JOB, CREW)).resolves.toBe(true);
  });

  test('manager with jobs.view_all is admitted', async () => {
    candidates = [{ business_id: 7, role: 'manager', membership_id: 12, linked: false, manager_candidate: true }];
    perms = new Set(['jobs.view_all']);
    await expect(isJobLinkedBusinessMember(JOB, MANAGER)).resolves.toBe(true);
  });

  test('manager without jobs.view_all (deny override) is denied', async () => {
    candidates = [{ business_id: 7, role: 'manager', membership_id: 12, linked: false, manager_candidate: true }];
    perms = new Set(['messages.reply']);
    await expect(isJobLinkedBusinessMember(JOB, MANAGER)).resolves.toBe(false);
  });

  test('business owner is admitted as manager', async () => {
    candidates = [{ business_id: 7, role: 'owner', membership_id: null, linked: false, manager_candidate: true }];
    await expect(isJobLinkedBusinessMember(JOB, OWNER)).resolves.toBe(true);
  });

  test('admission SQL checks link, both expiry columns, and declined crew', async () => {
    candidates = [];
    await isJobLinkedBusinessMember(JOB, UNRELATED);
    const sql = capturedSql.join('\n');
    expect(sql).toMatch(/access_valid_until IS NULL OR [a-z]*\.?access_valid_until > NOW\(\)/);
    expect(sql).toMatch(/expires_at IS NULL OR [a-z]*\.?expires_at > NOW\(\)/);
    expect(sql).toContain('business_team_tasks');
    expect(sql).toContain('converted_to_job_id');
    expect(sql).toContain('business_appointment_crew');
    expect(sql).toContain("attendance <> 'declined'");
    // No earliest-joined-business shortcut.
    expect(sql).not.toContain('ORDER BY bm.accepted_at');
  });
});

describe('A2: crew messaging requires link plus messages.reply', () => {
  test('client and assigned helper can always message (helper-customer chat intact)', async () => {
    await expect(canCrewMessageJob(JOB, CLIENT)).resolves.toBe(true);
    await expect(canCrewMessageJob(JOB, HELPER)).resolves.toBe(true);
  });

  test('unrelated member with messages.reply cannot message', async () => {
    candidates = [];
    perms = new Set(['messages.reply']);
    await expect(canCrewMessageJob(JOB, UNRELATED)).resolves.toBe(false);
  });

  test('linked crew with messages.reply can message', async () => {
    candidates = [{ business_id: 7, role: 'employee', membership_id: 11, linked: true, manager_candidate: false }];
    perms = new Set(['messages.reply']);
    await expect(canCrewMessageJob(JOB, CREW)).resolves.toBe(true);
  });

  test('linked crew without messages.reply cannot message', async () => {
    candidates = [{ business_id: 7, role: 'employee', membership_id: 11, linked: true, manager_candidate: false }];
    perms = new Set();
    await expect(canCrewMessageJob(JOB, CREW)).resolves.toBe(false);
  });

  test('manager needs jobs.view_all and messages.reply to message', async () => {
    candidates = [{ business_id: 7, role: 'manager', membership_id: 12, linked: false, manager_candidate: true }];
    perms = new Set(['jobs.view_all']);
    await expect(canCrewMessageJob(JOB, MANAGER)).resolves.toBe(false);
    perms = new Set(['jobs.view_all', 'messages.reply']);
    await expect(canCrewMessageJob(JOB, MANAGER)).resolves.toBe(true);
  });
});

describe('A2: client never reads/posts internal team notes or handoff', () => {
  test('client team-notes read is denied', async () => {
    await expect(workComms.jobTeamNotes(JOB.id, CLIENT)).rejects.toMatchObject({ statusCode: 404 });
  });

  test('client team-notes post is denied', async () => {
    await expect(workComms.addJobTeamNote(JOB.id, CLIENT, { content: 'hello team' })).rejects.toMatchObject({ statusCode: 404 });
  });

  test('client handoff read is denied', async () => {
    await expect(workComms.jobHandoff(JOB.id, CLIENT)).rejects.toMatchObject({ statusCode: 404 });
  });

  test('assigned helper can read and post team notes', async () => {
    const read = await workComms.jobTeamNotes(JOB.id, HELPER);
    expect(read.notes).toHaveLength(1);
    const posted = await workComms.addJobTeamNote(JOB.id, HELPER, { content: 'gate code in app' });
    expect(posted.note.content).toBe('gate code in app');
  });

  test('linked crew can read team notes; unrelated member cannot', async () => {
    candidates = [{ business_id: 7, role: 'employee', membership_id: 11, linked: true, manager_candidate: false }];
    await expect(workComms.jobTeamNotes(JOB.id, CREW)).resolves.toMatchObject({ job_id: JOB.id });
    candidates = [];
    await expect(workComms.jobTeamNotes(JOB.id, UNRELATED)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('B-6: job exceptions scoped to crew/assignees/managers', () => {
  const raiseBody = { kind: 'exception', category: 'access_issue', description: 'Gate is locked shut', request_id: 'r-1' };

  test('unrelated member cannot raise or read exceptions', async () => {
    candidates = [];
    await expect(jobExceptions.raise(JOB.id, UNRELATED, raiseBody)).rejects.toMatchObject({ statusCode: 404 });
    await expect(jobExceptions.summary(JOB.id, UNRELATED)).rejects.toMatchObject({ statusCode: 404 });
  });

  test('linked crew can raise and read exceptions', async () => {
    candidates = [{ business_id: 7, role: 'employee', membership_id: 11, linked: true, manager_candidate: false }];
    const row = await jobExceptions.raise(JOB.id, CREW, raiseBody);
    expect(row.raised_by).toBe(CREW);
    const sum = await jobExceptions.summary(JOB.id, CREW);
    expect(sum.open_count).toBe(1);
  });

  test('manager with jobs.view_all can read exceptions', async () => {
    candidates = [{ business_id: 7, role: 'manager', membership_id: 12, linked: false, manager_candidate: true }];
    perms = new Set(['jobs.view_all']);
    const sum = await jobExceptions.summary(JOB.id, MANAGER);
    expect(sum.open_count).toBe(1);
  });

  test('client and helper remain participants on exceptions', async () => {
    candidates = [];
    await expect(jobExceptions.summary(JOB.id, CLIENT)).resolves.toMatchObject({ open_count: 1 });
    const row = await jobExceptions.raise(JOB.id, HELPER, raiseBody);
    expect(row.raised_by).toBe(HELPER);
  });
});
