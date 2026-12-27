'use strict';
// Exact owner-selected bounded staging and evidence. No background or
// activation. All retained rows, including archived cases, are included.
const e=require('../security/restaurantSupportAttachmentEncryption');
const {classifyCiphertext}=require('../utils/encryptionKeyring');
const TABLE='restaurant_support_case_attachments';
const SELECT=`SELECT a.*,rsc.restaurant_id FROM ${TABLE} a JOIN restaurant_support_cases rsc ON rsc.id=a.case_id`;
function assert(condition){if(!condition)throw new Error('Support attachment readiness unavailable');}
function bounds(afterId,limit){
  assert(/^(0|[1-9][0-9]{0,18})$/.test(String(afterId))&&BigInt(afterId)<=9223372036854775807n
    &&Number.isSafeInteger(limit)&&limit>=1&&limit<=10);
}
async function backfillBatchInternal({db,transaction,storage,queue,afterId='0',limit=10,env=process.env}){
  bounds(afterId,limit);e.explicitKey(env);
  const {rows}=await db.query(`${SELECT} WHERE a.id>$1 AND a.encrypted_storage_key IS NULL ORDER BY a.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,skipped:0,blocked:0,failed:0,nextAfterId:String(afterId)};
  for(const row of rows){
    result.nextAfterId=String(row.id);
    let key=null,reserved=false;
    try{
      // No legacy URL extraction, guessed size/type or malformed source.
      try{e.scope(row);assert(e.shadowAbsent(row));}catch{result.blocked++;continue;}
      key=e.createShadowKey();await e.reserve(key,queue);reserved=true;
      await e.prepareShadow({row,key,storage,env});
      const staged=await transaction(db,async client=>{
        await e.lockReservations(client,[key]);
        const {rows:[current]}=await client.query(`${SELECT} WHERE a.id=$1 AND a.case_id=$2 FOR UPDATE OF a FOR SHARE OF rsc`,[row.id,row.case_id]);
        if(!current||!e.sameScope(row,current)||!e.shadowAbsent(current))return false;
        const update=await client.query(`UPDATE ${TABLE} SET encrypted_storage_key=$1,encrypted_payload_format=$2,encrypted_at=NOW()
            WHERE id=$3 AND case_id=$4 AND encrypted_storage_key IS NULL AND encrypted_payload_format IS NULL AND encrypted_at IS NULL RETURNING id`,
          [key,e.FORMAT,row.id,row.case_id]);
        assert(update.rows.length===1);return true;
      },'support_attachment_encryption_backfill');
      if(staged)result.staged++;else result.skipped++;
    }catch{result.failed++;if(reserved)await queue(key,e.REASON,{graceHours:24});}
  }
  return result;
}
async function verifyBatchInternal({db,transaction,storage,afterId='0',limit=10,env=process.env}){
  bounds(afterId,limit);const activeKey=e.explicitKey(env);
  const {rows}=await db.query(`${SELECT} WHERE a.id>$1 ORDER BY a.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,verified:0,missing:0,blocked:0,invalid:0,mismatch:0,retired:0,changed:0,nextAfterId:String(afterId),activeKey,activationApproved:false};
  for(const row of rows){
    result.nextAfterId=String(row.id);
    try{
      try{e.scope(row);}catch{result.blocked++;continue;}
      if(e.shadowAbsent(row)){result.missing++;continue;}
      if(!e.hasShadow(row)){result.invalid++;continue;}
      const outcome=await e.limited(async()=>{
        const original=await e.readBounded(storage,row.file_key,e.MAX_BYTES);
        const shadow=await e.readBounded(storage,row.encrypted_storage_key,e.MAX_ENVELOPE);
        const opened=e.open(shadow,row,row.encrypted_storage_key,env);
        if(!opened.equals(original))return 'mismatch';
        const keyId=classifyCiphertext(shadow.toString('ascii')).keyId;
        if(keyId!==activeKey)return 'retired';
        // Check actual current row after storage I/O. No immutable claim
        // across multiple page calls; owner repeats a complete quiesced scan.
        const {rows:[current]}=await db.query(`${SELECT} WHERE a.id=$1 AND a.case_id=$2`,[row.id,row.case_id]);
        if(!current||!e.sameScope(row,current)||current.encrypted_storage_key!==row.encrypted_storage_key||current.encrypted_payload_format!==row.encrypted_payload_format)return 'changed';
        return 'verified';
      });
      result[outcome]++;
    }catch{result.invalid++;}
  }
  const {rows:[count]}=await db.query(`SELECT COUNT(*)::text AS total,COUNT(*) FILTER(WHERE encrypted_storage_key IS NULL)::text AS missing FROM ${TABLE}`);
  result.totalRetained=count.total;result.remainingMissing=count.missing;
  return result;
}
async function backfillBatch(args){if(!e.STAGE_SUPPORT_ATTACHMENT_ENCRYPTION)throw new Error('Support attachment stage disabled');return backfillBatchInternal(args);}
async function verifyBatch(args){if(!e.STAGE_SUPPORT_ATTACHMENT_ENCRYPTION)throw new Error('Support attachment stage disabled');return verifyBatchInternal(args);}
module.exports={backfillBatch,verifyBatch,backfillBatchInternal,verifyBatchInternal};
