'use strict';
// Staged at-rest support draft storage, NOT canonical delivered support
// messages or E2EE. No environment switch can activate these literals.
const STAGE_SUPPORT_AI_DRAFT_BODIES=false;
const READ_SUPPORT_AI_DRAFT_BODIES=false;
const SUPPORT_AI_DRAFT_CUTOVER_APPROVED=false;
if(READ_SUPPORT_AI_DRAFT_BODIES&&(!STAGE_SUPPORT_AI_DRAFT_BODIES||!SUPPORT_AI_DRAFT_CUTOVER_APPROVED))
  throw new Error('support_ai_draft_cutover_not_approved');
if(STAGE_SUPPORT_AI_DRAFT_BODIES&&!require('./blindIndexGenerationActivation').candidateGenerationEnabled)
  throw new Error('support_ai_draft_candidate_generation_not_approved');
const crypto=require('node:crypto');
const ring=require('../utils/encryptionKeyring');
const AppError=require('../utils/appError');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX=/^[0-9a-f]{64}$/;
const GENERATION=/^bi-[a-z0-9](?:[a-z0-9-]{0,59}[a-z0-9])?$/;
const SENTINEL='00000000-0000-0000-0000-000000000000';
const TABLE='support_ai_reply_drafts',VERSION=2,MAX_BODY_BYTES=20000,MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const BASE_COLUMNS=['id','business_id','conversation_id','requested_by','language','ai_model','status','created_at','updated_at'];
const AUDIT_COLUMNS=['applied_by','applied_message_id','applied_at'];
const BODY_COLUMNS=['source_content','draft_content'];
const SHADOW_COLUMNS=['source_content_encrypted','draft_content_encrypted','source_content_blind_index','source_content_index_generation','source_content_index_probe','content_encryption_version'];
const LEGACY_COLUMNS=[...BASE_COLUMNS,...BODY_COLUMNS,...AUDIT_COLUMNS];
function fail(code='support_ai_draft_encryption_unavailable'){return new AppError('Support AI draft unavailable',503,code);}
function assert(ok){if(!ok)throw fail();}
function uuid(value){assert(typeof value==='string'&&UUID.test(value));return value.toLowerCase();}
function business(value){
  assert((typeof value==='string'&&/^[1-9][0-9]{0,9}$/.test(value))||(typeof value==='number'&&Number.isInteger(value)&&value>0));
  const n=Number(value);assert(Number.isSafeInteger(n)&&n<=2147483647);return n;
}
function language(value){assert(typeof value==='string'&&value.length>0&&value.length<=10);return value;}
function body(value){assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES&&[...value].length<=5000);return value;}
function activeKey(env){
  const status=ring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'
    &&status.activeKeyIds?.messaging&&!status.activeKeyIds.messaging.includes('bootstrap')
    &&(!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
  return status.activeKeyIds.messaging;
}
function generation(env,provided){
  // Lazy dependency: the central separately staged generation foundation
  // is inactive until owner approval. No alternate key derivation or root.
  const ctx=provided||require('./blindIndexGeneration').createBlindIndexGenerationContext({env});
  const proof=ctx.keyProof();
  assert(GENERATION.test(proof.candidateGenerationId)&&HEX.test(proof.candidateProbe));
  return {ctx,id:proof.candidateGenerationId,probe:proof.candidateProbe};
}
function cacheIndex(row,source,g){
  const scoped=JSON.stringify(['support-ai-draft-source-v1',business(row.business_id),uuid(row.conversation_id),language(row.language),body(source)]);
  const {candidate}=g.ctx.indexPair('messaging','opaque_id',scoped);
  assert(candidate.generationId===g.id&&HEX.test(candidate.index));return candidate.index;
}
function context(row,column){
  assert(uuid(row.requested_by)!==SENTINEL);
  return {purpose:'messaging',table:TABLE,column,rowId:JSON.stringify([uuid(row.id),business(row.business_id),
    uuid(row.conversation_id),language(row.language),uuid(row.requested_by)])};
}
function canonical(segment,length,empty=false){
  assert(typeof segment==='string'&&segment.length<=MAX_ENVELOPE_BYTES&&(empty||segment.length>0));
  const bytes=Buffer.from(segment,'base64url');assert(bytes.toString('base64url')===segment&&(length===undefined||bytes.length===length));return bytes;
}
function getParts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_BODY_BYTES);canonical(p[4],16);return p;
}
function seal(row,{env=process.env,generationContext}={}){
  try{
    const active=activeKey(env),g=generation(env,generationContext);
    const source=ring.encryptValue(body(row.source_content),context(row,'source_content_encrypted'),env);
    const draft=ring.encryptValue(body(row.draft_content),context(row,'draft_content_encrypted'),env);
    assert(getParts(source)[1]===active&&getParts(draft)[1]===active);
    return {source_content_encrypted:source,draft_content_encrypted:draft,source_content_blind_index:cacheIndex(row,row.source_content,g),
      source_content_index_generation:g.id,source_content_index_probe:g.probe,content_encryption_version:VERSION};
  }catch{throw fail();}
}
function decrypt(row,{env=process.env,generationContext}={}){
  try{
    activeKey(env);const g=generation(env,generationContext);
    assert(Number(row.content_encryption_version)===VERSION&&row.source_content_index_generation===g.id
      &&row.source_content_index_probe===g.probe&&HEX.test(row.source_content_blind_index));
    getParts(row.source_content_encrypted);getParts(row.draft_content_encrypted);
    const source=body(ring.decryptValue(row.source_content_encrypted,context(row,'source_content_encrypted'),env));
    const draft=body(ring.decryptValue(row.draft_content_encrypted,context(row,'draft_content_encrypted'),env));
    assert(cacheIndex(row,source,g)===row.source_content_blind_index);
    return {source_content:source,draft_content:draft};
  }catch{throw fail();}
}
function present(row,options={}){
  const bodies=decrypt(row,options),result={...row,...bodies};
  for(const c of SHADOW_COLUMNS)delete result[c];
  return result;
}
function cols(names,alias=''){return names.map(c=>alias?alias+'.'+c:c).join(',');}
function shadowProjection(alias=''){
  const at=c=>alias?alias+'.'+c:c;
  return SHADOW_COLUMNS.map(c=>c.endsWith('_encrypted')
    ? 'CASE WHEN octet_length('+at(c)+')<='+MAX_ENVELOPE_BYTES+' THEN '+at(c)+' END AS '+c:at(c)).join(',');
}
function projection(alias,read=READ_SUPPORT_AI_DRAFT_BODIES){
  return read?cols([...BASE_COLUMNS,...AUDIT_COLUMNS],alias)+','+shadowProjection(alias):cols(LEGACY_COLUMNS,alias);
}
function scopeJoinForRead(read=READ_SUPPORT_AI_DRAFT_BODIES){return read?' AND c.business_id=d.business_id':'';}
function draftProjectionForDiscard(alias,read=READ_SUPPORT_AI_DRAFT_BODIES){
  return read?cols([...BASE_COLUMNS,...AUDIT_COLUMNS],alias):cols(LEGACY_COLUMNS,alias);
}
function presentForApply(row,{read=READ_SUPPORT_AI_DRAFT_BODIES,...options}={}){
  return read?present(row,options):row;
}
async function findCached(client,scope,source,{read=READ_SUPPORT_AI_DRAFT_BODIES,stage=STAGE_SUPPORT_AI_DRAFT_BODIES,env=process.env,generationContext}={}){
  const values=[scope.business_id,scope.conversation_id,source,scope.language];
  if(!read){
    if(stage){try{activeKey(env);generation(env,generationContext);}catch{throw fail();}}
    const result=await client.query(`SELECT ${cols(LEGACY_COLUMNS)} FROM support_ai_reply_drafts
      WHERE business_id=$1 AND conversation_id=$2
        AND md5(source_content)=md5($3) AND source_content=$3 AND language=$4 AND status='pending'
        AND created_at>NOW()-INTERVAL '24 hours' ORDER BY created_at DESC LIMIT 1`,values);
    return result.rows[0]||null;
  }
  try{
    assert(stage);activeKey(env);const g=generation(env,generationContext);
    const scopeValues=[business(scope.business_id),uuid(scope.conversation_id),language(scope.language),g.id,g.probe];
    // A legacy writer or stale generation must not silently turn a cache
    // hit into a paid provider call. The parent conversation is already
    // locked by the controller. Full historical proof is also mandatory.
    const {rows:[coverage]}=await client.query(`SELECT EXISTS(SELECT 1 FROM support_ai_reply_drafts
      WHERE business_id=$1 AND conversation_id=$2 AND language=$3 AND status='pending'
        AND created_at>NOW()-INTERVAL '24 hours' AND (content_encryption_version IS DISTINCT FROM 2
          OR source_content_index_generation IS DISTINCT FROM $4 OR source_content_index_probe IS DISTINCT FROM $5::char(64)
          OR source_content_blind_index IS NULL OR source_content_encrypted IS NULL OR draft_content_encrypted IS NULL)) AS blocked`,scopeValues);
    assert(coverage?.blocked===false);
    const index=cacheIndex(scope,source,g);
    const {rows}=await client.query(`SELECT ${projection('',true)} FROM support_ai_reply_drafts
      WHERE business_id=$1 AND conversation_id=$2 AND language=$3 AND source_content_index_generation=$4
        AND source_content_index_probe=$5::char(64) AND source_content_blind_index=$6::char(64)
        AND status='pending' AND created_at>NOW()-INTERVAL '24 hours' ORDER BY created_at DESC LIMIT 1`,[...scopeValues,index]);
    if(!rows.length)return null;
    const found=present(rows[0],{env,generationContext:g.ctx});
    assert(found.source_content===source&&business(found.business_id)===scopeValues[0]
      &&uuid(found.conversation_id)===scopeValues[1]&&found.language===scopeValues[2]);
    return found;
  }catch{throw fail();}
}
async function insertDraft(client,values,{stage=STAGE_SUPPORT_AI_DRAFT_BODIES,env=process.env,generationContext}={}){
  const params=[values.business_id,values.conversation_id,values.requested_by,values.source_content,values.draft_content,values.language,values.ai_model];
  if(!stage){
    const result=await client.query(`INSERT INTO support_ai_reply_drafts
      (business_id, conversation_id, requested_by, source_content, draft_content, language, ai_model)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, business_id, conversation_id, requested_by, source_content,
                draft_content, language, ai_model, status, created_at, updated_at`,params);
    return result.rows[0];
  }
  try{
    const row={...values,id:crypto.randomUUID()};
    const shadow=seal(row,{env,generationContext});
    const {rows}=await client.query(`INSERT INTO support_ai_reply_drafts
      (business_id,conversation_id,requested_by,source_content,draft_content,language,ai_model,id,${cols(SHADOW_COLUMNS)})
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      RETURNING ${cols([...BASE_COLUMNS,...BODY_COLUMNS,...SHADOW_COLUMNS])}`,
      [...params,row.id,...SHADOW_COLUMNS.map(c=>shadow[c])]);
    assert(rows.length===1);verifyRow(rows[0],row,{env,generationContext},true);
    const result={...rows[0]};for(const c of SHADOW_COLUMNS)delete result[c];return result;
  }catch{throw fail();}
}
function sameIdentity(a,b){
  return uuid(a.id)===uuid(b.id)&&business(a.business_id)===business(b.business_id)
    &&uuid(a.conversation_id)===uuid(b.conversation_id)&&language(a.language)===language(b.language)
    &&uuid(a.requested_by)===uuid(b.requested_by);
}
function verifyRow(row,expected,options,active=false){
  assert(sameIdentity(row,expected)&&row.source_content===expected.source_content&&row.draft_content===expected.draft_content);
  const decoded=decrypt(row,options);
  assert(decoded.source_content===expected.source_content&&decoded.draft_content===expected.draft_content);
  if(active){const key=activeKey(options.env);assert(getParts(row.source_content_encrypted)[1]===key&&getParts(row.draft_content_encrypted)[1]===key);}
}

function shadowValues(shadow){return SHADOW_COLUMNS.map(c=>shadow[c]);}
function noShadow(row){return SHADOW_COLUMNS.every(c=>row[c]===null);}
async function ownerRun({db,transaction,afterId=SENTINEL,limit=50,mode='backfill',env=process.env,generationContext}){
  const cursor=uuid(afterId);assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&['backfill','verify','rotate'].includes(mode));
  const g=generation(env,generationContext),options={env,generationContext:g.ctx};
  const active=activeKey(env);
  // Exact ciphertext/HMAC comparison is not equivalent to SQL equality on
  // nondeterministic collations. Guard the existing deterministic schema
  // before any proof, rather than silently changing cache equivalence.
  const {rows:[contract]}=await db.query(`SELECT count(*)::int AS columns,bool_and(c.collisdeterministic) AS deterministic
    FROM pg_attribute a JOIN pg_collation c ON c.oid=a.attcollation
    WHERE a.attrelid='support_ai_reply_drafts'::regclass AND a.attname IN ('source_content','language')
      AND a.atttypid='varchar'::regtype AND a.attnotnull AND NOT a.attisdropped`);
  assert(Number(contract?.columns)===2&&contract.deterministic===true);
  const {rows:[zero]}=await db.query('SELECT count(*)::text AS blocked FROM support_ai_reply_drafts WHERE id=$1',[SENTINEL]);
  assert(typeof zero?.blocked==='string'&&/^\d+$/.test(zero.blocked));
  const {rows}=await db.query(`SELECT id,business_id,conversation_id FROM support_ai_reply_drafts
     WHERE id>$1${mode==='backfill'?' AND content_encryption_version IS NULL':''} ORDER BY id LIMIT $2`,[cursor,limit]);
  const report={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,
    activeKeyMismatch:0,generationMismatch:0,erasedBlocked:0,zeroIdBlocked:zero.blocked,nextAfterId:cursor,activeKeyId:active,indexGeneration:g.id};
  for(const candidate of rows){
    const id=uuid(candidate.id),scope=uuid(candidate.conversation_id),ownerBusiness=business(candidate.business_id);
    report.nextAfterId=id;
    try{
      const outcome=await transaction(db,async client=>{
        const {rows:[parent]}=await client.query(`SELECT id,business_id,customer_id FROM support_conversations
          WHERE id=$1 FOR SHARE`,[scope]);
        if(!parent)return 'skipped';
        assert(uuid(parent.id)===scope&&business(parent.business_id)===ownerBusiness);
        const {rows:[identity]}=await client.query(`SELECT id,business_id,conversation_id,requested_by,applied_by,language
          FROM support_ai_reply_drafts WHERE id=$1 AND business_id=$2 AND conversation_id=$3 ${mode==='verify'?'FOR SHARE':'FOR UPDATE'}`,[id,ownerBusiness,scope]);
        if(!identity)return 'skipped';
        assert(uuid(identity.id)===id);
        // Guest/null ownership and the scheduled-deletion requester sentinel
        // cannot establish historical erasure proof. Never read the body.
        if(parent.customer_id==null||identity.requested_by==null)return 'erasedBlocked';
        const users=[...new Set([parent.customer_id,identity.requested_by,identity.applied_by].filter(v=>v!==null).map(uuid))];
        if(users.includes(SENTINEL))return 'erasedBlocked';
        const {rows:known}=await client.query('SELECT id,pseudonymized_at FROM users WHERE id=ANY($1::uuid[]) FOR SHARE',[users]);
        if(known.length!==users.length||known.some(u=>u.pseudonymized_at!=null))return 'erasedBlocked';
        assert(known.every(u=>users.includes(uuid(u.id))));
        const {rows:[row]}=await client.query(`SELECT ${cols(LEGACY_COLUMNS)},${shadowProjection('')}
           FROM support_ai_reply_drafts WHERE id=$1 AND business_id=$2 AND conversation_id=$3`,[id,ownerBusiness,scope]);
        assert(row&&sameIdentity(row,identity));
        body(row.source_content);body(row.draft_content);
        if(mode==='backfill'){
          if(row.content_encryption_version!=null)return 'skipped';
          assert(noShadow(row));
        }else{
          if(noShadow(row))return 'missing';
          if(row.source_content_index_generation!==g.id||row.source_content_index_probe!==g.probe)return 'generationMismatch';
          const decoded=decrypt(row,options);
          assert(decoded.source_content===row.source_content&&decoded.draft_content===row.draft_content);
          const current=getParts(row.source_content_encrypted)[1]===active&&getParts(row.draft_content_encrypted)[1]===active;
          if(mode==='verify')return current?'verified':'activeKeyMismatch';
          if(current)return 'skipped';
        }
        const newShadow=seal(row,options);
        const {rows:written}=await client.query(`UPDATE support_ai_reply_drafts SET
          source_content_encrypted=$8,draft_content_encrypted=$9,source_content_blind_index=$10,
          source_content_index_generation=$11,source_content_index_probe=$12,content_encryption_version=$13
          WHERE id=$1 AND business_id=$2 AND conversation_id=$3 AND requested_by=$4
            AND language=$5 AND source_content=$6 AND draft_content=$7
            AND source_content_encrypted IS NOT DISTINCT FROM $14::text
            AND draft_content_encrypted IS NOT DISTINCT FROM $15::text
            AND source_content_blind_index IS NOT DISTINCT FROM $16::char(64)
            AND source_content_index_generation IS NOT DISTINCT FROM $17::varchar
            AND source_content_index_probe IS NOT DISTINCT FROM $18::char(64)
            AND content_encryption_version IS NOT DISTINCT FROM $19::smallint
          RETURNING ${cols([...LEGACY_COLUMNS,...SHADOW_COLUMNS])}`,
          [id,ownerBusiness,scope,row.requested_by,row.language,row.source_content,row.draft_content,
            ...shadowValues(newShadow),...shadowValues(row)]);
        assert(written.length===1);verifyRow(written[0],row,options,true);
        for(const c of ['status','applied_by','applied_message_id','applied_at','created_at','updated_at','ai_model'])
          assert(String(written[0][c])===String(row[c]));
        return mode==='backfill'?'staged':'rotated';
      },'support_ai_draft_'+mode);
      report[outcome]++;
    }catch{report.failed++;}
  }
  return report;
}
async function ownerBatch(options){
  if(!STAGE_SUPPORT_AI_DRAFT_BODIES)throw fail('support_ai_draft_encryption_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_SUPPORT_AI_DRAFT_BODIES,READ_SUPPORT_AI_DRAFT_BODIES,SUPPORT_AI_DRAFT_CUTOVER_APPROVED,
  projection,scopeJoinForRead,draftProjectionForDiscard,presentForApply,insertDraft,findCached,seal,decrypt,ownerRun,ownerBatch};
