'use strict';
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const access = require('./access/accessService');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');
// Group 4 rest (179, 180): the customer hears about a new progress update or
// a changed completion handover. Best-effort, after commit, idempotent.
async function tellCustomer(job, type, key, data) {
  if (!job?.client_id) return;
  try {
    await sendNotification({ userId: job.client_id, type, data: { job_id: job.id, ...data },
      action_url: `/jobs/${job.id}`, idempotencyKey: key });
  } catch (error) {
    logger.warn('Helper work customer notification failed', { jobId: job.id, type, error: error.message });
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function invalid() { throw new AppError('Invalid work details', 400, 'validation_failed'); }
function text(value, max) {
  if (typeof value !== 'string' || value.length > max) invalid();
  return value.trim();
}
function checklist(value) {
  if (!Array.isArray(value) || value.length > 40) invalid();
  return value.map(item => {
    if (!item || typeof item.done !== 'boolean') invalid();
    const label = text(item.label, 200);
    if (!label) invalid();
    return { label, done: item.done };
  });
}
async function helper(db, userId) {
  const decision = await access.can(userId, 'helper.offer_services', undefined, db);
  if (!decision.allowed) throw new AppError('Effective helper access required', 403, 'access_required');
}
// G4R-B4 (D-2018): the work record freezes at completion/closure. While
// the job is accepted or in progress everything is writable; afterwards
// the only write left is appending aftercare (enforced in save), so
// progress updates, checklist, notes, handover and materials can no
// longer be rewritten or re-notified after the fact.
const WORK_WRITABLE_STATUSES = ['accepted', 'in_progress'];
const AFTERCARE_APPEND_STATUSES = ['completed', 'closed'];
async function jobFor(db, jobId, userId, write = false) {
  if (!UUID.test(jobId || '')) invalid();
  const { rows: [job] } = await db.query(
    `SELECT id, client_id, assigned_helper_id, status FROM jobs WHERE id = $1 AND deleted_at IS NULL${write ? ' FOR UPDATE' : ''}`, [jobId]);
  if (!job || (String(job.client_id) !== String(userId) && String(job.assigned_helper_id) !== String(userId))) {
    throw new AppError('Job not found', 404, 'not_found');
  }
  if (write || String(job.assigned_helper_id) === String(userId)) {
    if (String(job.assigned_helper_id) !== String(userId)) throw new AppError('Job not found', 404, 'not_found');
    await helper(db, userId);
  }
  if (write && ![...WORK_WRITABLE_STATUSES, ...AFTERCARE_APPEND_STATUSES].includes(job.status)) {
    throw new AppError('Work record is read only', 409, 'work_read_only');
  }
  return job;
}
function assertWorkWritable(job) {
  if (!WORK_WRITABLE_STATUSES.includes(job.status)) {
    throw new AppError('Work record is read only', 409, 'work_read_only');
  }
}
async function read(jobId, userId) {
  return withTransaction(pool, async db => {
    const job = await jobFor(db, jobId, userId);
    const { rows: [saved] } = await db.query('SELECT * FROM helper_job_work WHERE job_id=$1 AND helper_id=$2', [job.id, job.assigned_helper_id]);
    const { rows: updates } = await db.query('SELECT id, body, created_at FROM helper_work_updates WHERE job_id=$1 AND helper_id=$2 ORDER BY created_at DESC, id DESC LIMIT 100', [job.id, job.assigned_helper_id]);
    // D-473 (282, G5-19): the material lines used on site, with who recorded
    // them and the total cost, so the final price can be evidenced. Visible
    // to the client as well as the helper (no private fields on a line).
    const { rows: materials } = await db.query(`SELECT m.*, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS recorded_by_name
      FROM helper_job_work_materials m LEFT JOIN users u ON u.id=m.recorded_by WHERE m.job_id=$1 ORDER BY m.created_at, m.id`, [job.id]);
    const own = String(job.assigned_helper_id) === String(userId);
    return { work: {
      version: saved?.version || 0, handover: saved?.handover || '', aftercare: saved?.aftercare || '',
      ...(own ? { checklist: saved?.checklist || [], private_notes: saved?.private_notes || '' } : {}),
    }, updates, materials, materials_total_cost_cents: materials.reduce((n, r) => n + Number(r.cost_cents || 0), 0),
      writable: own && WORK_WRITABLE_STATUSES.includes(job.status),
      aftercare_appendable: own && AFTERCARE_APPEND_STATUSES.includes(job.status) };
  }, 'helper_work_read');
}
async function save(jobId, userId, body) {
  if (!body || !Number.isInteger(body.expectedVersion) || body.expectedVersion < 0) invalid();
  const items = checklist(body.checklist);
  const notes = text(body.private_notes, 4000);
  const handover = text(body.handover, 4000);
  const aftercare = text(body.aftercare, 4000);
  const outcome = await withTransaction(pool, async db => {
    const job = await jobFor(db, jobId, userId, true);
    await db.query('INSERT INTO helper_job_work (job_id,helper_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [jobId,userId]);
    const { rows: [before] } = await db.query('SELECT checklist, private_notes, handover, aftercare FROM helper_job_work WHERE job_id=$1 AND helper_id=$2 FOR UPDATE', [jobId,userId]);
    const frozen = AFTERCARE_APPEND_STATUSES.includes(job.status);
    if (frozen) {
      // G4R-B4 (D-2018): after completion/closure only an aftercare
      // append may change the record. Checklist, private notes and
      // handover must arrive byte-identical to what is stored, and the
      // stored aftercare must be a prefix of the new text.
      const sameChecklist = JSON.stringify(before?.checklist || []) === JSON.stringify(items);
      const appendOnly = aftercare === (before?.aftercare || '')
        || aftercare.startsWith(before?.aftercare || '');
      if (!sameChecklist || notes !== (before?.private_notes || '')
        || handover !== (before?.handover || '') || !appendOnly) {
        throw new AppError('Work record is read only', 409, 'work_read_only');
      }
    }
    const { rows: [row] } = await db.query(`UPDATE helper_job_work SET checklist=$3,private_notes=$4,handover=$5,aftercare=$6,version=version+1,updated_at=NOW()
      WHERE job_id=$1 AND helper_id=$2 AND version=$7 RETURNING version`, [jobId,userId,JSON.stringify(items),notes,handover,aftercare,body.expectedVersion]);
    if (!row) throw new AppError('Work record changed; reload before saving',409,'work_version_conflict');
    return { row, job, frozen,
      handoverChanged: !frozen && !!handover && handover !== (before?.handover || ''),
      aftercareAppended: frozen && aftercare !== (before?.aftercare || '') };
  }, 'helper_work_save');
  if (outcome.handoverChanged) {
    await tellCustomer(outcome.job, 'helper_handover_updated', `helper-handover:${jobId}:${outcome.row.version}`, {});
  }
  if (outcome.aftercareAppended) {
    await tellCustomer(outcome.job, 'helper_aftercare_updated', `helper-aftercare:${jobId}:${outcome.row.version}`, {});
  }
  return outcome.row;
}
async function publish(jobId,userId,body) {
  const message = text(body?.body,2000);
  if (!message || !UUID.test(body?.requestId || '')) invalid();
  const outcome = await withTransaction(pool, async db => {
    const job = await jobFor(db,jobId,userId,true);
    assertWorkWritable(job);
    const { rows: [row] } = await db.query(`INSERT INTO helper_work_updates(job_id,helper_id,body,request_id) VALUES ($1,$2,$3,$4)
      ON CONFLICT (helper_id,request_id) DO NOTHING RETURNING id,body,created_at`,[jobId,userId,message,body.requestId]);
    if (row) return { row, job };
    const { rows: [prior] } = await db.query('SELECT id,job_id,body,created_at FROM helper_work_updates WHERE helper_id=$1 AND request_id=$2',[userId,body.requestId]);
    if (String(prior?.job_id) !== String(jobId) || prior.body !== message) throw new AppError('Retry key already used',409,'idempotency_conflict');
    return { row: { id:prior.id,body:prior.body,created_at:prior.created_at }, job: null };
  },'helper_work_publish');
  // Only a newly stored update notifies; a retried request does not.
  if (outcome.job) await tellCustomer(outcome.job, 'helper_progress_update', `helper-progress:${outcome.row.id}`, { update_id: outcome.row.id });
  return outcome.row;
}
// D-473 (282, G5-19): job-linked material usage lines. Only the assigned
// helper records them (write path enforces helper access + the writable
// job states); the client reads them with the work record. 200 lines max
// per job, matching the appointment-materials cap.
function materialText(value, max, required = true) {
  if (typeof value !== 'string') invalid();
  const clean = value.trim();
  if ((required && !clean) || clean.length > max) invalid();
  return clean || null;
}
async function listMaterials(jobId, userId) {
  const job = await jobFor(pool, jobId, userId);
  const { rows } = await pool.query(`SELECT m.*, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS recorded_by_name
    FROM helper_job_work_materials m LEFT JOIN users u ON u.id=m.recorded_by WHERE m.job_id=$1 ORDER BY m.created_at, m.id`, [job.id]);
  // D-1863 (G5-R24): the same visit's appointment materials are read here
  // too, marked with their store, so the helper sees what the business
  // logged on the appointment. Writes stay in their own store.
  // D-1886 (integration fix): the lookup used to UNION the
  // business_appointments id (uuid) with the legacy appointments id
  // (bigint), which PostgreSQL refuses ("UNION types uuid and bigint
  // cannot be matched"), so every materials list 500d. The legacy
  // branch is dropped, not cast: the materials read below keys on
  // business_appointment_materials.appointment_id, a uuid, so a bigint
  // legacy id could never match anything there. A job whose visit lives
  // only in the legacy appointments table has no appointment materials
  // reachable through this store.
  const { rows: apptRows } = await pool.query(
    `SELECT a.id AS appointment_id FROM business_appointments a
       JOIN booking_requests br ON br.business_appointment_id = a.id AND br.converted_to_job_id = $1 LIMIT 1`, [job.id]);
  let extra = [];
  if (apptRows[0]?.appointment_id) {
    const { rows: am } = await pool.query(`SELECT m.id, m.name AS description, m.quantity, m.unit, m.cost_cents, m.note, m.created_at,
        TRIM(CONCAT(u.first_name,' ',u.last_name)) AS recorded_by_name
      FROM business_appointment_materials m LEFT JOIN users u ON u.id=m.recorded_by
      WHERE m.appointment_id=$1 ORDER BY m.created_at`, [apptRows[0].appointment_id]);
    extra = am.map((r) => ({ ...r, source: 'appointment', appointment_id: apptRows[0].appointment_id }));
  }
  const all = [...rows.map((r) => ({ ...r, source: 'job' })), ...extra];
  return { materials: all, total_cost_cents: all.reduce((n, r) => n + Number(r.cost_cents || 0), 0) };
}
async function addMaterial(jobId, userId, body) {
  const description = materialText(body?.description, 200);
  const quantity = Number(body?.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e6) invalid();
  const unit = body?.unit == null || body.unit === '' ? null : materialText(body.unit, 20);
  const cost = body?.cost_cents == null || body.cost_cents === '' ? null : Number(body.cost_cents);
  if (cost !== null && (!Number.isInteger(cost) || cost < 0 || cost > 1e9)) invalid();
  const note = body?.note == null || body.note === '' ? null : materialText(body.note, 300);
  return withTransaction(pool, async db => {
    const job = await jobFor(db, jobId, userId, true);
    assertWorkWritable(job);
    const { rows: [{ n }] } = await db.query('SELECT COUNT(*)::int AS n FROM helper_job_work_materials WHERE job_id=$1', [job.id]);
    if (n >= 200) throw new AppError('Too many material lines on this job', 409, 'materials_limit');
    const { rows: [row] } = await db.query(
      `INSERT INTO helper_job_work_materials(job_id,helper_id,description,quantity,unit,cost_cents,note,recorded_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [job.id, job.assigned_helper_id, description, quantity, unit, cost, note, userId]);
    return row;
  }, 'helper_work_material_add');
}
async function removeMaterial(jobId, userId, materialId) {
  const id = Number(materialId);
  if (!Number.isInteger(id) || id < 1) invalid();
  return withTransaction(pool, async db => {
    const job = await jobFor(db, jobId, userId);
    // Lock the job row so a concurrent completion cannot slip between
    // the freeze check and the delete; re-read the status under lock.
    const { rows: [locked] } = await db.query('SELECT status FROM jobs WHERE id=$1 FOR UPDATE', [job.id]);
    assertWorkWritable(locked || job);
    const { rows: [row] } = await db.query('SELECT * FROM helper_job_work_materials WHERE id=$1 AND job_id=$2', [id, job.id]);
    if (!row) throw new AppError('Material line not found', 404, 'not_found');
    if (String(row.recorded_by) !== String(userId) && String(job.client_id) !== String(userId)) {
      throw new AppError('Job not found', 404, 'not_found');
    }
    await db.query('DELETE FROM helper_job_work_materials WHERE id=$1', [id]);
    return { deleted: true };
  }, 'helper_work_material_remove');
}
async function board(userId) {
  await helper(pool,userId);
  return (await pool.query(`SELECT id,title,status,scheduled_date FROM jobs
    WHERE assigned_helper_id=$1 AND deleted_at IS NULL AND status IN ('accepted','in_progress','completed','closed')
    ORDER BY updated_at DESC,id DESC LIMIT 100`,[userId])).rows;
}
async function templates(userId) {
  await helper(pool,userId);
  return (await pool.query('SELECT id,name,items FROM helper_checklist_templates WHERE helper_id=$1 ORDER BY created_at DESC LIMIT 50',[userId])).rows;
}
async function createTemplate(userId,body) {
  const name = text(body?.name,100);
  const items = checklist(body?.items).map(item=>({...item,done:false}));
  if (!name || !items.length) invalid();
  return withTransaction(pool,async db=>{
    await helper(db,userId);
    // Serialize the bounded collection per account, including concurrent creates.
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
    const {rows:[count]}=await db.query('SELECT COUNT(*)::int AS total FROM helper_checklist_templates WHERE helper_id=$1',[userId]);
    if (count.total >= 50) throw new AppError('Template limit reached',409,'template_limit');
    return (await db.query('INSERT INTO helper_checklist_templates(helper_id,name,items) VALUES ($1,$2,$3) RETURNING id,name,items',[userId,name,JSON.stringify(items)])).rows[0];
  },'helper_template_create');
}
async function removeTemplate(userId,id) {
  if (!UUID.test(id || '')) invalid();
  await helper(pool,userId);
  const result=await pool.query('DELETE FROM helper_checklist_templates WHERE id=$1 AND helper_id=$2',[id,userId]);
  if (!result.rowCount) throw new AppError('Template not found',404,'not_found');
}
module.exports={read,save,publish,listMaterials,addMaterial,removeMaterial,board,templates,createTemplate,removeTemplate};
