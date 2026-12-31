'use strict';

const {createHash} = require('node:crypto');
const {uuid,shape,code} = require('../../services/warehouseCustodyInput');
const AppError = require('../../utils/appError');

function check(ok, reason='changed', status=409) {
  if (!ok) throw new AppError('Hub request refused',status,'hub_'+reason);
}
function amount(value, zero=false) {
  check(typeof value==='string' && /^(0|[1-9]\d{0,11})$/.test(value) && (zero || value!=='0'),'amount',400);
  return value;
}
function digest(value) {
  return createHash('sha256').update(value).digest();
}
async function one(db, sql, args, reason='changed', status=409) {
  const {rows}=await db.query(sql,args);
  check(rows.length===1,reason,status);
  return rows[0];
}

// WMS repositories have their own transaction boundaries. Translate each
// repository transaction to a savepoint on the already locked connection.
// An inner success must NEVER commit the outer sale, pickup or billing write.
function nested(db) {
  let borrowed=false;
  return {async connect() {
    check(!borrowed);
    borrowed=true;
    return {query(sql,args) {
      if (sql==='BEGIN' || sql==='BEGIN ISOLATION LEVEL READ COMMITTED') return db.query('SAVEPOINT hub_inner');
      if (sql==='COMMIT') return db.query('RELEASE SAVEPOINT hub_inner');
      if (sql==='ROLLBACK') return db.query('ROLLBACK TO SAVEPOINT hub_inner');
      if (sql==='SET TRANSACTION ISOLATION LEVEL READ COMMITTED') return Promise.resolve();
      check(!/^\s*(BEGIN|END|START TRANSACTION|SET TRANSACTION|COMMIT|ABORT)\b/i.test(sql),'transaction');
      return db.query(sql,args);
    },release(){borrowed=false;}};
  }};
}

async function transaction(pool,fn) {
  const db=await pool.connect();
  let discard=false;
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const data=await fn(db);
    await db.query('COMMIT');
    return data;
  } catch(error) {
    try {await db.query('ROLLBACK');} catch {discard=true;}
    throw error;
  } finally {db.release(discard);}
}

const scopes=`SELECT c.id,c.tenant_id,c.client_id,c.warehouse_id,cl.business_id,b.user_id AS owner,
    b.business_name,w.name AS warehouse,s.fee_bps,
    EXISTS(SELECT FROM wms_assignments a WHERE a.custody_id=c.id AND a.user_id=u.id) AS operator,
    EXISTS(SELECT FROM wms_portal_scopes p WHERE p.id=c.id AND p.owner_id=u.id AND p.can_request) AS merchant,
    EXISTS(SELECT FROM hub_accounts a WHERE a.custody_id=c.id AND a.user_id=u.id) AS shopper,
    EXISTS(SELECT FROM hub_clerks k JOIN hub_stations st ON st.id=k.station_id
      WHERE st.custody_id=c.id AND st.active AND k.user_id=u.id AND k.active) AS clerk
  FROM hub_sites s JOIN wms_custodies c ON c.id=s.custody_id AND c.active
  JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
  JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
  JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.owner_kind='merchant'
  JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
  JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='HT'
  JOIN users u ON u.id=$1 AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))='HT'
  WHERE s.enabled`;
function visible(s) {return s.operator||s.merchant||s.shopper||s.clerk;}
async function sites(pool, actor) {
  check(actor.country==='HT','scope',404);
  const {rows}=await pool.query(scopes+' ORDER BY c.id',[uuid(actor.userId)]);
  return rows.filter(s=>s.merchant||s.shopper||s.clerk||(s.operator&&actor.canOperate!==false)).map(({id,business_name,warehouse})=>({id,business_name,warehouse}));
}
async function context(db, actor, site) {
  const user=uuid(actor.userId);
  check(actor.country==='HT','scope',404);
  // All writes for a custody follow the same order. Re-read grants after
  // obtaining the site lock. Shared capacity is locked by its repository.
  check((await one(db,'SELECT hub_lock($1,$2) ok',[uuid(site),user])).ok,'scope',404);
  const s=await one(db,scopes+' AND c.id=$2',[user,site],'scope',404);
  if(actor.canOperate===false) s.operator=false;
  check(visible(s),'scope',404);
  const access=async role=>{
    check(s[role],'scope',404);
    if (role==='operator' || role==='merchant') {
      const sql=role==='operator' ? "SELECT wms_lock_scope($1,'HT',$2) ok" : "SELECT wms_lock_portal($2,$1,'HT') ok";
      check((await one(db,sql,[user,site])).ok,'scope',404);
    }
  };
  return {db,site:s.id,s,user,access,pool:nested(db),actor:{userId:user,country:'HT',businessId:s.business_id}};
}
async function transfer(ctx,ref,kind,from,to,minor) {
  const {db,site}=ctx;
  if (BigInt(minor)===0n) return;
  check(BigInt(minor)>0n && from!==to);
  const people=[from,to].filter(Boolean);
  const lock=await db.query('SELECT user_id FROM hub_accounts WHERE custody_id=$1 AND user_id=ANY($2::uuid[]) ORDER BY user_id FOR UPDATE',[site,people]);
  check(lock.rows.length===people.length,'account');
  if (from) {
    const row=await one(db,'SELECT balance_minor FROM hub_balances WHERE custody_id=$1 AND user_id=$2',[site,from]);
    check(BigInt(row.balance_minor)>=BigInt(minor),'balance');
  }
  await db.query(`INSERT INTO hub_transfers(custody_id,reference_id,kind,from_user,to_user,amount_minor)
     VALUES($1,$2,$3,$4,$5,$6)`,[site,ref,kind,from,to,String(minor)]);
}
module.exports={transaction,nested,context,sites,check,one,amount,uuid,shape,code,digest,transfer};
