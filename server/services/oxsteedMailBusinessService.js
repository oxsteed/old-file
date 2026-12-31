'use strict';
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (message,code,status=409) => {throw new AppError(message,status,code);};
const mail = () => require('./oxsteedMailService');
const logistics = () => require('./oxsteedLogisticsService');
const enabled = client => require('./oxsteedMailCapabilities').requireCapability(client,'business');
const dateOnly = date => new Date(date).toISOString().slice(0,10);
const today = () => dateOnly(new Date());
const active = alias => `${alias}.deleted_at IS NULL AND ${alias}.is_active IS TRUE AND COALESCE(${alias}.is_banned,FALSE) IS FALSE`;
const validMember = `status='active' AND (access_valid_until IS NULL OR access_valid_until>statement_timestamp())`;
const managed = role => ['owner','manager'].includes(role);
function uuid(value){if(!UUID.test(String(value||'')))fail('Invalid request identifier','mail_business_input',400);return value.toLowerCase();}
function bizId(value){if(!/^[1-9][0-9]*$/.test(String(value))||!Number.isSafeInteger(Number(value)))fail('Invalid business','mail_business_input',400);return Number(value);}
async function business(client,businessId,userId,{lock=false,owner=false,manager=true}={}){
 const {rows}=await client.query(`SELECT b.id,b.business_name,b.user_id FROM businesses b JOIN users u ON u.id=b.user_id
 WHERE b.id=$1 AND b.deleted_at IS NULL AND b.is_active IS TRUE AND ${active('u')}${lock?' FOR SHARE OF b,u':''}`,[bizId(businessId)]);
 const b=rows[0];if(!b)fail('Business unavailable','mail_business_not_found',404);
 const account=await client.query(`SELECT id FROM users u WHERE u.id=$1 AND ${active('u')}${lock?' FOR SHARE':''}`,[userId]);
 if(!account.rows[0])fail('Business unavailable','mail_business_not_found',404);
 if(b.user_id===userId)return {...b,role:'owner'};
 const members=await client.query(`SELECT id,role FROM business_members WHERE business_id=$1 AND member_id=$2 AND ${validMember}${lock?' FOR SHARE':''}`,[b.id,userId]);
 const m=members.rows[0];if(!m)fail('Business unavailable','mail_business_not_found',404);
 if(owner||(manager&&!managed(m.role)))fail('Business permission required','mail_business_forbidden',403);
 return {...b,role:m.role,membershipId:m.id};
}
async function recipientAccess(client,b,recipient,{lock=false}={}){
 try{return await business(client,b.id,recipient,{manager:false,lock});}
 catch(err){if(err.code==='mail_business_not_found'||err.code==='mail_business_forbidden')return null;throw err;}
}
const recipientAllowed=async(client,b,recipient,opts)=>Boolean(await recipientAccess(client,b,recipient,opts));
function consentValid(box,access){
 return Boolean(box.recipient_accepted_at&&access&&(access.role==='owner'?box.recipient_accepted_as_owner:
 !box.recipient_accepted_as_owner&&box.recipient_accepted_membership_id!=null&&String(box.recipient_accepted_membership_id)===String(access.membershipId)));
}
// Contract only consumed internally by canonical Mail resolution. The
// customer sees station/address revision, not business or member identity.
async function resolveRecipient(client,{id,senderUserId,lock=false}){
 const {rows}=await client.query(`SELECT id,business_id,station_id,revision,designated_recipient_user_id,recipient_accepted_at,recipient_accepted_membership_id,recipient_accepted_as_owner
 FROM oxsteed_mail_boxes WHERE id=$1 AND box_kind='business' AND business_id IS NOT NULL AND designated_recipient_user_id IS NOT NULL AND recipient_accepted_at IS NOT NULL${lock?' FOR SHARE':''}`,[id]);
 const b=rows[0];if(!b||b.designated_recipient_user_id===senderUserId||!consentValid(b,await recipientAccess(client,{id:b.business_id},b.designated_recipient_user_id,{lock})))return null;
 await enabled(client);
 return {id:b.id,user_id:b.designated_recipient_user_id,station_id:b.station_id,revision:b.revision,station:await mail().getStation(client,b.station_id,{lock})};
}
async function listBusinesses(userId){
 const {rows}=await pool.query(`SELECT b.id,b.business_name,CASE WHEN b.user_id=$1 THEN 'owner' ELSE m.role END role
 FROM businesses b JOIN users u ON u.id=b.user_id LEFT JOIN business_members m ON m.business_id=b.id AND m.member_id=$1 AND m.status='active' AND (m.access_valid_until IS NULL OR m.access_valid_until>NOW())
 WHERE b.deleted_at IS NULL AND b.is_active IS TRUE AND ${active('u')} AND (b.user_id=$1 OR m.id IS NOT NULL) ORDER BY b.business_name,b.id LIMIT 200`,[userId]);return rows;
}
async function getBox(businessId,userId){
 const b=await business(pool,businessId,userId,{manager:false});
 const {rows}=await pool.query(`SELECT id,station_id,revision,designated_recipient_user_id,recipient_accepted_at,recipient_accepted_membership_id,recipient_accepted_as_owner FROM oxsteed_mail_boxes WHERE business_id=$1`,[b.id]);
 const box=rows[0];
 const canManage=managed(b.role);
 const result={role:b.role,box:null,recipients:[],stations:[]};
 if(box&&(canManage||box.designated_recipient_user_id===userId)){
  const access=box.designated_recipient_user_id&&await recipientAccess(pool,b,box.designated_recipient_user_id);
  const accepted=consentValid(box,access);
  if(canManage){const inbound=await pool.query('SELECT id,tracking_code,status,created_at FROM logistics_shipments WHERE mail_box_id=$1 ORDER BY created_at DESC,id DESC LIMIT 30',[box.id]);result.inbound=inbound.rows;}
  result.box={code:mail().codeFor(box.id),stationId:box.station_id,revision:box.revision,recipientUserId:canManage?box.designated_recipient_user_id:undefined,accepted,canAccept:Boolean(access&&box.designated_recipient_user_id===userId&&!accepted)};
 }
 if(b.role==='owner'){
 const recipients=await pool.query(`SELECT u.id,u.first_name,u.last_name FROM users u WHERE ${active('u')} AND (u.id=$2 OR EXISTS (SELECT 1 FROM business_members WHERE business_id=$1 AND member_id=u.id AND ${validMember})) ORDER BY u.id LIMIT 200`,[b.id,userId]);
 result.recipients=recipients.rows.map(r=>({id:r.id,name:[r.first_name,r.last_name].filter(Boolean).join(' '),isOwner:r.id===userId}));
 result.stations=(await mail().getMine(userId)).stations;
 }
 return result;
}
async function saveBox({businessId,userId,stationId,recipientUserId,revision}){
 if(!Number.isInteger(revision)||revision<0)fail('Reload the business address','mail_business_revision',400);
 await withTransaction(pool,async client=>{
 await enabled(client);
 const b=await business(client,businessId,userId,{owner:true,lock:true});
 await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`mail-business-box:${b.id}`]);
 await mail().getStation(client,uuid(stationId),{lock:true});
 if(!await recipientAllowed(client,b,uuid(recipientUserId),{lock:true}))fail('Recipient is not an active business member','mail_business_recipient',400);
 const {rows}=await client.query('SELECT * FROM oxsteed_mail_boxes WHERE business_id=$1 FOR UPDATE',[b.id]); const box=rows[0];
 if((box?.revision||0)!==revision)fail('The business address changed','mail_business_revision');
 if(box){
 if(box.station_id===stationId&&box.designated_recipient_user_id===recipientUserId)return;
 await client.query(`UPDATE oxsteed_mail_boxes SET station_id=$2,designated_recipient_user_id=$3,recipient_accepted_at=NULL,recipient_accepted_membership_id=NULL,recipient_accepted_as_owner=false,revision=revision+1,updated_at=NOW() WHERE id=$1`,[box.id,stationId,recipientUserId]);
 }else await client.query(`INSERT INTO oxsteed_mail_boxes (box_kind,business_id,station_id,designated_recipient_user_id) VALUES ('business',$1,$2,$3)`,[b.id,stationId,recipientUserId]);
 },'business_mailbox_save');return getBox(businessId,userId);
}
async function acceptBox({businessId,userId,revision}){
 await withTransaction(pool,async client=>{
 await enabled(client);
 const b=await business(client,businessId,userId,{manager:false,lock:true});
 const {rows}=await client.query('SELECT * FROM oxsteed_mail_boxes WHERE business_id=$1 FOR UPDATE',[b.id]);
 const box=rows[0];
 if(!box||box.designated_recipient_user_id!==userId)fail('No recipient invitation','mail_business_not_found',404);
 if(box.revision!==revision)fail('The business address changed','mail_business_revision');
 if(!consentValid(box,b))await client.query('UPDATE oxsteed_mail_boxes SET recipient_accepted_at=NOW(),recipient_accepted_membership_id=$2,recipient_accepted_as_owner=$3,revision=revision+1,updated_at=NOW() WHERE id=$1',[box.id,b.membershipId||null,b.role==='owner']);
 },'business_mailbox_accept');return getBox(businessId,userId);
}
function normalizeDraft(input){
 const d={mailBoxCode:mail().codeFor(mail().idFor(input?.mailBoxCode)),originStationId:uuid(input?.originStationId),
 weightGrams:input?.weightGrams,declaredValueMinor:input?.declaredValueMinor??0,currency:String(input?.currency||'USD').toUpperCase(),
 contentsCategory:String(input?.contentsCategory||'general').trim().toLowerCase(),urgency:input?.urgency||'standard',insurance:input?.insurance!==false,fragile:input?.fragile===true,
 serviceType:'station_station',paymentMode:'credit_escrow'};
 if(!Number.isSafeInteger(d.weightGrams)||d.weightGrams<1||d.weightGrams>500000||!Number.isSafeInteger(d.declaredValueMinor)||d.declaredValueMinor<0||d.declaredValueMinor>1000000000||!['standard','urgent'].includes(d.urgency)||!/^[A-Z]{3}$/.test(d.currency))fail('Invalid parcel details','mail_business_input',400);
 mail().requireDomestic(d);return d;
}
function recurringDates(start,intervalDays,count){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(start))||!Number.isInteger(intervalDays)||intervalDays<1||intervalDays>90||!Number.isInteger(count)||count<2||count>12)fail('Choose 2–12 scheduled dates','mail_business_schedule',400);
 const ms=Date.parse(start+'T00:00:00Z');if(!Number.isFinite(ms)||dateOnly(ms)!==start||start<today()||ms-Date.parse(today())>365*86400000)fail('Invalid start date','mail_business_schedule',400);
 const dates=Array.from({length:count},(_,i)=>dateOnly(ms+i*intervalDays*86400000));
 if(Date.parse(dates.at(-1))-Date.parse(today())>365*86400000)fail('Plan must end within one year','mail_business_schedule',400);
 return dates;
}
async function createBatch({businessId,userId,requestId,kind,items,plan,confirmed}){
 const id=uuid(requestId);let intent;
 if(kind==='bulk'&&Array.isArray(items)&&items.length>=1&&items.length<=50)intent={items:items.map(normalizeDraft)};
 else if(kind==='recurring'&&confirmed===true)intent={draft:normalizeDraft(plan?.draft),start:plan?.start,intervalDays:plan?.intervalDays,count:plan?.count};
 else fail('Confirm a valid bulk or recurring draft','mail_business_input',400);
 return withTransaction(pool,async client=>{
 await enabled(client);
 const b=await business(client,businessId,userId,{owner:kind==='recurring',lock:true});
 await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`mail-business-batch:${id}`]);
 const {rows}=await client.query('SELECT *,intent=$2::jsonb AS same FROM oxsteed_mail_business_batches WHERE id=$1',[id,JSON.stringify(intent)]);
 if(rows[0]){
 if(rows[0].business_id!==b.id||rows[0].kind!==kind||!rows[0].same)fail('Request already used','mail_business_request_conflict');
 return {id,replayed:true};
 }
 const dates=kind==='recurring'?recurringDates(intent.start,intent.intervalDays,intent.count):null;
 await client.query('INSERT INTO oxsteed_mail_business_batches(id,business_id,created_by,kind,intent) VALUES($1,$2,$3,$4,$5)',[id,b.id,userId,kind,JSON.stringify(intent)]);
 const drafts=dates?dates.map(()=>intent.draft):intent.items;
 for(let i=0;i<drafts.length;i++)await client.query('INSERT INTO oxsteed_mail_business_items(batch_id,ordinal,draft,scheduled_on) VALUES($1,$2,$3,$4)',[id,i+1,JSON.stringify(drafts[i]),dates?.[i]||null]);
 return {id,replayed:false};
 },'business_mail_batch_create');
}
async function listBatches({businessId,userId}){
 const b=await business(pool,businessId,userId);
 const {rows}=await pool.query(`SELECT id,kind,created_at FROM oxsteed_mail_business_batches WHERE business_id=$1 ORDER BY created_at DESC,id DESC LIMIT 30`,[b.id]);
 const ids=rows.map(r=>r.id);
 const results=ids.length?await pool.query(`SELECT i.id,i.batch_id,i.ordinal,i.scheduled_on::text scheduled_on,i.draft,i.quote,
 i.approval,i.completed_at,i.last_error,i.shipment_id,s.tracking_code,s.status shipment_status
 FROM oxsteed_mail_business_items i LEFT JOIN logistics_shipments s ON s.id=i.shipment_id WHERE i.batch_id=ANY($1::uuid[]) ORDER BY i.ordinal`,[ids]):{rows:[]};
 return {role:b.role,batches:rows.map(r=>({...r,items:results.rows.filter(i=>i.batch_id===r.id)}))};
}
async function lockedItem(client,businessId,userId,itemId,{owner=false}={}){
 const b=await business(client,businessId,userId,{lock:true,owner});
 const {rows}=await client.query(`SELECT i.*,i.scheduled_on::text AS due FROM oxsteed_mail_business_items i JOIN oxsteed_mail_business_batches a ON a.id=i.batch_id WHERE a.business_id=$1 AND i.id=$2 FOR UPDATE OF i`,[b.id,uuid(itemId)]);
 if(!rows[0])fail('Draft not found','mail_business_not_found',404);
 return {b,item:rows[0]};
}
async function quoteItem({businessId,userId,itemId}){
 const {b,item}=await withTransaction(pool,async client=>{
 await enabled(client);
 const result=await lockedItem(client,businessId,userId,itemId);
 if(result.item.approval||result.item.completed_at)fail('This item already has a pinned payment attempt','mail_business_pinned');
 return result;
 },'business_mail_quote_read');
 const q=await logistics().quote(item.draft,b.user_id);
 if(!q.distanceKnown||!q.mailBox||!Number.isSafeInteger(q.totalMinor))fail('Quote unavailable','mail_business_quote');
 const quote={...q,senderUserId:b.user_id};
 return withTransaction(pool,async client=>{
 await enabled(client);
 const now=await lockedItem(client,businessId,userId,itemId);
 if(now.b.user_id!==b.user_id||now.item.approval||now.item.completed_at)fail('Draft changed; reload','mail_business_pinned');
 await client.query('UPDATE oxsteed_mail_business_items SET quote=$2,last_error=NULL WHERE id=$1',[item.id,JSON.stringify(quote)]);
 return {id:item.id,quote};
 },'business_mail_quote_save');
}
async function assertApprovedItem(client,{itemId,senderUserId,input,alreadyCreated=false}){
 if(!alreadyCreated)await enabled(client);
 const {rows}=await client.query(`SELECT i.*,a.business_id,i.scheduled_on::text AS due FROM oxsteed_mail_business_items i JOIN oxsteed_mail_business_batches a ON a.id=i.batch_id WHERE i.id=$1 FOR UPDATE OF i`,[uuid(itemId)]);
 const item=rows[0];
 if(!item)fail('Draft not found','mail_business_not_found',404);
 await business(client,item.business_id,senderUserId,{owner:true,lock:true});
 const q=item.quote;
 if(!item.approval||item.approved_by!==senderUserId||q?.senderUserId!==senderUserId||q?.mailBox?.quoteHash!==input.mailQuoteHash||q.mailBox.revision!==input.mailBoxRevision||input.idempotencyKey!==`mail-business-${item.id}`||input.prohibitedAttested!==true||(item.due&&item.due>today()))fail('Valid owner approval required','mail_business_approval',403);
 const actual=normalizeDraft(input);
 // Compare normalized, whitelisted values; reject optional service/payment
 // changes and delivery add-ons not included in the business quote.
 const matching=Object.keys(actual).every(k=>actual[k]===item.draft[k]);
 if(!matching||input.paymentMode!=='credit_escrow'||input.serviceType!=='station_station'||(input.mailProduct&&input.mailProduct!=='parcel')||input.mailDeliveryMode&&input.mailDeliveryMode!=='station'||input.mailDeliveryRouteId||input.recipientFeeKeys?.length||input.coldChain||input.landmarkNote||input.partnerReference)
 fail('Approved draft changed','mail_business_approval',403);
}
// Approval is committed BEFORE calling canonical creation. A lost response or
// uncertain COMMIT can only replay the same owner/quote/fingerprint. Never
// replace that attempt with a new idempotency key or a changed amount.
async function submitItem({businessId,userId,itemId,approval}){
 if(approval?.confirmed!==true||approval?.prohibitedAttested!==true||!Number.isSafeInteger(approval?.totalMinor)||!UUID.test(String(itemId||'')))fail('Confirm the exact charge and parcel attestation','mail_business_approval',400);
 const pinned=await withTransaction(pool,async client=>{
 await enabled(client);
 const {b,item}=await lockedItem(client,businessId,userId,itemId,{owner:true});
 if(item.due&&item.due>today())fail('This occurrence is not due yet','mail_business_not_due');
 const q=item.quote;
 if(!q||q.senderUserId!==userId||q.totalMinor!==approval.totalMinor||q.currency!==approval.currency||q.mailBox.quoteHash!==approval.quoteHash)fail('Quote does not match approval','mail_business_quote');
 if(item.approval&&item.approved_by!==userId)fail('Approval belongs to another owner','mail_business_forbidden',403);
 if(!item.approval)await client.query('UPDATE oxsteed_mail_business_items SET approval=$2,approved_by=$3 WHERE id=$1',[item.id,JSON.stringify({totalMinor:q.totalMinor,currency:q.currency,quoteHash:q.mailBox.quoteHash}),userId]);
 return {item,q};
 },'business_mail_approval');
 if(pinned.item.completed_at)return {id:itemId,shipmentId:pinned.item.shipment_id,status:'submitted',replayed:true};
 let result;
 try{
 result=await logistics().createShipment({...pinned.item.draft,senderUserId:userId,businessMailItemId:itemId,idempotencyKey:`mail-business-${itemId}`,mailBoxRevision:pinned.q.mailBox.revision,mailQuoteHash:pinned.q.mailBox.quoteHash,prohibitedAttested:true});
 }catch(err){
 const code=/^[a-z][a-z0-9_]{0,63}$/.test(String(err.code||''))?err.code:'mail_business_retry_required';
 return withTransaction(pool,async client=>{
 const {item}=await lockedItem(client,businessId,userId,itemId,{owner:true});
 if(item.completed_at)return {id:item.id,shipmentId:item.shipment_id,status:'submitted',replayed:true};
 // The canonical transaction has released the item lock. Only exact
 // stale-address/quote errors prove no shipment was created in THAT
 // attempt. Check durable idempotency record before unpinning; another
 // canonical retry must first acquire the item lock and revalidate.
 const definitive=['mail_quote_changed','mail_box_changed'].includes(code);
 const existing=definitive?await client.query('SELECT id FROM logistics_shipments WHERE sender_user_id=$1 AND idempotency_key=$2',[userId,`mail-business-${item.id}`]):{rows:[]};
 if(existing.rows[0]){
 await client.query('UPDATE oxsteed_mail_business_items SET shipment_id=$2,completed_at=NOW(),last_error=NULL WHERE id=$1',[item.id,existing.rows[0].id]);
 return {id:item.id,shipmentId:existing.rows[0].id,status:'submitted',replayed:true};
 }
 if(definitive&&item.quote?.mailBox?.quoteHash===pinned.q.mailBox.quoteHash){
 await client.query('UPDATE oxsteed_mail_business_items SET approval=NULL,approved_by=NULL,quote=NULL,last_error=$2 WHERE id=$1',[item.id,code]);
 return {id:item.id,status:'rejected',code};
 }
 await client.query('UPDATE oxsteed_mail_business_items SET last_error=$2 WHERE id=$1',[item.id,code]);
 return {id:item.id,status:'retry_required',code};
 },'business_mail_reconcile_rejection');
 }
 return withTransaction(pool,async client=>{
 const {item}=await lockedItem(client,businessId,userId,itemId,{owner:true});
 await client.query('UPDATE oxsteed_mail_business_items SET shipment_id=$2,completed_at=COALESCE(completed_at,NOW()),last_error=NULL WHERE id=$1',[item.id,result.shipment.id]);
 return {id:item.id,shipmentId:result.shipment.id,status:'submitted',replayed:result.replayed};
 },'business_mail_reconcile');
}

async function submitBatch({businessId,userId,approvals}){
 if(!Array.isArray(approvals)||!approvals.length||approvals.length>50||new Set(approvals.map(a=>a?.itemId)).size!==approvals.length)fail('Choose up to 50 distinct items','mail_business_input',400);
 await business(pool,businessId,userId,{owner:true});
 const results=[];
 for(const a of approvals){try{results.push(await submitItem({businessId,userId,itemId:a.itemId,approval:a}));}catch(err){
 if(!err.statusCode||err.statusCode>=500){results.push({id:a?.itemId,status:'retry_required',code:'mail_business_retry_required'});continue;}
 results.push({id:a?.itemId,status:'rejected',code:err.code||'mail_business_approval'});
 }}
 return {results};
}
module.exports={listBusinesses,getBox,saveBox,acceptBox,resolveRecipient,createBatch,listBatches,quoteItem,submitItem,submitBatch,assertApprovedItem};
