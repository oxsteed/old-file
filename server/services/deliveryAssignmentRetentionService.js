'use strict';

// Configuration is intentionally opt-in, tied to the reviewed live legal
// document version. The deployment owner must configure only a version
// expressly covering assignment messages, the window, and subject rights.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
async function policy(client,env=process.env,{retentionWrite=false}={}){
  if(env.DELIVERY_ASSIGNMENT_RETENTION_ENABLED!=='true')return null;
  const documentId=env.DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_ID,version=Number(env.DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_VERSION),days=Number(env.DELIVERY_ASSIGNMENT_RETENTION_DAYS);
  if(!UUID.test(documentId||'')||!Number.isSafeInteger(version)||version<1||version>2147483647||!Number.isSafeInteger(days)||days<1||days>3650)return null;
  const {rows:[row]}=await client.query(`SELECT d.id FROM legal_documents d JOIN legal_document_versions v ON v.document_id=d.id AND v.version_number=d.current_version
    WHERE d.id=$1 AND d.current_version=$2 AND d.category='data_retention' AND d.status='live' AND v.status='live'
    AND d.created_by IS NOT NULL AND d.reviewed_by IS NOT NULL AND d.reviewed_at IS NOT NULL AND d.published_by IS NOT NULL
    AND d.published_at IS NOT NULL AND v.published_at IS NOT NULL AND d.effective_date<=CURRENT_TIMESTAMP AND v.effective_date<=CURRENT_TIMESTAMP
    AND d.reviewed_by IS DISTINCT FROM d.created_by ${retentionWrite?'FOR UPDATE OF d FOR SHARE OF v':'FOR SHARE OF d,v'}`,[documentId,version]);
  return row?{documentId:row.id,version,days}:null;
}
const matches=(row,p)=>p&&same(row.retention_document_id,p.documentId)&&same(row.retention_document_version,p.version)&&same(row.retention_days,p.days);
async function historicalScope(client,row,subject,env){
  const {rows:[scope]}=await client.query(`SELECT j.id FROM delivery_jobs j JOIN delivery_assignment_reservations r ON r.delivery_job_id=j.id
    WHERE j.id=$1 AND r.id=$2 AND j.customer_user_id=$3 AND r.driver_user_id=$4
      AND j.status='delivered' AND r.status='completed'
      AND ((j.helper_user_id=$4 AND j.internal_driver_user_id IS NULL) OR (j.internal_driver_user_id=$4 AND j.helper_user_id IS NULL))
      AND CURRENT_TIMESTAMP < $5::timestamptz + ($6::int * 86400::bigint * interval '1 second')
      FOR SHARE OF j,r`,[row.delivery_job_id,row.reservation_id,row.customer_user_id,row.driver_user_id,row.created_at,row.retention_days]);
  if(!scope||!([row.customer_user_id,row.driver_user_id].some(id=>same(id,subject))))return false;
  const {rows:participants}=await client.query(`SELECT id FROM users WHERE id=ANY($1::uuid[]) AND is_active AND deleted_at IS NULL
    AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL ORDER BY id FOR UPDATE NOWAIT`,[[row.customer_user_id,row.driver_user_id].sort()]);
  if(participants.length!==2)return false;
  const {rows:blocked}=await client.query(`SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1`,[row.customer_user_id,row.driver_user_id]);
  return blocked.length===0 && await policy(client,env).then(p=>matches(row,p));
}

async function sweep(db,{env=process.env,limit=200}={}){
  if(env.DELIVERY_ASSIGNMENT_RETENTION_ENABLED!=='true')return 0;
  const list=await db.connect();let candidates=[];
  try{
    await list.query('BEGIN');const p=await policy(list,env);
    if(p){const {rows}=await list.query(`SELECT m.id,m.delivery_job_id FROM delivery_assignment_messages m
      JOIN delivery_jobs j ON j.id=m.delivery_job_id JOIN delivery_assignment_reservations r ON r.id=m.reservation_id AND r.delivery_job_id=j.id
      WHERE m.retention_document_id=$1 AND m.retention_document_version=$2 AND m.retention_days=$3 AND m.body_encrypted IS NOT NULL
        AND m.created_at<=CURRENT_TIMESTAMP-($3::int * 86400::bigint * interval '1 second')
        AND j.status='delivered' AND r.status='completed' AND r.driver_user_id=m.driver_user_id AND j.customer_user_id=m.customer_user_id
        AND ((j.helper_user_id=m.driver_user_id AND j.internal_driver_user_id IS NULL) OR (j.internal_driver_user_id=m.driver_user_id AND j.helper_user_id IS NULL))
        AND NOT EXISTS (SELECT 1 FROM legal_compliance_holds h WHERE h.document_id=m.retention_document_id AND h.held_until>=CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM delivery_issues i WHERE i.delivery_job_id=j.id AND i.status<>'resolved')
        AND NOT EXISTS (SELECT 1 FROM delivery_driver_disputes d WHERE d.delivery_job_id=j.id AND d.status<>'resolved')
        AND NOT EXISTS (SELECT 1 FROM ccpa_data_requests q WHERE q.user_id IN(m.customer_user_id,m.driver_user_id) AND q.status IN('pending','processing','awaiting_user'))
        AND NOT EXISTS (SELECT 1 FROM privacy_erasure_requests e WHERE e.user_id IN(m.customer_user_id,m.driver_user_id) AND e.status IN('requested','processing','blocked'))
      ORDER BY m.created_at,m.id LIMIT $4`,[p.documentId,p.version,p.days,Math.max(1,Math.min(200,Math.floor(Number(limit)||200)))]);candidates=rows;}
    await list.query('COMMIT');
  }catch(error){await list.query('ROLLBACK').catch(()=>{});throw error;}finally{list.release();}
  let erased=0;
  for(const candidate of candidates){
    const conn=await db.connect();let changed=0;
    try{
      await conn.query('BEGIN');await conn.query("SET LOCAL lock_timeout='2s'");
      // The same job-first ordering as assignment updates and issue FK
      // inserts. The user locks fence new FK-bound subject rights requests.
      const {rows:[job]}=await conn.query('SELECT id,customer_user_id,helper_user_id,internal_driver_user_id,status FROM delivery_jobs WHERE id=$1 FOR UPDATE SKIP LOCKED',[candidate.delivery_job_id]);
      if(job?.status==='delivered'){
        const {rows:[m]}=await conn.query('SELECT * FROM delivery_assignment_messages WHERE id=$1',[candidate.id]);
        if(m&&same(job.customer_user_id,m.customer_user_id)&&same(job.helper_user_id||job.internal_driver_user_id,m.driver_user_id)&&!(job.helper_user_id&&job.internal_driver_user_id)){
          const {rows:participants}=await conn.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE NOWAIT',[[m.customer_user_id,m.driver_user_id].sort()]);
          const p=participants.length===2?await policy(conn,env,{retentionWrite:true}):null;
          if(matches(m,p)){
            await conn.query("SELECT set_config('oxsteed.delivery_assignment_retention_scope',$1,true)",[[p.documentId,p.version,p.days].join(':')]);
            const {rowCount}=await conn.query(`UPDATE delivery_assignment_messages m SET body_encrypted=NULL,erased_at=NOW(),retention_erased_at=NOW()
              WHERE id=$1 AND body_encrypted IS NOT NULL AND m.retention_document_id=$2 AND m.retention_document_version=$3 AND m.retention_days=$4
              AND m.created_at<=CURRENT_TIMESTAMP-($4::int * 86400::bigint * interval '1 second')
              AND EXISTS (SELECT 1 FROM delivery_assignment_reservations r WHERE r.id=m.reservation_id AND r.delivery_job_id=m.delivery_job_id AND r.driver_user_id=m.driver_user_id AND r.status='completed')
              AND NOT EXISTS (SELECT 1 FROM legal_compliance_holds h WHERE h.document_id=m.retention_document_id AND h.held_until>=CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
              AND NOT EXISTS (SELECT 1 FROM delivery_issues i WHERE i.delivery_job_id=m.delivery_job_id AND i.status<>'resolved')
              AND NOT EXISTS (SELECT 1 FROM delivery_driver_disputes d WHERE d.delivery_job_id=m.delivery_job_id AND d.status<>'resolved')
              AND NOT EXISTS (SELECT 1 FROM ccpa_data_requests q WHERE q.user_id IN(m.customer_user_id,m.driver_user_id) AND q.status IN('pending','processing','awaiting_user'))
        AND NOT EXISTS (SELECT 1 FROM privacy_erasure_requests e WHERE e.user_id IN(m.customer_user_id,m.driver_user_id) AND e.status IN('requested','processing','blocked'))`,[m.id,p.documentId,p.version,p.days]);
            changed=rowCount||0;
          }
        }
      }
      await conn.query('COMMIT');erased+=changed;
    }catch(error){await conn.query('ROLLBACK').catch(()=>{});if(error.code!=='55P03')throw error;}finally{conn.release();}
  }
  return erased;
}
module.exports={policy,matches,historicalScope,sweep};
