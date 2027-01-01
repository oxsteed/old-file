'use strict';

// These are append-only source fields in the application. Status, amounts,
// primary flags and patient merges must not change the ciphertext binding.
const activation = require('./privateRecordActivation');
const { proveClinicInvoiceLinePage } = require('./clinicInvoicePrivateMaintenanceScope');
const {performance}=require('node:perf_hooks');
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

// Exact catalog/visibility closure for the staged schema, not a body/role
// heuristic. The source tables may not hide rows in inheritance/partitions,
// and each private companion must have the sole expected primary key, an
// exact validated cascading FK and non-null text ciphertext fields.
async function validateCoverageSchema(client, record, cast) {
  const path = name => 'public.' + name;
  const expected = [record.fk, ...Object.keys(record.fields).map(f => f + '_encrypted')].sort();
  const { rows: [posture] } = await client.query(`SELECT
    current_setting('row_security')='off' AS rls_off,
    current_setting('session_replication_role')='origin' AS origin,
    current_setting('transaction_isolation')='repeatable read' AS repeatable`);
  need(posture && Object.values(posture).every(x => x === true));
  const { rows: relations } = await client.query(`SELECT c.relname, c.relkind, c.relpersistence,
      EXISTS(SELECT 1 FROM pg_catalog.pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid) AS inherited
    FROM pg_catalog.pg_class c WHERE c.oid IN ($1::regclass,$2::regclass)`, [path(record.source),path(record.table)]);
  need(relations.length === 2 && relations.every(r => r.relkind === 'r' && r.relpersistence === 'p' && !r.inherited));
  for (const [table, key] of [[record.source, 'id'], [record.table, record.fk]]) {
    const {rows:[pk]}=await client.query(`SELECT count(*)::int AS n,
       bool_and(a.attname=$2 AND a.atttypid=$3::regtype AND a.attnotnull
       AND i.indnkeyatts=1 AND i.indnatts=1 AND i.indisunique AND i.indisvalid AND i.indisready
       AND i.indpred IS NULL AND i.indexprs IS NULL) AS exact
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid=$1::regclass AND i.indisprimary`,[path(table),key,cast]);
    need(pk?.n===1 && pk.exact===true);
  }
  const { rows: [fk] } = await client.query(`SELECT count(*)::int AS n FROM pg_catalog.pg_constraint c
    WHERE c.conrelid=$1::regclass AND c.confrelid=$2::regclass AND c.contype='f'
      AND c.convalidated AND c.confdeltype='c' AND
      c.conkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=c.conrelid AND attname=$3)]::smallint[] AND
      c.confkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]`,
    [path(record.table),path(record.source),record.fk]);
  need(fk?.n===1);
  const {rows:columns}=await client.query(`SELECT attname AS name, atttypid='text'::regtype AS is_text, attnotnull
    FROM pg_catalog.pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped
    ORDER BY attname COLLATE "C"`,[path(record.table)]);
  need(columns.length===expected.length && columns.every((c,i)=>c.name===expected[i]&&c.attnotnull&&(c.name===record.fk||c.is_text)));
  const {rows:[acl]}=await client.query(`SELECT NOT EXISTS(
    SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
      WHERE c.oid=$1::regclass AND a.grantee=0
    UNION ALL SELECT 1 FROM pg_catalog.pg_attribute c CROSS JOIN LATERAL pg_catalog.aclexplode(c.attacl) a
      WHERE c.attrelid=$1::regclass AND a.grantee=0 AND c.attnum>0 AND NOT c.attisdropped) AS private`,[path(record.table)]);
  need(acl?.private===true);
}

// One fenced, read-only native snapshot for owner verification. Never
// infer whole-scope completeness from cumulative pages across transactions.
// This proof runs only as a separate non-elevated LOGIN, not app/DB owner
// or SET ROLE impersonation. No cursor, row IDs, key IDs or values escape.
async function verifyAll(pool,name,{batchSize=50,maxRows=5000,maxDurationMs=120000}={}) {
  need(Object.hasOwn(records,name)&&activation[name].ownerMaintenance);
  need(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=100);
  need(Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=5000);
  need(Number.isSafeInteger(maxDurationMs)&&maxDurationMs>=1&&maxDurationMs<=120000);
  const record=records[name], { projection,join }={clinic,filing,payout}[name], fields=Object.keys(record.fields);
  const cast=name==='filing'?'integer':'uuid';
  let client, begun=false;
  try {
    const ring=prepare(record);
    client=await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
    await client.query("SET LOCAL statement_timeout='5s'");
    await client.query("SET LOCAL lock_timeout='1s'");
    await client.query('SET LOCAL row_security=off');
    await client.query('SET LOCAL search_path=pg_catalog,public');
    const {rows:[role]}=await client.query(`SELECT current_setting('transaction_read_only')='on' AS read_only,
      current_user=session_user AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
       AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid IN ($1::regclass,$2::regclass) AND pg_catalog.pg_has_role(r.oid,c.relowner,'MEMBER')) AS restricted
      FROM pg_catalog.pg_roles r WHERE rolname=current_user`,['public.'+record.source,'public.'+record.table]);
    need(role?.read_only===true&&role.restricted===true);
    await validateCoverageSchema(client,record,cast);
    const {rows:[totals]}=await client.query(`SELECT (SELECT count(*) FROM public.${record.source})::text AS source,
      (SELECT count(*) FROM public.${record.table})::text AS shadow`);
    need(totals&&/^\d+$/.test(totals.source)&&/^\d+$/.test(totals.shadow));
    const sourceTotal=BigInt(totals.source), shadowTotal=BigInt(totals.shadow);
    const report={checked:0,current:0,retired:0,missing:0,invalid:0,complete:false,ready:false};
    let cursor=null,sideSeen=0n;
    const deadline=performance.now()+maxDurationMs;
    while(report.checked<maxRows&&performance.now()<deadline){
      const limit=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT s.id,${record.scope},${fields.join(',')},${projection}
        FROM public.${record.source} s ${join} WHERE ($1::${cast} IS NULL OR s.id>$1::${cast})
        ORDER BY s.id LIMIT $2`,[cursor,limit+1]);
      need(rows.length<=limit+1);
      const page=rows.slice(0,limit);
      if(name==='clinic')await proveClinicInvoiceLinePage(client,page,false,failure);
      for(const row of page){
        if(performance.now()>=deadline)break;
        need(cursor===null||(cast==='integer'?Number(row.id)>Number(cursor):row.id>cursor));
        cursor=row.id; report.checked++;
        if(row.shadow_id!==null)sideSeen++;
        try {
          const expected={userId:row.user_id??row.helper_id,clinicId:row.clinic_id,invoiceId:row.invoice_id};
          record.binding(row,expected);
          if(row.shadow_id===null){report.missing++;continue;}
          const proof=authenticate(record,ring,row,{...row,[record.fk]:row.shadow_id},expected);
          report[proof.retired?'retired':'current']++;
        }catch{report.invalid++;}
      }
      if(rows.length<=limit)break;
    }
    need(BigInt(report.checked)<=sourceTotal&&sideSeen<=shadowTotal);
    report.complete=BigInt(report.checked)===sourceTotal&&sideSeen===shadowTotal;
    report.ready=report.complete&&report.current===report.checked&&!report.missing&&!report.retired&&!report.invalid;
    await client.query('COMMIT');begun=false;
    return report;
  }catch{if(begun)await client.query('ROLLBACK').catch(()=>{});throw failure();}
  finally{client?.release();}
}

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
    await validateCoverageSchema(client,record,cast);
    const { rows } = await client.query(
      `SELECT s.id,${record.scope},${fields.join(',')},${projection}
         FROM public.${record.source} s ${join}
        WHERE ($1::${cast} IS NULL OR s.id > $1::${cast})
        ORDER BY s.id LIMIT $2 ${write && name !== 'clinic' ? 'FOR UPDATE OF s' : ''}`, [after, limit + 1]);
    const page = rows.slice(0, limit);
    if (name === 'clinic') await proveClinicInvoiceLinePage(client, page, write, failure);
    const report = { checked: 0, current: 0, retired: 0, missing: 0, changed: 0, next: null };
    for (const row of page) {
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

module.exports = { clinic, filing, payout, maintain, verifyAll, failure };
