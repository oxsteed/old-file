'use strict';

// These are append-only source fields in the application. Status, amounts,
// primary flags and patient merges must not change the ciphertext binding.
const activation = require('./privateRecordActivation');
const {
  PURPOSES, loadKeyring, deriveBootstrapDek, classifyCiphertext, _internals,
} = require('../utils/encryptionKeyring');

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const MAX_TEXT = 65536;
const MAX_ENVELOPE = 540000; // Includes JSON escaping and base64 expansion.
const PREFIX = 'private-record:v1:';
function failure() {
  return Object.assign(new Error('Private record unavailable'), { code: 'PRIVATE_RECORD_UNAVAILABLE' });
}
function need(ok) { if (!ok) throw failure(); }
function uuid(id) { need(typeof id === 'string' && UUID.test(id)); return id; }
function owner(actual, expected) {
  need(typeof expected === 'string' && uuid(actual) === uuid(expected.toLowerCase()));
  return actual;
}

const records = {
  clinic: {
    source: 'clinic_invoice_lines', table: 'clinic_invoice_line_private', fk: 'line_id',
    scope: 'clinic_id,invoice_id,line_type,dispense_id,medication_id,lab_order_id',
    fields: { description: 'identity' },
    binding(row, expected) {
      need(['consultation', 'lab', 'medication', 'other'].includes(row.line_type));
      return [uuid(row.id), owner(row.clinic_id, expected.clinicId),
        owner(row.invoice_id, expected.invoiceId), row.line_type,
        ...[row.dispense_id, row.medication_id, row.lab_order_id].map(id => id === null ? null : uuid(id))];
    },
  },
  filing: {
    source: 'w9_records', table: 'w9_filing_private', fk: 'record_id',
    scope: 'user_id,year_applicable,extract(epoch FROM s.signed_at)::text AS signed_epoch',
    fields: { legal_name: 'tax', business_name: 'tax', tax_classification: 'tax', ssn_last4: 'tax' },
    binding(row, expected) {
      need(/^[1-9]\d{0,9}$/.test(String(row.id)) && Number.isSafeInteger(row.year_applicable));
      need(typeof row.signed_epoch === 'string' && /^-?\d+\.\d{6}$/.test(row.signed_epoch));
      return [String(row.id), owner(row.user_id, expected.userId), row.year_applicable, row.signed_epoch];
    },
  },
  payout: {
    source: 'payout_methods', table: 'payout_method_owner_private', fk: 'method_id',
    scope: 'helper_id,method_type',
    fields: { account_holder_name: 'payout', account_last_four: 'payout', paypal_email: 'contact' },
    binding(row, expected) {
      need(['bank_account', 'paypal', 'stripe_connect'].includes(row.method_type));
      return [uuid(row.id), owner(row.helper_id, expected.userId), row.method_type];
    },
  },
};

// Use the platform's existing wrapped keys and its canonical v2 parser.
// Pin one ring per operation. Never derive an active key or fall back to v1.
function prepare(record) {
  const { OXSTEED_KEK, OXSTEED_DEK_KEYRING, ENCRYPTION_KEY } = process.env;
  const ring = loadKeyring({ OXSTEED_KEK, OXSTEED_DEK_KEYRING, ENCRYPTION_KEY });
  need(ring.mode === 'explicit-wrapped' && ring.kekSource === 'OXSTEED_KEK');
  const roots = [OXSTEED_KEK, ENCRYPTION_KEY].filter(Boolean).map(value => {
    need(/^[a-f0-9]{64}$/i.test(value.trim()));
    return Buffer.from(value.trim(), 'hex');
  });
  need(roots.length < 2 || !roots[0].equals(roots[1]));
  const seen = new Set();
  for (const key of ring.keys.values()) {
    const hex = key.dek.toString('hex');
    need(!seen.has(hex) && !roots.some(root => root.equals(key.dek)));
    seen.add(hex);
  }
  const bootstrap = roots.flatMap(root => PURPOSES.map(p => deriveBootstrapDek(root, p)));
  for (const purpose of new Set(Object.values(record.fields))) {
    const key = ring.activeByPurpose.get(purpose);
    need(key && !key.keyId.includes('bootstrap'));
    need(!bootstrap.some(derived => derived.equals(key.dek)));
  }
  return ring;
}

function context(record, field, binding) {
  return { purpose: record.fields[field], table: record.table,
    column: field + '_encrypted', rowId: JSON.stringify(binding) };
}
function typed(value) {
  need(value === null || (typeof value === 'string' && !value.includes('\0') &&
    Buffer.byteLength(value) <= MAX_TEXT && Buffer.from(value).toString() === value));
  return PREFIX + JSON.stringify(value);
}
function authenticate(record, ring, row, shadow, expected) {
  need(shadow && String(shadow[record.fk]) === String(row.id));
  const binding = record.binding(row, expected);
  const values = {};
  let retired = false;
  for (const field of Object.keys(record.fields)) {
    const ctx = context(record, field, binding);
    const cipher = shadow[ctx.column];
    need(typeof cipher === 'string' && cipher.length <= MAX_ENVELOPE);
    const parsed = classifyCiphertext(cipher);
    need(parsed.format === 'v2' && parsed.wellFormed && ring.keys.get(parsed.keyId)?.purpose === ctx.purpose);
    const raw = _internals.decryptWithKeyring(ring, cipher, ctx, {});
    // Until plaintext retirement a stale generation is an error, even if
    // the envelope was once authentic. Never substitute the old column.
    need(raw === typed(row[field]));
    values[field] = JSON.parse(raw.slice(PREFIX.length));
    retired ||= parsed.keyId !== ring.activeByPurpose.get(ctx.purpose).keyId;
  }
  return { values, retired };
}

// Called only with a source row from INSERT RETURNING or a maintenance
// row locked FOR UPDATE. A conflict aborts the enclosing transaction.
async function store(client, record, ring, row, expected, previous) {
  const binding = record.binding(row, expected);
  const fields = Object.keys(record.fields);
  const columns = fields.map(f => f + '_encrypted');
  const args = [row.id, ...fields.map(f =>
    _internals.encryptWithKeyring(ring, typed(row[f]), context(record, f, binding)))];
  let sql;
  if (previous) {
    const updates = columns.map((c, i) => `${c}=$${i + 2}`);
    const guard = columns.map(c => `${c}=$${args.push(previous[c])}`);
    sql = `UPDATE public.${record.table} SET ${updates.join(',')}
      WHERE ${record.fk}=$1 AND ${guard.join(' AND ')}`;
  } else {
    sql = `INSERT INTO public.${record.table} (${[record.fk, ...columns].join(',')})
      VALUES (${args.map((_, i) => '$' + (i + 1)).join(',')})`;
  }
  const { rows } = await client.query(sql + ' RETURNING *', args);
  need(rows.length === 1);
  const proof = authenticate(record, ring, row, rows[0], expected);
  need(!proof.retired);
  return proof.values;
}

function cohort(name) {
  const record = records[name];
  const flags = activation[name];
  const columns = Object.keys(record.fields).map(f => f + '_encrypted');
  // Aliases s (source) and priv are fixed here, never supplied by a request.
  const projection = `priv.${record.fk} AS shadow_id, ` + columns.map(c =>
    `CASE WHEN octet_length(priv.${c}) <= ${MAX_ENVELOPE} THEN priv.${c} END AS ${c}`).join(',');
  const join = `LEFT JOIN public.${record.table} priv ON priv.${record.fk}=s.id`;
  function begin() {
    try {
      need(!flags.strictRead || flags.dualWrite);
      if (!flags.dualWrite) return null;
      const ring = prepare(record);
      return Object.freeze({
        async insert(client, row, expected) {
          try { return await store(client, record, ring, row, expected); }
          catch { throw failure(); }
        },
        read(joined, expected) {
          try {
            need(flags.strictRead);
            const { shadow_id, ...row } = joined;
            const shadow = { [record.fk]: shadow_id };
            for (const c of columns) { shadow[c] = row[c]; delete row[c]; }
            return { ...row, ...authenticate(record, ring, row, shadow, expected).values };
          } catch { throw failure(); }
        },
      });
    } catch { throw failure(); }
  }
  return Object.freeze({ begin, strict: flags.strictRead, projection, join });
}

const clinic = cohort('clinic');
const filing = cohort('filing');
const payout = cohort('payout');

// Owner tooling only. Each page is a separate transaction. Callers must
// complete a new verification from the beginning before considering cutover.
// No plaintext or ciphertext is returned and no source field is modified.
async function maintain(pool, name, { mode = 'verify', after = null, limit = 50 } = {}) {
  need(Object.hasOwn(records, name) && activation[name].ownerMaintenance);
  const write = mode !== 'verify';
  need(['verify', 'apply', 'rotate'].includes(mode) && (!write || activation[name].dualWrite));
  need(Number.isSafeInteger(limit) && limit > 0 && limit <= 100);
  const record = records[name];
  const { projection, join } = { clinic, filing, payout }[name];
  const fields = Object.keys(record.fields);
  const expected = row => ({ userId: row.user_id ?? row.helper_id, clinicId: row.clinic_id, invoiceId: row.invoice_id });
  let client;
  try {
    const ring = prepare(record);
    client = await pool.connect();
    await client.query(write ? 'BEGIN ISOLATION LEVEL REPEATABLE READ' :
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout='5s'");
    await client.query('SET LOCAL row_security=off');
    const cast = name === 'filing' ? 'integer' : 'uuid';
    const { rows } = await client.query(
      `SELECT s.id,${record.scope},${fields.join(',')},${projection}
         FROM public.${record.source} s ${join}
        WHERE ($1::${cast} IS NULL OR s.id > $1::${cast})
        ORDER BY s.id LIMIT $2 ${write ? 'FOR UPDATE OF s' : ''}`, [after, limit + 1]);
    const report = { checked: 0, current: 0, retired: 0, missing: 0, changed: 0, next: null };
    for (const row of rows.slice(0, limit)) {
      const scope = expected(row);
      record.binding(row, scope);
      if (row.shadow_id === null) {
        report.missing++;
        if (mode === 'apply') {
          await store(client, record, ring, row, scope);
          report.changed++;
        }
      } else {
        const shadow = { ...row, [record.fk]: row.shadow_id };
        const proof = authenticate(record, ring, row, shadow, scope);
        if (proof.retired) {
          report.retired++;
          if (mode === 'rotate') {
            await store(client, record, ring, row, scope, shadow);
            report.changed++;
          }
        } else report.current++;
      }
      report.checked++;
    }
    if (rows.length > limit) report.next = rows[limit - 1].id;
    await client.query('COMMIT');
    return report;
  } catch {
    if (client) await client.query('ROLLBACK').catch(() => {});
    throw failure();
  } finally { client?.release(); }
}

module.exports = { clinic, filing, payout, maintain, failure };
